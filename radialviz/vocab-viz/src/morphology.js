/* ═══════════════════════════════════════════════════
   WORD PARTS
   Splits a lemma into prefix(es) + root + ending, using the family it sits in.

   The database stores one root per family and a free-text relation per member,
   not morpheme boundaries, so the split is worked out here. It is deliberately
   cautious: the root has to be found in the word, and whatever stands before it
   has to be made up entirely of known prefixes. When that fails the word is
   reported with less detail (or none) rather than with a guess.

   A server that reads the word-structure database sends the parts with each
   word (member.parts). Those are then used as they are and nothing is guessed.
   ═══════════════════════════════════════════════════ */

/* Colours for the parts of a word, shared by every view. Prefixes are
   pink; the root is the site's gold. */
export const PART_CLR = { pre: "#ee86d6", first: "#7fb3d8", root: "#dcb050", end: "#efe6d0" };

/** Accents, breathings and case removed; final sigma folded. Length-preserving
 *  for NFC Greek, so an index into bare(x) is an index into x. */
export const bare = (s) => [...(s || "").normalize("NFC")]
  .map(c => c.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace("ς", "σ") || c).join("");

const VOWEL = "αεηιουω";

/* canonical form → meaning, spellings before a consonant, spellings before a vowel */
const PREFIXES = {
  "ἀμφί": ["around, on both sides", ["αμφι"], ["αμφι", "αμφ"]],
  "ἀνά": ["up, back, again", ["ανα"], ["ανα", "αν"]],
  "ἀντί": ["against, in return", ["αντι"], ["αντι", "αντ", "ανθ"]],
  "ἀπό": ["away from", ["απο"], ["απ", "αφ", "απο"]],
  "διά": ["through, thoroughly", ["δια"], ["δι", "δια"]],
  "εἰς": ["into", ["εισ", "εσ"], ["εισ", "εσ"]],
  "ἐκ": ["out of, from", ["εκ"], ["εξ"]],
  "ἐν": ["in, on", ["εν", "εμ", "εγ", "ελ", "ερ"], ["εν"]],
  "ἐπί": ["on, upon, toward", ["επι"], ["επ", "εφ", "επι"]],
  "κατά": ["down, thoroughly", ["κατα"], ["κατ", "καθ", "κατα"]],
  "μετά": ["among, after; often change", ["μετα"], ["μετ", "μεθ", "μετα"]],
  "παρά": ["beside, beyond", ["παρα"], ["παρ", "παρα"]],
  "περί": ["around, about", ["περι"], ["περι"]],
  "πρό": ["before, forward", ["προ"], ["προ"]],
  "πρός": ["toward, in addition", ["προσ"], ["προσ"]],
  "σύν": ["with, together", ["συν", "συμ", "συγ", "συλ", "συρ", "συσ", "ξυν", "ξυμ", "ξυγ"], ["συν", "ξυν"]],
  "ὑπέρ": ["over, beyond", ["υπερ"], ["υπερ"]],
  "ὑπό": ["under", ["υπο"], ["υπ", "υφ", "υπο"]],
  "εὐ-": ["well, good", ["ευ"], ["ευ"]],
  "δυσ-": ["bad, hard", ["δυσ"], ["δυσ"]],
  "ἀ-": ["not, without", ["α"], ["αν", "α"]],
};
const SPELLINGS = [];
for (const [name, [gloss, cons, vow]] of Object.entries(PREFIXES)) {
  for (const s of new Set([...cons, ...vow]))
    SPELLINGS.push({ s, name, gloss, cons: cons.includes(s), vow: vow.includes(s) });
}
SPELLINGS.sort((a, b) => b.s.length - a.s.length);

/* An assimilated nasal only appears in front of the sounds that cause it. */
const ASSIM = { μ: "βπφμψ", γ: "γκχξ", λ: "λ", ρ: "ρ", σ: "σ" };
const assimOk = (p, next) => {
  if (p.name !== "σύν" && p.name !== "ἐν") return true;
  const last = p.s.at(-1);
  return last === "ν" ? !"βπφμψγκχξλ".includes(next) : (ASSIM[last] || "").includes(next);
};

/** Ways to read `front` (followed by `next`) purely as prefixes. `hint` is the
 *  member's relation text, which settles readings that spelling alone cannot. */
