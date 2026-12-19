-- Word-structure database. Built from scratch by build.py; never edited by hand.
PRAGMA foreign_keys = ON;

CREATE TABLE build_info (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;

-- Words, carried over from the source database with the same ids.
CREATE TABLE word (
  id INTEGER PRIMARY KEY, lemma TEXT NOT NULL, pos TEXT NOT NULL,
  gloss TEXT, occurrences INTEGER NOT NULL,
  -- ῥᾳδίως is filed as an adverb "ῥᾴδιος": both rows are kept, entry_id points to the one to show.
  entry_id INTEGER NOT NULL REFERENCES word(id) DEFERRABLE INITIALLY DEFERRED,
  compound INTEGER NOT NULL CHECK (compound IN (0,1)), UNIQUE (lemma, pos));
CREATE INDEX word_entry ON word(entry_id);

-- Meaningful parts: prefixes, roots, first words of compounds, suffixes, endings.
-- id is readable and stable across rebuilds, e.g. 'prefix:σύν', 'root:φερ'.
CREATE TABLE morpheme (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('prefix','root','element','suffix','ending','link')),
  form TEXT NOT NULL, gloss TEXT) WITHOUT ROWID;

-- The spellings a part takes (σύν as συμ, συγ, συλ ...), letters without accents.
CREATE TABLE allomorph (
  morpheme_id TEXT NOT NULL REFERENCES morpheme(id),
  spelling TEXT NOT NULL, words INTEGER NOT NULL,
  PRIMARY KEY (morpheme_id, spelling)) WITHOUT ROWID;

-- Families form a tree: φορ- is a family of its own whose parent is φέρω.
CREATE TABLE family (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, gloss TEXT,
  root_id TEXT NOT NULL REFERENCES morpheme(id),
  parent_id TEXT REFERENCES family(id), relation TEXT,
  -- How it is shown. Two levels only: top_id is the root family; a family with
  -- fewer than 3 entries is not shown apart (shown = 0) and its words go under the root.
  label TEXT NOT NULL, main_word_id INTEGER REFERENCES word(id),
  top_id TEXT NOT NULL REFERENCES family(id) DEFERRABLE INITIALLY DEFERRED,
  shown INTEGER NOT NULL CHECK (shown IN (0,1)), sort INTEGER NOT NULL) WITHOUT ROWID;

-- The longer forms a family is recognised by, and the root inside each:
-- θετός has stem θετ (root θε), θέσις has θεσ, θεσμός has θεσμ.
CREATE TABLE family_stem (
  family_id TEXT NOT NULL REFERENCES family(id),
  stem TEXT NOT NULL, root_spelling TEXT NOT NULL,
  PRIMARY KEY (family_id, stem)) WITHOUT ROWID;

-- Families that are related or may be, but are not shown as one: ἐπίσταμαι and ἵστημι.
CREATE TABLE family_link (
  family_a TEXT NOT NULL REFERENCES family(id), family_b TEXT NOT NULL REFERENCES family(id),
  note TEXT NOT NULL, PRIMARY KEY (family_a, family_b)) WITHOUT ROWID;

-- Which families of the old database each family stands for.
CREATE TABLE family_source (
  family_id TEXT NOT NULL REFERENCES family(id),
  source_family_id INTEGER NOT NULL, source_root TEXT NOT NULL,
  PRIMARY KEY (family_id, source_family_id)) WITHOUT ROWID;

-- One or more readings of a word; exactly one has chosen = 1.
CREATE TABLE analysis (
  id INTEGER PRIMARY KEY, word_id INTEGER NOT NULL REFERENCES word(id),
  chosen INTEGER NOT NULL CHECK (chosen IN (0,1)),
  source TEXT NOT NULL CHECK (source IN ('rules','correction')),
  confidence TEXT NOT NULL CHECK (confidence IN ('high','partial','medium','low','confirmed')),
  cost REAL NOT NULL);
CREATE UNIQUE INDEX one_chosen ON analysis(word_id) WHERE chosen = 1;

