#!/usr/bin/env python3
"""Build morphology.db from the vocabulary database and the files in rules/.

    python3 build.py

The vocabulary database is opened read-only and its fingerprint is checked
before and after. The new file is written under a temporary name and only
replaces the previous build once every check has passed.
"""
import argparse, hashlib, json, os, sqlite3, sys, tempfile, unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from splitter import RULES, Splitter, bare

HERE = Path(__file__).parent
DROP = sorted(["οσ", "ον", "η", "α", "ησ", "ασ", "ισ", "υσ", "ω", "εω", "αω", "οω", "ομαι", "υ", "ευσ", "ια", "ωσ", "ουσ"], key=len, reverse=True)
CONTENT = ("noun", "verb", "adjective", "adverb")
GENITIVE = ("εωσ", "ουσ", "οσ", "ου", "ησ", "ασ")


def fingerprint(path):
    with open(path, "rb") as f: return hashlib.file_digest(f, "sha256").hexdigest()


def open_source(path):
    wal = Path(f"{path}-wal")
    if wal.exists() and wal.stat().st_size:
        sys.exit(f"{wal.name} holds unsaved changes. Close whatever is using the database, then run this again.")
    # immutable: SQLite creates no lock or helper files beside the database
    return sqlite3.connect(f"file:{path}?mode=ro&immutable=1", uri=True)


def compound_stems(src):
    """Stems of every word, for recognising the first word of a compound."""
    best = {}
    def put(stem, lemma, gloss, n):
        if len(stem) >= 2 and (stem not in best or n > best[stem][2]): best[stem] = (lemma, gloss, n)
    for lemma, gloss, n in src.execute("SELECT lemma, short_def, total_occurrences FROM lemmas WHERE pos IN ('noun','adjective','verb','adverb') ORDER BY id"):
        b = bare(lemma)
        end = next((e for e in DROP if b.endswith(e) and len(b) - len(e) >= 2), "")
        put(b[:len(b) - len(end)] if end else b, lemma, gloss, n or 0)
    for form, lemma, gloss, n in src.execute("""SELECT DISTINCT f.form, l.lemma, l.short_def, l.total_occurrences FROM forms f JOIN lemmas l ON l.id = f.lemma_id
            WHERE f.gram_case = 'genitive' AND f.number = 'singular' AND l.pos = 'noun' ORDER BY l.id, f.form"""):
        b = bare(form)
        end = next((e for e in GENITIVE if b.endswith(e) and len(b) - len(e) >= 3), None)
        if end: put(b[:-len(end)], lemma, gloss, n or 0)
    return best


def confidence(readings, lemma="", pos="noun"):
    cost, segs = readings[0]
    # names and function words resemble roots by accident
    if lemma[:1].isupper() or pos not in CONTENT: return "low"
    roots = lambda s: {(x[3], x[2]) for x in s if x[1] == "root"}
    front = lambda s: [(x[0], x[3]) for x in s if x[1] == "prefix"]
    if any(m is None for _, _, m, _ in segs):
        # φιλ·ο·κίνδυνος: the other half is not listed yet, but the root itself is plain to see
        at = next(i for i, x in enumerate(segs) if x[1] != "prefix")
        return "partial" if segs[at][1] == "root" and sum(len(x[0]) for x in segs[at:at + 2] if x[2]) >= 3 else "low"
    # a reading that finds fewer of the same roots (κακο·ποι- for κακ·ο·ποι-) is no rival
    rival = next((c for c, s in readings[1:] if front(s) != front(segs) or not roots(s) <= roots(segs)), None)
    if rival is not None and rival - cost < 0.6: return "medium"
    return "medium" if cost > 6 else "high"


def shape(segs):
    """The parts of a word, ignoring spelling and whether a verb ends in -ω or -ομαι."""
    return tuple("ending:verb" if m in ("ending:-ω", "ending:-ομαι") else m or bare(x) for x, t, m, _ in segs)


def same_word(lemmas):
    """adverb id -> adjective id, where the adverb row is the -ως form filed under its adjective."""
    adj = {unicodedata.normalize("NFC", l): i for i, l, p, *_ in lemmas.values() if p == "adjective"}
    return {i: adj[k] for i, l, p, *_ in lemmas.values() if p == "adverb" and bare(l).endswith(("οσ", "ησ")) and (k := unicodedata.normalize("NFC", l)) in adj}


def trusted_links(patterns):
    """word -> {word: pattern id}, from strong patterns only."""
    strong, out = {p["id"] for p in patterns["patterns"] if p["status"] == "strong"}, defaultdict(dict)
    for a, b, ids, evidence in patterns["pairs"]:
        p = next((i for i in ids if i in strong), None)
        if p is not None and evidence != "haiku unsure": out[a][b] = out[b][a] = p
    return out