function readPrefixes(front, next, hint, isVerb, depth = 0) {
  if (!front) return [];
  if (depth > 3) return null;
  for (const want of [true, false]) {
    for (const p of SPELLINGS) {
      if (!front.startsWith(p.s)) continue;
      const hinted = hint.includes(bare(p.name).replace("-", ""));
      if (hinted !== want && p.s.length < 3) continue;
      const after = front[p.s.length] || next;
      const vowel = VOWEL.includes(after);
      if (vowel ? !p.vow : !p.cons) continue;
      if (!assimOk(p, after)) continue;
      // ἀν- before a vowel: "not" in nouns and adjectives, ἀνά in verbs,
      // unless the relation says otherwise.
      if (p.s === "αν") {
        const neg = /privative|prefix αν?(\s|-|$)/.test(hint) || (!isVerb && !/ανα/.test(hint));
        if (neg !== (p.name === "ἀ-")) continue;
      }
      // A bare α- in front of a verb is nearly always part of the stem.
      if (p.s === "α" && isVerb && !/privative|prefix α/.test(hint) && depth === 0 && front.length === 1) continue;
      const rest = readPrefixes(front.slice(p.s.length), next, hint, isVerb, depth + 1);
      if (rest) return [{ len: p.s.length, name: p.name, gloss: p.gloss }, ...rest];
    }
  }
  return null;
}

/** Dictionary form → stem: φέρω → φερ, τίθημι → τιθ, λόγος → λογ. */
const stemOf = (w) => {
  const b = bare(w).replace(/[^α-ω]/g, "");
  const s = b.replace(/(νυμι|υμι|ημι|ωμι|ομαι|αμαι|εω|αω|οω|ω|οσ|ον|ησ|ασ|ισ|υσ|ια|η|α|οι|αι)$/, "");
  return s.length >= 2 ? s : b;
};

const GRADES = [["ει", "(?:ει|οι|ι|ε)"], ["οι", "(?:ει|οι|ι)"], ["ευ", "(?:ευ|ου|υ)"], ["ου", "(?:ευ|ου|υ)"], ["αι", "(?:αι|η|α)"]];
const FINALS = [["γκχξ", "[γκχξ]"], ["βπφψ", "[βπφψμ]"], ["τδθσ", "[τδθσ]"]];

/** The stem allowing for vowel grade (λεγ/λογ) and final-consonant changes
 *  (γραφ/γραπ/γραμμ), so related words still match their root. */
function loosePattern(stem) {
  const cs = [...stem];
  let vi = -1;
  for (let i = cs.length - 1; i >= 0; i--) if (VOWEL.includes(cs[i])) { vi = i; break; }
  if (vi < 0 || stem.length < 3) return null;
  let start = vi, grade = "[αεοηω]";
  const pair = vi > 0 ? cs[vi - 1] + cs[vi] : "";
  const g = GRADES.find(([k]) => k === pair);
  if (g) { start = vi - 1; grade = g[1]; }
  else if (cs[vi] === "ι" || cs[vi] === "υ") grade = cs[vi] === "ι" ? "(?:ει|οι|ι)" : "(?:ευ|ου|υ)";
  const tail = cs.slice(vi + 1);
  if (!tail.length) return null;
  const last = tail.pop();
  const fin = FINALS.find(([k]) => k.includes(last));
  return new RegExp(cs.slice(0, start).join("") + grade + tail.join("") + (fin ? fin[1] : last), "g");
}

const ENDINGS = [
  [/(σισ|ξισ|ψισ|σια)$/, "noun", "makes an action noun"],
  [/(μα|μη|μοσ)$/, "noun", "the result of the action"],
  [/(τηρ|τωρ|τησ|ευσ|τισ|τρια)$/, "noun", "a person who does it"],
  [/(ιον|ιδιον|αριον|ισκοσ)$/, "noun", "often something small or related"],
  [/(οτησ|συνη|ια|εια)$/, "noun", "makes an abstract noun"],
  [/(τεοσ|τεον)$/, "", "must be done"],
  [/(τικοσ|ικοσ|ιμοσ)$/, "", "related to, suited to"],
  [/(τοσ|τη|τον)$/, "adjective", "done, or able to be done"],
  [/(αζω|ιζω|ευω|οω|εω|αω|αινω|υνω|αζομαι|ιζομαι|ευομαι|εομαι|αομαι|οομαι)$/, "verb", "makes a verb"],
  [/ωσ$/, "adverb", "makes an adverb"],
];
export function endingGloss(end, pos) {
  const b = bare(end);
  // λογ·οποιός, λογ·ογραφία: a second word joined on with -ο-, not a suffix
  if (/^ο[βγδζθκλμπρτφχψ]/.test(b) && b.length >= 5 && !/^ομ(αι|εν)/.test(b)) return "second word of the compound, with its ending";
  const hit = ENDINGS.find(([re, p]) => re.test(b) && (!p || p === pos));
  return hit ? hit[2] : pos ? `${pos} ending` : "ending";
}

