"""Word families and word parts for the API, read a row at a time from word_families.db.

The file is made by morphology/export_site.py. Without it the API uses the old family tables,
so removing the file (or setting WORD_FAMILIES=0) brings the old families back.
"""
import json, os, sqlite3, zlib
from contextlib import closing
from pathlib import Path

PATH = Path(os.environ.get("WORD_FAMILIES_DB") or Path(__file__).resolve().parent / "word_families.db")


def ready():
    """Editing works on the old tables, so a server in superuser mode keeps showing those."""
    return os.environ.get("WORD_FAMILIES") != "0" and os.environ.get("GLOSSALEARN_SUPERUSER", "0") != "1" and PATH.exists()


def connect():
    db = sqlite3.connect(f"file:{PATH}?mode=ro&immutable=1", uri=True)
    db.row_factory = sqlite3.Row
    return closing(db)


def unpack(blob):
    return json.loads(zlib.decompress(blob))


CARD = "id, root, label, gloss, member_count"


def card(row, **more):
    """A family without its members."""
    return {**{k: row[k] for k in ("id", "root", "label", "gloss", "member_count")}, "kind": None, "members": [], "members_omitted": True, **more}


def for_word(lemma):
    """(the family to show, every family as a card) for a lemma row."""
    with connect() as db:
        w = db.execute("SELECT entry_id, families FROM word WHERE id = ?", (lemma["id"],)).fetchone()
        ids = json.loads(w["families"]) if w else []
        if ids:
            main = unpack(db.execute("SELECT payload FROM family WHERE id = ?", (ids[0],)).fetchone()[0])
            # a second entry of the same word (the adverb row of an adjective) stands in for the first
            for m in main["members"]:
                if m["id"] == w["entry_id"]: m["id"] = lemma["id"]
            rows = {r["id"]: r for r in db.execute(f"SELECT {CARD} FROM family WHERE id IN ({','.join('?' * len(ids))})", ids)}
            return main, [card(rows[i]) for i in ids]
        # a preposition is not in a family: show the words it begins
        p = db.execute("SELECT * FROM prefix WHERE root = ?", (lemma["lemma"],)).fetchone()
        if not p: return None, []
        me = {k: lemma[k] for k in ("id", "lemma", "pos", "short_def", "total_occurrences")}
        members = [{**me, "relation": "root", "parent_lemma_id": None}, *unpack(p["members"])]
        return card(p, kind="preposition", members=members, member_count=len(members), members_omitted=False), [card(p, kind="preposition")]


def prefixes(lemma_id):
    with connect() as db:
        rows = db.execute("""SELECT p.id, p.root, p.label, p.gloss, p.member_count FROM word w JOIN prefix_word x ON x.word_id = w.entry_id
                             JOIN prefix p ON p.id = x.prefix_id WHERE w.id = ? ORDER BY p.root""", (lemma_id,)).fetchall()
    return [card(r, kind="preposition", relation=f"prefix {r['root']}") for r in rows]


def family(family_id):
    """One family with its members as JSON text, or None."""
    with connect() as db:
        r = db.execute("SELECT payload FROM family WHERE id = ?", (family_id,)).fetchone()
        if r: return zlib.decompress(r[0])
        p = db.execute("SELECT * FROM prefix WHERE id = ?", (family_id,)).fetchone()
        return json.dumps(card(p, kind="preposition", members=unpack(p["members"]), members_omitted=False), ensure_ascii=False).encode() if p else None


def linked(family_id, brief):
    """Related families as JSON text, or None if the family is unknown. brief: cards only (the full list can be 5 MB)."""
    with connect() as db:
        if not db.execute("SELECT 1 FROM family WHERE id = ? UNION ALL SELECT 1 FROM prefix WHERE id = ?", (family_id, family_id)).fetchone(): return None
        out = []
        for r in db.execute(f"""SELECT f.id, f.root, f.label, f.gloss, f.member_count, {'NULL' if brief else 'f.payload'} AS payload, l.link_type, l.note, l.shared
                                FROM link l JOIN family f ON f.id = l.other_id WHERE l.family_id = ? ORDER BY l.place""", (family_id,)):
            more = dict(link_type=r["link_type"], note=r["note"], shared_members=json.loads(r["shared"]))
            if brief: out.append(json.dumps(card(r, **more), ensure_ascii=False).encode())
            else: out.append(zlib.decompress(r["payload"])[:-1] + b"," + json.dumps(more, ensure_ascii=False).encode()[1:])
    return b'{"linked_families":[' + b",".join(out) + b"]}"
