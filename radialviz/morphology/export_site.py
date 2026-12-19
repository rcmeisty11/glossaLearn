#!/usr/bin/env python3
"""Writes word_families.db, the file the live API reads word families from.

The server has little memory, so nothing is worked out there: every family is stored here
ready to send, and the API (word_families.py) reads only the rows it needs.

    python3 morphology/export_site.py        # build.py also runs this
"""
import json, os, sqlite3, zlib
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "word_families.db"

SCHEMA = """
CREATE TABLE family (id INTEGER PRIMARY KEY, root TEXT NOT NULL, label TEXT NOT NULL, gloss TEXT, member_count INTEGER NOT NULL,
  payload BLOB NOT NULL);                      -- compressed JSON, ready to send
CREATE TABLE word (id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL, families TEXT NOT NULL);   -- family ids, main one first
CREATE TABLE link (family_id INTEGER NOT NULL, other_id INTEGER NOT NULL, place INTEGER NOT NULL, link_type TEXT NOT NULL, note TEXT,
  shared TEXT NOT NULL, PRIMARY KEY (family_id, other_id)) WITHOUT ROWID;
CREATE TABLE prefix (id INTEGER PRIMARY KEY, root TEXT NOT NULL UNIQUE, label TEXT NOT NULL, gloss TEXT, member_count INTEGER NOT NULL,
  members BLOB NOT NULL);                      -- compressed JSON
CREATE TABLE prefix_word (word_id INTEGER NOT NULL, prefix_id INTEGER NOT NULL, PRIMARY KEY (word_id, prefix_id)) WITHOUT ROWID;
"""


def number(name):
    """A family keeps its number from one build to the next. Over a million: never an id of the old family tables."""
    return 1_000_000 + zlib.crc32(name.encode())


class Families:
    """Every family as the site shows it."""

    def __init__(self, path):
        db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        db.row_factory = sqlite3.Row
        q = lambda s: db.execute(s).fetchall()
        fam = {r["id"]: r for r in q("SELECT * FROM family")}
        tops = sorted(i for i, r in fam.items() if r["parent_id"] is None)
        self.num = {f: number(f) for f in tops}
        self.entry = {r["id"]: r["entry_id"] for r in q("SELECT id, entry_id FROM word")}
        self.twins = defaultdict(list)
        for w, e in self.entry.items(): self.twins[e].append(w)
        root_family = {r["root_id"]: r["top_id"] for r in fam.values()}
        for r in fam.values():
            if r["parent_id"] is None: root_family[r["root_id"]] = r["id"]
        morph = {r["id"]: r for r in q("SELECT * FROM morpheme")}

        # parts of each word: [text, kind, what it is, its meaning, root family number]
        self.parts, self.carries, self.root_order = defaultdict(list), defaultdict(list), defaultdict(list)
        for r in q("""SELECT a.word_id, s.text, s.morpheme_id FROM analysis a JOIN segment s ON s.analysis_id = a.id
                      WHERE a.chosen = 1 ORDER BY a.word_id, s.position"""):
            m = morph.get(r["morpheme_id"])
            kind, top = m["type"] if m else "element", root_family.get(r["morpheme_id"])
            self.parts[r["word_id"]].append([r["text"], kind, top or (m["form"] if m else ""), (m["gloss"] if m else "") or "", self.num.get(top)])
            if kind == "prefix" and self.entry[r["word_id"]] == r["word_id"]: self.carries[r["morpheme_id"]].append(r["word_id"])
            if top: self.root_order[r["word_id"]].append(top)

        parent = {}
        for r in q("SELECT child_id, parent_id FROM derivation"):
            c, p = self.entry[r["child_id"]], self.entry[r["parent_id"]]
            up, seen = p, {c}
            while up and up not in seen: seen.add(up); up = parent.get(up)
            if up is None: parent.setdefault(c, p)        # joining double entries must not close a loop

        self.families, self.of_word = {}, defaultdict(list)
        heads = {}
        for f in tops:
            named = fam[f]["main_word_id"]
            heads[f] = self.entry.get(named) if named else None
            self.families[f] = dict(id=self.num[f], root=f, label=fam[f]["name"], kind=None, gloss=fam[f]["gloss"], members=[], sections={})
        for r in q("SELECT * FROM family_page ORDER BY family_id, occurrences DESC, word_id"):
            f, w, s = self.families[r["family_id"]], r["word_id"], fam[r["section_id"]]
            own = [x for x in self.parts[w] if x[1] == "prefix"]
            if s["parent_id"] is not None:
                name = s["name"] if not s["name"].endswith("-") else ""
                f["sections"].setdefault(s["id"], dict(label=s["label"], word=name, gloss=s["gloss"] or "", sort=s["sort"]))
            f["members"].append(dict(
                id=w, lemma=r["lemma"], pos=r["pos"], short_def=r["gloss"], total_occurrences=r["occurrences"],
                relation="root" if w == heads[f["root"]] else "compound" if r["compound"] else f"prefix {own[0][2]}" if own else "derived",
                parent_lemma_id=parent.get(w), compound=r["compound"], parts=self.parts[w],
                section=s["id"] if s["parent_id"] is not None else None))
            self.of_word[w].append(r["family_id"])
        for f in self.families.values(): f["member_count"], f["members_omitted"] = len(f["members"]), False

        # Where a compound belongs first: the root of its last part (χορο·διδάσκαλος: διδάσκω).
        for w, fs in self.of_word.items():
            order = self.root_order[w]
            at = lambda f: len(order) - 1 - order[::-1].index(f) if f in order else -1
            fs.sort(key=lambda f: (heads[f] != w, -at(f), f))

        self.notes = defaultdict(dict)
        for r in q("SELECT * FROM family_link"):
            a, b = fam[r["family_a"]]["top_id"], fam[r["family_b"]]["top_id"]
            self.notes[a][b] = self.notes[b][a] = r["note"]
        members = {m["id"]: m for f in self.families.values() for m in f["members"]}
        self.prefixes = {}
        for p, words in sorted(self.carries.items()):
            form = morph[p]["form"]
            self.prefixes[p] = dict(id=number(p), root=form, label=f"{form.rstrip('-')}-", kind="preposition", gloss=morph[p]["gloss"],
                                    member_count=len(words), members=[], members_omitted=True)
        self.member = members
        db.close()

    def prefix_members(self, p):
        """All words that carry a prefix; shown when the prefix itself is looked up (ἐπί)."""
        ms = sorted((self.member[w] for w in self.carries[p] if w in self.member), key=lambda m: -m["total_occurrences"])
        return [{**{k: v for k, v in m.items() if k not in ("parts", "section")}, "relation": "derived", "parent_lemma_id": None} for m in ms]

    def linked(self, f):
        """[(other family, link type, note, shared words)]"""
        shared = defaultdict(list)
        for m in self.families[f]["members"]:
            for o in self.of_word[m["id"]]:
                if o != f: shared[o].append(m["id"])
        out = [(o, "related", n, shared.pop(o, [])) for o, n in self.notes[f].items()]
        return out + [(o, "shared word", None, ws) for o, ws in shared.items()]


