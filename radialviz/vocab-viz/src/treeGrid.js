/* ═══════════════════════════════════════════════════
   GRIDS INSIDE THE WORD TREE (trial)
   Opening "with a prefix" or "compounds" in a sub-family brings out a grid
   instead of a long list.
     prefix grid     rows: the prefix nearest the root    columns: noun, verb, adjective
     compound grid   rows: the other word                 columns: the ending (-λογία, -λόγος)
     own grid        for a word with many compounds of its own (ὁμολογέω):
                     rows: the prefix                     columns: the ending
   A word's relatives are its row. Relatives kept in another sub-family join
   that row, on lines of their own under the same columns, while the word is chosen.

   Only built in when VITE_TREE_GRIDS=1, so a normal build does not change.
   ═══════════════════════════════════════════════════ */
import { bare } from "./morphology.js";

export const GRIDS_BUILT = import.meta.env.VITE_TREE_GRIDS === "1";
export const GRID_MIN = 12;         // smaller groups stay plain lists
const CELL = 2;                     // words shown in a cell before "+N"
const ROWS = 12;                    // rows shown before "show more"
const COLS = 4;                     // endings with a column of their own
const LINE = 29, PAD = 5, HEAD = 30, SIDE = 10;

const byCount = (a, b) => (b.total_occurrences || 0) - (a.total_occurrences || 0);
const sum = (ms) => ms.reduce((n, m) => n + (m.total_occurrences || 0), 0);
const prefixParts = (m) => (m.parts || []).filter(p => p[1] === "prefix");
/** All the prefixes of a word, outermost first: "ἀντί+παρά". */
export const chain = (m) => prefixParts(m).map(p => p[2]).join("+");
const dash = (s) => s.replace(/-?$/, "-");
const short = (gloss) => { const g = (gloss || "").split(/[,;]/)[0].trim(); return g.length <= 14 ? g : ""; };

const POS = [["noun", "nouns"], ["verb", "verbs"], ["adjective", "adjectives"]];

/** Where this family's root stands in a compound, and what follows it. */
function ending(m, family) {
  const ps = m.parts || [], at = ps.findIndex(p => p[1] === "root" && p[4] === family.id);
  if (at < 0) return null;
  // λογο·ποιός: this root opens the compound, another word ends it
  if (ps.slice(at + 1).some(p => p[1] === "root" || p[1] === "element")) return { id: "first", label: `${ps[at][0]}- first` };
  const tail = ps.slice(at).map(p => p[0]).join("");
  // -λογέομαι is -λογέω in another voice
  return { id: bare(tail).replace(/ομαι$/, "ω"), label: `-${tail}` };
}

/** What a compound that has many compounds of its own is called: ὁμολογέω → ὁμολογ-. */
export function ownLabel(m, family) {
  const ps = m.parts, from = ps.findIndex(p => p[1] !== "prefix"), at = ps.findIndex(p => p[1] === "root" && p[4] === family.id);
  return `${ps.slice(from, Math.max(at, from) + 1).map(p => p[0]).join("")}-`;
}

const prefixRow = (m) => {
  const p = prefixParts(m).at(-1);
  return p ? { id: p[2], label: dash(p[2]), gloss: short(p[3]), part: "pre" } : { id: "", label: "no prefix", gloss: "", part: "" };
};
export const byPrefix = (a, b) => prefixRow(a).id.localeCompare(prefixRow(b).id, "el") || byCount(a, b);

/** Words → { rows: [{ id, label, gloss, part, cells: [[word]] }], cols: [label] }, most used rows first. */
function tabulate(kind, words, family, otherPart) {
  const rowOf = kind !== "compound" ? prefixRow : (m) => {
    const o = otherPart(m, family);
    return o ? { id: o[2], label: o[2], gloss: short(o[3]), part: "first" } : { id: "?", label: "others", gloss: "", part: "" };
  };
  let cols, colOf;
  if (kind === "prefix") {
    cols = [...POS, ["", "other"]];
    colOf = (m) => POS.some(([p]) => p === m.pos) ? m.pos : "";
  } else {
    const ends = new Map();
    for (const m of words) {
      const e = ending(m, family);
      if (!e) continue;
      if (!ends.has(e.id)) ends.set(e.id, { ms: [], best: -1, label: "" });
      const x = ends.get(e.id), n = m.total_occurrences || 0;
      x.ms.push(m);
      if (n > x.best) { x.best = n; x.label = e.label; }     // spelled as its most used word spells it
    }
    const top = [...ends].sort((a, b) => b[1].ms.length - a[1].ms.length || b[1].best - a[1].best).slice(0, COLS);
    cols = [...top.map(([id, x]) => [id, x.label]), ["", "other"]];
    const kept = new Set(top.map(([id]) => id));
    colOf = (m) => { const e = ending(m, family); return e && kept.has(e.id) ? e.id : ""; };
  }
  const at = (m) => cols.findIndex(([id]) => id === colOf(m));
  const rows = new Map();
  for (const m of words) {
    const r = rowOf(m);
    if (!rows.has(r.id)) rows.set(r.id, { ...r, words: [], cells: cols.map(() => []) });
    const row = rows.get(r.id);
    row.words.push(m); row.cells[at(m)].push(m);
  }
  // simple words before ones with a second prefix (ἐκλέγω, then προεκλέγω)
  const order = (a, b) => prefixParts(a).length - prefixParts(b).length || byCount(a, b);
  rows.forEach(r => r.cells.forEach(c => c.sort(order)));
  return {
    cols: cols.map(([, label]) => label), at,
    rows: [...rows.values()].sort((a, b) => (a.id === "?") - (b.id === "?") || sum(b.words) - sum(a.words)),
  };
}