const isAffix = (family) => family?.kind === "preposition" || family?.kind === "suffix";
const familyStems = new WeakMap();
function stemsFor(family) {
  let s = familyStems.get(family);
  if (s) return s;
  const members = family.members || [];
  const roots = members.filter(m => m.relation === "root").map(m => stemOf(m.lemma));
  const main = stemOf(family.root);
  // Some families mark several members as roots, compounds included. A "root"
  // that merely contains the family's own stem (παιδοποι- in ποι-) is not one.
  s = {
    exact: [...new Set([main, ...roots])]
      .filter(x => x.length >= 2 && (x === main || main.length < 3 || !x.includes(main)))
      .sort((a, b) => b.length - a.length),
  };
  s.loose = s.exact.map(loosePattern).filter(Boolean);
  familyStems.set(family, s);
  return s;
}

/** Parts from the database: [text, type, name, gloss, family id of a root]. */
function splitStored(member, family) {
  const parts = member.parts.map(([text, type, name, gloss, fam]) => ({
    text, type, name, gloss,
    kind: type === "prefix" ? "pre" : type === "root" && fam === family.id ? "root"
      : type === "root" || type === "element" ? "first" : "end",
  }));
  const at = parts.findIndex(p => p.kind === "root");
  let n = 0;
  while (parts[n]?.kind === "pre") n++;
  const join = (ps) => ps.map(p => p.text).join("");
  return {
    pre: parts.slice(0, n), first: at < 0 ? "" : join(parts.slice(n, at)),
    root: at < 0 ? "" : parts[at].text, end: join(parts.slice(at < 0 ? n : at + 1)),
    text: member.lemma, whole: false, parts,
  };
}

/**
 * @returns {{pre:{text,name,gloss}[], first:string, root:string, end:string, whole:boolean}}
 *   pre    known prefixes, outermost first
 *   first  an opening word of a compound (γραμματο- in γραμματοδιδάσκαλος)
 *   root   the part shared with the family
 *   end    everything after the root
 *   whole  true when the word could not be split
 *   parts  every part in order, when the database supplied them
 */
