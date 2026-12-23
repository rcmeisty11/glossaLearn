import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as d3 from "d3";
import { bare, splitWord, familyName, firstSense, headWord, rootMeaning, PART_CLR } from "./morphology.js";
import { Word } from "./wordParts.jsx";
import { GRIDS_BUILT, GRID_MIN, byPrefix, chain, layGrid, layStrip, ownLabel } from "./treeGrid.js";
import "./WordTree.css";

/* ═══════════════════════════════════════════════════
   WORD TREE — the main family view
   Each family reads left to right: root → prefix → further prefix → words.
   Words are grouped by the prefix nearest the root, then outward, so
   ἀντι·παρα·σκευάζω sits under παρα-. Every word stays on one line.
   When the server names sub-families (φορ- · φορά inside φέρω), each is a
   group of its own, with the prefixes of its words inside it.

   The view is a map that can hold many families. Related families are cards to
   the right, each joined to a word the two share. Opening a card grows that
   family in its place; nothing already open is taken away. Drag to move,
   scroll or pinch to zoom. From far out, each family shows its name in large
   type, and clicking a name flies to it.
   ═══════════════════════════════════════════════════ */

const ROW = 32, GAP = 24, NODE_H = 30;
const PAGE = 25;             // words shown per group before "more"
const CMP_MIN = 3;           // compounds built with the same other word form a group from this many
const OPEN_ALL_UNDER = 26;   // families this small start fully open
const REL_PAGE = 12;         // related families shown before "more"
const REL_GAP = 90;          // how far off to the right related families sit
const FRAME = 14;            // padding of the outline around a family
const FAR = 0.5;             // below this zoom, family names replace words
const REL_KEY = ">related";
const NONE = [];

const byCount = (a, b) => (b.total_occurrences || 0) - (a.total_occurrences || 0);
const byLetters = (a, b) => bare(a.lemma).localeCompare(bare(b.lemma), "el") || byCount(a, b);

const prefixStep = (p) => [p.name, p.name.replace(/-?$/, "-"), p.gloss.split(/[,;]/)[0], "pre"];

/** The part of a compound that comes from another word (θεο- in θεολόγος, inside λόγος), or null.
    parts are [text, kind, source word, gloss, family id]. */
const otherPart = (m, family) => (m.parts || []).find(p => (p[1] === "root" || p[1] === "element")
  && p[2] && p[4] !== family.id) || null;
/** A compound whose root from this family comes after another word ends in it: θεο·λογ·ί·α ends in -λογία.
    Compounds with the same ending form a group; ones that start with this root (λογο·ποιέω) have none. */
const endingStep = (m, family) => {
  const parts = m.parts || [], at = parts.findIndex(p => p[1] === "root" && p[4] === family.id);
  if (at <= 0) return null;
  const tail = parts.slice(at).map(p => p[0]).join("");
  return [`end:${bare(tail)}`, `-${tail}`, "", "root"];
};

/** Family → nested groups { key, label, gloss, part, kids: Map, words: [] }. */
function buildGroups(family, members, grids) {
  const mk = (key, label, gloss, part) => ({ key, label, gloss, part, kids: new Map(), words: [], size: 0 });
  const top = mk("", "", "", "");
  const path = new Map();           // member id → keys of the groups holding it
  const into = (trail, m) => {
    let t = top; const keys = []; t.size++;
    for (const [id, label, gloss, part] of trail) {
      const key = `${t.key}>${id}`;
      if (!t.kids.has(id)) t.kids.set(id, mk(key, label, gloss, part));
      t = t.kids.get(id); t.size++; keys.push(key);
    }
    t.words.push(m); path.set(m.id, keys);
  };
  // grids: a word used in many compounds (ὁμός in ὁμολογέω, συνομολογέω…) gets a group of its own
  const ownKey = (m) => `${m.section}|${otherPart(m, family)?.[2]}`, own = new Map();
  if (grids) for (const m of members) if (m.compound && otherPart(m, family)) own.set(ownKey(m), [...(own.get(ownKey(m)) || []), m]);
  for (const m of members) {
    const s = splitWord(m, family);
    if (family.kind && s.whole && bare(m.lemma) === bare(family.root)) into([], m);
    else if (family.kind) {
      // Every word here carries the same affix, so group by what it attaches to.
      const letter = (s.whole ? bare(m.lemma) : bare(s.root))[0] || "?";
      into([[letter, `${letter.toUpperCase()}…`, "", "root"]], m);
    } else if (m.parts) {
      const sec = family.sections?.[m.section];
      const trail = sec ? [[`sec:${m.section}`, sec.word ? `${sec.label} · ${sec.word}` : sec.label, sec.gloss.split(/[,;]/)[0], "root"]] : [];
      if (m.compound) {
        trail.push(["compound", "compounds", "", "first"]);
        // compounds with the same ending sit together (θεολογία, μυθολογία under -λογία)
        const e = !grids && endingStep(m, family);
        if (e) trail.push(e);
        const mine = grids && own.get(ownKey(m));
        if (mine?.length >= GRID_MIN) trail.push([`own:${otherPart(m, family)[2]}`, ownLabel([...mine].sort(byCount)[0], family), "", "root"]);
      }
      else if (grids && s.pre.length) trail.push(["prefixed", "with a prefix", "", "pre"]);
      else if (s.pre.length) trail.push(...[...s.pre].reverse().map(prefixStep));
      else if (!sec) trail.push(s.whole ? ["other", "other related words", "", ""] : ["plain", grids ? "basic words" : "no prefix", "", ""]);
      into(trail, m);
    } else if (s.pre.length) {
      into([...s.pre].reverse().map(prefixStep), m);
    } else if (s.first) into([["compound", "compounds", "another word first", "first"]], m);
    else if (s.whole) into([["other", "other related words", "", ""]], m);
    else into([["plain", "no prefix", "", ""]], m);
  }
  // A family with only one kind of word needs no grouping level.
  if (top.kids.size === 1 && !family.kind) {
    const only = [...top.kids.values()][0];
    if (!only.kids.size && only.part !== "root") { top.words = only.words; top.kids = new Map(); path.forEach((_, id) => path.set(id, [])); }
  }
  const sort = (t) => {
    t.words.sort(byCount); t.kids.forEach(sort);
    // an ending group is named the way its most used word spells it (-λόγος, not -λογος)
    if (t.key.includes(">end:")) { const top = allWords(t).sort(byCount)[0]; t.label = endingStep(top, family)?.[1] || t.label; }
  };
  sort(top);
  if (grids && !family.kind) {
    for (const t of top.kids.values()) {
      // a small sub-family is one plain list
      if (!t.key.startsWith(">sec:") || t.size >= GRID_MIN) continue;
      t.words = allWords(t).sort(byCount); t.kids = new Map();
      t.words.forEach(m => path.set(m.id, [t.key]));
    }
    const mark = (t) => {
      if (t.words.length >= GRID_MIN) t.grid = t.key.includes(">own:") ? "own" : t.key.endsWith(">compound") ? "compound" : t.key.endsWith(">prefixed") ? "prefix" : null;
      t.kids.forEach(mark);
    };
    mark(top);
  }
  return { top, path };
}