def analyse(src, corrections, patterns):
    """Everything the new database needs, worked out in memory."""
    sp = Splitter(compound_stems(src))
    old_to_family = defaultdict(list)
    for f in sp.families.values():
        for o in f["old"]: old_to_family[o].append(f["id"])
    members, relations, parents = defaultdict(set), defaultdict(list), {}
    marks = ",".join("?" * len(old_to_family))
    for wid, fid, rel, par in src.execute(f"SELECT lemma_id, family_id, relation, parent_lemma_id FROM lemma_families WHERE family_id IN ({marks}) ORDER BY lemma_id, family_id", list(old_to_family)):
        members[wid].update(old_to_family[fid]); relations[wid].append(rel or "")
        if par: parents.setdefault(wid, par)
    origin = dict.fromkeys(members, "old database")
    # Words whose root the spelling cannot show, or which the old database files under a look-alike.
    placed = {int(w): f.split(", ") for w, f in json.load(open(RULES / "placements.json"))["words"].items()}
    for w, f in placed.items():
        origin.setdefault(w, "placed"); members[w].update(f)
    lemmas = {r[0]: r for r in src.execute("SELECT id, lemma, coalesce(pos,''), short_def, coalesce(total_occurrences,0) FROM lemmas ORDER BY id")}
    has_family = {r[0] for r in src.execute("SELECT DISTINCT lf.lemma_id FROM lemma_families lf JOIN derivational_families f ON f.id = lf.family_id WHERE f.kind IS NULL")}
    unknown = set(corrections) - set(members) - set(lemmas)
    if unknown: sys.exit(f"corrections.json names words that do not exist: {sorted(unknown)}")

    # 'family' in corrections.json: exactly these families, the split left to the rules
    for w, fix in corrections.items():
        if "family" not in fix: continue
        members.pop(w, None)
        if fix["family"]: members[w], origin[w] = set(fix["family"]), "correction"

    twins = same_word(lemmas)
    for a, b in twins.items():
        for x, y in ((a, b), (b, a)):
            if x in members and y not in members: members[y], origin[y] = set(members[x]), "same word"

    # Words a strong pattern links to a member. Added only if the splitter, without being
    # told the family, finds the same root of 3+ letters; otherwise they are questions.
    removed = {(w, n) for w, f in src.execute("SELECT lemma_id, family_id FROM family_edit_log WHERE action = 'remove_member'") if f in old_to_family for n in old_to_family[f]}
    review, links, queue, asked = [], trusted_links(patterns), sorted(members), set()
    names = {p["id"]: p["name"] for p in patterns["patterns"]}
    refused = {(w, f) for w, f, v, s in json.load(open(RULES / "checks.json"))["checks"] if (v, s) == ("no", "sure")}
    # A refused root is never read into a word by itself. If the old database named it, it stays
    # until the user decides, unless placements.json gives the right root.
    wrong = defaultdict(set)
    for w, f in refused:
        if f in sp.families and not sp.families[f].get("parent") and w not in corrections: wrong[w].add(f)
    doubted = set()
    for w, bad in wrong.items():
        for f in bad:
            root = sp.families[f]["root"]
            told = {m for m in members.get(w, ()) if sp.families[m]["root"] == root}
            if told and w not in placed: doubted.add((w, root))
            elif told: members[w] -= told
    known = set()
    for wid in members:
        hints = frozenset().union(*(sp.tree[f] for f in members[wid]))
        known |= {shape(s) for _, s in sp.split(lemmas[wid][1], lemmas[wid][2], hints)[:1]}
    while queue:
        at = queue.pop(0)
        home = frozenset().union(*(sp.tree[f] for f in members[at]))
        for wid, pid in sorted(links[at].items()):
            _, lemma, pos, *_ = lemmas[wid]
            if wid in members or wid in corrections or (wid, at) in asked or pos not in CONTENT or lemma[:1].isupper(): continue
            asked.add((wid, at))
            readings = sp.split(lemma, pos)
            # two roots spelled alike (λεγ- say, λεγ- lie): the word it is paired with decides
            if readings:
                cuts = lambda s: [x[0] for x in s]
                ours = lambda r: any(m[5:] in home for _, t, m, _ in r[1] if t == "root")
                if not ours(readings[0]):
                    near = next((r for r in readings if ours(r) and r[0] - readings[0][0] < 0.8), None)
                    if near: readings = [near] + [r for r in readings if r is not near]
                mine = next((r for r in readings if r[0] - readings[0][0] < 0.15 and cuts(r[1]) == cuts(readings[0][1]) and any(m[5:] in home for _, t, m, _ in r[1] if t == "root")), None)
                if mine: readings = [mine] + [r for r in readings if r is not mine and cuts(r[1]) != cuts(mine[1])]
            roots = [(x, m[5:]) for x, t, m, _ in readings[0][1] if t == "root"] if readings else []
            if not any(r in home for _, r in roots): continue
            fams = [f for f in sp.families_of(lemma, readings[0][1]) if sp.families[f]["root"] in home]
            if any((wid, f) in refused for f in fams): continue
            # a root of two letters proves little: ἐπί·θεσις counts because θέσις is already there
            clear = all(len(x) >= 3 for x, _ in roots) or pos != "verb" and readings[0][1][0][1] in ("prefix", "element") and shape(readings[0][1])[1:] in known
            if confidence(readings, lemma, pos) == "high" and clear and not any((wid, f) in removed for f in fams):
                members[wid], origin[wid] = set(fams), "pattern"; queue.append(wid)
            else:
                review.append(("pattern suggests", wid, fams[0], f"{sp.notation(readings[0][1])} | {lemmas[at][1]} | {names[pid]}" + (" | removed before" if any((wid, f) in removed for f in fams) else "")))
    review = list({(r[0], r[1]): r for r in reversed(review) if r[1] not in members}.values())

    words = {}
    for wid in sorted(set(members) | {w for w, c in corrections.items() if "split" in c or "in" in c}):
        _, lemma, pos, *_ = lemmas[wid]
        fix = corrections.get(wid, {})
        hints = frozenset().union(*(sp.tree[f] for f in members[wid]))
        readings = [(c, s) for c, s in sp.split(lemma, pos, hints, " ".join(relations[wid]))]
        if "split" in fix:
            # prefer a full reading that agrees, so a second root (λογο·γράφος) is kept
            wanted = unicodedata.normalize("NFC", fix["split"])
            # the family the answer was given for: θε in [θε]οσέβεια is θεός, not τίθημι
            meant = frozenset().union(*(sp.tree[f] for f in fix.get("root", []) if f in sp.tree))
            right = lambda s: not meant or meant & {m[5:] for _, t, m, _ in s if t == "root"}
            if meant and not any(right(s) for _, s in readings): readings = sp.split(lemma, pos, meant)
            segs = next((s for _, s in readings if sp.agrees(s, wanted) and right(s)), None) or sp.from_notation(lemma, pos, wanted)
            readings = [(0.0, segs)] + [r for r in readings if [x[:2] for x in r[1]] != [x[:2] for x in segs]]
            source, conf = "correction", "confirmed"
        else:
            readings = [r for r in readings if not hints or {m[5:] for _, t, m, _ in r[1] if t == "root"} & hints]
            bad = {sp.families[f]["root"] for f in wrong.get(wid, ())} - {r for w, r in doubted if w == wid} if wid in wrong else set()
            readings = [r for r in readings if not {m[5:] for _, t, m, _ in r[1] if t == "root"} & bad] or readings
            # ἐγ·χειρ·ί·θε·τος: if the old database names two roots, prefer a close reading that shows both
            agreed = False
            tops = {sp.tree[f] for f in members[wid]}
            seen = lambda r: {t for t in tops if t & {m[5:] for _, k, m, _ in r[1] if k == "root"}}
            if readings and len(tops) > 1 and seen(readings[0]) != tops:
                both = next((r for r in readings if seen(r) == tops and r[0] - readings[0][0] < 5.5), None)
                if both: readings = [both] + [r for r in readings if r is not both]
                agreed = bool(both)
            source, conf = "rules", confidence(readings, lemma, pos) if readings else None
            if agreed and conf == "medium": conf = "high"       # the old database and the spelling agree on both roots
        if "family" in fix and hints:                   # κοντ in τριάκοντα is not κεντέω: no root from outside the listed families
            inside = [r for r in readings if {m[5:] for _, t, m, _ in r[1] if t == "root"} <= hints]
            if inside != readings: readings = inside; conf = confidence(readings, lemma, pos) if readings else None
        if "in" in fix: readings, source, conf = [], "correction", "confirmed"      # belongs, though the root cannot be seen
        fams = fix["in"] if "in" in fix else [f for f in (sp.families_of(lemma, readings[0][1]) if readings else []) if f not in fix.get("not_in", [])]
        if not fix and wid in wrong: fams = [f for f in fams if sp.families[f]["root"] not in bad]
        if "family" in fix:
            allowed = frozenset().union(*(sp.tree[f] for f in fix["family"]))
            fams = [f for f in fams if sp.families[f]["root"] in allowed]
        for p in fix["family"] if "family" in fix else placed.get(wid, ()) if wid not in corrections else ():
            if not {sp.families[f]["root"] for f in fams} & sp.tree[p]: fams.append(p); origin[wid] = "placed"
        words[wid] = dict(lemma=lemma, pos=pos, readings=readings[:3], source=source, conf=conf, families=fams, origin="correction" if fix else origin.get(wid, "correction"))
        if fix: continue
        if any((wid, sp.families[f]["root"]) in doubted for f in fams):
            review.append(("second opinion", wid, next(f for f in fams if (wid, sp.families[f]["root"]) in doubted), "The old database puts this word here; Opus thinks it does not belong."))
        elif not fams: review.append(("no root found", wid, sorted(members[wid])[0], "The old database puts this word here, but the root is not visible in it."))
        elif conf not in ("high", "partial"):
            alt = " or ".join("·".join(x[0] for x in s) for _, s in readings[:2])
            review.append(("unsure split", wid, fams[0] if fams else None, alt))

    # Words outside these families whose parts say they belong. Suggestions only.
    quiet = {s for f in sp.families.values() if f.get("suggest") is False for s in f["stems"]}
    asked = {r[1] for r in review}
    spellings = {s for s, b, _ in sp.roots if len(b) >= 3} - quiet
    known = {shape(w["readings"][0][1]) for w in words.values() if w["readings"]}
    for wid, (_, lemma, pos, _, _) in lemmas.items():
        if wid in words or wid in asked or wid in corrections or pos not in CONTENT or lemma[:1].isupper(): continue
        b = bare(lemma)
        if not any(s in b for s in spellings): continue
        readings = sp.split(lemma, pos)
        if not readings or confidence(readings) != "high": continue
        segs = readings[0][1]
        if any(t == "root" and len(x) < 3 for x, t, *_ in segs) or any(t == "element" and bare(x) not in sp.elements for x, t, *_ in segs): continue
        if any((wid, f) in refused for f in sp.families_of(lemma, segs)): continue
        # Strong when taking off the first part leaves a word the family already has.
        strong = segs[0][1] in ("prefix", "element") and shape(segs)[1:] in known
        review.append(("likely new member" if strong else "possible new member", wid, sp.families_of(lemma, segs)[0],
                       sp.notation(segs) + ("" if wid in has_family else " (in no family now)")))
    return sp, lemmas, words, parents, review, twins


