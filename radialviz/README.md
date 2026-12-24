# Glossalearn

A Greek vocabulary explorer for studying Ancient Greek texts. Browse vocabulary by author and work, explore morphological forms, and see how words are built: each word split into its parts, inside a tree of the family it belongs to.

**Author:** Randall Craig Meister (randallcraigmeister@gmail.com)

This project was developed with the assistance of [Claude Code](https://claude.ai/claude-code) by Anthropic.

## Quick Start

```bash
# Install dependencies
pip3 install -r requirements.txt
(cd vocab-viz && npm install)

# Start the API server (the development frontend looks for it on port 8080)
SKIP_SPEECH=1 python3 serve_api.py --port 8080

# Start the frontend (in a separate terminal)
cd vocab-viz && npm run dev
```

The app will be available at `http://localhost:5173` with the API on `http://localhost:8080`. It needs `greek_vocab.db` beside `serve_api.py`, and `word_families.db` for the word families (see [Word Families](#word-families)). Git holds neither file.

To try things out with no risk of changing the database, use the read-only test server instead:

```bash
python3 morphology/site_api.py --port 8080
```

### Superuser Mode

To enable family editing features (add/remove words, merge/rename families, link families):

```bash
GLOSSALEARN_SUPERUSER=1 python3 serve_api.py --port 8080
```

These tools edit the **original** family tables in `greek_vocab.db`, so a server in superuser mode shows those families and not the new ones. Edits made here do not reach `word_families.db`; to correct the new families, change the rule files described under [Word Families](#word-families).

## Architecture

- **Backend**: Flask REST API (`serve_api.py`) serving data from SQLite
- **Frontend**: React single-page app (`vocab-viz/src/App.jsx`) with a word-family tree (`vocab-viz/src/WordTree.jsx`); D3.js handles pan and zoom
- **Vocabulary database**: `greek_vocab.db` (~2.2 GB) containing the full Greek corpus with morphology, lemmatization, and occurrence data
- **Word-structure database**: `morphology/morphology.db` (~21 MB), built from rules; it holds the parts of each word, the families, and which word comes from which
- **Word families file**: `word_families.db` (~5 MB), exported from the word-structure database; the API reads one family at a time from it, so it needs little memory
- **Production**: Frontend on Cloudflare Pages, API on AWS Lightsail at `https://apiaws.glossalearn.com`. A merge to `main` updates both; `word_families.db` is uploaded separately. See [deploy/README.md](deploy/README.md)
- **Database Access for researchers**: The entire vocabulary database, with the tables under [Database Schema](#database-schema), is available for download for other researchers to use. Please write (randallcraigmeister@gmail.com) for access to the download link to the database.

## Word Families

The site shows word families from a word-structure database that is built from rules. The build only reads `greek_vocab.db` and never changes it.

### What it holds

- **Parts:** each word is split into prefix, root, suffix and ending (σύν + φορ + ά). Each part has a meaning and its different spellings (σύν as συμ-, συγ-, συλ-).
- **Families:** one root family per root, named after its main word. A stem with its own words is a sub-family inside it, as φορ- is inside φέρω. A compound belongs to the family of each of its roots, and never names a family.
- **Sources:** which word each word was built from. Links that scholars question are marked `disputed`.
- **Prepositions** are not families. Looking one up shows the words that begin with it.

`morphology/schema.sql` describes every table.

### How a build decides

1. The rules read each word from left to right and choose the most likely split. The original families only nudge that choice.
2. Checked exceptions come from the files in `morphology/rules/`. Decisions made by hand, in `corrections.json`, win over everything else.
3. Checks run before the result is published: the parts must spell the word, no word may derive from itself in a circle, and `greek_vocab.db` must be unchanged.

The same rule files always give the same database, so it can be rebuilt at any time.

| Rule file | Contents |
|-----------|----------|
| `families.json` | The families, their stems, and how they nest |
| `parts.json` | Prefixes, suffixes, endings, and first words of compounds |
| `patterns.json` | Word-building patterns, such as -έω verbs beside -ία nouns |
| `corrections.json` | Decisions made by hand; applied last |
| `added.json` | Words that had no family and were added after checking |
| `links.json` | Checked replacements for source words in the original tables |
| `placements.json`, `checks.json`, `opinions.json` | Words placed or checked with the help of Claude |
| `suggested.json` | Suggestions already reviewed, kept as a record; the build does not use them |
| `gold.json`, `gold2.json` | Splits made by hand, used to test the rules |

### Changing a family

```bash
cd morphology
python3 build.py        # rebuilds morphology.db and word_families.db
python3 evaluate.py     # compares the splits with the hand-made answers
```

The build needs only Python's standard library and takes about 15 seconds. To put the result on the live site, upload `word_families.db` as described in [deploy/README.md](deploy/README.md#word-families-file). No merge or restart is needed.

### Going back to the original families

Without `word_families.db`, or with `WORD_FAMILIES=0` set, the API uses the original family tables in `greek_vocab.db`.

## Search

The search box at the top searches in the browser, so it does not need the server. Type Greek letters (accents optional) to find Greek words, including inflected forms (λόγου finds λόγος, ἤνεγκε finds φέρω), or English to find words by meaning. While you type English, the list shows:

- **English meanings:** dictionary words that start with what you typed (*bri* gives *bring, bright, bridge…*). Click one to use it.
- **Greek words** whose main meanings contain what you typed, with the matching part highlighted. Common words come first, and a meaning near the top of a word's entry counts more than one further down.

The search uses two files in `vocab-viz/public/`, which the site downloads the first time they are needed:

- `search_index.json` (about 5 MB, 1.7 MB compressed): every word with its main meanings, and the English words that point to them. Downloaded when someone first clicks the search box.
- `search_forms.json` (about 6 MB, 1 MB compressed): about 208,000 inflected forms and the words they belong to. Downloaded only when someone types Greek. A form that belongs to several words (ἦν: εἰμί, ὅς…) lists the most used first.

They are built from two sources and nothing else:

- the **LSJ dictionary** (Perseus): for each word, the first translation of each numbered meaning (I, II, III…) in its main entry;
- **`greek_vocab.db`**: the list of words, their part of speech, how often each is used, and their inflected forms. It is only read, never changed.

To rebuild it (for example after adding works):

```bash
python3 build_search_index.py --download   # first time: fetches the LSJ files (~280 MB) into lsj/, which git ignores
python3 build_search_index.py              # afterwards; takes a few seconds
```

Commit the two new files; the site picks them up on the next deploy. The search code is `vocab-viz/src/wordSearch.js`. If the file cannot be loaded, the box falls back to the server's `/api/search`.

**Known gaps:** about 11,500 of the 41,500 words (mostly rare words and names) have no LSJ entry that matches, so they can be found only by typing Greek. Some common particles (οὐ, μή, ὅτι) have no plain translation in LSJ and come out thin or empty. Inflected forms are found only if they occur in the texts in the database.

## Database Schema

These are the tables of `greek_vocab.db`.

### Core Tables

#### `works`
Texts in the corpus (Perseus and First1KGreek).

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | INTEGER | PRIMARY KEY AUTOINCREMENT | Auto-increment ID |
| filename | TEXT | NOT NULL UNIQUE | Source filename |
| cts_urn | TEXT | | CTS URN identifier |
| author_code | TEXT | | TLG/Perseus author code |
| work_code | TEXT | | TLG/Perseus work code |
| author | TEXT | | Author name |
| title | TEXT | | Work title |
| corpus | TEXT | DEFAULT 'perseus' | Source corpus ("perseus" or "first1k") |

#### `lemmas`
Greek vocabulary base forms (headwords).

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | INTEGER | PRIMARY KEY AUTOINCREMENT | Auto-increment ID |
| lemma | TEXT | NOT NULL, UNIQUE(lemma, pos) | Greek headword |
| pos | TEXT | | Part of speech (noun, verb, adjective, adverb, etc.) |
| short_def | TEXT | | Short English definition |
| lsj_def | TEXT | | LSJ lexicon definition |
| middle_liddell | TEXT | | Middle Liddell definition |
| total_occurrences | INTEGER | DEFAULT 0 | Total token count across entire corpus |
| frequency_rank | INTEGER | | Rank by frequency (1 = most common) |

#### `forms`
Morphological variants (inflected forms) of each lemma.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | INTEGER | PRIMARY KEY AUTOINCREMENT | Auto-increment ID |
| lemma_id | INTEGER | NOT NULL, FK -> lemmas(id) | Parent lemma |
| form | TEXT | NOT NULL | The inflected Greek form |
| morph_tag | TEXT | | Full morphology tag string |
| pos | TEXT | | Part of speech |
| person | TEXT | | 1st, 2nd, 3rd |
| number | TEXT | | singular, dual, plural |
| tense | TEXT | | present, aorist, future, etc. |
| mood | TEXT | | indicative, subjunctive, optative, etc. |
| voice | TEXT | | active, middle, passive |
| gender | TEXT | | masculine, feminine, neuter |
| gram_case | TEXT | | nominative, genitive, dative, accusative, vocative |
| degree | TEXT | | comparative, superlative |

Unique constraint on `(lemma_id, form, morph_tag)`.

#### `occurrences`
Individual token instances in texts. This is the largest table (~18M rows).

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | INTEGER | PRIMARY KEY AUTOINCREMENT | Auto-increment ID |
| lemma_id | INTEGER | NOT NULL, FK -> lemmas(id) | Parent lemma |
| form_id | INTEGER | FK -> forms(id) | The specific inflected form |
| work_id | INTEGER | NOT NULL, FK -> works(id) | The work this token appears in |
| passage | TEXT | | CTS passage reference |
| sentence_n | INTEGER | | Sentence number within work |
| token_n | INTEGER | | Token position within sentence |

#### `sentences`
Reconstructed sentence text for each work, linked to lemmas for contextual lookup.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | INTEGER | PRIMARY KEY AUTOINCREMENT | Auto-increment ID |
| work_id | INTEGER | NOT NULL, FK -> works(id) | The work this sentence appears in |
| passage | TEXT | | CTS passage reference |
| sentence_pos | INTEGER | | Position of sentence within the passage |
| sentence_text | TEXT | NOT NULL | Full reconstructed Greek sentence text |

#### `sentence_lemmas`
Join table linking sentences to the lemmas they contain, enabling "find sentences containing this word" queries.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| sentence_id | INTEGER | NOT NULL, FK -> sentences(id) | The sentence |
| lemma_id | INTEGER | NOT NULL, FK -> lemmas(id) | A lemma appearing in that sentence |

Primary key on `(sentence_id, lemma_id)`.

#### `definitions`
Lexicon entries from various sources.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | INTEGER | PRIMARY KEY AUTOINCREMENT | Auto-increment ID |
| lemma_id | INTEGER | NOT NULL, FK -> lemmas(id) | Parent lemma |
| source | TEXT | NOT NULL | Lexicon source (e.g. "lsj", "middle_liddell") |
| entry_key | TEXT | | Lookup key in source lexicon |
| definition | TEXT | NOT NULL | Full definition text |
| short_def | TEXT | | Abbreviated definition |

### Original Family Tables

The site used these before the word-structure database. They are kept unchanged as a fallback, for superuser editing, and as one of the sources of the new build.

#### `derivational_families`
Word family groupings by shared root.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | INTEGER | PRIMARY KEY AUTOINCREMENT | Auto-increment ID |
| root | TEXT | NOT NULL | Root stem (e.g. "βαλ-") |
| label | TEXT | | Human-readable label |

#### `lemma_families`
Links lemmas to their derivational family with hierarchical relationships. The `parent_lemma_id` column enables multi-level derivation chains (e.g. βάλλω -> διαβάλλω -> διάβολος).

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| lemma_id | INTEGER | NOT NULL, FK -> lemmas(id) | The member lemma |
| family_id | INTEGER | NOT NULL, FK -> derivational_families(id) | The family it belongs to |
| relation | TEXT | | Relationship type (root, derived, compound, etc.) |
| parent_lemma_id | INTEGER | FK -> lemmas(id) | Parent in the derivation chain (null = derives directly from root) |

Primary key on `(lemma_id, family_id)`.

#### `family_links`
Explicit links between related derivational families, enabling cross-family visualization.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | INTEGER | PRIMARY KEY AUTOINCREMENT | Auto-increment ID |
| family_id_a | INTEGER | NOT NULL, FK -> derivational_families(id) | First family |
| family_id_b | INTEGER | NOT NULL, FK -> derivational_families(id) | Second family |
| link_type | TEXT | | Type of link (e.g. "related", "compound", "split") |
| note | TEXT | | Optional note describing the relationship |

Unique constraint on `(family_id_a, family_id_b)`.

### Aggregate & Utility Tables

#### `work_lemma_counts`
Pre-computed frequency of each lemma in each work. Used for fast vocabulary queries without scanning the full occurrences table.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| work_id | INTEGER | NOT NULL, FK -> works(id) | The work |
| lemma_id | INTEGER | NOT NULL, FK -> lemmas(id) | The lemma |
| count | INTEGER | DEFAULT 1 | Number of occurrences in this work |

Primary key on `(work_id, lemma_id)`.

#### `family_edit_log`
Audit trail for superuser family edits.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | INTEGER | PRIMARY KEY AUTOINCREMENT | Auto-increment ID |
| timestamp | TEXT | | ISO timestamp |
| action | TEXT | | Action performed |
| family_id | INTEGER | | Family affected |
| lemma_id | INTEGER | | Lemma affected |
| detail | TEXT | | JSON detail of the change |
| user | TEXT | | User identifier |

#### `lemmas_fts`
FTS5 virtual table for full-text search across `lemma`, `short_def`, and `lsj_def` columns from the lemmas table.

### Indexes

| Index | Table(Column) |
|-------|---------------|
| idx_lemmas_lemma | lemmas(lemma) |
| idx_lemmas_pos | lemmas(pos) |
| idx_forms_lemma | forms(lemma_id) |
| idx_forms_form | forms(form) |
| idx_occ_lemma | occurrences(lemma_id) |
| idx_occ_work | occurrences(work_id) |
| idx_occ_passage | occurrences(passage) |
| idx_wlc_work | work_lemma_counts(work_id) |
| idx_wlc_lemma | work_lemma_counts(lemma_id) |
| idx_sentence_lemmas_lemma | sentence_lemmas(lemma_id) |
| idx_sentences_work | sentences(work_id) |

### Entity Relationships

```
works --< work_lemma_counts >-- lemmas
works --< occurrences >-- lemmas
                    \---- forms --> lemmas
works --< sentences --< sentence_lemmas >-- lemmas
lemmas --< lemma_families >-- derivational_families
derivational_families --< family_links >-- derivational_families
lemmas --< definitions
lemma_families.parent_lemma_id --> lemmas (hierarchical derivation chain)
```

## API Endpoints

### Read Endpoints

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/status` | Health check and database stats; `word_families` says whether the new families are in use |
| GET | `/api/works` | List works (filter by `author`, `corpus`) |
| GET | `/api/authors` | List authors with work and token counts |
| GET | `/api/vocab` | Vocabulary list (filter by `work_id`, `author`, `author_code`, `min_freq`, `max_rank`, `pos`; sort by `frequency`, `alpha`, `rank`) |
| GET | `/api/lemma/<id>` | Full lemma details: forms, definitions, family, top works, passages. Optional `?work_id=` to filter forms by work |
| GET | `/api/lemma/by-name/<text>` | Lookup lemma by Greek text (optional `?pos=` filter) |
| GET | `/api/search?q=` | Multi-strategy search: exact match, prefix, FTS, substring. The site uses it only if the search index cannot be loaded |
| GET | `/api/compare` | Compare vocabulary between two works/authors |
| GET | `/api/pos-stats` | Part-of-speech breakdown (optional `author` or `work_id` filter) |
| GET | `/api/lemma/<id>/prefixes` | Prefixes the word carries |
| GET | `/api/lemma/<id>/sentences` | Sentences that contain the word |
| GET | `/api/family/<id>` | Get family with all members, their parts and source words |
| GET | `/api/family/<id>/linked` | Related families. Add `?brief=1` to leave out their members, which the site loads only when a family is opened |
| GET | `/api/family/search?q=` | Search the original families by root, label, or member word |

### Superuser Write Endpoints

Require `GLOSSALEARN_SUPERUSER=1` environment variable.

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/api/family/create` | Create a new derivational family |
| POST | `/api/family/<id>/add-member` | Add a word to a family (with relation and optional parent_lemma_id) |
| DELETE | `/api/family/<id>/member/<lemma_id>` | Remove a word from a family |
| PATCH | `/api/family/<id>/member/<lemma_id>` | Update member relation or parent |
| POST | `/api/family/<id>/merge/<other_id>` | Merge two families |
| PATCH | `/api/family/<id>` | Rename family root and/or label |
| POST | `/api/family/<id>/link/<other_id>` | Link two related families |
| DELETE | `/api/family/<id>/link/<other_id>` | Remove a family link |
| POST | `/api/family/<id>/split/<lemma_id>` | Split a subtree into a new linked family |

### Admin Sync Endpoint

Requires `GLOSSALEARN_ADMIN_TOKEN` environment variable.

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/api/admin/sync` | Replay edit operations from a local machine to production |

## Frontend Components

| Component | Description |
|-----------|-------------|
| `App` | Main orchestrator -- state management, layout, data fetching |
| `WorkSelector` | Author and work selection with expandable author rows |
| `WordList` | Searchable, sortable vocabulary list with POS filter chips |
| `WordTree` | The family tree: root on the left, words grouped by prefix, stem and ending. Compounds are grouped by ending (-λογία, -λογέω…), the rest in alphabetical order. Clicking a compound shows it with its relatives built with the same other word (θεολόγος for θεολογία) faded but clickable, the rest folded behind "+ N more" rows, and a card for the other word (θεός). Related families open beside it; pan and zoom to move around (`WordTree.jsx`) |
| `FormsPanel` | Detail panel showing the parts of the word and the steps it was built in, with its forms, top works, and definitions |
| `CollapsiblePanel` | Hoverable/pinnable side panels |
| `AddWordModal` | Search and add words to a family with relation and parent selection |
| `NodeActionPopover` | Right-click context menu for editing family tree nodes |
| `MergeFamilyModal` | Search and merge families with similar roots |
| `RenameFamilyModal` | Edit family root stem and label |

`morphology.js` and `wordParts.jsx` group the words of a family and label their parts.

## Embeddable Widget (Scaife Viewer Integration)

GlossaLearn includes a lightweight embeddable widget designed for integration into external reading environments such as the [Scaife Viewer](https://scaife.perseus.org/). The widget displays the family of a given Greek word. It keeps its own tree and sunburst views, which are separate from the tree on the main site.

### Widget Files

| File | Purpose |
|------|---------|
| `vocab-viz/widget.html` | Separate HTML entry point for the widget |
| `vocab-viz/src/widget-main.jsx` | Minimal React bootstrap for the widget |
| `vocab-viz/src/EmbedSunburst.jsx` | Widget component: data fetching, tree + sunburst rendering, postMessage communication |
| `vocab-viz/src/embed-theme.js` | Light theme matching Scaife Viewer's color palette |

The widget is built as a second Vite entry point alongside the main app. It produces a separate, small bundle (~7 KB gzipped) and shares no runtime code with the main GlossaLearn application. Changes to the main app do not affect the widget, and vice versa.

### Usage

Embed the widget as an iframe, passing a Greek lemma as a query parameter:

```html
<iframe src="https://glossalearn.com/widget.html?lemma=λόγος"
        style="width: 100%; height: 400px; border: none;"
        sandbox="allow-scripts allow-same-origin"></iframe>
```

The default view mode is tree. To start in sunburst mode, add `&mode=sunburst` to the URL.

### postMessage API

The widget communicates with the parent page via `postMessage`, allowing dynamic word changes without reloading the iframe.

**Parent to widget** — change the displayed word:

```js
iframe.contentWindow.postMessage(
  { type: 'glossalearn:setLemma', lemma: 'φύσις' },
  'https://glossalearn.com'
);
```

**Widget to parent** — events emitted by the widget:

| Message Type | Payload | Description |
|-------------|---------|-------------|
| `glossalearn:ready` | `{}` | Widget has loaded and is ready to receive messages |
| `glossalearn:selectWord` | `{ lemma, id, pos }` | User clicked a word node in the visualization |
| `glossalearn:error` | `{ message }` | Word not found or API unreachable |

### Features

- **Tree and sunburst views** with a toggle in the top-right corner
- **Linked families** — in tree mode, nodes that belong to multiple families show a ⟷ badge; clicking it expands the linked family
- **Pan and zoom** — mouse drag to pan, scroll to zoom
- **Light theme** — white background with terracotta accent (#b45141) and Noto Serif font, designed to blend with the Scaife Viewer interface
- Pulls data from the same production API (`apiaws.glossalearn.com`) — no separate backend required

### Local Development

```bash
cd vocab-viz && npm run dev
# Open http://localhost:5173/widget.html?lemma=λόγος
```

### Build

The widget is included in the standard build. Running `npm run build` produces both `dist/index.html` (main app) and `dist/widget.html` (widget) with separate JS bundles.

## Build & Data Scripts

| Script | Description |
|--------|-------------|
| `build_database.py` | Constructs the database from source corpus data |
| `build_sentences.py` | Populates `sentences` and `sentence_lemmas` tables from lemmatized XML |
| `improve_families.py` | Enriches the original family tables using Morpheus stem data |
| `morphology/build.py` | Builds the word-structure database and the word families file from the rules |
| `morphology/export_site.py` | Writes `word_families.db` from an existing `morphology.db` |
| `morphology/evaluate.py` | Compares the splits with the hand-made answers |
| `morphology/site_api.py` | Read-only copy of the API for local testing |
| `add_work.py` | Ingest a single new work into an existing database (with forms, occurrences, sentences) |
| `build_search_index.py` | Builds `vocab-viz/public/search_index.json` and `search_forms.json` for the search box from the LSJ files and the word list ([Search](#search)) |
| `parse_lsj.py` | Parse LSJLogeion XML into a staging DB, match definitions and build family candidates |
| `sync_edits.py` | Sync local superuser edits of the original families to the production API on Lightsail |
| `sync_work.py` | Push a newly ingested work (all data) to the production database on Lightsail via SSH |
| `download_greek_data.sh` | Downloads source Greek text data |
| `fix_lexica.py` | Repairs lexicon definition data |
| `fix_tlg_titles.py` | Corrects TLG author/title metadata |
| `repair_database.py` | General database repair utilities |
| `repair_families_and_titles.py` | Fixes family groupings and work titles |
| `speech/download_datasets.sh` | Download and index speech corpora |

## Data Sources & Derivational Families

### Corpus & Lemmatization

The database is built from XML-lemmatized Ancient Greek texts from [LemmatizedAncientGreekXML](https://github.com/gcelano/LemmatizedAncientGreekXML) by Giuseppe G. A. Celano, which was made from the [Perseus Digital Library](https://github.com/PerseusDL/canonical-greekLit) and [First1KGreek](https://github.com/OpenGreekAndLatin/First1KGreek) texts. Works are identified by their TLG numbers, but no text comes from the Thesaurus Linguae Graecae itself. Definitions come from the LSJ (Liddell-Scott-Jones) dictionary via [PerseusDL/lexica](https://github.com/PerseusDL/lexica) and LSJLogeion.

### Derivational Families

Derivational families group Greek words that share a common root (e.g. βάλλω, διαβάλλω, διάβολος, καταβολή). The original family tables in `greek_vocab.db` were made in these steps:

1. **Approximate stemming** (`build_database.py`): An initial pass groups lemmas by shared character stems after stripping known Greek prefixes (ἀνα-, δια-, ἐκ-, κατα-, etc.) and common suffixes (-ος, -ία, -ίζω, etc.). This provides broad coverage but produces some inaccurate groupings.

2. **Morpheus enrichment** (`improve_families.py`): A second pass uses stem data from the [Perseus Morpheus morphological parser](https://github.com/PerseusDL/morpheus) to improve and correct the families. Specifically, the script parses:
   - **Compound verb decompositions** (`stemsrc/vbs.cmp.lsj`, `stemsrc/vbs.cmp.ml`) — these files map compound Greek verbs to their constituent prefix + base verb (e.g. ἀφησυχάζω = ἀπό + ἡσυχάζω), providing linguistically accurate parent-child derivation chains.
   - **Simple verb stems** (`stemsrc/vbs.simp.ml`) — these provide canonical stem forms for grouping verbs that share a root.
   - **Nominal stem files** (`stemsrc/nom01`–`nom07`, `nom.irreg`) — these contain noun and adjective stems with prefix decomposition (e.g. ἄβατος = ἀ-privative + βατ-), enabling accurate prefix-based derivational linking.

   The Morpheus data is converted from Perseus Beta Code to Unicode, matched against the lemma table, and used to: create new families from shared stems, set hierarchical parent-child links within families, and merge families that Morpheus reveals share the same root. Existing manually curated families are preserved and enriched, not overwritten.

3. **LSJ Logeion enrichment** (`parse_lsj.py`): A third pass uses TEI XML data from the [LSJLogeion](https://github.com/helmadik/LSJLogeion) digitized edition of the Liddell-Scott-Jones Greek-English Lexicon to improve both definitions and family connections. The script parses 86 XML files (~117,000 entries) and extracts:
   - **Definitions**: Short and full LSJ definitions are matched against the lemma table (via exact, normalized, and fuzzy verb-variant matching) and used to replace missing or malformed definitions across `lemmas.short_def`, `lemmas.lsj_def`, and the `definitions` table.
   - **Etymology and morpheme data**: `<etym>` tags and hyphenated `orth_orig` attributes provide morpheme boundary analysis, identifying compound word structure (prefix + stem) and etymological roots. These are used to generate derivational family candidates linking words that share roots or compound elements.

   Matched data is staged in a separate `lsj_staging.db` for review before being committed to the main database.

4. **Superuser curation**: A superuser mode enables manual refinement of family connections — linking related families, splitting subtrees, and correcting automated groupings. As the dataset grows, additional editors may be granted access to further curate the derivational data.

5. **Rebuild from rules** (`morphology/`): The site now shows families rebuilt from word-formation rules, with the original tables as one of the sources. Claude helped to find patterns and check doubtful words, and many of the decisions were reviewed by hand. See [Word Families](#word-families).

### Cross-Family Links

Families are related when a compound belongs to both, or when an etymological link between them is recorded. In the tree, related families appear as cards beside the words they share and can be opened next to the current family.

In the original tables, links are created through the superuser interface and synced to production with `sync_edits.py`.

### Adding New Works

New works can be added to the database without a full rebuild using `add_work.py`, which ingests a single work from the lemmatized XML corpus. The `sync_work.py` script then pushes the new work data to the production database on Lightsail via SSH.

```bash
# Ingest locally
python3 add_work.py --tlg-author tlg1311 --tlg-work tlg001 --author "Apostolic Fathers" --title "Didache"

# Push to production
python3 sync_work.py --title "Didache" --push
```

### Data Access

For those who would like access to the data, you may write randallcraigmeister [at] gmail [dot] com and request a token and download the data at the endpoint: `https://apiaws.glossalearn.com/api/download-db?token=[TOKEN]`

The download is `greek_vocab.db` with the original family tables. It does not include the rebuilt families; those can be built from this repository with `morphology/build.py`.

### Attribution & License

The code in this repository is under the [MIT License](../LICENSE). That does not cover the data, including data files kept in this repository (the search index, the word-family rules and the speech recordings), or code credited to others. Those keep the licenses of their sources, given below and on the About page.

The same credits are on the site's [About page](https://glossalearn.com/about.html#sources); keep the two in step.

The lemmatized texts behind the word lists, forms, counts and sentences are licensed for **non-commercial use only** ([CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)):

> Giuseppe G. A. Celano. *Lemmatized Ancient Greek Texts*. [github.com/gcelano/LemmatizedAncientGreekXML](https://github.com/gcelano/LemmatizedAncientGreekXML)

They were made from [PerseusDL/canonical-greekLit](https://github.com/PerseusDL/canonical-greekLit) and [OpenGreekAndLatin/First1KGreek](https://github.com/OpenGreekAndLatin/First1KGreek), both [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

The Morpheus stem data is from the [Perseus Digital Library](http://www.perseus.tufts.edu/) at Tufts University:

> Gregory Crane, ed. *Morpheus: Greek and Latin Morphological Analysis*. Perseus Digital Library Project, Tufts University. [github.com/PerseusDL/morpheus](https://github.com/PerseusDL/morpheus)

The Morpheus data is licensed under a [Creative Commons Attribution-ShareAlike 3.0 United States License](https://creativecommons.org/licenses/by-sa/3.0/us/) (CC BY-SA 3.0 US). Copyright is held by the Trustees of Tufts University. In accordance with the license terms:

- This project provides **attribution** to Perseus Digital Library and its contributors.
- Any **modifications or derived data** produced by this project (the derivational family groupings built from Morpheus stems) are shared under the same CC BY-SA 3.0 US license.
- The Morpheus stem files are downloaded at build time and cached locally; they are not redistributed in this repository.

Lexicon data (LSJ) is similarly sourced from [PerseusDL/lexica](https://github.com/PerseusDL/lexica) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The search index (`vocab-viz/public/search_index.json`) is derived from it and shared under the same license.

The digitized LSJ lexicon data used for definition enrichment and derivational family expansion is from the [LSJLogeion](https://github.com/helmadik/LSJLogeion) project:

> Helma Dik. *LSJLogeion: A digitized Liddell-Scott-Jones Greek-English Lexicon*. University of Chicago. [github.com/helmadik/LSJLogeion](https://github.com/helmadik/LSJLogeion) (CC BY-SA 4.0)

The rebuilt word families were compared with another lexicon, which served as a second opinion on source words:

> [J. K. Tauber](https://jktauber.com/). *Morphological Lexicon of Ancient Greek (Attic Prose Prototype)*. [jtauber.github.io/attic-morphological-lexicon](https://jtauber.github.io/attic-morphological-lexicon/)

## LTI

GlossLearn will soon have an LTI integration (tested with Canvas)

### How to run Canvas?

Canvas can be exceptionally difficult to run

[Here](https://gist.github.com/jonloureiro/3a1e1a5c49d4ac3a5805d37c247f0ab5) is the best guide to doing so. I recommend initializing a t3.large tier Amazon EC2 Ubuntu instance (~$1/day). Check out to the latest commit. You should also add in the example dynamic_settings in `config-override` and then map this file in the docker compose override file. Your deployment URL (for the `.env.canvas` and `Caddyfile`) will be the same dns name as your EC2 instance. If you want this to run at some URL, setup a static IPV4/6 for your EC2 instance and add A/AAAA records to your dns server. Note: You will need to do this if you wish to avoid updating these 2 files everytime you start and stop your EC2 instance.

[to install docker](https://docs.docker.com/engine/install/ubuntu/#installation-methods)
`sudo apt install nodejs`
[to fix docker sock issues](https://stackoverflow.com/questions/48957195/how-to-fix-docker-permission-denied)
Make sure to checkout to master in both the docker quickstart and embedded canvas-lms repo. Otherwise you will get obscure Ruby/Yarn errors when building.

TODO: Since the gist does not work in its current state, another should be made. Though, everything can just be tossed into another script to automate the full thing (and this should be constantly maintained for the Canvas developer community)

You will need to create a user and make them an admin. Often you will need to run commands in the Ruby shell.

Run `docker exec canvas-self-hosted-web-1 bundle exec rails console` to get there.

In the Ruby shell, run:

```ruby
user = User.create!(
  name: "Test Student",
  short_name: "Test Student",
  sortable_name: "Student, Test"
)

Pseudonym.create!(
  user: user,
  account: Account.default,
  unique_id: "teststudent@example.com",
  password: "password123",
  password_confirmation: "password123"
)
```

Now you can login to Canvas with an Admin user and add LTI apps.

### Running Tool Locally

Run backend as normal

Install tailscale

Login on EC2 and dev machine

`tailscale serve BACKEND_PORT`

Use spit out URL for next steps


### How to add LTI app

You will need to create an LTI dev key. Go to `Site Admin` via `Admin`, then hit `Developer Keys`. 

`+Developer Key > LTI REGISTRATION`

Find the deployment url, for prod, this is `https://apiaws.glossalearn.com/register/`

For tailscale, this is `YOUR_TAILSCALE_URL/register/`

Once created, refresh page, click "on" (YES ITS A BUTTON, canvas has terrible UX), copy "client_id" (big long number like `10000000000019`)

We only support this automatic flow for adding LTI keys

Then go into your course, into course settings, "Apps", then add an app via "client_id"


### old info

We based our implementation off of: https://github.com/dmitry-viskov/pylti1.3-flask-example

Which depends on [this](https://github.com/dmitry-viskov/pylti1.3) old Python LTI 1.3 implementation, which has since been forked by the community [here](https://github.com/pymsglobal/pylti1p3next).

We forked the old start and switched to the new version without any problems. 

### Canvas Deployment Help

  `4 undefined method 'sign' for nil (via /error_reports/id)`

 means you need to add dynamic settings.yml: https://github.com/instructure/canvas-lms/issues/1981

Reach out to GLEngineer if you have any error codes or need help debugging

