#!/usr/bin/env python3
"""Compare the built splits with the hand-made answer keys in rules/gold*.json."""
import json, sqlite3, sys
from splitter import RULES, Splitter, bare
from pathlib import Path


def parts(text):
    """Everything up to and including the root, as (piece, kind)."""
    import re
    if text == "X": return None
    return [(bare(p), k) for p, k in re.findall(r"([^+=\[\]]+)([+=])", text.split("[")[0])] + [(bare(text.split("[")[1].split("]")[0]), "root")]


def score(db_path, key="gold.json"):
    """A split is right when it makes the key's cuts; X is right when the word is not in that family."""
    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    gold = {k: v for k, v in json.load(open(RULES / key)).items() if k[0] != "_"}
    right, wrong = 0, []
    for group, words in gold.items():
        for wid, text in words.items():
            row = db.execute("SELECT a.id, w.lemma, a.confidence FROM word w LEFT JOIN analysis a ON a.word_id=w.id AND a.chosen=1 WHERE w.id=?", (wid,)).fetchone()
            segs, at = [], 0
            for t, kind in db.execute("SELECT s.text, coalesce(m.type,'element') FROM segment s LEFT JOIN morpheme m ON m.id=s.morpheme_id WHERE analysis_id=? ORDER BY position", (row[0],)) if row and row[0] else []:
                segs.append((t, kind, None, at)); at += len(t)
            home = {f for r in db.execute("SELECT f.id, f.top_id, t.name FROM word_family x JOIN family f ON f.id=x.family_id JOIN family t ON t.id=f.top_id WHERE x.word_id=?", (wid,)) for f in r}
            ok = (not segs or bool(home) and group not in home) if text == "X" else bool(segs) and Splitter.agrees(segs, text)
            if ok: right += 1
            else: wrong.append((row[1] if row else wid, text, "·".join(x[0] for x in segs) or "no split", row[2] if row else None))
    return right, wrong


if __name__ == "__main__":
    path = sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent / "morphology.db"
    for key in ("gold.json", "gold2.json"):
        right, wrong = score(path, key)
        print(f"{key}: {right} of {right + len(wrong)} match")
        for w in wrong: print("  ", *w, sep="  ")
