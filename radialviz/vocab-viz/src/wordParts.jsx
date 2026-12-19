import { useMemo } from "react";
import { PART_CLR, firstSense, rootMeaning, splitWord, segments, buildSteps, endingGloss } from "./morphology.js";

/** A lemma on one line with its parts coloured. */
export function Word({ member, family }) {
  return (
    <span style={{ whiteSpace: "nowrap" }}>
      {segments(splitWord(member, family)).map(([t, k], i) => <span key={i} style={{ color: PART_CLR[k] }}>{t}</span>)}
    </span>
  );
}

const sharedRoot = (family) => {
  const n = family.members.length, meaning = rootMeaning(family);
  return `${meaning ? `${meaning}; ` : ""}root shared by ${n} word${n === 1 ? "" : "s"}`;
};

/** One row per part the database knows: both roots of a compound, each suffix. */
function storedRows(parts, member, family) {
  const rows = [];
  let held = "";                      // unexplained suffixes are shown with what follows them
  parts.forEach((p, i) => {
    const sense = firstSense(p.gloss), lead = sense ? `${sense}; ` : "";
    if (p.kind === "pre") rows.push([i, p.text, "pre", `${p.gloss} (${p.name})`]);
    else if (p.kind === "root") rows.push([i, p.text, "root", sharedRoot(family)]);
    else if (p.type === "root") rows.push([i, p.text, "first", `${lead}root of ${p.name}`]);
    else if (p.type === "element") rows.push([i, p.text, "first", p.name ? `${lead}from ${p.name}` : "another word in the compound"]);
    else if (p.type === "link") rows.push([i, p.text, "end", "joins the two words"]);
    else if (p.type === "suffix" && p.gloss) { rows.push([i, held + p.text, "end", `${p.gloss} (${p.name})`]); held = ""; }
    else if (p.type === "suffix" && i < parts.length - 1) held += p.text;
    else { rows.push([i, held + p.text, "end", held ? endingGloss(held + p.text, member.pos) : `${member.pos || "word"} ending`]); held = ""; }
  });
  return rows;
}

/** "Parts" and "Built in steps" for the word in focus. */
export function PartsBreakdown({ word, family, onSelect, dim, border, hover }) {
  const { member, split, steps } = useMemo(() => {
    const m = family?.members?.find(x => x.id === word?.id) || word;
    return { member: m, split: splitWord(m, family), steps: buildSteps(m, family) };
  }, [word, family]);
  if (!member) return null;

  const rows = split.parts ? storedRows(split.parts, member, family) : [];
  if (!split.parts) split.pre.forEach((p, i) => rows.push([`p${i}`, p.text, "pre", `${p.gloss} (${p.name})`]));
  if (split.first && !split.parts) rows.push(["f", split.first, "first", "first word of the compound"]);
  if (split.root && !split.parts) rows.push(["r", split.root, "root", family.kind ? "the word it is attached to" : sharedRoot(family)]);
  if (split.end && !split.parts) rows.push(["e", split.end, "end", split.root ? endingGloss(split.end, member.pos) : "rest of the word"]);
  const h3 = { fontSize: 13, fontWeight: 400, color: dim, margin: "0 0 3px" };

  return (
    <div data-testid="parts-panel">
      <h3 style={h3}>Parts</h3>
      {split.whole ? (
        <div style={{ fontSize: 14, color: dim, fontStyle: "italic" }}>
          {family?.kind ? "This is the word the family is built on."
            : "This word can’t be divided into parts automatically."}
        </div>
      ) : (
        <dl style={{ display: "grid", gridTemplateColumns: "auto minmax(0,1fr)", gap: "1px 12px", margin: 0, alignItems: "baseline" }}>
          {rows.map(([key, text, kind, gloss]) => [
            <dt key={key} style={{ fontSize: 18, color: PART_CLR[kind], whiteSpace: "nowrap" }}>{text}</dt>,
            <dd key={`${key}d`} style={{ margin: 0, fontSize: 14, lineHeight: 1.3 }}>{gloss}</dd>,
          ])}
        </dl>
      )}
      <h3 style={{ ...h3, marginTop: 10 }}>Built in steps</h3>
      {steps.length < 2 ? (
        <div style={{ fontSize: 14, color: dim, fontStyle: "italic" }}>
          {family && !split.whole && !split.pre.length && !split.first ? "This has no prefix to take off."
            : family ? "No simpler form of this word is in the family." : "This word isn’t in a family yet."}
        </div>
      ) : (
        <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {steps.map((s, i) => (
            <li key={s.id} style={{ borderTop: i ? `1px solid ${border}` : "none" }}>
              <button onClick={() => onSelect(s)} aria-current={s.id === member.id || undefined}
                onMouseEnter={e => { e.currentTarget.style.background = hover; }}
                onMouseLeave={e => { e.currentTarget.style.background = "none"; }}
                style={{
                  display: "flex", gap: 8, alignItems: "baseline", width: "100%", padding: "3px 4px",
                  background: "none", border: "none", cursor: "pointer", font: "inherit", textAlign: "left",
                }}>
                <span style={{ color: dim, fontSize: 12, width: 12 }}>{i + 1}</span>
                <span style={{ fontSize: 17, fontWeight: s.id === member.id ? 700 : 400 }}><Word member={s} family={family} /></span>
                <span style={{
                  flex: 1, minWidth: 0, color: dim, fontSize: 13, fontStyle: "italic",
                  overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                }}>{firstSense(s.short_def)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