def write(source=HERE / "morphology.db", out=OUT):
    fams, out = Families(source), Path(out)
    numbers = [*fams.num.values(), *(d["id"] for d in fams.prefixes.values())]
    if len(set(numbers)) != len(numbers): raise SystemExit("Two families got the same number.")
    text = lambda x: json.dumps(x, ensure_ascii=False, separators=(",", ":"))
    pack = lambda x: zlib.compress(text(x).encode(), 9)
    tmp = out.with_suffix(".building")
    tmp.unlink(missing_ok=True)
    db = sqlite3.connect(tmp)
    try:
        db.executescript(SCHEMA)
        for k, f in fams.families.items():
            db.execute("INSERT INTO family VALUES (?,?,?,?,?,?)", (f["id"], f["root"], f["label"], f["gloss"], f["member_count"], pack(f)))
            db.executemany("INSERT INTO link VALUES (?,?,?,?,?,?)", [(f["id"], fams.num[o], i, t, n, text(ws)) for i, (o, t, n, ws) in enumerate(fams.linked(k))])
        db.executemany("INSERT INTO word VALUES (?,?,?)", [(w, e, text([fams.num[f] for f in fams.of_word.get(e, [])])) for w, e in sorted(fams.entry.items())])
        for p, d in fams.prefixes.items():
            db.execute("INSERT INTO prefix VALUES (?,?,?,?,?,?)", (d["id"], d["root"], d["label"], d["gloss"], d["member_count"], pack(fams.prefix_members(p))))
            db.executemany("INSERT OR IGNORE INTO prefix_word VALUES (?,?)", [(w, d["id"]) for w in fams.carries[p]])
        db.commit(); db.execute("VACUUM"); db.close()
        os.replace(tmp, out)
    finally:
        tmp.unlink(missing_ok=True)
    return len(fams.families)


if __name__ == "__main__":
    print(f"{write()} families written to {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")
