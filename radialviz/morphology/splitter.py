"""Splits a Greek word into prefix, root, suffix and ending.

The whole word is read left to right and every reading gets a cost; the
cheapest wins. Family membership in the old database only nudges the cost. It
never decides where the root is, which is what keeps the circle (families inform
splits, splits inform families) harmless: each build starts from the same source
and the same rule files, never from an earlier build's output.
"""
import json, re, unicodedata
from pathlib import Path

RULES = Path(__file__).parent / "rules"
VOWELS = "αεηιουω"


def bare(s):
    """Lower case, no accents or breathings, final sigma folded. Same length as NFC input."""
    out = []
    for c in unicodedata.normalize("NFC", s):
        d = "".join(x for x in unicodedata.normalize("NFD", c) if not unicodedata.combining(x))
        out.append(d.lower().replace("ς", "σ") or c)
    return "".join(out)


class Seg(tuple):
    """(start, end, type, morpheme id)"""
    __slots__ = ()


class Splitter:
    def __init__(self, stems):
        """stems: bare stem -> (lemma, gloss), used to recognise first words of compounds."""
        parts = json.load(open(RULES / "parts.json"))
        fams = json.load(open(RULES / "families.json"))["families"]
        self.families = {f["id"]: f for f in fams}
        self.prefixes = [(s, p["form"], s in p["cons"], s in p["vow"])
                         for p in parts["prefixes"] for s in dict.fromkeys(p["cons"] + p["vow"])]
        self.prefix_gloss = {p["form"]: p["gloss"] for p in parts["prefixes"]}
        self.elements = {s: (lemma, gloss) for s, lemma, gloss in parts["elements"]}
        self.suffixes = [(s, x["form"], re.compile(x["next"]) if "next" in x else None)
                         for x in parts["suffixes"] for s in x["spell"]]
        self.suffix_gloss = {x["form"]: x["gloss"] for x in parts["suffixes"]}
        self.endings = {k: set(v) for k, v in parts["endings"].items()}
        self.any_ending = set().union(*self.endings.values())
        self.stems = stems
        self.back = {f["root"]: tuple(f["back"]) for f in fams if "back" in f}
        self.front = {f["root"] for f in fams if f.get("front")}      # συν·δοκέω, but never ξενο·δοκέω
        # (stem, spelling of the root inside it, root)
        self.roots = [(s, f["base"] if s.startswith(f.get("base", "?")) else s, f["root"]) for f in fams for s in f["stems"]]
        self.told = {(s, f["root"]) for f in fams if f.get("told") for s in f["stems"] if f["told"] == "all" or len(f["base"] if s.startswith(f.get("base", "?")) else s) < 3}
        self.by_start, self.strong_start, self.by_root = {}, {}, {}
        for r in self.roots: self.by_start.setdefault(r[0][:2], []).append(r)
        for f in fams: self.by_root.setdefault(f["root"], []).append(f)
        self.long_stems = tuple(sorted({s for f in fams if f.get("told") != "all" for s in f["stems"] if len(s) >= 3}))
        self.rough = {s for f in fams for s in f.get("rough", [])}
        self.strong_stems = sorted({(s, f["root"]) for f in fams if f.get("suggest") is not False and f.get("told") != "all" for s in f["stems"] if len(f["base"] if s.startswith(f.get("base", "?")) else s) >= 3})
        for r in self.strong_stems: self.strong_start.setdefault(r[0][:2], []).append(r)
        self.long_set, self.long_sizes = set(self.long_stems), sorted({len(s) for s in self.long_stems})
        # φέρω and φορ- are different roots of one family tree
        def top(f): return top(self.families[f["parent"]]) if f.get("parent") else f["id"]
        self.tree = {f["id"]: frozenset(g["root"] for g in fams if top(g) == top(f)) for f in fams}
        self.all_spellings = {b for _, b, _ in self.roots}
        self._block(fams, top)

    def _block(self, fams, top):
        """Look-alikes: μαχαιρ- is never μάχομαι. A 'not' word blocks every word built on its stem,
        unless that stem could also be the family's own (θέω run / τίθημι): then only the word itself."""
        stems, words = {}, {}
        for f in fams:
            stems.setdefault(top(f), set()).update(f["stems"]); words.setdefault(top(f), set()).update(map(bare, f.get("not", [])))
        self.whole, self.begins = {}, {}
        for f in fams:
            t = top(f)
            for w in words[t]:
                cut = re.sub(r"(ομαι|ευσ|οσ|ον|ησ|ασ|ισ|υσ|ω|η|α)$", "", w)
                own = len(cut) < 3 or len(w) == 3 or any(s.startswith(cut) for s in stems[t])
                if cut[-1:] in VOWELS: cut = w          # φυσιάω must not block φύσις
                if w.endswith("-"): own, cut = False, w[:-1]      # αξιο- blocks all that begins so
                (self.whole if own else self.begins).setdefault(f["root"], set()).add(w if own else cut)
        self.begins = {r: tuple(v) for r, v in self.begins.items()}

    def blocked(self, root, b, i):
        return b.startswith(self.begins.get(root, ()), i)

    def _has_root(self, text, proper=False):
        """Does a known root of 3+ letters stand anywhere in these letters?"""
        n = len(text)
        return any(text[i:i + k] in self.long_set for k in self.long_sizes if k < n + (not proper) for i in range(n - k + 1))

    def whole_blocked(self, b, segs):
        """ποιός is not ποιέω, with or without prefixes, but λογο·ποιός is."""
        i = next(i for i, s in enumerate(segs) if s[2] != "prefix")
        return segs[i][2] == "root" and b[segs[i][0]:] in self.whole.get(segs[i][3][5:], ())

    # -- pieces ------------------------------------------------------------
    @staticmethod
    def _assimilation_ok(form, s, nxt):
        if s == "συ": return nxt in "σζ"
        if s == "δυ": return nxt == "σ"
        if s == "αμ": return nxt in "βπφμ"
        if form not in ("σύν", "ἐν"): return True
        return {"ν": nxt not in "βπφμψγκχξλ", "μ": nxt in "βπφμψ", "γ": nxt in "γκχξ",
                "λ": nxt == "λ", "σ": nxt == "σ"}[s[-1]]

    def _tail(self, b, i, pos, depth=0):
        """Everything after the root: suffixes, then the ending."""
        key = i
        if key in self._tails: return self._tails[key]
        rest, best = b[i:], (5.0 if i and self._has_root(b[i:], proper=True) else 4.0, [Seg((i, len(b), "ending", None))] if i < len(b) else [])
        if rest in self.endings.get(pos, self.any_ending):
            best = (0.0, [Seg((i, len(b), "ending", f"ending:-{rest}"))] if rest else [])
        for s, form, nxt in self.suffixes:
            if rest.startswith(s) and len(rest) > len(s) and (not nxt or nxt.match(rest[len(s):])):
                c, segs = self._tail(b, i + len(s), pos)
                if c + 0.6 < best[0]: best = (c + 0.6, [Seg((i, i + len(s), "suffix", f"suffix:{form}"))] + segs)
        self._tails[key] = best
        return best

    def _element(self, text):
        """First word of a compound: (cost, lemma) or None."""
        if text in self.elements: return 2.0, self.elements[text][0]
        for cut in (text, text[:-1] if text[-1] in VOWELS else None):
            if cut and len(cut) >= 3 and cut in self.stems:
                return 3.6 - 0.12 * min(len(cut), 8), self.stems[cut][0]
        return None

    def _read(self, b, i, pos, hints, named, had_root):
        """k cheapest readings of b[i:], each (cost, segments)."""
        key = (i, had_root)
        if key in self._memo: return self._memo[key]
        n, out = len(b), []
        self._memo[key] = []
        for s, form, cons, vow in self.prefixes:
            j = i + len(s)
            if j >= n or not b.startswith(s, i): continue
            if not (vow if b[j] in VOWELS else cons) or not self._assimilation_ok(form, s, b[j]): continue
            # κατ- + ἵστημι is spelled καθ-, so κατ/ἐπ/ἀντ cannot stand before a rough breathing
            if s[-1] in "πτ" and any(b.startswith(r, j) for r in self.rough): continue
            c = 1.0
            if form == "ἀ-": c += 1.5 if pos == "verb" else 0.2 if s == "α" else 0
            if form == "ἀνά" and (s == "αν" and pos != "verb" or s == "αμ"): c += 1.0
            if form.strip("-") and bare(form).strip("-") in named: c -= 0.7
            # "not" is the outermost prefix: ἀ·κατά·ληπτος, never κατ·ά·ληπτος
            out += [(c + c2 + (2 if segs[0][3] == "prefix:ἀ-" else 0), [Seg((i, j, "prefix", f"prefix:{form}"))] + segs)
                    for c2, segs in self._read(b, j, pos, hints, named, had_root)]
        for stem, base, root in self.by_start.get(b[i:i + 2], []) + self.by_start.get(b[i:i + 1], []) if i + 1 < n else self.by_start.get(b[i:i + 1], []):
            if (stem, root) in self.told and root not in hints: continue      # ἵημι (ἑ-) is never guessed
            if not b.startswith(stem, i) or self.blocked(root, b, i): continue
            if had_root and root in self.front and base == "δοκ": continue
            j = i + len(base)
            c = (0.0 if root in hints else 1.5) + (1.2 if len(base) < 3 else 0.0) - 0.05 * len(stem)
            seg = Seg((i, j, "root", f"root:{root}"))
            ct, tail = self._tail(b, j, pos)
            if len(stem) > len(base) and any(x[3] is None for x in tail):
                # letters a stem is known to add (ἀγγελ·λ·ω) count as a part even when they are no listed suffix
                e = i + len(stem); c3, rest = self._tail(b, e, pos)
                if c3 + 0.6 < ct: ct, tail = c3 + 0.6, [Seg((j, e, "suffix", f"suffix:-{stem[len(base):]}-"))] + rest
            out.append((c + ct, [seg] + tail))
            # a second word after the root: σκευ·ο·φόρ·ος, σκευ·αγωγ·ός
            ext, e = [], i + len(stem)
            if e > j:                                # θεσ·μ·ο·θέτης: the stem is longer than the root
                form = next((f for s, f, _ in self.suffixes if s == b[j:e]), "-σις" if b[j:e] == "σι" else None)
                ext = [Seg((j, e, "suffix", f"suffix:{form}" if form else f"suffix:-{b[j:e]}-"))]
            for link in ("ο", "", "η", "α", "ι", "υ"):    # λυσι·μελής needs none, βουλ·η·φόρος has η
                if b.startswith(link, e) and e + len(link) < n - 1:
                    k = e + len(link)
                    lk = ext + ([Seg((e, k, "link", f"link:-{link}-"))] if link else [])
                    out += [(c + 1.5 + (0 if link == "ο" or not link and stem.endswith("σι") else 0.7 if link == "α" else 0.3 if link else 1) + c2, [seg] + lk + segs)
                            for c2, segs in self._read(b, k, pos, hints, named, True)]
        for j in range(i + 2, n):
            e = self._element(b[i:j])
            if had_root and j - i >= 3:              # last word of a compound, root not in the pilot
                cand = self.stems.get(b[i:j])
                if cand:
                    # νομο·θετέω: a second word that begins with a known root should be read as that root
                    known = 2.0 if self._has_root(b[i:j]) else 0
                    ct, tail = self._tail(b, j, pos)
                    out.append((2.6 + known + ct - 0.1 * min(j - i, 6), [Seg((i, j, "element", f"element:{cand[0]}"))] + tail))
            c, mid = (e[0], f"element:{e[1]}") if e else (6.5, None)
            if any(b.startswith(s, i) and not self.blocked(r, b, i) for s, r in self.strong_start.get(b[i:i + 2], [])): c += 2.5      # λογο·γράφος starts with a root, not an unknown word
            out += [(c + c2, [Seg((i, j, "element", mid))] + segs)
                    for c2, segs in self._read(b, j, pos, hints, named, had_root) if segs[0][2] != "element"]
        out.sort(key=lambda x: (round(x[0], 4), x[1]))
        keep, seen = [], set()
        for r in out:
            sig = tuple(r[1])
            if sig not in seen:
                seen.add(sig); keep.append(r)
            if len(keep) == 6: break
        self._memo[key] = keep
        return keep

    # -- public ------------------------------------------------------------
    def split(self, lemma, pos, hints=frozenset(), relation=""):
        """Readings, cheapest first: [(cost, [(text, type, morpheme id, start)])]."""
        lemma = unicodedata.normalize("NFC", lemma); b = bare(lemma)
        if len(b) != len(lemma): return []
        self._memo, self._tails = {}, {}
        named = set(re.findall(r"[α-ω]+", bare(relation)))
        out = []
        for cost, segs in self._read(b, 0, pos, hints, named, False):
            roots = {m[5:] for *_, t, m in segs if t == "root"}
            if not roots or self.whole_blocked(b, segs): continue
            first = next(i for i, x in enumerate(segs) if x[2] != "prefix")
            if any(x[3][5:] in self.front and b.startswith("δοκ", x[0]) for x in segs[first + 1:] if x[2] == "root"): continue
            only = self.back.get(segs[first][3] and segs[first][3][5:]) if segs[first][2] == "root" else None
            if only is not None and not b[:segs[first][0]].endswith(only or ("?",)): continue
            if hints and not roots & hints: cost += 8
            out.append((round(cost, 3), [(lemma[s:e], t, m, s) for s, e, t, m in segs]))
        return sorted(out, key=lambda x: x[0])

    def families_of(self, lemma, segs):
        """The most specific family for each root in a reading."""
        b, found = bare(lemma), []
        for text, t, m, start in segs:
            if t != "root": continue
            best = max(self.by_root[m[5:]],
                       key=lambda f: max((len(s) for s in f["stems"] if b.startswith(s, start)), default=0))
            if best["id"] not in found: found.append(best["id"])
        return found

    @staticmethod
    def notation(segs):
        """Segments -> 'παρα+[σκευ]άζω', the form used in the rule files."""
        out, seen = "", False
        for x, t, *_ in segs:
            if seen: out += x
            elif t == "root": out += f"[{x}]"; seen = True
            else: out += x + ("+" if t == "prefix" else "=")
        return out

    @staticmethod
    def agrees(segs, text):
        """Does a full reading make the cuts of a notation? It may cut a first word further: χειρ·ό·γραφος for χειρό=[γραφ]ος."""
        at, want, root = 0, [], None
        for piece, mark in re.findall(r"([^+=\[\]]+)([+=\]]?)", text.split("]")[0] + "]"):
            want.append((at, at + len(piece), mark)); at += len(piece)
        have = {(s, s + len(x)): t for x, t, _, s in segs}; cuts = {s for *_, s in segs}
        return all(have.get((a, b)) == "prefix" if m == "+" else have.get((a, b)) == "root" if m == "]" else a in cuts and b in cuts for a, b, m in want)

    def from_notation(self, lemma, pos, text):
        """'παρα+[σκευ]άζω' -> segments. a+ prefix, b= first word, [c] root."""
        m = re.fullmatch(r"((?:[^\[\]+=]+[+=])*)\[([^\[\]+=]+)\]([^\[\]+=]*)", unicodedata.normalize("NFC", text))
        lemma = unicodedata.normalize("NFC", lemma)
        if not m or re.sub(r"[+=\[\]]", "", text) and re.sub(r"[+=\[\]]", "", unicodedata.normalize("NFC", text)) != lemma:
            raise ValueError(f"{lemma}: '{text}' does not spell the word")
        segs, at = [], 0
        for piece, mark in re.findall(r"([^+=]+)([+=])", m[1]):
            if mark == "+":
                form = next((f for s, f, *_ in self.prefixes if s == bare(piece)), None)
                if not form: raise ValueError(f"{lemma}: unknown prefix '{piece}'")
                segs.append((piece, "prefix", f"prefix:{form}", at))
            else:
                e = self._element(bare(piece))
                segs.append((piece, "element", f"element:{e[1]}" if e else None, at))
            at += len(piece)
        # θε is the root of both τίθημι and θεός: the longest stem that fits decides
        fits = [(len(s) if bare(lemma).startswith(s, at) else 0, r) for s, base, r in self.roots if base == bare(m[2])]
        roots = [max(fits, key=lambda x: x[0])[1]] if fits else []
        if not roots: raise ValueError(f"{lemma}: '{m[2]}' is not a known root spelling")
        segs.append((m[2], "root", f"root:{roots[0]}", at))
        self._tails = {}
        segs += [(lemma[s:e], t, x, s) for s, e, t, x in self._tail(bare(lemma), at + len(m[2]), pos)[1]]
        return segs