const RANK = { plain: 0, prefixed: 0.1, compound: 2, other: 3 };
// Sub-families follow the plain words: verbs, then nouns, then adjectives.
const rank = (k, family) => k.startsWith("sec:") ? 0.5 + (family.sections[k.slice(4)]?.sort || 0) / 100 : RANK[k] ?? 1;
const groupOrder = (t, family) => [...t.kids].sort(([ka, a], [kb, b]) => family.kind
  ? ka.localeCompare(kb, "el")
  : rank(ka, family) - rank(kb, family) || b.size - a.size).map(([, g]) => g);

const allWords = (t) => [...t.words, ...[...t.kids.values()].flatMap(allWords)];
const gridKeys = (t) => [...(t.grid ? [t.key] : []), ...[...t.kids.values()].flatMap(gridKeys)];
/** Open some groups, closing any other grid: one grid at a time in each family. */
const openOnly = (was, keys, top) => {
  const next = new Set(was);
  gridKeys(top).forEach(k => next.delete(k));
  keys.forEach(k => { next.add(k); next.delete(`x:${k}`); });
  return next;
};
const allKeys = (t) => [...t.kids.values()].flatMap(k => [k.key, ...allKeys(k)]);

let ctx;
function textWidth(text, px, weight = 400) {
  ctx ||= document.createElement("canvas").getContext("2d");
  ctx.font = `${weight} ${px}px 'EB Garamond', Georgia, serif`;
  return ctx.measureText(text).width;
}
let fontLoaded = false;

// A card only has room for a short meaning; the full one is in the side panel.
const familyGloss = (f) => {
  const g = f.kind ? firstSense(f.gloss) : rootMeaning(f);
  return g.length <= 26 ? g : "";
};
// A related family may arrive as a card: its size and the shared words, without its members.
const isCard = (f) => !f.kind && !!f.members_omitted;
const sizeOf = (f) => f.member_count ?? f.members.length;
const famCardWidth = (f) => textWidth(familyName(f), 18, 700) + textWidth(familyGloss(f), 14)
  + textWidth(`${sizeOf(f)} words ›`, 13) + 42;

const curve = (x1, y1, x2, y2, mid) => `M${x1} ${y1}H${mid - 8}C${mid} ${y1} ${mid} ${y2} ${mid + 8} ${y2}H${x2}`;
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ── the map: which families are open, and what is open inside each ──
   { rootId, fams: { [id]: { family, parentId, open:Set, more:{}, word } } } */
const newEntry = (family, parentId, focusId, grids) => {
  const { top, path } = buildGroups(family, family.members, grids);
  return {
    family, parentId, more: {}, word: null,
    open: new Set([...(family.members.length < OPEN_ALL_UNDER ? allKeys(top) : []), ...(path.get(focusId) || [])]),
  };
};
// Grids: one family is open at a time. Moving to a related family closes the one before and
// remembers it as `back`: { family, word }, word being the compound the two share.
let sentFrom = null;                  // the same for a word opened by name: { lemma, family, word }
const newMap = (family, focus, grids) => {
  const entry = newEntry(family, null, focus?.id, grids);
  if (grids && sentFrom && sentFrom.family.id !== family.id && bare(focus?.lemma || "") === bare(sentFrom.lemma)) entry.back = sentFrom;
  return { rootId: family.id, fams: { [family.id]: entry } };
};

/** Families sharing the most words first. */
function relatedTo(family, linked) {
  const here = new Map(family.members.map(m => [m.id, m]));
  return (linked || NONE).filter(f => f.id !== family.id && (f.members?.length || isCard(f)))
    .map(f => ({ f, shared: isCard(f) ? f.shared_members.map(id => here.get(id)).filter(Boolean) : f.members.filter(m => here.has(m.id)) }))
    .sort((a, b) => b.shared.length - a.shared.length || sizeOf(b.f) - sizeOf(a.f));
}

