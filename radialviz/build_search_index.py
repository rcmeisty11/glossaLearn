"""Build the search index the website's search box uses.

    python3 build_search_index.py --download   # once: fetch the LSJ dictionary files into lsj/
    python3 build_search_index.py              # write vocab-viz/public/search_index.json and search_forms.json

The index comes from two places, and nothing else:
  * the LSJ dictionary (Perseus Digital Library, CC BY-SA): for each word, the first
    translation of each numbered meaning (I, II, III...) in its main entry;
  * greek_vocab.db: the list of words, their part of speech and how often each is used.
    It is opened read-only and never changed.

The file has two parts:
  words    [id, lemma, lemma without accents, part of speech, uses, [main meanings]]
  english  {english word: [[position in words, weight], ...]}
           weight = which meaning it is in (0 = first), plus 2-3 when the word is only part
           of a phrase ("sea-fish"), so plain meanings rank above passing mentions.
A second file, search_forms.json, lists the inflected forms from greek_vocab.db (λόγου, ἤνεγκε):
  {form without accents: [position in words, ...]}   most used word first
The site downloads it only when someone types Greek.
The website searches these files in the browser; see vocab-viz/src/wordSearch.js.
"""
import argparse, glob, json, os, re, sqlite3, sys, unicodedata, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
LSJ_URL = "https://raw.githubusercontent.com/PerseusDL/lexica/master/CTS_XML_TEI/perseus/pdllex/grc/lsj/grc.lsj.perseus-eng{}.xml"
STOP = set("a an the of to in on for and or by as at be is it its from with one oneself one's any some that this "
           "who what which not no so than into upon he she they them him her his their our your my me us we you".split())


def download(folder):
    os.makedirs(folder, exist_ok=True)
    for n in range(1, 28):
        path = os.path.join(folder, f"grc.lsj.perseus-eng{n}.xml")
        if not os.path.exists(path):
            print("downloading", os.path.basename(path))
            urllib.request.urlretrieve(LSJ_URL.format(n), path)


def read_lsj(folder):
    """Every LSJ entry, grouped by headword in Beta Code ('*' marks a capital; homograph numbers dropped)."""
    entries = {}
    for f in sorted(glob.glob(os.path.join(folder, "grc.lsj.perseus-eng*.xml"))):
        for m in re.finditer(r"<entryFree\b(.*?)</entryFree>", open(f, encoding="utf-8").read(), re.S):
            key = re.search(r'key="([^"]*)"', m[1][:400])[1]
            entries.setdefault(re.sub(r"\d+$", "", key).lower(), []).append(m[0])
    return entries


LETTERS = dict(zip("αβγδεζηθικλμνξοπρσςτυφχψω", "abgdezhqiklmncoprsstufxyw"))
MARKS = {"\u0313": ")", "\u0314": "(", "\u0301": "/", "\u0300": "\\", "\u0342": "=", "\u0345": "|", "\u0308": "+"}


def beta(word):
    """Greek word -> LSJ's Beta Code key, e.g. ψυχή -> yuxh/, Ψυχή -> *yuxh/."""
    out = "*" if word[:1] != word[:1].lower() else ""
    for ch in unicodedata.normalize("NFD", word.lower()):
        if ch in LETTERS: out += LETTERS[ch]
        elif ch in MARKS: out += MARKS[ch]
    return re.sub(r"([a-z])([)(/\\=|+]+)", lambda m: m[1] + "".join(sorted(m[2], key="+)(/\\=|".index)), out)


def no_accents(key):
    return re.sub(r"[/\\=+_^]", "", key)


def plain(xml):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", xml)).strip()


def main_meanings(entry):
    """First translation of each numbered meaning (levels 1-3). A translation that comes after a long
    grammar note is left out: those are words LSJ uses while explaining forms, not meanings."""
    out = []
    for sense in re.finditer(r"<sense\b([^>]*)>(.*?)</sense>", entry, re.S):
        level = re.search(r'level="(\d)"', sense[1])
        if not level or level[1] not in "123":
            continue
        tr = re.search(r"<tr[^>]*>(.*?)</tr>", sense[2], re.S)
        if not tr or len(plain(sense[2][:tr.start()])) > 60:
            continue
        text = plain(tr[1]).strip(" ,.;:")
        if not re.fullmatch(r"[A-Za-z][A-Za-z ,'()\-?!.]*", text):   # skips related words in Sanskrit, Gothic...
            continue
        if len(text) > 1 and text not in out:
            out.append(text)
    return out