def mark_prefixes(words, corrections):
    """First parts that are only a prefix in a changed spelling: ἐπιρ·ρίπτω is ἐπί + ῥίπτω, ἐπεξ·έρχομαι is
    ἐπί + ἐκ + ἔρχομαι. Done before derivations(), so each word is built on the one without its first prefix."""
    for wid, x in json.load(open(RULES / "prefixes.json"))["words"].items():
        w = words.get(int(wid))
        if not w or not w["readings"] or "split" in corrections.get(int(wid), {}): continue
        cost, segs = w["readings"][0]
        old, start = segs[x["at"]:x["upto"]], segs[x["at"]][3]
        if "".join(s[0] for s in old) != "".join(t for t, _ in x["parts"]): continue      # the reading has changed since
        new = []
        for text, m in x["parts"]:
            new.append((text, m.split(":")[0] if m else "element", m, start)); start += len(text)
        w["readings"][0] = (cost, [*segs[:x["at"]], *new, *segs[x["upto"]:]]); w["reread"] = True


def connect_halves(sp, words, corrections, derived):
    """The other half of a compound, named by the spelling but in no family the old database gave:
    θεο- in θεολογία becomes the root θεός, so the word is in both families. Returns `derived` with
    the renamed parts; which word comes from which does not change."""
    renamed = {}
    for wid, x in json.load(open(RULES / "halves.json"))["words"].items():
        wid = int(wid); w, f, fix = words.get(wid), sp.families[x["family"]], corrections.get(wid, {})
        if not w or not w["readings"] or "family" in fix or "in" in fix or f["id"] in fix.get("not_in", []): continue
        cost, segs = w["readings"][0]
        half = f"element:{x['half']}" if x["half"] else ""         # "": a part the builder left unnamed
        at = next((i for i, (_, t, m, _) in enumerate(segs) if t == "element" and unicodedata.normalize("NFC", m or "") == unicodedata.normalize("NFC", half)), None)
        if at is None: continue
        if half: renamed[wid, segs[at][2]] = f"root:{f['root']}"
        w["readings"][0] = (cost, [*segs[:at], (segs[at][0], "root", f"root:{f['root']}", segs[at][3]), *segs[at + 1:]])
        for top in (f["id"], *x.get("also", [])):              # also: a word with two readings (πυροφόρος: wheat, fire)
            if top not in w["families"]: w["families"] = [*w["families"], sp.families[top]["id"]]
    return [(c, p, how, renamed.get((c, m), m), *rest) for c, p, how, m, *rest in derived]