/**
 * Lay a grid out with its top left corner at 0,0.
 * o: { key, kind, words, family, otherPart, focusId, elsewhere, hit, q, more, textWidth }
 *   elsewhere  relatives of the chosen word that live in another group
 * @returns {{ w, h, heads, rows, plus, more, words, away, band, hidden, found }}
 *   words / away: [{ m, x, y, w }], the second being the relatives from elsewhere
 */
export function layGrid(o) {
  const { cols, at: colAt, rows: all } = tabulate(o.kind, o.words, o.family, o.otherPart);
  const holds = (r) => o.focusId != null && r.words.some(m => m.id === o.focusId);
  const rowKey = (r) => `${o.key}>row:${r.id}`, moreKey = `${o.key}>rows`;
  const limit = ROWS + (o.more[moreKey] || 0);
  const able = o.q ? all.filter(r => r.words.some(o.hit)) : all;
  // the chosen word's row always shows
  const shown = o.q ? able : able.filter((r, i) => i < limit || holds(r));

  const rows = shown.map(r => {
    const on = holds(r), open = on || !!o.q || !!o.more[rowKey(r)];
    const cells = r.cells.map(c => {
      const ms = o.q ? c.filter(o.hit) : c;
      // "+1" would take as much room as the word it stands for
      return open || ms.length <= CELL + 1 ? { ms, left: 0 } : { ms: ms.slice(0, CELL), left: ms.length - CELL };
    });
    return { ...r, key: rowKey(r), on, open, cells, away: cols.map((_, i) => on ? o.elsewhere.filter(m => colAt(m) === i) : []), opens: !on && !o.q && r.cells.some(c => c.length > CELL + 1) };
  });

  const wordW = (m) => o.textWidth(m.lemma, 19) + 20;
  const labelW = (r) => o.textWidth(r.label, 18) + (r.gloss ? o.textWidth(r.gloss, 14) + 6 : 0) + 20;
  const heads = [], words = [], away = [], plus = [];
  // room for the "elsewhere" label is always kept, so choosing a word does not shift the columns
  let x = SIDE + Math.max(...o.awayLabel.map(t => o.textWidth(t, 15) + 16), ...rows.map(labelW));
  const colX = cols.map((label, i) => {
    const cells = rows.map(r => r.cells[i]);
    const away = rows.flatMap(r => r.away[i]);
    if (!away.length && !cells.some(c => c.ms.length)) return null;
    const at = x, w = Math.max(o.textWidth(label, 15) + 20, ...away.map(wordW), ...cells.flatMap(c => c.ms.map((m, j) => wordW(m) + (c.left && j === c.ms.length - 1 ? 30 : 0))));
    heads.push({ label, x: at });
    x += w + 8;
    return at;
  });

  let y = HEAD, band = null;
  const lines = rows.map(r => {
    const top = y, n = Math.max(1, ...r.cells.map(c => c.ms.length));
    r.cells.forEach((c, i) => c.ms.forEach((m, j) => {
      const at = { m, x: colX[i], y: top + PAD + j * LINE, w: wordW(m) };
      words.push(at);
      if (c.left && j === c.ms.length - 1) plus.push({ key: r.key, n: c.left, x: at.x + at.w, y: at.y });
    }));
    y += n * LINE + PAD * 2;
    const deep = Math.max(...r.away.map(ms => ms.length));
    if (deep) {
      // relatives from elsewhere: a second part of the row, nouns still under nouns
      band = { label: o.awayLabel.join("\n"), x: SIDE, y, line: y };
      r.away.forEach((ms, i) => ms.forEach((m, j) => away.push({ m, x: colX[i], y: y + PAD + j * LINE, w: wordW(m) })));
      y += deep * LINE + PAD * 2;
    }
    return { ...r, y: top, h: y - top };
  });
  const left = able.length - shown.length;
  const more = left ? { key: moreKey, left, step: ROWS, y } : null;
  if (more) y += LINE + PAD;
  const seen = new Set(words.map(w => w.m.id));
  return {
    w: x + SIDE, h: y + 2, heads, rows: lines, plus, more, words, away, band,
    hidden: o.words.filter(m => !seen.has(m.id)), found: o.words.filter(o.hit).length,
  };
}

/** The same row by itself, beside a chosen word that is not in a grid. */
export function layStrip({ words, label, textWidth }) {
  const groups = [...POS, ["", "other"]].map(([p, name]) => [name, words.filter(m => (POS.some(([x]) => x === m.pos) ? m.pos : "") === p).sort(byCount)]).filter(([, ms]) => ms.length);
  const away = [], heads = [], top = HEAD * 2 - 6;
  let x = SIDE, h = 0;
  for (const [name, ms] of groups) {
    heads.push({ label: name, x, y: HEAD - 6 });
    ms.forEach((m, j) => away.push({ m, x, y: top + PAD + j * LINE, w: textWidth(m.lemma, 19) + 20 }));
    x += Math.max(textWidth(name, 15) + 20, ...ms.map(m => textWidth(m.lemma, 19) + 20)) + 8;
    h = Math.max(h, ms.length);
  }
  const tall = h * LINE + PAD * 2;
  return {
    w: Math.max(x, textWidth(label, 15) + 30) + SIDE, h: top + tall + 6, heads, plus: [], more: null, words: [], away, band: { label, x: SIDE + 9, y: -3 }, hidden: [], found: 0,
    rows: [{ key: "strip", id: "", label: "", gloss: "", part: "", on: true, y: top, h: tall }],
  };
}
