// Word search that runs in the browser, from public/search_index.json and, for Greek,
// public/search_forms.json (both built by radialviz/build_search_index.py).
// Greek letters search Greek words (accents optional); anything else searches the
// English main meanings from LSJ.

let index = null;
let loading = null;

/** Load the index once; later calls reuse it. */
export function loadSearchIndex() {
  if (index) return Promise.resolve(index);
  if (!loading) {
    loading = fetch(`${import.meta.env.BASE_URL}search_index.json`)
      .then(r => { if (!r.ok) throw new Error(`search index: ${r.status}`); return r.json(); })
      .then(d => { index = { words: d.words, english: d.english, keys: Object.keys(d.english) }; return index; })
      .catch(e => { loading = null; throw e; });   // allow a retry later
  }
  return loading;
}

let forms = null;
let formsLoading = null;
let formKeys = null;

/** Load the inflected forms once (only needed for Greek searches). */
export function loadFormsIndex() {
  if (forms) return Promise.resolve(forms);
  if (!formsLoading) {
    formsLoading = fetch(`${import.meta.env.BASE_URL}search_forms.json`)
      .then(r => { if (!r.ok) throw new Error(`search forms: ${r.status}`); return r.json(); })
      .then(d => { forms = d; formKeys = Object.keys(d); return forms; })
      .catch(e => { formsLoading = null; throw e; });
  }
  return formsLoading;
}

export const isGreek = s => /[\u0370-\u03ff\u1f00-\u1fff]/.test(s);
const bare = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ς/g, "σ");

// words[i] = [id, lemma, bare lemma, pos, uses, [meanings]]
const toResult = (w) => ({ id: w[0], lemma: w[1], pos: w[3], uses: w[4], meanings: w[5], short_def: w[5].join("; ") });
const isName = w => w[1][0] !== w[1][0].toLowerCase();
// Common words first; a meaning further down the list, or inside a longer phrase, counts a little less; names count less.
const score = (w, weight) => Math.log10(1 + w[4]) - 0.25 * weight - (isName(w) ? 0.8 : 0);

/** English words from the dictionary that start with `term`: exact word first, then the most used. */
function englishWords(ix, term, limit) {
  return ix.keys.filter(e => e.startsWith(term))
    .sort((a, b) => (b === term) - (a === term) || ix.english[b].length - ix.english[a].length || a.localeCompare(b))
    .slice(0, limit)
    .map(e => ({ word: e, count: ix.english[e].length }));
}

/** Greek words whose main meanings contain every typed word (the last one may still be partial). */
function greekForEnglish(ix, terms, limit) {
  let hits = null;
  terms.forEach((t, k) => {
    const keys = k === terms.length - 1 ? ix.keys.filter(e => e.startsWith(t)) : (ix.english[t] ? [t] : []);
    const found = new Map();
    for (const key of keys) for (const [i, weight] of ix.english[key]) {
      const s = score(ix.words[i], weight) + (key === t ? 0.6 : 0);
      if (!found.has(i) || found.get(i) < s) found.set(i, s);
    }
    hits = hits === null ? found
      : new Map([...hits].filter(([i]) => found.has(i)).map(([i, s]) => [i, s + found.get(i)]));
  });
  return [...(hits || [])].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([i]) => toResult(ix.words[i]));
}

/**
 * Greek search, in this order: a dictionary form spelled exactly as typed, accents included; then,
 * most used first, dictionary forms and inflected forms with the same letters (λόγου -> λόγος);
 * dictionary forms that start with what was typed;
 * then, if there is room, words with an inflected form that starts with it (ἠνεγκ -> φέρω).
 * `fm` is the forms index, or null while it is still loading.
 */
function greekForGreek(ix, fm, q, limit) {
  const b = bare(q);
  const picked = new Map();   // position in words -> inflected form it was found by (or "")
  const add = (i, form) => { if (picked.size < limit && !picked.has(i)) picked.set(i, form); };
  const typed = q.trim().normalize("NFC");
  const byUses = (x, y) => ix.words[y[0]][4] - ix.words[x[0]][4];
  const same = [], starts = [];
  ix.words.forEach((w, i) => {
    if (w[1].normalize("NFC") === typed) add(i, "");          // spelled exactly as typed, accents too
    else if (w[2] === b) same.push([i, ""]);
    else if (w[2].startsWith(b)) starts.push([i, ""]);
  });
  // same letters without accents, as a dictionary form or an inflected form: most used first (ἦν -> εἰμί before ἤν)
  if (fm && fm[b]) fm[b].forEach(i => same.push([i, typed]));
  same.sort(byUses).forEach(([i, f]) => add(i, f));
  starts.sort(byUses).forEach(([i]) => add(i, ""));
  if (fm && picked.size < limit) {
    const more = new Map();
    for (const f of formKeys) if (f.startsWith(b)) for (const i of fm[f]) if (!more.has(i)) more.set(i, f);
    [...more].sort(byUses).forEach(([i, f]) => add(i, f));
  }
  return [...picked].map(([i, form]) => ({ ...toResult(ix.words[i]), form: form && bare(form) !== ix.words[i][2] ? form : "" }));
}

/**
 * Search the index.
 * Returns { greek: bool, terms: [typed English words], english: [{word, count}], words: [results] }.
 */
export function searchWords(ix, query, { englishLimit = 8, wordLimit = 12, forms: fm = forms } = {}) {
  const q = query.trim();
  if (!q) return { greek: false, terms: [], english: [], words: [] };
  if (isGreek(q)) return { greek: true, terms: [], english: [], words: greekForGreek(ix, fm, q, wordLimit) };
  const terms = q.toLowerCase().split(/[^a-z']+/).filter(Boolean);
  if (!terms.length) return { greek: false, terms, english: [], words: [] };
  return {
    greek: false,
    terms,
    english: englishWords(ix, terms[terms.length - 1], englishLimit),
    words: greekForEnglish(ix, terms, wordLimit),
  };
}