def derivations(words, parents, told={}, checked={}, shown={}):
    """(child, parent, process, morpheme, source, disputed). Every rule step removes a part, so rules cannot loop.

    An ordinary word is not built on a name that looks like it (βασιλεύω on Βάσιλος): it goes to an
    ordinary word, else the old database's parent, else the main word of the family they share.
    checked: links.json, which comes before the rules. shown: the families as layout() names them."""
    main = {}                                        # a family's own word, also when it is filed in a sub-family
    for wid, w in sorted(words.items(), reverse=True):
        for f in w["families"]:
            if shown and unicodedata.normalize("NFC", w["lemma"]) == shown[f][3]: main[shown[f][3]] = wid
    def head(wid, p, names_too):
        """The main word of the root family the two share. False: the name is the best there is. None: no such word."""
        tops = sorted({shown[f][3] for f in words[wid]["families"]} & {shown[f][3] for f in words[p]["families"]})
        m = next((main[t] for t in tops if t in main and main[t] != wid), None)
        if m is not None and (not name(m) or names_too): return m
        return False if any(t[:1].isupper() or t == words[p]["lemma"].lower() for t in tops) else None
    name = lambda x: words[x]["lemma"][:1].isupper()
    index, shapes = defaultdict(list), {}
    # a word re-read by mark_prefixes() comes last, so it takes no words from an older match (ἀναρχία: ἄναρχος, not ἄναρκτος)
    for wid, w in sorted(words.items(), key=lambda x: ("reread" in x[1], x[0])):
        if w["readings"]:
            shapes[wid] = shape(w["readings"][0][1]); index[shapes[wid]].append(wid)
    out, up = [], {}
    for wid, w in sorted(words.items()):
        found = (told[wid], "derived", None, "correction") if told.get(wid) in words else None
        from_name, disputed = None, False
        if not found and wid in checked:
            fix = checked[wid]
            disputed = fix["why"] == "disputed"
            if fix["to"] in words: found = (fix["to"], "derived", None, "old database" if disputed else "checked")
        if not found and wid in shapes and wid not in checked:
            segs, k = w["readings"][0][1], shapes[wid]
            if segs[0][1] in ("prefix", "element"):
                same = [x for x in index.get(k[1:], []) if x != wid]
                if same:
                    p = min(same, key=lambda x: (name(x) and not name(wid), words[x]["pos"] != w["pos"]))
                    found = (p, "prefix added" if segs[0][1] == "prefix" else "compound", segs[0][2], "rules")
                    if name(p) and not name(wid): found, from_name = None, found
            suffixes = [i for i, s in enumerate(segs) if s[1] == "suffix"]
            if not found and suffixes:
                i = suffixes[-1]                     # σκευ·ασ·μα <- σκευ·άζ·ω
                stem = k[:i]
                same = [x for e in ("ending:verb", "ending:-μι", "ending:-οσ", "ending:-η", "ending:-α") for x in index.get(stem + (e,), []) if x != wid]
                if same:
                    p = min(same, key=lambda x: name(x) and not name(wid))
                    found = (p, "suffix added", segs[i][2], "rules")
                    if name(p) and not name(wid): found, from_name = None, from_name or found
        # with a name at hand, an old link to another entry of the same spelling is no better
        if not found and wid not in checked and parents.get(wid) in words and parents[wid] != wid and not (from_name and words[parents[wid]]["lemma"] == w["lemma"]):
            found = (parents[wid], "derived", None, "old database")
        if not found and from_name and wid not in checked:
            m = head(wid, from_name[0], from_name[1] == "suffix added")
            found = from_name if m is False else (m, "derived", None, "rules") if m is not None else None
        if found:
            p, hops = found[0], 0
            while p in up and p != wid and hops < 100: p, hops = up[p], hops + 1
            if p == wid: continue                    # would close a loop
            up[wid] = found[0]; out.append((wid, *found, int(disputed)))
    return out