export function splitWord(member, family) {
  const lemma = (member?.lemma || "").normalize("NFC");
  const none = { pre: [], first: "", root: "", end: "", text: lemma, whole: true };
  if (!lemma || !family) return none;
  if (member.parts?.length) return splitStored(member, family);
  if (member.parts) return none;      // the database has no reading of it
  const b = bare(lemma), hint = bare(member.relation || ""), isVerb = member.pos === "verb";
  if (b.length !== lemma.length) return none;

  const build = (pre, first, at, len) => {
    let c = 0;
    const p = pre.map(x => ({ text: lemma.slice(c, c += x.len), name: x.name, gloss: x.gloss }));
    return { pre: p, first, root: lemma.slice(at, at + len), end: lemma.slice(at + len), text: lemma, whole: false };
  };

  if (family.kind === "suffix") {
    const at = b.lastIndexOf("ιζ");
    return at > 1 ? { ...none, whole: false, root: lemma.slice(0, at), end: lemma.slice(at) } : none;
  }
  if (family.kind === "preposition") {
    if (b === bare(family.root)) return none;      // the preposition itself
    for (const p of SPELLINGS) {
      if (p.name !== family.root.normalize("NFC") || !b.startsWith(p.s) || b.length <= p.s.length) continue;
      const after = b[p.s.length];
      if (!(VOWEL.includes(after) ? p.vow : p.cons) || !assimOk(p, after)) continue;
      return { ...build([{ len: p.s.length, name: p.name, gloss: p.gloss }], "", p.s.length, 0), root: lemma.slice(p.s.length), end: "" };
    }
    return none;
  }

  const { exact, loose } = stemsFor(family);
  // 1. the root itself, with nothing but prefixes in front
  for (const s of exact) for (let at = b.indexOf(s); at >= 0; at = b.indexOf(s, at + 1)) {
    const pre = readPrefixes(b.slice(0, at), s[0], hint, isVerb);
    if (pre) return build(pre, "", at, s.length);
  }
  // 2. the root in another vowel grade, same condition
  for (const re of loose) for (const m of b.matchAll(re)) {
    const pre = readPrefixes(b.slice(0, m.index), m[0][0], hint, isVerb);
    if (pre) return build(pre, "", m.index, m[0].length);
  }
  // 3. a compound: another word standing before the root
  for (const s of exact) {
    const at = b.lastIndexOf(s);
    if (s.length >= 3 && at >= 2) return build([], lemma.slice(0, at), at, s.length);
  }
  // 4. the relation names a prefix and the word starts with it
  if (/^(compound \(|prefix )/.test(hint)) {
    const named = hint.replace(/^(compound \(|prefix )/, "").replace(/[)\s-].*$/, "");
    const p = SPELLINGS.find(x => bare(x.name).replace("-", "") === named && b.startsWith(x.s)
      && (VOWEL.includes(b[x.s.length]) ? x.vow : x.cons));
    if (p && b.length - p.s.length >= 3) {
      const r = build([{ len: p.s.length, name: p.name, gloss: p.gloss }], "", p.s.length, 0);
      return { ...r, root: "", end: lemma.slice(p.s.length) };
    }
  }
  return none;
}

/** Verb endings in -ω and -ομαι count as the same formation. */
const kindOf = (s) => bare(s.end).replace(/(ομαι|ω)$/, "ω");

/** The chain of simpler family words this one is built on, ending with itself. */
export function buildSteps(member, family) {
  if (!member || !family || isAffix(family)) return member ? [member] : [];
  const members = family.members || [];
  const me = splitWord(member, family);
  const steps = [member];
  if (!member.parts && !me.whole && (me.pre.length || me.first) && me.root) {
    const key = (s) => s.pre.map(p => p.name).join(">");
    const all = members.filter(m => m.id !== member.id).map(m => [m, splitWord(m, family)]);
    const n = Math.max(me.pre.length, 1);
    for (let k = 1; k <= n; k++) {
      const want = me.pre.slice(k).map(p => p.name).join(">");
      const same = all.filter(([, s]) => !s.whole && !s.first && s.root && key(s) === want && kindOf(s) === kindOf(me) && bare(s.root) === bare(me.root));
      const hit = same.find(([m]) => m.pos === member.pos) || same[0];
      if (hit) steps.unshift(hit[0]);
    }
  }
  if (steps.length === 1) {
    // fall back to the parents recorded in the database
    const byId = new Map(members.map(m => [m.id, m])), seen = new Set([member.id]);
    let p = byId.get(member.parent_lemma_id);
    while (p && !seen.has(p.id)) { seen.add(p.id); steps.unshift(p); p = byId.get(p.parent_lemma_id); }
  }
  return steps;
}

/** Short name for a family: "Root: σκευ-" → "σκευ-", "λόγος family" → "λόγος". */
export function familyName(family) {
  if (family.kind === "preposition") return `${family.root.replace(/-$/, "")}-`;
  const name = (family.label || family.root || "").replace(/^Root:\s*/, "").replace(/\s+—.*$/, "").replace(/\s*\(.*$/, "").replace(/\s+family$/, "");
  return name || family.root || "family";
}

export const firstSense = (def) => {
  const s = (def || "").split(/[;,]/)[0].trim();
  // betacode leaking into a definition (a)mfi/) means it is not usable as a gloss
  return s && s.length <= 48 && !/[/\\=|*^]|[a-z][()]/i.test(s) ? s : "";
};

/** The word that best stands for a family: its most common root word. */
export const headWord = (family) => {
  const byCount = (a, b) => (b.total_occurrences || 0) - (a.total_occurrences || 0);
  const ms = family?.members || [];
  return ms.filter(m => m.relation === "root").sort(byCount)[0] || [...ms].sort(byCount)[0];
};

/** Meaning of the family's root, taken from its gloss or its root word. */
export function rootMeaning(family) {
  if (family?.gloss) return firstSense(family.gloss);
  const root = (family?.members || []).filter(m => m.relation === "root")
    .sort((a, b) => (b.total_occurrences || 0) - (a.total_occurrences || 0))[0];
  return firstSense(root?.short_def);
}

/** Character ranges for colouring: [text, "pre" | "first" | "root" | "end"]. */
export function segments(s) {
  if (s.whole) return [[s.text, "end"]];
  if (s.parts) return s.parts.map(p => [p.text, p.kind]);
  return [...s.pre.map(p => [p.text, "pre"]), [s.first, "first"], [s.root, "root"], [s.end, "end"]].filter(([t]) => t);
}