/** Lay out one family and, to its right, everything opened from it. */
function layoutFamily(id, cx) {
  const entry = cx.fams[id], family = entry.family, active = id === cx.activeId;
  const { open, more } = entry, focusId = active ? cx.focusId : null;
  const { groups, related: allRelated } = cx.facts(id);
  const q = active ? cx.q : "", latin = cx.latin, grids = cx.grids && !family.kind;
  const hit = (m) => !q || bare(m.lemma).includes(q) || (m.short_def || "").toLowerCase().includes(latin);
  // A chosen compound: its compounds group shows only the chosen word and the words built with the
  // same other word; the rest fold into one row, which opens on a click.
  const focusM = focusId != null ? family.members.find(m => m.id === focusId) : null;
  const focusPath = focusM?.compound ? groups.path.get(focusId) || NONE : NONE;
  // relatives: compounds built with the same other word (θεολόγος, θεολογέω for θεολογία), shown faded
  const focusOther = focusM?.compound ? otherPart(focusM, family)?.[2] : null;
  const kin = new Set(focusOther ? family.members.filter(m => m.compound && m.id !== focusId && otherPart(m, family)?.[2] === focusOther).map(m => m.id) : NONE);
  // Grids: relatives are the words with the same prefixes, in every sub-family, or for a compound
  // the ones built with the same other word (and, among the many of ὁμολογέω, the same prefixes).
  if (grids && focusM) {
    const inOwn = focusPath.some(k => k.includes(">own:"));
    if (inOwn) for (const m of family.members) if (chain(m) !== chain(focusM)) kin.delete(m.id);
    if (!focusM.compound && chain(focusM)) for (const m of family.members) if (m.id !== focusId && !m.compound && m.parts && chain(m) === chain(focusM)) kin.add(m.id);
  }
  const kinWord = grids && focusM ? focusOther || chain(focusM).replaceAll("+", " + ") : focusOther;
  const awayLabel = ["related derivatives", `elsewhere in ${familyName(family)}`];
  const awayFrom = (t) => t.words.some(m => m.id === focusId) ? family.members.filter(m => kin.has(m.id) && !t.words.some(x => x.id === m.id)).sort(byCount) : NONE;
  const keep = (m) => m.id === focusId || kin.has(m.id);
  const foldKey = (t) => `${t.key}>others:${focusId}`;
  const inCompounds = (t) => focusPath.some(k => k.endsWith(">compound") && (t.key === k || t.key.startsWith(`${k}>`)));
  const folds = (t) => !q && focusM?.compound && inCompounds(t) && !more[foldKey(t)] && (!grids || allWords(t).some(keep));
  const nid = (x) => `${id}/${x}`;
  // Only the most common root word is drawn bold, even if several are marked.
  const headId = headWord(family)?.id;
  const label = familyName(family);
  const root = { id: nid("root"), type: "root", fam: id, d: 0, kids: [], label, w: textWidth(label, 19, 700) + 22 };
  const spot = new Map();          // member id → the visible node that stands for it
  let found = 0, slot = null;      // slot: where the other family of a chosen compound goes, right under it

  const moreNode = (key, left, page, what) => ({
    id: nid(`${key}+more`), type: "more", fam: id, key, left, page, what, kids: [],
    w: textWidth(`show ${Math.min(left, page)} more of ${left}${what}`, 15) + 24,
  });
  /** A grid is one tall box; its words are ordinary word nodes laid over it. */
  const gridNode = (key, lay, d) => {
    const n = { id: nid(`${key}>grid`), type: "grid", fam: id, lay, d, kids: [], w: lay.w, h: lay.h + 4, cells: [], holds: false };
    const word = (c, copy) => {
      const w = { id: nid(copy ? `away:${c.m.id}` : c.m.id), type: "word", fam: id, m: c.m, kids: [], dx: c.x, dy: c.y, w: c.w, grid: n, copy, sel: !copy && c.m.id === focusId, faint: kin.has(c.m.id) ? kinWord : null };
      n.cells.push(w);
      if (w.sel) n.holds = true;
      if (!copy) spot.set(c.m.id, w);
    };
    lay.words.forEach(c => word(c, false)); lay.away.forEach(c => word(c, true));
    lay.hidden.forEach(m => spot.set(m.id, n));
    return n;
  };
  const add = (t, parent, d) => {
    let words = [...t.words], boxes = [], hidden = [];
    for (const g of groupOrder(t, family)) {
      // a group of one word is just the word; so is a group of two compounds, unless it holds the chosen word
      const small = g.size === 1 || (g.key.includes(">end:") && g.size < CMP_MIN && !focusPath.includes(g.key));
      if (small && !family.kind) { words.push(...allWords(g)); continue; }
      if (q && !allWords(g).some(hit)) continue;
      boxes.push(g);
    }
    const folding = folds(t);
    if (folding) {
      hidden = [...boxes.filter(g => !allWords(g).some(keep)).flatMap(allWords), ...words.filter(m => !keep(m))];
      boxes = boxes.filter(g => allWords(g).some(keep));
      words = words.filter(keep);
    }
    const before = parent.kids;
    if (grids) parent.kids = [];          // the boxes; in grid view the words go above them
    for (const g of boxes) {
      // while folding, a group holding the chosen word or a relative opens by itself, unless the reader closed it
      const on = !!q || ((open.has(g.key) || folding) && !open.has(`x:${g.key}`));
      const n = {
        id: nid(g.key), type: "group", fam: id, g, on, d, kids: [],
        w: textWidth(`+ ${g.label} `, 17) + textWidth(g.gloss, 14) + textWidth(`${g.size} words`, 13) + 32,
      };
      parent.kids.push(n);
      if (on) add(g, n, d + 1);
      else allWords(g).forEach(m => spot.set(m.id, n));
    }
    const boxed = parent.kids;
    if (grids) parent.kids = before;
    if (grids && t.grid) {
      const lay = layGrid({ key: t.key, kind: t.grid, words: folding ? t.words.filter(keep) : t.words, family, otherPart, focusId, elsewhere: awayFrom(t), awayLabel, hit, q, more, textWidth });
      if (q) found += lay.found;
      if (lay.rows.length) parent.kids.push(gridNode(t.key, lay, d));
      // a group of one or two is not boxed: those words follow the grid
      words = words.filter(m => !t.words.includes(m));
    }
    // Loose compounds read best in alphabetical order: words that start alike (θεο-, ὁμο-) end up together.
    words.sort(t.key.endsWith(">compound") ? byLetters : t.key.endsWith(">prefixed") ? byPrefix : byCount);
    const match = words.filter(hit);
    if (q) found += match.length;
    const limit = PAGE + (more[t.key] || 0);
    const show = match.slice(0, limit);
    // the chosen word is never hidden behind "more"
    const cur = match.slice(limit).find(m => m.id === focusId);
    if (cur) show.push(cur);
    for (const m of show) {
      const n = {
        id: nid(m.id), type: "word", fam: id, m, d, kids: [], bold: m.id === headId, sel: m.id === focusId, faint: kin.has(m.id) ? kinWord : null,
        w: textWidth(m.lemma, 19, m.id === headId ? 700 : 400) + textWidth(m.pos || "", 13) + 30,
      };
      parent.kids.push(n); spot.set(m.id, n);
      const away = grids && n.sel ? awayFrom(t) : NONE;
      if (away.length) n.kids.push(gridNode(`${t.key}>strip`, layStrip({ words: away, label: awayLabel.join(" "), textWidth }), d + 1));
    }
    if (grids && folding && t.words.some(m => m.id === focusId)) slot = { parent, after: parent.kids.at(-1), d };
    const left = match.length - show.length;
    if (left > 0) {
      const n = { ...moreNode(t.key, left, PAGE, ""), d };
      parent.kids.push(n);
      match.forEach(m => { if (!spot.has(m.id)) spot.set(m.id, n); });
    }
    if (hidden.length) {
      const label = t.key.endsWith(">compound") ? `+ ${hidden.length} other compound${hidden.length === 1 ? "" : "s"}` : `+ ${hidden.length} more`;
      const n = { id: nid(foldKey(t)), type: "fold", fam: id, key: foldKey(t), label, d, kids: [], w: textWidth(label, 15) + 24 };
      parent.kids.push(n);
      hidden.forEach(m => spot.set(m.id, n));
    }
    if (grids) parent.kids.push(...boxed);
  };
  add(groups.top, root, 1);

  const famNode = (r) => ({
    id: nid(`fam${r.f.id}`), type: "family", fam: id, to: r.f, shared: r.shared, kids: [],
    placed: !!cx.fams[r.f.id], w: famCardWidth(r.f),
  });
  // A related family opened from here is drawn in full; one already on the map
  // somewhere else stays a card that leads to it, so nothing appears twice.
  const opened = (fid) => cx.fams[fid]?.parentId === id;
  const related = allRelated.filter(r => r.f.id !== entry.parentId);
  const right = [];                   // { from, card | block }
  const from = (r) => {
    const spots = r.shared.map(m => spot.get(m.id)).filter(Boolean);
    // prefer the word in focus, then a word over a closed group
    return spots.find(n => n.sel) || spots.find(n => n.type === "word") || spots[0];
  };
  const loose = [], cards = [];
  for (const r of related) {
    if (!r.shared.length) { loose.push(r); continue; }
    const f = from(r);
    if (opened(r.f.id)) right.push({ from: f || root, block: layoutFamily(r.f.id, cx) });
    else if (f && f.type !== "fold") cards.push({ from: f, card: famNode(r) });   // folded words keep their links folded too
  }
  // The chosen compound is joined to the word it is built with, as a family card if the two are
  // linked, or else as a card for that word.
  const chosen = focusM?.compound ? spot.get(focusId) : null;
  const other = chosen?.type === "word" ? otherPart(focusM, family) : null;
  if (other && !cards.some(c => c.from === chosen && (c.card.to.id === other[4] || bare(headWord(c.card.to)?.lemma || "") === bare(other[2])))) {
    const label = other[2], gloss = (other[3] || "").split(/[,;]/)[0];
    cards.unshift({ from: chosen, card: { id: nid(`part:${label}`), type: "part", fam: id, word: label, gloss, kids: [],
      w: textWidth(label, 18, 700) + (gloss ? textWidth(` ${gloss}`, 14) : 0) + textWidth("open ›", 13) + 42 } });
  }
  // With a compound chosen, only its own links show; the others wait behind one row.
  const relFold = `${REL_KEY}:${focusId}`;
  if (chosen && !q && !more[relFold]) {
    const rest = cards.filter(c => c.from !== chosen).length;
    if (rest && grids && slot) cards.splice(0, cards.length, ...cards.filter(c => c.from === chosen));
    else if (rest) {
      const label = `+ ${rest} other related ${rest === 1 ? "family" : "families"}`;
      cards.splice(0, cards.length, ...cards.filter(c => c.from === chosen),
        { from: root, card: { id: nid(relFold), type: "fold", fam: id, key: relFold, label, kids: [], w: textWidth(label, 15) + 24 } });
    }
  }
  // Lines from every cell of a grid would be a tangle: only the chosen word keeps its links there.
  if (grids && !q && !more[relFold]) {
    const mine = spot.get(focusId), tangled = (c) => c.from !== mine && (c.from.grid || c.from.type === "grid");
    const rest = cards.filter(tangled).length;
    if (rest) {
      const label = `+ ${rest} other related ${rest === 1 ? "family" : "families"}`;
      const at = cards.find(tangled).from;
      cards.splice(0, cards.length, ...cards.filter(c => !tangled(c)),
        { from: at.grid || at, card: { id: nid(relFold), type: "fold", fam: id, key: relFold, label, kids: [], w: textWidth(label, 15) + 24 } });
    }
  }
  // The way back to the family the reader came from, by the word that led here.
  const back = grids && !q ? entry.back : null;
  if (back) {
    const same = (c) => c.to ? c.to.id === back.family.id : bare(c.word || "") === bare(back.family.root);
    cards.splice(0, cards.length, ...cards.filter(c => !same(c.card)));
    const label = `‹ back to ${familyName(back.family)}`;
    cards.unshift({ from: spot.get(back.word?.id) || root, card: { id: nid("back"), type: "back", fam: id, label, word: back.word, kids: [], w: textWidth(label, 18, 700) + 24 } });
  }
  if (slot) {
    const mine = cards.filter(c => c.from === chosen);
    slot.parent.kids.splice(slot.parent.kids.indexOf(slot.after) + 1, 0, ...mine.map(c => ({ ...c.card, d: slot.d, linked: true })));
    cards.splice(0, cards.length, ...cards.filter(c => c.from !== chosen));
  }
  const relLimit = REL_PAGE + (more[REL_KEY] || 0);
  right.push(...cards.slice(0, relLimit));
  if (cards.length > relLimit) {
    right.push({ from: cards[relLimit - 1].from, card: moreNode(REL_KEY, cards.length - relLimit, REL_PAGE, " related families") });
  }
  // Families linked only by a note in the database have no word to hang from,
  // so they form a last group in the tree itself.
  if (loose.length && (!q || loose.some(r => opened(r.f.id)))) {
    const on = open.has(REL_KEY);
    const n = { id: nid(REL_KEY), type: "group", fam: id, g: { key: REL_KEY, label: "related families", gloss: "", part: "first", size: loose.length, unit: "families" }, on, d: 1, kids: [] };
    n.w = textWidth("+ related families ", 17) + textWidth(`${loose.length} families`, 13) + 32;
    for (const r of loose) {
      const row = { ...famNode(r), d: 2 };
      if (on) n.kids.push(row);
      if (opened(r.f.id)) right.push({ from: on ? row : n, block: layoutFamily(r.f.id, cx) });
    }
    root.kids.push(n);
  }
  // Links can be missing for a moment; an open family is never dropped for that.
  for (const [fid, e] of Object.entries(cx.fams)) {
    if (e.parentId === id && !right.some(r => r.block?.famId === +fid)) right.push({ from: root, block: layoutFamily(+fid, cx) });
  }

  /* this family's own tree; the root's left edge is x = 0 */
  const nodes = [], wide = [], edges = [];
  const walk = (n) => {
    nodes.push(n);
    if (n.kids.length) wide[n.d] = Math.max(wide[n.d] || 0, n.w);
    n.kids.forEach(k => { edges.push({ a: n, b: k }); walk(k); });
  };
  walk(root);
  const x = [0];
  for (let i = 1; i <= wide.length; i++) x[i] = x[i - 1] + wide[i - 1] + GAP;
  let y = 0;
  const place = (n) => {
    if (!n.kids.length) { n.y = y; y += n.h || ROW; return; }
    n.kids.forEach(place);
    // beside something as tall as a grid the middle is far from everything, so stay level with the top
    n.y = grids ? n.kids[0].y : (n.kids[0].y + n.kids.at(-1).y) / 2;
    y += 4;
  };
  place(root);
  let w = 0;
  nodes.forEach(n => { n.x = x[n.d]; w = Math.max(w, n.x + n.w); });
  for (const g of nodes.filter(n => n.type === "grid")) for (const c of g.cells) { c.x = g.x + c.dx; c.y = g.y + c.dy; nodes.push(c); }
  const frame = { fam: id, label, active, x: -FRAME, y: -FRAME, w: w + FRAME * 2, h: y + FRAME * 2 - 2 };
  const frames = [frame];
  const box = { x0: frame.x, y0: frame.y, x1: frame.x + frame.w, y1: frame.y + frame.h };

  // The right-hand column: each card or family as close as it can be to its own
  // word. Words, closed groups and "more" rows have a row to themselves, so a
  // connector leaving one sideways never crosses another word.
  const items = right.map(r => {
    const b = r.block;
    return b ? { ...r, want: r.from.y, up: b.root.y - b.box.y0 + 12, down: b.box.y1 - b.root.y + 12 }
      : { ...r, want: r.from.y, up: 6, down: NODE_H + 6 };
  }).sort((a, b) => a.want - b.want);
  let runs = [];
  const run = (its) => {
    let h = 0, sum = 0;
    for (const it of its) { sum += it.want - (h + it.up); h += it.up + it.down; }
    return { its, h, top: sum / its.length };
  };
  for (const it of items) {
    runs.push(run([it]));
    while (runs.length > 1 && runs.at(-2).top + runs.at(-2).h > runs.at(-1).top) {
      runs = [...runs.slice(0, -2), run([...runs.at(-2).its, ...runs.at(-1).its])];
    }
  }
  const colX = w + FRAME + REL_GAP;
  for (const r of runs) {
    let top = r.top;
    for (const it of r.its) {
      const at = top + it.up;
      top += it.up + it.down;
      if (it.block) {
        const b = it.block, dy = at - b.root.y;
        b.nodes.forEach(n => { n.x += colX; n.y += dy; });
        b.frames.forEach(f => { f.x += colX; f.y += dy; });
        nodes.push(...b.nodes); frames.push(...b.frames);
        edges.push(...b.edges, { a: it.from, b: b.root, rel: true, joined: true });
        box.x1 = Math.max(box.x1, b.box.x1 + colX);
        box.y0 = Math.min(box.y0, b.box.y0 + dy); box.y1 = Math.max(box.y1, b.box.y1 + dy);
        found += b.found;
      } else {
        const c = it.card;
        c.x = colX; c.y = at;
        nodes.push(c);
        edges.push({ a: it.from, b: c, rel: true });
        box.x1 = Math.max(box.x1, c.x + c.w);
        box.y0 = Math.min(box.y0, c.y); box.y1 = Math.max(box.y1, c.y + NODE_H);
      }
    }
  }
  return { famId: id, root, nodes, edges, frames, box, found };
}