def simple(w, strict=True):
    """Built on one visible root and nothing else in front: σχέσις, not μετοχή or χέρνιψ."""
    segs = w["readings"][0][1] if w["readings"] else []
    return bool(segs) and segs[0][1] == "root" and all(t not in ("prefix", "element", "root") for _, t, *_ in segs[1:]) and (not strict or all(m for _, _, m, _ in segs))


def stem_label(stem, word):
    """'οικησ' beside οἴκησις -> οἰκησ-. The word's own ending is left off and its breathing kept."""
    b = bare(word)
    end = next((e for e in ("ομαι", "οσ", "ον", "ησ", "ασ", "ω", "η", "α") if b.endswith(e)), "")
    if end and 0 < len(b) - len(end) < len(stem) and b.startswith(stem): stem = b[:-len(end)]
    marks = unicodedata.normalize("NFD", word)[:4]
    breath = next((c for c in marks if c in "\u0313\u0314"), "")
    if breath and stem[0] in "αειουηωρ":
        at = 2 if stem[:2] in ("αι", "ει", "οι", "αυ", "ευ", "ου", "υι") else 1
        stem = unicodedata.normalize("NFC", stem[:at] + breath + stem[at:])
    return stem + "-"


def layout(sp, lemmas, words, twins):
    """How each family is shown, by one rule for all. A root family is named after its main word.
    A sub-family is its stem, with a simple word beside it if it has one: never a compound.
    At most two levels, a section of its own from 3 entries up, verbs then nouns then adjectives."""
    entries, out = defaultdict(set), {}
    for wid, w in words.items():
        for f in w["families"]: entries[f].add(twins.get(wid, wid))
    order = {"verb": 0, "noun": 1, "adjective": 2}
    spelled, named = {unicodedata.normalize("NFC", l[1]) for l in lemmas.values()}, {}
    for fid, f in sp.families.items():
        top = f
        while top.get("parent"): top = sp.families[top["parent"]]
        want = unicodedata.normalize("NFC", f.get("main", fid) or fid)
        main = max((e for e in entries[fid] if unicodedata.normalize("NFC", lemmas[e][1]) == want), key=lambda e: lemmas[e][4], default=None)
        usual = max(entries[fid], key=lambda e: (not lemmas[e][1][:1].isupper(), lemmas[e][4], -e), default=None)
        if top is f and main is None:                # βασιλεύς is filed under βασιλευ-, but still names its family
            below = [e for x, y in sp.families.items() if y["root"] == f["root"] and y.get("parent") for e in entries[x]]
            main = max((e for e in below if unicodedata.normalize("NFC", lemmas[e][1]) == want), key=lambda e: lemmas[e][4], default=None)
            if main is None:                         # the dictionary word is not in the vocabulary (φαγεῖν), or is another word
                known = want in spelled
                main = usual if known else next((e for e in sorted(entries[fid]) if bare(lemmas[e][1]) == bare(want)), None)
                if not known: named[fid] = want
        elif top is not f and (main is None or main not in words or not simple(words[main], strict=False) or bare(want).endswith("τεον")):
            fit = [e for e in entries[fid] if e in words and simple(words[e]) and not lemmas[e][1][:1].isupper() and not bare(lemmas[e][1]).endswith("τεον")]
            main = max(fit, key=lambda e: (lemmas[e][4], -e), default=None) if f.get("main", "") is not None else None
        word = named.get(fid) or (lemmas[main][1] if main is not None else None)
        label = stem_label(f["stems"][0], word or fid)
        out[fid] = (word or (want if top is f else label), label, main, top["id"], int(top is f or len(entries[fid]) >= 3),
                    0 if top is f else 1 + order.get(lemmas[main if main is not None else usual][2] if usual is not None else "", 3))
    return out