def bare(word):
    return "".join(c for c in unicodedata.normalize("NFD", word.lower()) if unicodedata.category(c) != "Mn").replace("ς", "σ")


def build(lsj_folder, db_path, out_path, forms_path):
    entries = read_lsj(lsj_folder)
    if not entries:
        sys.exit(f"No LSJ files in {lsj_folder}. Run: python3 build_search_index.py --download")
    loose = {}
    for key, es in entries.items():
        loose.setdefault(no_accents(key), []).extend(es)

    db = sqlite3.connect(f"file:{db_path}?mode=ro&immutable=1", uri=True)
    words, english, seen, found = [], {}, set(), 0
    rows = db.execute("SELECT id, lemma, pos, total_occurrences FROM lemmas "
                      "WHERE total_occurrences > 0 ORDER BY total_occurrences DESC, id")
    for lemma_id, lemma, pos, uses in rows:
        if lemma in seen:          # the same spelling twice: keep the more common one
            continue
        seen.add(lemma)
        # LSJ sometimes accents a word differently from our list (ἰχθῦς / ἰχθύς)
        es = entries.get(beta(lemma)) or loose.get(no_accents(beta(lemma)), [])
        meanings = main_meanings(max(es, key=len))[:8] if es else []   # the longest entry is the main one
        found += bool(meanings)
        i = len(words)
        words.append([lemma_id, lemma, bare(lemma), pos or "", uses, meanings])
        for rank, meaning in enumerate(meanings):
            for phrase in re.split(r"[,;]", meaning.lower()):         # 'light, bright, clear' -> 3 phrases
                toks = [t for t in re.findall(r"[a-z]+(?:'[a-z]+)?", phrase) if t not in STOP and len(t) > 1]
                for k, tok in enumerate(toks):
                    weight = rank + (0 if len(toks) == 1 else 2 if k == 0 else 3)
                    seen_here = english.setdefault(tok, {})
                    if i not in seen_here or weight < seen_here[i]:
                        seen_here[i] = weight
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump({"source": "LSJ (Perseus Digital Library, CC BY-SA) + GlossaLearn word list",
                   "words": words,
                   "english": {k: sorted(v.items()) for k, v in sorted(english.items())}},
                  f, ensure_ascii=False, separators=(",", ":"))
    print(f"{out_path}: {len(words)} Greek words, {found} with LSJ meanings, {len(english)} English words")

    # inflected forms -> positions in `words` (words are already sorted most used first)
    position = {w[0]: i for i, w in enumerate(words)}
    lemma_text = dict(db.execute("SELECT id, lemma FROM lemmas"))
    by_text = {w[1]: i for i, w in enumerate(words)}      # a duplicate spelling points to the kept one
    forms = {}
    for form, lemma_id in db.execute("SELECT form, lemma_id FROM forms"):
        i = position.get(lemma_id, by_text.get(lemma_text.get(lemma_id)))
        if i is not None:
            forms.setdefault(bare(form), set()).add(i)
    with open(forms_path, "w", encoding="utf-8") as f:
        json.dump({k: sorted(v) for k, v in sorted(forms.items())}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{forms_path}: {len(forms)} inflected forms")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--download", action="store_true", help="download the LSJ files first (about 280 MB)")
    ap.add_argument("--lsj", default=os.path.join(HERE, "lsj"))
    ap.add_argument("--db", default=os.path.join(HERE, "greek_vocab.db"))
    ap.add_argument("--out", default=os.path.join(HERE, "vocab-viz", "public", "search_index.json"))
    ap.add_argument("--forms-out", default=os.path.join(HERE, "vocab-viz", "public", "search_forms.json"))
    a = ap.parse_args()
    if a.download:
        download(a.lsj)
    build(a.lsj, a.db, a.out, a.forms_out)