-- The parts of a reading in order. Joining text gives back the word exactly.
CREATE TABLE segment (
  analysis_id INTEGER NOT NULL REFERENCES analysis(id), position INTEGER NOT NULL,
  text TEXT NOT NULL, morpheme_id TEXT REFERENCES morpheme(id),
  PRIMARY KEY (analysis_id, position)) WITHOUT ROWID;
CREATE INDEX segment_morpheme ON segment(morpheme_id);

-- The most specific family for each root in a word. A compound has several.
CREATE TABLE word_family (
  word_id INTEGER NOT NULL REFERENCES word(id), family_id TEXT NOT NULL REFERENCES family(id),
  source TEXT NOT NULL CHECK (source IN ('old database','pattern','same word','correction','placed')),
  PRIMARY KEY (word_id, family_id)) WITHOUT ROWID;
CREATE INDEX word_family_family ON word_family(family_id);

-- Which word was built from which.
CREATE TABLE derivation (
  child_id INTEGER NOT NULL REFERENCES word(id), parent_id INTEGER NOT NULL REFERENCES word(id),
  process TEXT NOT NULL, morpheme_id TEXT REFERENCES morpheme(id),
  source TEXT NOT NULL CHECK (source IN ('rules','old database','checked','correction')),
  disputed INTEGER NOT NULL DEFAULT 0,        -- scholars disagree about this link
  PRIMARY KEY (child_id, parent_id), CHECK (child_id <> parent_id)) WITHOUT ROWID;

-- Word-building patterns (-ος and -ία, -σις and -μα ...) and the pairs they link.
CREATE TABLE pattern (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, explanation TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('strong','weak')), sampled INTEGER NOT NULL, agreed INTEGER NOT NULL);
CREATE TABLE pattern_link (
  word_a INTEGER NOT NULL REFERENCES word(id), word_b INTEGER NOT NULL REFERENCES word(id),
  pattern_id INTEGER NOT NULL REFERENCES pattern(id), evidence TEXT NOT NULL,
  PRIMARY KEY (word_a, word_b, pattern_id)) WITHOUT ROWID;

-- Things a person should look at. Nothing here has been applied.
CREATE TABLE review (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, word_id INTEGER REFERENCES word(id),
  family_id TEXT REFERENCES family(id), detail TEXT NOT NULL);

-- Every word of a family including its sub-families: φέρω with φορ- inside it.
CREATE VIEW family_word AS
  WITH RECURSIVE up(word_id, family_id, via) AS (
    SELECT word_id, family_id, family_id FROM word_family
    UNION SELECT up.word_id, f.parent_id, up.via FROM up JOIN family f ON f.id = up.family_id WHERE f.parent_id IS NOT NULL)
  SELECT family_id, word_id, MAX(via = family_id) AS direct FROM up GROUP BY family_id, word_id;

-- One row per word: ἀντι·παρα·σκευ·άζ·ομαι
CREATE VIEW word_split AS
  SELECT w.id AS word_id, w.lemma, w.pos, a.confidence, a.source,
    (SELECT group_concat(text, '·') FROM (SELECT text FROM segment s WHERE s.analysis_id = a.id ORDER BY position)) AS split,
    (SELECT group_concat(coalesce(morpheme_id,'?'), ' ') FROM (SELECT morpheme_id FROM segment s WHERE s.analysis_id = a.id ORDER BY position)) AS parts
  FROM word w JOIN analysis a ON a.word_id = w.id AND a.chosen = 1;

-- What a family page shows, the same way for every family: root, section, words.
CREATE VIEW family_page AS
  SELECT f.top_id AS family_id, s.id AS section_id, s.label, s.sort, e.id AS word_id, e.lemma, e.pos, e.gloss, e.compound,
    (SELECT SUM(occurrences) FROM word x WHERE x.entry_id = e.id) AS occurrences
  FROM word_family wf JOIN word w ON w.id = wf.word_id JOIN word e ON e.id = w.entry_id
  JOIN family f ON f.id = wf.family_id JOIN family s ON s.id = CASE WHEN f.shown THEN f.id ELSE f.top_id END
  GROUP BY f.top_id, s.id, e.id;