def write(path, sp, lemmas, words, derived, review, info, twins, patterns):
    db = sqlite3.connect(path)
    db.executescript((HERE / "schema.sql").read_text())
    used, spell = {}, Counter()
    listed = {w for w in words} | {r[1] for r in review}
    listed |= {twins[w] for w in listed if w in twins}
    shown = layout(sp, lemmas, words, twins)
    def compound(w):
        segs = words[w]["readings"][0][1] if w in words and words[w]["readings"] else []
        return int(any(t == "element" for _, t, *_ in segs) or sum(t == "root" for _, t, *_ in segs) > 1)
    with db:
        db.executemany("INSERT INTO build_info VALUES (?,?)", sorted(info.items()))
        db.executemany("INSERT INTO word VALUES (?,?,?,?,?,?,?)", [(*lemmas[w], twins.get(w, w), compound(w)) for w in sorted(listed)])
        gloss = {"prefix": sp.prefix_gloss, "suffix": sp.suffix_gloss}
        element_gloss = {l: g for l, g in sp.elements.values()}
        stem_gloss = {v[0]: v[1] for v in sp.stems.values()}
        root_gloss = {}
        for f in sp.families.values(): root_gloss.setdefault(f["root"], f["gloss"]); used[f"root:{f['root']}"] = "root"
        for w in words.values():
            for rank, (_, segs) in enumerate(w["readings"]):
                for x, t, m, _ in segs:
                    if m:
                        used[m] = t
                        if rank == 0: spell[m, bare(x)] += 1
        def meaning(m, t):
            form = m.split(":", 1)[1]
            if t == "root": return root_gloss[form]
            if t == "element": return element_gloss.get(form) or (stem_gloss.get(form) or "").split(",")[0].strip() or None
            return gloss.get(t, {}).get(form)
        db.executemany("INSERT INTO morpheme VALUES (?,?,?,?)", [(m, t, m.split(":", 1)[1], meaning(m, t)) for m, t in sorted(used.items())])
        db.executemany("INSERT INTO allomorph VALUES (?,?,?)", [(m, s, n) for (m, s), n in sorted(spell.items())])
        for f in sp.families.values():               # parents are listed before children
            db.execute("INSERT INTO family VALUES (?,?,?,?,?,?,?,?,?,?,?)", (f["id"], shown[f["id"]][0], f["gloss"], f"root:{f['root']}", f.get("parent"), f.get("relation"), *shown[f["id"]][1:]))
            db.executemany("INSERT INTO family_stem VALUES (?,?,?)", [(f["id"], s, f["base"] if s.startswith(f.get("base", "?")) else s) for s in f["stems"]])
        links = json.load(open(RULES / "families.json")).get("links", [])
        for f in sp.families.values():
            db.executemany("INSERT INTO family_source VALUES (?,?,?)", [(f["id"], o, info_roots[o]) for o in f["old"]])
        db.executemany("INSERT INTO family_link VALUES (?,?,?)", links)
        aid = 0
        for wid, w in sorted(words.items()):
            for rank, (cost, segs) in enumerate(w["readings"]):
                aid += 1
                first = rank == 0
                db.execute("INSERT INTO analysis VALUES (?,?,?,?,?,?)", (aid, wid, int(first), w["source"] if first else "rules", w["conf"] if first else "low", cost))
                db.executemany("INSERT INTO segment VALUES (?,?,?,?)", [(aid, i, x, m) for i, (x, _, m, _) in enumerate(segs)])
            db.executemany("INSERT INTO word_family VALUES (?,?,?)", [(wid, f, w["origin"]) for f in sorted(w["families"])])
        db.executemany("INSERT INTO pattern VALUES (?,?,?,?,?,?)", [(p["id"], p["name"], p["explain"], p["status"], p["sampled"], p["right"]) for p in patterns["patterns"]])
        db.executemany("INSERT INTO pattern_link VALUES (?,?,?,?)", [(a, b, i, ev) for a, b, ids, ev in patterns["pairs"] if a in listed and b in listed for i in ids])
        db.executemany("INSERT INTO derivation VALUES (?,?,?,?,?,?)", derived)
        db.executemany("INSERT INTO review(kind, word_id, family_id, detail) VALUES (?,?,?,?)", sorted(review, key=lambda r: (r[0], r[2] or "", r[1])))
    db.execute("ANALYZE"); db.commit()
    check(db)
    db.execute("VACUUM"); db.close()