// Kept outside React so the view returns where it was after a look at another page.
let savedCamera = null;

function MapCanvas({ grids, onGrids, onTravel, family, focus, map, update, links, posFilter, posColors, onSelectMember, onNodeAction, onOpenFamily, loadFamily, onOpenWord }) {
  const activeId = family.id;
  const stageRef = useRef(null), worldRef = useRef(null), zoomRef = useRef(null);
  const holdRef = useRef(null);        // { from, to }: node to keep still through the next layout
  const lastRef = useRef(null);        // previous layout, to measure what moved
  const viewRef = useRef(null);
  const aimRef = useRef(null);         // family the camera is flying to
  const touchedRef = useRef(false);    // has the reader moved the map yet?
  const activeRef = useRef(activeId), stayRef = useRef(false);
  const openRef = useRef(null), wantRef = useRef(null);      // a related family on its way
  const [opening, setOpening] = useState(null), [failed, setFailed] = useState("");

  const [fontReady, setFontReady] = useState(fontLoaded);
  const [query, setQuery] = useState("");
  const [queryFor, setQueryFor] = useState(activeId);
  if (queryFor !== activeId) { setQueryFor(activeId); setQuery(""); }

  useEffect(() => {
    if (fontLoaded) return;
    let live = true;
    Promise.all([document.fonts?.load("19px 'EB Garamond'", "σκεῦος"), document.fonts?.ready])
      .catch(() => { }).finally(() => { fontLoaded = true; if (live) setFontReady(true); });
    return () => { live = false; };
  }, []);

  // The active family always uses the app's current copy of it.
  const fams = useMemo(() => ({ ...map.fams, [activeId]: { ...map.fams[activeId], family } }), [map, activeId, family]);
  // Grouping and related families only depend on the family itself.
  const facts = useMemo(() => {
    const cache = new Map();
    return (id) => {
      if (!cache.has(id)) {
        const f = fams[id].family;
        cache.set(id, {
          groups: buildGroups(f, posFilter?.size ? f.members.filter(m => posFilter.has(m.pos)) : f.members, grids),
          related: relatedTo(f, links[id]),
        });
      }
      return cache.get(id);
    };
  }, [fams, posFilter, links, grids]);
  const groups = useMemo(() => facts(activeId).groups, [facts, activeId]);

  // Whatever word is in focus must be visible, wherever it was chosen from.
  const ledTo = useRef(null);
  useEffect(() => {
    const keys = groups.path.get(focus?.id), at = `${activeId}/${focus?.id}/${grids}`;
    // grids: once per choice, so that opening another grid is not undone
    if (grids && ledTo.current === at) return;
    if (keys) ledTo.current = at;
    if (keys?.length) update(activeId, e => keys.every(k => e.open.has(k) && !(grids && e.open.has(`x:${k}`))) ? e : grids ? { ...e, open: openOnly(e.open, keys, groups.top) } : { ...e, open: new Set([...e.open, ...keys]) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.id, activeId, groups, grids]);

  const q = bare(query.trim());
  const view = useMemo(() => {
    const v = layoutFamily(map.rootId, { fams, activeId, focusId: focus?.id, facts, q, latin: query.trim().toLowerCase(), grids });
    return { ...v, byId: new Map(v.nodes.map(n => [n.id, n])) };
    // fontReady: widths are only right once the real font has loaded
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map.rootId, fams, activeId, focus?.id, facts, q, query, fontReady, grids]);

  /* ── camera ── */
  const camera = () => d3.zoomTransform(stageRef.current);
  const moveTo = useCallback((t, ms = 0) => {
    const s = d3.select(stageRef.current);
    s.interrupt();
    if (!ms || still()) { s.call(zoomRef.current.transform, t); aimRef.current = null; return; }
    s.transition().duration(ms).ease(d3.easeCubicInOut).call(zoomRef.current.transform, t)
      .on("end", () => { aimRef.current = null; });
  }, []);

  /** How far out the whole map fits on screen. */
  const fitScale = (b = viewRef.current.box) => {
    const el = stageRef.current;
    return Math.min(1, (el.clientWidth - 40) / (b.x1 - b.x0), (el.clientHeight - 40) / (b.y1 - b.y0));
  };
  const fitAll = (ms) => {
    const el = stageRef.current, b = viewRef.current.box, k = fitScale(b);
    moveTo(d3.zoomIdentity.translate(el.clientWidth / 2 - (b.x0 + b.x1) / 2 * k, el.clientHeight / 2 - (b.y0 + b.y1) / 2 * k).scale(k), ms);
  };
  /** Where the camera rests on a family: root at the left, chosen word in view. */
  const framing = useCallback((v, famId, focusId, k) => {
    const el = stageRef.current, w = el.clientWidth, h = el.clientHeight;
    const f = v.frames.find(x => x.fam === famId), root = v.byId.get(`${famId}/root`), n = v.byId.get(`${famId}/${focusId}`);
    let tx = 14 - root.x * k;
    const s = n?.grid || n;            // a word in a grid brings the whole grid with it
    if (s && tx + (s.x + s.w) * k > w - 12) tx = Math.max(w - 12 - (s.x + s.w) * k, 12 - s.x * k);
    let cy = f.y + f.h / 2;
    if (f.h * k > h) {
      const ry = root.y + NODE_H / 2, ny = n ? n.y + NODE_H / 2 : ry, half = h / 2 / k;
      cy = Math.abs(ry - ny) * k < h - 90 ? (ry + ny) / 2 : ny;
      // no empty band above or below when there is more tree to show
      cy = Math.max(f.y + half, Math.min(f.y + f.h - half, cy));
    }
    return d3.zoomIdentity.translate(tx, h / 2 - cy * k).scale(k);
  }, []);
  const flyTo = useCallback((famId, focusId, ms = 750) => {
    const k = d3.zoomTransform(stageRef.current).k;
    touchedRef.current = true;
    moveTo(framing(viewRef.current, famId, focusId, k < 0.8 || k > 1.4 ? 1 : k), ms);
    aimRef.current = { famId, focusId };
  }, [framing, moveTo]);

  useLayoutEffect(() => {
    const el = stageRef.current, s = d3.select(el);
    const zoom = d3.zoom().clickDistance(5)
      .filter(e => e.type !== "dblclick" && !e.button && (!e.ctrlKey || e.type === "wheel"))
      // the map can be dragged freely but never completely out of sight
      .constrain((t) => {
        const b = viewRef.current.box, w = el.clientWidth, h = el.clientHeight, keep = 90;
        const x = Math.min(w - keep - b.x0 * t.k, Math.max(keep - b.x1 * t.k, t.x));
        const y = Math.min(h - keep - b.y0 * t.k, Math.max(keep - b.y1 * t.k, t.y));
        return x === t.x && y === t.y ? t : d3.zoomIdentity.translate(x, y).scale(t.k);
      })
      .on("start", e => {
        if (!e.sourceEvent) return;
        touchedRef.current = true; aimRef.current = null;
        if (e.sourceEvent.type !== "wheel") el.classList.add("drag");
      })
      .on("zoom", e => {
        const { x, y, k } = e.transform, st = worldRef.current.style;
        st.transform = `translate(${x}px,${y}px) scale(${k})`;
        st.setProperty("--k", k);
        el.classList.toggle("far", k < FAR);
      })
      .on("end", () => el.classList.remove("drag"));
    s.call(zoom);
    zoomRef.current = zoom;
    return () => { s.interrupt(); s.on(".zoom", null); };
  }, []);

  // After every layout: keep whatever the reader just used exactly where it
  // was, so opening something never makes the map jump; then fly if asked to.
  useLayoutEffect(() => {
    const prev = lastRef.current, first = !prev;
    viewRef.current = lastRef.current = view;
    const b = view.box, fit = fitScale(b);
    zoomRef.current.scaleExtent([Math.min(0.5, fit * 0.8), 2]);

    const changed = activeRef.current !== activeId, stay = stayRef.current;
    activeRef.current = activeId; stayRef.current = false;
    if (first) {
      const c = savedCamera?.rootId === map.rootId ? savedCamera : null;
      if (c && c.activeId === activeId) { touchedRef.current = true; moveTo(d3.zoomIdentity.translate(c.x, c.y).scale(c.k)); }
      else moveTo(framing(view, activeId, focus?.id, 1));
      return;
    }
    const aim = aimRef.current;
    const hold = holdRef.current;
    holdRef.current = null;
    if (!touchedRef.current && !hold && !changed) { moveTo(framing(view, activeId, focus?.id, 1)); return; }
    const pair = [hold, { from: `${activeId}/${focus?.id}` }, { from: `${activeId}/root` }, { from: `${map.rootId}/root` }]
      .find(p => p && prev.byId.has(p.from) && view.byId.has(p.to || p.from));
    const was = pair && prev.byId.get(pair.from), now = pair && view.byId.get(pair.to || pair.from);
    if (was && now && (was.x !== now.x || was.y !== now.y)) {
      const t = camera();
      moveTo(d3.zoomIdentity.translate(t.x + (was.x - now.x) * t.k, t.y + (was.y - now.y) * t.k).scale(t.k));
    }
    // A flight under way is re-aimed, since its target has just moved.
    if (changed && !stay) flyTo(activeId, focus?.id);
    else if (aim && view.byId.has(`${aim.famId}/root`)) flyTo(aim.famId, aim.focusId, 450);
    // runs per layout; the rest is read, not watched
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  useEffect(() => {
    const el = stageRef.current, rootId = map.rootId;
    return () => { const t = d3.zoomTransform(el); savedCamera = { rootId, activeId: activeRef.current, x: t.x, y: t.y, k: t.k }; };
  }, [map.rootId]);

  /** Glide just far enough to bring a node into view. */
  const reveal = useCallback((n, ms = 320) => {
    const el = stageRef.current, t = d3.zoomTransform(el), pad = 12;
    const x0 = t.x + n.x * t.k, x1 = x0 + n.w * t.k, y0 = t.y + n.y * t.k, y1 = y0 + (n.h || NODE_H) * t.k;
    const dx = x1 > el.clientWidth - pad ? Math.max(el.clientWidth - pad - x1, pad - x0) : x0 < pad ? pad - x0 : 0;
    const dy = n.type === "grid" ? (y0 < pad ? pad - y0 : y1 > el.clientHeight - pad ? Math.max(el.clientHeight - pad - y1, pad - y0) : 0)
      : y0 < pad || y1 > el.clientHeight - pad ? el.clientHeight / 2 - (y0 + y1) / 2 : 0;
    if (dx || dy) moveTo(d3.zoomIdentity.translate(t.x + dx, t.y + dy).scale(t.k), ms);
  }, [moveTo]);

  const focusKey = `${activeId}/${focus?.id}`;
  const shownFor = useRef(focusKey);
  useEffect(() => {
    const n = view.byId.get(focusKey);
    if (!n || shownFor.current === focusKey) return;
    shownFor.current = focusKey;
    // in a grid the whole row matters, not only the word
    const row = n.grid?.lay.rows.find(r => r.on), side = n.kids.find(k => k.type === "grid");
    if (!aimRef.current) reveal(row ? { x: n.grid.x, w: n.grid.w, y: n.grid.y + row.y, h: row.h } : side ? { x: n.x, w: side.x + side.w - n.x, y: n.y, h: side.h } : n);
  }, [view, focusKey, reveal]);
  // A grid that has just been opened comes into view.
  const gridRef = useRef(null);
  useEffect(() => {
    const n = view.byId.get(gridRef.current);
    if (!n) return;
    gridRef.current = null; touchedRef.current = true;
    reveal(n);
  }, [view, reveal]);

  // The frame follows the panel until the reader has moved the map.
  useEffect(() => {
    let first = true;
    const ro = new ResizeObserver(() => {
      if (first) { first = false; return; }
      if (!stageRef.current) return;     // on its way out
      const v = viewRef.current, aim = aimRef.current;
      if (aim) flyTo(aim.famId, aim.focusId, 450);
      else if (!touchedRef.current) moveTo(framing(v, activeId, focus?.id, 1));
    });
    ro.observe(stageRef.current);
    return () => ro.disconnect();
  }, [framing, moveTo, flyTo, activeId, focus?.id]);

  /* ── actions ── */
  const hold = (id, to) => { holdRef.current = { from: id, to }; };
  const here = () => family.members.find(m => m.id === focus?.id) || headWord(family);
  const activate = (id, word) => {
    const e = fams[id];
    update(activeId, x => ({ ...x, word: here() }));
    onOpenFamily(word || e.word || headWord(e.family), e.family);
  };
  const goTo = (id) => { if (id === activeId) flyTo(id, focus?.id); else activate(id); };
  /** Move to another family, closing this one; the word that led there stays chosen. */
  const travel = (to, wordId) => {
    const word = to.members.find(m => m.id === wordId) || headWord(to);
    const from = family.members.find(m => m.id === wordId) || here();
    onTravel({ rootId: to.id, fams: { [to.id]: { ...newEntry(to, null, word?.id, true), back: { family, word: from } } } });
    onOpenFamily(word, to);
  };
  const goBack = () => { const { back } = fams[activeId]; travel(back.family, back.word?.id); };
  const openCard = (n) => {
    if (grids && !isCard(n.to)) {
      const led = n.shared.find(m => m.id === focus?.id) || [...n.shared].sort(byCount)[0];
      travel(n.to, led?.id);
      return;
    }
    if (fams[n.to.id]) { goTo(n.to.id); return; }
    if (isCard(n.to)) {
      wantRef.current = n.id;
      setOpening(n.id); setFailed("");
      // by the time the words arrive the reader may have clicked elsewhere
      loadFamily(n.to.id).then(full => { if (wantRef.current === n.id && viewRef.current.byId.has(n.id)) openRef.current({ ...n, to: full }); })
        .catch(() => { if (wantRef.current === n.id) setFailed(`Couldn’t open ${familyName(n.to)}. Try again.`); })
        .finally(() => { if (wantRef.current === n.id) { wantRef.current = null; setOpening(null); } });
      return;
    }
    const word = headWord(n.to);
    hold(n.id, `${n.to.id}/root`);       // the new family's root takes the card's place
    update(activeId, x => ({ ...x, word: here() }));
    update(n.to.id, () => newEntry(n.to, n.fam, word?.id, grids));
    onOpenFamily(word, n.to);
  };
  useEffect(() => { openRef.current = openCard; });
  const closeFamily = (id) => {
    const gone = new Set([id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const [k, e] of Object.entries(fams)) if (gone.has(e.parentId) && !gone.has(+k)) { gone.add(+k); grew = true; }
    }
    if (gone.has(activeId)) activate(fams[id].parentId);
    gone.forEach(g => update(g, () => null));
  };
  const pickWord = (n) => {
    hold(n.id, n.copy ? `${n.fam}/${n.m.id}` : undefined);
    if (n.fam === activeId) onSelectMember(n.m);
    else { stayRef.current = true; shownFor.current = `${n.fam}/${n.m.id}`; activate(n.fam, n.m); }
  };
  const setOpen = (id, fn) => update(id, e => ({ ...e, open: fn(e.open) }));
  const zoomBy = (f) => {
    touchedRef.current = true; aimRef.current = null;
    d3.select(stageRef.current).transition().duration(still() ? 0 : 200).call(zoomRef.current.scaleBy, f);
  };

  const keys = useMemo(() => allKeys(groups.top), [groups]);
  const onPath = new Set((groups.path.get(focus?.id) || []).map(k => `${activeId}/${k}`));
  const paths = view.edges.map(({ a, b, rel, joined }) => {
    const hot = rel ? joined || a.sel : b.sel || b.holds || (onPath.has(b.id) && b.on);
    const x0 = a.grid ? a.grid.x + a.grid.w : a.x + a.w;       // a word in a grid is joined from the grid's edge
    return { id: `${a.id}>${b.id}`, rel: rel || b.linked, hot: hot || b.linked, d: curve(x0, a.y + NODE_H / 2, b.x, b.y + NODE_H / 2, b.x - (rel ? FRAME + 24 : GAP / 2)) };
  }).sort((x, y) => !!x.hot - !!y.hot);

  const draw = (n) => {
    const p = { style: { left: n.x, top: n.y, width: n.w }, "data-id": n.id };
    switch (n.type) {
      case "root": return (
        <button key={n.id} {...p} className="wt-n root" title="Open or close every group in this family"
          onClick={() => {
            const ks = allKeys(facts(n.fam).groups.top);
            hold(n.id); setOpen(n.fam, o => ks.some(k => o.has(k)) ? new Set() : new Set(ks));
          }}>{n.label}</button>);
      case "family": return (
        <button key={n.id} {...p} className={`wt-n fam${n.placed ? " placed" : ""}`} onClick={() => openCard(n)}
          title={(n.placed ? "Already open: go to it. " : "") + (n.shared.length
            ? `Shares ${n.shared.slice(0, 6).map(m => m.lemma).join(", ")}${n.shared.length > 6 ? "…" : ""}` : "Linked family")}>
          <b>{familyName(n.to)}</b>{familyGloss(n.to) && <i> {familyGloss(n.to)}</i>}
          <small>{n.id === opening ? "opening…" : `${sizeOf(n.to)} words ›`}</small></button>);
      case "fold": return (
        <button key={n.id} {...p} className="wt-n more" title="Show the rest"
          onClick={() => { hold(n.id); update(n.fam, e => ({ ...e, more: { ...e.more, [n.key]: 1 } })); }}>
          {n.label}</button>);
      case "part": return (
        <button key={n.id} {...p} className="wt-n fam" onClick={() => { if (grids) sentFrom = { lemma: n.word, family, word: here() }; onOpenWord?.(n.word); }}
          title={`Built with ${n.word}. Open ${n.word} and its family.`}>
          <b>{n.word}</b>{n.gloss && <i> {n.gloss}</i>}<small>open ›</small></button>);
      case "back": return (
        <button key={n.id} {...p} className="wt-n fam back" onClick={goBack}
          title={`Return to ${familyName(fams[n.fam].back.family)}${n.word ? `, at ${n.word.lemma}` : ""}`}><b>{n.label}</b></button>);
      case "more": return (
        <button key={n.id} {...p} className="wt-n more"
          onClick={() => { hold(n.id); update(n.fam, e => ({ ...e, more: { ...e.more, [n.key]: (e.more[n.key] || 0) + n.page } })); }}>
          show {Math.min(n.left, n.page)} more of {n.left}{n.what}</button>);
      case "group": return (
        <button key={n.id} {...p} className="wt-n grp" aria-expanded={n.on}
          onClick={() => {
            hold(n.id);
            gridRef.current = !n.on && n.g.grid ? `${n.id}>grid` : null;
            setOpen(n.fam, o => {
              const s = new Set(o), k = n.g.key;
              if (!n.on && n.g.grid) return openOnly(o, [...(facts(n.fam).groups.path.get(n.g.words[0].id) || []), k], facts(n.fam).groups.top);
              if (n.on) { s.delete(k); s.add(`x:${k}`); } else { s.add(k); s.delete(`x:${k}`); }
              return s;
            });
          }}>
          {n.on ? "−" : "+"} <span style={{ color: PART_CLR[n.g.part] }}>{n.g.label}</span>
          {n.g.gloss && <i> {n.g.gloss}</i>}<small>{n.g.size} {n.g.unit || "words"}</small>
        </button>);
      case "grid": {
        const { lay } = n, flip = (key, by) => { hold(n.id); update(n.fam, e => ({ ...e, more: { ...e.more, [key]: by ? (e.more[key] || 0) + by : !e.more[key] } })); };
        return (
          <div key={n.id} className="wt-grid" data-id={n.id} style={{ ...p.style, height: lay.h }}>
            {lay.rows.map(r => <div key={r.key} className={`wt-row${r.on ? " on" : ""}`} style={{ top: r.y, height: r.h }} />)}
            {lay.band?.line && <div className="wt-split" style={{ top: lay.band.line }} />}
            {lay.band && <span className={`wt-band${lay.band.line ? " two" : ""}`} style={{ left: lay.band.x, top: lay.band.y }}>{lay.band.label}</span>}
            {lay.heads.map(h => <span key={h.label} className="wt-head" style={{ left: h.x, top: h.y }}>{h.label}</span>)}
            {lay.rows.map(r => {
              const label = <><span style={{ color: PART_CLR[r.part] }}>{r.label}</span>{r.gloss && <i> {r.gloss}</i>}</>;
              return r.opens
                ? <button key={r.key} className="wt-label" style={{ top: r.y }} aria-expanded={r.open} title={r.open ? "Show fewer" : "Show every word in this row"} onClick={() => flip(r.key)}>{label}</button>
                : <span key={r.key} className="wt-label" style={{ top: r.y }}>{label}</span>;
            })}
            {lay.plus.map(c => <button key={`${c.key}${c.x}`} className="wt-plus" style={{ left: c.x, top: c.y }} title="Show every word in this row" onClick={() => flip(c.key)}>+{c.n}</button>)}
            {lay.more && <button className="wt-plus" style={{ left: 8, top: lay.more.y }} onClick={() => flip(lay.more.key, lay.more.step)}>show {Math.min(lay.more.left, lay.more.step)} more of {lay.more.left} rows</button>}
          </div>);
      }
      default: return (
        <button key={n.id} {...p} className={`wt-n word${n.sel ? " sel" : ""}${n.faint ? (grids ? " rel" : " kin") : ""}`}
          title={n.faint ? `Related: also built with ${n.faint}. ${n.m.short_def || ""}` : n.m.short_def || undefined}
          style={{ ...p.style, fontWeight: n.bold ? 700 : 400 }} onClick={() => pickWord(n)}
          onContextMenu={onNodeAction && n.fam === activeId ? e => { e.preventDefault(); onNodeAction(n.m, e.clientX, e.clientY); } : undefined}>
          <Word member={n.m} family={fams[n.fam].family} />
          {!n.grid && <small style={{ color: posColors[n.m.pos], fontWeight: 400 }}>{n.m.pos}</small>}
        </button>);
    }
  };

  const many = view.frames.length > 1;
  return (
    <div className="wt">
      <div className="wt-bar">
        {many && (
          <nav className="wt-open" aria-label="Open families">
            {view.frames.map(f => (
              <span key={f.fam} className={f.active ? "on" : undefined}>
                <button aria-current={f.active || undefined} onClick={() => goTo(f.fam)}>{f.label}</button>
                {f.fam !== map.rootId && <button aria-label={`Close ${f.label}`} title="Close this family and any opened from it" onClick={() => closeFamily(f.fam)}>×</button>}
              </span>
            ))}
          </nav>
        )}
        <input type="search" value={query} onChange={e => setQuery(e.target.value)}
          aria-label={`Find a word in ${familyName(family)}`} placeholder={many ? `Find in ${familyName(family)}` : "Find in this family"} />
        {keys.length > 0 && !q && <>
          <button onClick={() => { hold(`${activeId}/root`); setOpen(activeId, () => new Set(keys)); }}>Open all</button>
          <button onClick={() => { hold(`${activeId}/root`); setOpen(activeId, () => new Set()); }}>Close all</button>
        </>}
        {grids && fams[activeId].back && <button className="wt-back" onClick={goBack}>‹ Back to {familyName(fams[activeId].back.family)}</button>}
        {GRIDS_BUILT && <button aria-pressed={grids} title="Trial: compare the grids with the tree as it is online" onClick={() => onGrids(!grids)}>Grids: {grids ? "on" : "off"}</button>}
        {failed && <span role="alert">{failed}</span>}
        {q && <span role="status">{view.found} of {family.members.length} words match</span>}
        <span className="wt-key" aria-label="Color key">
          <span style={{ color: PART_CLR.pre }}>prefix</span>
          <span style={{ color: PART_CLR.root }}>root</span>
          <span style={{ color: PART_CLR.end }}>ending</span>
          <span style={{ color: PART_CLR.first }}>related</span>
        </span>
      </div>
      <div className="wt-stage" ref={stageRef}
        onScroll={e => { e.currentTarget.scrollTop = 0; e.currentTarget.scrollLeft = 0; }}
        onFocus={e => {
          // tabbing to something off screen brings it into view
          const n = view.byId.get(e.target.dataset.id);
          if (n && e.target.matches(":focus-visible")) { touchedRef.current = true; reveal(n, 200); }
        }}>
        <div className="wt-world" ref={worldRef}>
          {many && view.frames.map(f => (
            <div key={f.fam} className={`wt-frame${f.active ? " on" : ""}`} style={{ left: f.x, top: f.y, width: f.w, height: f.h }} />
          ))}
          <svg width="1" height="1" aria-hidden="true">
            {paths.map(p => <path key={p.id} d={p.d} fill="none" vectorEffect={p.rel && p.hot ? "non-scaling-stroke" : undefined}
              stroke={p.rel ? "#5a8fb4" : p.hot ? "#d4a843" : "#4a4336"} strokeOpacity={p.rel && !p.hot ? 0.55 : 1} strokeWidth={p.hot ? 2.2 : 1.2} />)}
          </svg>
          {view.nodes.map(draw)}
          {view.frames.map(f => (
            <button key={f.fam} className={`wt-name${f.active ? " on" : ""}`} tabIndex={-1} onClick={() => goTo(f.fam)}
              style={{ left: f.x, top: f.y, width: f.w, height: f.h, "--max": `${Math.min(f.h * 0.8, f.w / (f.label.length * 0.62))}px` }}>{f.label}</button>
          ))}
        </div>
      </div>
      <div className="wt-zoom">
        <button onClick={() => zoomBy(1 / 1.4)} aria-label="Zoom out">−</button>
        <button onClick={() => zoomBy(1.4)} aria-label="Zoom in">+</button>
        <button onClick={() => { touchedRef.current = true; fitAll(600); }}>See all</button>
        <button onClick={() => flyTo(activeId, focus?.id, 500)}>Center</button>
      </div>
    </div>
  );
}

/**
 * map / onMapChange belong to App so the open families survive a look at
 * another page. A family reached from outside the map (a search, the word
 * list) starts a new one, unless it is already open here.
 */
export default function WordTree({ family, selectedWord, detailWord, map: stored, onMapChange, noFamily, ...rest }) {
  const focus = detailWord || selectedWord, has = !!family?.members?.length;
  const [grids, setGrids] = useState(GRIDS_BUILT);
  const map = useMemo(() => !has ? null : stored?.fams[family.id] ? stored : newMap(family, focus, grids),
    // the word only matters when a map is started
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stored, family?.id, has]);
  const update = (id, fn) => onMapChange(prev => {
    const base = prev?.rootId === map.rootId ? prev : map;
    const was = base.fams[id], next = fn(was);
    if (next === was) return prev === base ? prev : base;
    const fams = { ...base.fams };
    if (next) fams[id] = next; else delete fams[id];
    return { ...base, fams };
  });
  if (!has) return <div className="wt-empty">{noFamily ? "This word isn’t in a family yet" : "Select a word to see its family"}</div>;
  return <MapCanvas key={map.rootId} grids={grids} onGrids={setGrids} onTravel={next => onMapChange(() => next)} family={family} focus={focus} map={map} update={update} {...rest} />;
}