def check(db):
    """Refuse to publish a build that breaks its own rules."""
    one = lambda q: db.execute(q).fetchone()[0]
    problems = []
    if one("PRAGMA integrity_check") != "ok": problems.append("file is damaged")
    if db.execute("PRAGMA foreign_key_check").fetchall(): problems.append("broken references")
    for lemma, split in db.execute("SELECT w.lemma, (SELECT group_concat(text,'') FROM (SELECT text FROM segment s WHERE s.analysis_id=a.id ORDER BY position)) FROM analysis a JOIN word w ON w.id=a.word_id"):
        if bare(lemma) != bare(split): problems.append(f"{lemma} is not spelled by its parts ({split})")
    if one("SELECT count(*) FROM word w JOIN word e ON e.id = w.entry_id WHERE e.entry_id <> e.id"): problems.append("an entry points to another entry")
    if one("SELECT count(*) FROM word_family wf JOIN word w ON w.id = wf.word_id JOIN family f ON f.id = wf.family_id WHERE NOT EXISTS (SELECT 1 FROM family_page p WHERE p.family_id = f.top_id AND p.word_id = w.entry_id)"): problems.append("a family page leaves out a word")
    loops = one("WITH RECURSIVE r(s,p,n) AS (SELECT child_id,parent_id,1 FROM derivation UNION ALL SELECT r.s,d.parent_id,n+1 FROM r JOIN derivation d ON d.child_id=r.p WHERE n<60 AND r.p<>r.s) SELECT count(*) FROM r WHERE s=p")
    if loops: problems.append(f"{loops} derivation loops")
    lost = one("SELECT count(*) FROM analysis a WHERE a.chosen = 1 AND a.source = 'correction' AND NOT EXISTS (SELECT 1 FROM word_family f WHERE f.word_id = a.word_id)")
    odd = one("""SELECT count(*) FROM family f JOIN analysis a ON a.word_id = f.main_word_id AND a.chosen = 1 JOIN segment s ON s.analysis_id = a.id
        JOIN morpheme m ON m.id = s.morpheme_id WHERE f.id <> f.top_id AND m.type IN ('prefix','element')""")
    if odd: problems.append(f"{odd} sub-families are named after a compound")
    if lost: problems.append(f"{lost} confirmed words have no family")
    if problems: sys.exit("Build rejected:\n  " + "\n  ".join(problems[:20]))


info_roots = {}


def build(source, out, corrections_file=RULES / "corrections.json", verify=True):
    source, out = Path(source).resolve(), Path(out).resolve()
    if source == out or (out.exists() and source.samefile(out)): sys.exit("The output must not be the vocabulary database.")
    before = fingerprint(source) if verify else ""
    src = open_source(source)
    info_roots.update(src.execute("SELECT id, root FROM derivational_families").fetchall())
    # added.json: words the old database had in no family. The user's own decisions win over it.
    corrections = {int(k): {x: v[x] for x in ("family", "from") if x in v} for k, v in json.load(open(RULES / "added.json"))["words"].items()}
    corrections.update({int(k): v for k, v in json.load(open(corrections_file))["words"].items()})
    aka = {a: f["id"] for f in json.load(open(RULES / "families.json"))["families"] for a in f.get("aka", [])}
    for fix in corrections.values():
        for k in ("in", "not_in", "family"):
            if k in fix: fix[k] = [aka.get(x, x) for x in fix[k]]
    patterns = json.load(open(RULES / "patterns.json"))
    sp, lemmas, words, parents, review, twins = analyse(src, corrections, patterns)
    src.close()
    mark_prefixes(words, corrections)
    derived = derivations(words, parents, {**{int(w): x["from"] for w, x in json.load(open(RULES / "prefixes.json"))["words"].items() if "from" in x},
                                         **{w: c["from"] for w, c in corrections.items() if "from" in c}},
                          {int(w): x for w, x in json.load(open(RULES / "links.json"))["words"].items()}, layout(sp, lemmas, words, twins))
    derived = connect_halves(sp, words, corrections, derived)
    rules = hashlib.sha256(b"".join(p.read_bytes() for p in [HERE / "splitter.py", HERE / "build.py", HERE / "schema.sql", RULES / "families.json", RULES / "parts.json", RULES / "patterns.json", RULES / "checks.json", RULES / "placements.json", RULES / "links.json", RULES / "added.json", RULES / "halves.json", RULES / "prefixes.json", Path(corrections_file)])).hexdigest()
    tmp = out.with_suffix(".building")
    tmp.unlink(missing_ok=True)
    try:
        write(tmp, sp, lemmas, words, derived, review, {"source_sha256": before, "rules_sha256": rules, "scope": "pilot"}, twins, patterns)
        if verify and fingerprint(source) != before: sys.exit("The vocabulary database changed during the build. Nothing was published.")
        os.replace(tmp, out)
    finally:
        tmp.unlink(missing_ok=True)
    return words, review, derived


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    a.add_argument("--source", default=HERE.parent / "greek_vocab.db")
    a.add_argument("--out", default=HERE / "morphology.db")
    a.add_argument("--add", metavar="FILE", help="corrections saved from the review page, to add to rules/corrections.json")
    args = a.parse_args()
    rules_file = RULES / "corrections.json"
    if args.add:
        merged = json.load(open(rules_file))
        new = json.load(open(args.add))["words"]
        merged["words"].update(new)
        merged["words"] = dict(sorted(merged["words"].items(), key=lambda x: int(x[0])))
        with tempfile.NamedTemporaryFile("w", dir=RULES, suffix=".new", delete=False) as f:
            json.dump(merged, f, ensure_ascii=False, indent=1)
        try:
            words, review, derived = build(args.source, args.out, f.name)      # only keep them if the build passes
            os.replace(f.name, rules_file)
        finally:
            Path(f.name).unlink(missing_ok=True)
        print(f"{len(new)} corrections added")
    else:
        words, review, derived = build(args.source, args.out)
    import export_site, review_page, trial_page
    if Path(args.out).resolve() == (HERE / "morphology.db").resolve(): export_site.write(args.out)
    trial_page.write(args.source, args.out, HERE / "trial.html")
    review_page.write(args.out, HERE / "review.html")
    print(f"{args.out}: {len(words)} words, {len(derived)} derivations")
    print("  split confidence:", dict(Counter(w["conf"] or "none" for w in words.values())))
    print("  to review:", dict(Counter(r[0] for r in review)))
    print("  vocabulary database unchanged (fingerprint checked)")
