import { useState, useEffect, useRef, useCallback, useMemo, createContext, useContext } from "react";
import WordTree from "./WordTree.jsx";
import { Word, PartsBreakdown } from "./wordParts.jsx";
import './App.css';


import Flashcard from './components/flashcard';
import Perception from './components/perception';
import { ReactMediaRecorder } from "react-media-recorder";
import TeacherAssign from "./views/TeacherAssign.jsx";
import TeacherGrade from "./views/TeacherGrade.jsx";
import StudentAnswer from "./views/StudentAnswer.jsx";

import { getFieldsFromUrl } from "./lti/lti.js";
import { loadSearchIndex, loadFormsIndex, searchWords, isGreek } from "./wordSearch.js";



const ELIDE_SPEECH_TRAINING = import.meta.env.SKIP_SPEECH;

// VITE_API_BASE points a local test build at another server; live builds do not set it.
const BASE = import.meta.env.VITE_API_BASE || (import.meta.env.PROD ? "https://apiaws.glossalearn.com" : "http://127.0.0.1:8080");
const API = BASE + "/api";

const T = {
  bg: "#0e0d0b", surface: "#1a1815", raised: "#211f1a",
  hover: "#2f2d28", border: "#302c25", borderL: "#3d372e",
  text: "#c8bfa8", dim: "#8a7f6e", bright: "#efe6d0",
  gold: "#d4a843", goldDim: "#a68432", goldGlow: "rgba(212,168,67,0.10)",
  red: "#c4574a", blue: "#5a8fb4", green: "#6b9c6b",
  purple: "#8b6fa8", teal: "#5a9e94", orange: "#c4864a",
  rose: "#b4697a", cyan: "#5aafb4",
  font: "'EB Garamond',Georgia,serif",
  // Font size scale — bump everything up for readability
  xs: 13, sm: 14, md: 16, lg: 18, xl: 26,
};
const POS_CLR = {
  noun: T.gold, verb: T.blue, adjective: T.green, adverb: T.purple,
  pronoun: T.teal, preposition: T.orange, conjunction: T.rose,
  particle: T.cyan, article: T.dim, "": T.dim,
};

/* Affix cards (prefix/suffix) are deliberately OFF the gold-and-blue palette
   the tree uses for lemmas. They are not words in the family — they are the
   morpheme the word carries — so they get their own magenta so the eye reads
   them as a different kind of thing at a glance. */
const AFFIX_CLR = "#e05fc4";
const AFFIX_DIM = "#a8608f";

const DERIVATION_ORDER = [
  'deverbal_action', 'deverbal_agent', 'deverbal_instrument',
  'verbal_adj_passive', 'verbal_adj_active',
  'denominal_verb', 'denominal_adj',
  'deadjectival_noun', 'deadjectival_verb',
  'compound_verb', 'compound_noun', 'compound_adj', 'compound_adv',
];

const DERIVATION_COLORS = {
  deverbal_action: '#e8854a',
  deverbal_agent: '#d4a84b',
  deverbal_instrument: '#c9bf52',
  verbal_adj_passive: '#5db87a',
  verbal_adj_active: '#3da89a',
  denominal_verb: '#5598d4',
  denominal_adj: '#7478c8',
  deadjectival_noun: '#9e6cc8',
  deadjectival_verb: '#b85ca8',
  compound_verb: '#7a8694',
  compound_noun: '#95a0ab',
  compound_adj: '#abb4bc',
  compound_adv: '#bfc6cc',
  default: '#606570',
};

const DERIVATION_LABELS = {
  deverbal_action: 'Action Nouns',
  deverbal_agent: 'Agent Nouns',
  deverbal_instrument: 'Instrument Nouns',
  verbal_adj_passive: 'Passive Verbal Adj.',
  verbal_adj_active: 'Active Verbal Adj.',
  denominal_verb: 'Denominal Verbs',
  denominal_adj: 'Denominal Adj.',
  deadjectival_noun: 'Deadjectival Nouns',
  deadjectival_verb: 'Deadjectival Verbs',
  compound_verb: 'Compound Verbs',
  compound_noun: 'Compound Nouns',
  compound_adj: 'Compound Adj.',
  compound_adv: 'Compound Adverbs',
};

/* ═══════════════════════════════════════════════════
   GLOBAL LOADING BAR
   Thin animated gold bar at top of viewport.
   ═══════════════════════════════════════════════════ */
const LoadingContext = createContext({ start: () => { }, stop: () => { } });

function useLoadingTracker() {
  const countRef = useRef(0);
  const [visible, setVisible] = useState(false);
  const timerRef = useRef(null);

  const start = useCallback(() => {
    countRef.current++;
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    setVisible(true);
  }, []);

  const stop = useCallback(() => {
    countRef.current = Math.max(0, countRef.current - 1);
    if (countRef.current === 0) {
      // Keep bar visible for 300ms minimum to avoid flash
      timerRef.current = setTimeout(() => { setVisible(false); timerRef.current = null; }, 300);
    }
  }, []);

  return { visible, start, stop };
}

function LoadingBar({ visible }) {
  if (!visible) return null;
  return (
    <div style={{
      position: "fixed", top: 0, left: 0, right: 0, height: 3, zIndex: 9999,
      background: T.border, overflow: "hidden",
    }}>
      <div style={{
        height: "100%", background: `linear-gradient(90deg, transparent, ${T.gold}, transparent)`,
        width: "40%",
        animation: "loadbar 1.2s ease-in-out infinite",
      }} />
      <style>{`@keyframes loadbar { 0% { transform: translateX(-100%); } 100% { transform: translateX(350%); } }`}</style>
    </div>
  );
}

function useApi(url, loadingCtx) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!url) { setData(null); return; }
    let c = false;
    setLoading(true);
    if (loadingCtx) loadingCtx.start();
    fetch(url).then(r => r.json()).then(d => { if (!c) setData(d); })
      .catch(() => { }).finally(() => {
        if (!c) setLoading(false);
        if (loadingCtx) loadingCtx.stop();
      });
    return () => { c = true; };
  }, [url]);
  return { data, loading };
}

/* ═══════════════════════════════════════════════════
   GUIDED TOUR
   Popovers anchored to actual UI elements via
   data-tour="stepId" attributes.
   ═══════════════════════════════════════════════════ */
const TOUR_STEPS = [
  {
    id: "welcome",
    title: "Welcome to ΓΛΩΣΣΑ",
    body: "This tool helps you explore Ancient Greek vocabulary through etymological family trees. Let's take a quick tour of the main features!",
    anchor: null, // centered on screen
  },
  {
    id: "search",
    title: "Search for Greek Words",
    body: "Type a Greek word (accents are optional) or an English meaning such as horse. As you type, matching English meanings and Greek words appear below — click a meaning to narrow the list, or click a word (or press Enter) to explore its family tree.",
    anchor: "tour-search", place: "below",
  },
  {
    id: "works",
    title: "Works & Authors",
    body: "Browse by author and text. Expand an author to see their works, then select one to filter the vocabulary to words from that text.",
    anchor: "tour-works", place: "right",
  },
  {
    id: "wordlist",
    title: "Vocabulary Word List",
    body: "All the words for your selected works appear here. Sort by frequency or alphabetically, filter by part of speech (the colored dots), and click any word to see its family.",
    anchor: "tour-wordlist", place: "right",
  },
  {
    id: "scope",
    title: "All Works vs. This Work",
    body: "When you have a work selected, toggle between \"All Works\" (every occurrence across the corpus) and \"This Work\" (only occurrences in the selected text).",
    anchor: "tour-scope", place: "below",
  },
  {
    id: "family",
    title: "Family Tree",
    body: "The center panel shows the family of the selected word, from its root on the left to its words on the right. Prefixes are pink, roots are gold and endings are white. Click a group to open it, or click any word to see its parts and details on the right. Blue cards are related families: click one to open it beside this one. Drag to move, scroll to zoom, and use See all to view every family you have opened.",
    anchor: "tour-family", place: "left",
  },
  {
    id: "details",
    title: "Word Details — Forms, Sents & Pronounce",
    body: "The right panel shows the parts of the word and how it was built, step by step. Below that are tabs: Forms shows all morphological forms, Sents shows example sentences from texts, and Pronounce lets you practice speaking the word aloud.",
    anchor: "tour-details", place: "left",
  },
];

function GuidedTour({ step, onNext, onBack, onClose }) {
  const s = TOUR_STEPS[step];
  const [pos, setPos] = useState(null);
  const popoverRef = useRef(null);
  const animKey = useRef(0);

  // Recalculate position when step changes
  useEffect(() => {
    animKey.current++;
    if (!s || !s.anchor) { setPos(null); return; }
    const el = document.querySelector(`[data-tour="${s.anchor}"]`);
    if (!el) { setPos(null); return; }

    const update = () => {
      const r = el.getBoundingClientRect();
      setPos({ top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height });
    };
    update();
    // Update on scroll/resize
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => { window.removeEventListener("resize", update); window.removeEventListener("scroll", update, true); };
  }, [step, s]);

  if (!s) return null;

  const isCentered = !s.anchor;
  const CARD_W = 320;
  const GAP = 12;

  // Compute popover style
  let popStyle = {};
  if (isCentered) {
    popStyle = { top: "50%", left: "50%", transform: "translate(-50%, -50%)" };
  } else if (pos) {
    const place = s.place || "right";
    if (place === "below") {
      popStyle = { top: pos.bottom + GAP, left: Math.max(8, pos.left + pos.width / 2 - CARD_W / 2) };
    } else if (place === "right") {
      popStyle = { top: Math.max(8, pos.top), left: pos.right + GAP };
    } else if (place === "left") {
      popStyle = { top: Math.max(8, pos.top), left: Math.max(8, pos.left - CARD_W - GAP) };
    }
    // Clamp to viewport
    if (popStyle.left + CARD_W > window.innerWidth - 8) popStyle.left = window.innerWidth - CARD_W - 8;
    if (popStyle.top + 300 > window.innerHeight - 8) popStyle.top = window.innerHeight - 308;
  } else {
    // Fallback if element not found — center
    popStyle = { top: "50%", left: "50%", transform: "translate(-50%, -50%)" };
  }

  // Highlight rect for the anchor element
  const highlightStyle = pos && !isCentered ? {
    position: "fixed", zIndex: 10001, pointerEvents: "none",
    top: pos.top - 4, left: pos.left - 4,
    width: pos.width + 8, height: pos.height + 8,
    border: `2px solid ${T.gold}`, borderRadius: 6,
    boxShadow: `0 0 0 9999px rgba(0,0,0,0.45), 0 0 20px ${T.goldGlow}`,
  } : null;

  return (
    <>
      {/* Backdrop — click to dismiss */}
      {isCentered && <div onClick={onClose} style={{
        position: "fixed", inset: 0, zIndex: 10000, background: "rgba(0,0,0,0.5)",
      }} />}
      {!isCentered && <div onClick={onClose} style={{
        position: "fixed", inset: 0, zIndex: 10000, background: "transparent",
      }} />}
      {/* Highlight ring around target element */}
      {highlightStyle && <div style={highlightStyle} />}
      {/* Popover card */}
      <div ref={popoverRef} key={animKey.current} style={{
        position: "fixed", ...popStyle,
        zIndex: 10002, width: CARD_W,
        background: T.raised, border: `1px solid ${T.goldDim}`, borderRadius: 8,
        padding: "20px 22px 16px",
        boxShadow: `0 8px 32px rgba(0,0,0,.6), 0 0 0 1px ${T.border}`,
        fontFamily: T.font,
        animation: "tourFadeIn 0.25s ease-out",
      }}>
        {/* Step indicator */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <span style={{ fontSize: 11, color: T.goldDim, fontFamily: T.mono, letterSpacing: 1 }}>
            STEP {step + 1} OF {TOUR_STEPS.length}
          </span>
          <button onClick={onClose} style={{
            background: "none", border: "none", color: T.dim, fontSize: 16,
            cursor: "pointer", padding: "0 2px", lineHeight: 1,
          }}>&times;</button>
        </div>
        {/* Title */}
        <div style={{ fontSize: T.lg, fontWeight: 700, color: T.bright, marginBottom: 8 }}>{s.title}</div>
        {/* Body */}
        <div style={{ fontSize: T.sm, color: T.text, lineHeight: 1.6, marginBottom: 16 }}>{s.body}</div>
        {/* Progress dots */}
        <div style={{ display: "flex", gap: 5, marginBottom: 14 }}>
          {TOUR_STEPS.map((_, i) => (
            <div key={i} style={{
              width: 8, height: 8, borderRadius: "50%",
              background: i === step ? T.gold : T.border,
              transition: "background 0.2s",
            }} />
          ))}
        </div>
        {/* Buttons */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <button onClick={onClose} style={{
            background: "none", border: "none", color: T.dim, fontSize: 12,
            cursor: "pointer", fontFamily: T.font, textDecoration: "underline",
          }}>Turn off tour</button>
          <div style={{ display: "flex", gap: 8 }}>
            {step > 0 && (
              <button onClick={onBack} style={{
                background: T.surface, border: `1px solid ${T.borderL}`, borderRadius: 4,
                padding: "5px 14px", color: T.text, fontSize: 13, cursor: "pointer", fontFamily: T.font,
              }}>Back</button>
            )}
            <button onClick={onNext} style={{
              background: T.gold, border: "none", borderRadius: 4,
              padding: "5px 14px", color: T.bg, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: T.font,
            }}>{step < TOUR_STEPS.length - 1 ? "Next" : "Finish"}</button>
          </div>
        </div>
      </div>
      <style>{`@keyframes tourFadeIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }`}</style>
    </>
  );
}

/* ═══════════════════════════════════════════════════
   COLLAPSIBLE PANEL WRAPPER
   Collapsed: 40px strip with vertical label.
   Expanded: full width on hover.
   ═══════════════════════════════════════════════════ */
function CollapsiblePanel({ side, label, expandedWidth, children, pinned, onTogglePin }) {
  const [hovered, setHovered] = useState(false);
  const open = pinned || hovered;

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        width: open ? expandedWidth : 40,
        minWidth: open ? expandedWidth : 40,
        transition: "width 0.25s ease, min-width 0.25s ease",
        borderLeft: side === "right" ? `1px solid ${T.border}` : "none",
        borderRight: side === "left" ? `1px solid ${T.border}` : "none",
        display: "flex", flexDirection: "column", overflow: "hidden",
        position: "relative", flexShrink: 0, zIndex: open ? 10 : 1,
        background: T.bg,
      }}>
      {/* Collapsed label */}
      {!open && (
        <div style={{
          position: "absolute", inset: 0, display: "flex",
          alignItems: "center", justifyContent: "center", cursor: "pointer",
        }}>
          <span style={{
            writingMode: "vertical-rl", textOrientation: "mixed",
            fontSize: 13, color: T.goldDim, letterSpacing: 2, fontFamily: T.font,
            transform: side === "left" ? "rotate(180deg)" : "none",
          }}>{label}</span>
        </div>
      )}
      {/* Expanded content */}
      <div style={{
        display: open ? "flex" : "none", flexDirection: "column",
        height: "100%", overflow: "hidden", width: expandedWidth,
      }}>
        {/* Panel header with pin button */}
        <div style={{
          padding: "6px 10px", borderBottom: `1px solid ${T.border}`,
          display: "flex", alignItems: "center", justifyContent: "space-between",
          flexShrink: 0,
        }}>
          <span style={{ fontSize: 13, color: T.goldDim, letterSpacing: 1, textTransform: "uppercase" }}>
            {label}</span>
          {onTogglePin && <button onClick={onTogglePin} title={pinned ? "Unpin" : "Pin open"} style={{
            background: "none", border: "none", cursor: "pointer",
            color: pinned ? T.gold : T.dim, fontSize: 14, padding: "0 4px",
          }}>{pinned ? "📌" : "📎"}</button>}
        </div>
        {children}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════
   WORKS SELECTOR
   ═══════════════════════════════════════════════════ */
function WorkSelector({ authors, works, selectedAuthors, selectedWorks, onToggleAuthor, onToggleWork }) {
  const [expanded, setExpanded] = useState(new Set());
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("corpus"); // "corpus" | "alpha"

  const filtered = useMemo(() => {
    let list = authors;
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(a =>
        a.author.toLowerCase().includes(q) ||
        (works[a.author] || []).some(w => (w.title || "").toLowerCase().includes(q))
      );
    }
    if (sortBy === "alpha") {
      list = [...list].sort((a, b) => a.author.localeCompare(b.author));
    }
    return list;
  }, [authors, works, search, sortBy]);

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, overflow: "hidden" }}>
      <div style={{ padding: "6px 8px", borderBottom: `1px solid ${T.border}`, display: "flex", gap: 4 }}>
        <input value={search} onChange={e => setSearch(e.target.value)}
          placeholder="Filter..."
          style={{
            flex: 1, background: T.surface, border: `1px solid ${T.borderL}`,
            borderRadius: 4, padding: "4px 7px", color: T.text, fontSize: 14,
            fontFamily: T.font, outline: "none"
          }} />
        <select value={sortBy} onChange={e => setSortBy(e.target.value)}
          style={{
            background: T.surface, border: `1px solid ${T.borderL}`,
            borderRadius: 4, padding: "4px", color: T.text, fontSize: 12,
            fontFamily: T.font, cursor: "pointer"
          }}>
          <option value="corpus">Size</option>
          <option value="alpha">A-Z</option>
        </select>
      </div>
      <div style={{ flex: 1, overflowY: "auto" }}>
        {filtered.map(a => {
          const authorWorks = works[a.author] || [];
          const exp = expanded.has(a.author);
          const selectedCount = authorWorks.filter(w => selectedWorks.has(w.id)).length;
          return (
            <div key={a.author}>
              <div onClick={() => {
                const n = new Set(expanded);
                n.has(a.author) ? n.delete(a.author) : n.add(a.author);
                setExpanded(n);
              }}
                style={{
                  display: "flex", alignItems: "center", gap: 6, padding: "5px 10px", fontSize: 16,
                  cursor: "pointer", userSelect: "none"
                }}
                onMouseEnter={e => { e.currentTarget.style.background = T.hover; }}
                onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}>
                <span style={{ color: T.dim, fontSize: 12, width: 14, textAlign: "center", flexShrink: 0 }}>
                  {exp ? "▾" : "▸"}</span>
                <span style={{
                  color: selectedCount > 0 ? T.gold : T.text, fontWeight: selectedCount > 0 ? 600 : 400,
                  flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap"
                }}>
                  {a.author}</span>
                <span style={{ color: T.dim, fontSize: 13, fontFamily: T.mono, flexShrink: 0 }}>
                  {selectedCount > 0 ? `${selectedCount}/` : ""}{a.work_count}</span>
              </div>
              {exp && authorWorks.map(w => {
                const ws = selectedWorks.has(w.id);
                return (
                  <label key={w.id} style={{
                    display: "flex", alignItems: "center", gap: 6,
                    padding: "4px 10px 4px 34px", cursor: "pointer", fontSize: 15
                  }}>
                    <input type="checkbox" checked={ws}
                      onChange={() => onToggleWork(w.id)} style={{ accentColor: T.gold, flexShrink: 0 }} />
                    <span style={{
                      color: ws ? T.bright : T.dim,
                      overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap"
                    }}>
                      {w.title || w.work_code}</span>
                  </label>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════
   WORD LIST
   ═══════════════════════════════════════════════════ */
const POS_LIST = ["noun", "verb", "adjective", "adverb", "pronoun", "preposition", "conjunction", "particle", "article"];

/* Part-of-speech filter for the family tree. Multiple chips can be active at
   once, and an empty selection means "show everything" — the same convention
   the word list uses. Only parts of speech actually present in this family get
   a chip, so the bar stays short instead of listing nine dead options. */
function VizPosFilter({ members, filter, onToggle, onClear }) {
  const counts = useMemo(() => {
    const c = new Map();
    (members || []).forEach(m => {
      const p = m.pos || "";
      if (p) c.set(p, (c.get(p) || 0) + 1);
    });
    return c;
  }, [members]);

  const present = POS_LIST.filter(p => counts.has(p));
  if (present.length < 2) return null;   // nothing meaningful to filter between

  return (
    <div data-tour="tour-posfilter"
      style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 4 }}>
      <span style={{ fontSize: 11, color: T.dim }}>Show:</span>
      {present.map(pos => {
        const active = filter.has(pos);
        const clr = POS_CLR[pos] || T.dim;
        return (
          <button key={pos} onClick={() => onToggle(pos)}
            title={`${counts.get(pos)} ${pos}${counts.get(pos) === 1 ? "" : "s"} in this family`}
            style={{
              padding: "2px 8px", borderRadius: 3, fontSize: 11, fontWeight: 600,
              letterSpacing: .3, cursor: "pointer", fontFamily: T.font,
              background: active ? clr : "transparent",
              color: active ? T.bg : clr,
              border: `1px solid ${active ? clr : T.borderL}`,
              // Once anything is picked, unpicked chips recede so the
              // active selection reads at a glance.
              opacity: active || filter.size === 0 ? 1 : 0.5,
            }}>
            {pos}
            <span style={{ opacity: .65, marginLeft: 4, fontFamily: T.mono }}>{counts.get(pos)}</span>
          </button>
        );
      })}
      {filter.size > 0 && (
        <button onClick={onClear}
          style={{
            padding: "2px 8px", borderRadius: 3, fontSize: 11, fontWeight: 600,
            cursor: "pointer", fontFamily: T.font, background: "transparent",
            color: T.dim, border: `1px solid ${T.borderL}`,
          }}>clear</button>
      )}
    </div>
  );
}

function StyledInput({ searchQ, onSearchChange, placeholder }) {
  return (
    <input value={searchQ} onChange={e => onSearchChange(e.target.value)}
      placeholder={placeholder}
      style={{
        flex: 1, background: T.surface, border: `1px solid ${T.borderL}`,
        borderRadius: 4, padding: "4px 7px", color: T.text, fontSize: 14,
        fontFamily: T.font, outline: "none"
      }} />
  )
}

function WordList({ vocab, selectedId, onSelect, sort, onSortChange, searchQ, onSearchChange, loading, posFilter, onPosFilterChange, totalCount, canLoadMore, onLoadMore }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, overflow: "hidden" }}>
      <div style={{ padding: "6px 8px", borderBottom: `1px solid ${T.border}`, display: "flex", gap: 4 }}>
        <StyledInput placeholder={"Search..."} searchQ={searchQ} onSearchChange={onSearchChange} />
        <select value={sort} onChange={e => onSortChange(e.target.value)}
          style={{
            background: T.surface, border: `1px solid ${T.borderL}`,
            borderRadius: 4, padding: "4px", color: T.text, fontSize: 12,
            fontFamily: T.font, cursor: "pointer"
          }}>
          <option value="frequency">Freq</option>
          <option value="alpha">A-Z</option>
        </select>
      </div>
      {/* POS filter chips */}
      <div style={{
        padding: "4px 8px", borderBottom: `1px solid ${T.border}`,
        display: "flex", flexWrap: "wrap", gap: 3
      }}>
        {POS_LIST.map(pos => {
          const active = posFilter.has(pos);
          const clr = POS_CLR[pos] || T.dim;
          return (
            <button key={pos} onClick={() => onPosFilterChange(pos)}
              style={{
                padding: "2px 7px", borderRadius: 3, fontSize: 11, fontWeight: 600,
                letterSpacing: .3, cursor: "pointer", fontFamily: T.font,
                background: active ? clr : "transparent",
                color: active ? T.bg : clr,
                border: `1px solid ${active ? clr : T.borderL}`,
                opacity: active ? 1 : 0.6,
              }}>{pos.slice(0, 4)}</button>
          );
        })}
      </div>
      <div style={{ flex: 1, overflowY: "auto" }}>
        {loading && <div style={{ padding: 12, color: T.dim, fontSize: 14, textAlign: "center" }}>Loading...</div>}
        {vocab.map(w => (
          <div key={w.id} onClick={() => onSelect(w)}
            onMouseEnter={e => { if (selectedId !== w.id) e.currentTarget.style.background = T.hover; }}
            onMouseLeave={e => { if (selectedId !== w.id) e.currentTarget.style.background = "transparent"; }}
            style={{
              display: "flex", alignItems: "baseline", gap: 5,
              padding: "6px 10px", cursor: "pointer", fontSize: 17,
              background: selectedId === w.id ? T.goldGlow : "transparent",
              borderLeft: selectedId === w.id ? `3px solid ${T.gold}` : "3px solid transparent",
            }}>
            <span style={{
              fontFamily: T.font,
              color: selectedId === w.id ? T.gold : T.bright,
              fontWeight: selectedId === w.id ? 700 : 400,
              flex: 1, minWidth: 0, wordBreak: "break-word",
            }}>{w.lemma}</span>
            <span style={{ fontSize: 13, color: POS_CLR[w.pos] || T.dim, flexShrink: 0 }}>{w.pos}</span>
            <span style={{ fontSize: 13, color: T.dim, fontFamily: T.mono, flexShrink: 0 }}>
              {w.work_freq || w.total_occurrences}</span>
          </div>
        ))}
        {!loading && vocab.length === 0 && (
          <div style={{ padding: 16, textAlign: "center", color: T.dim, fontSize: 14, fontStyle: "italic" }}>
            Select works to see vocabulary</div>
        )}
      </div>
      <div style={{
        padding: "4px 10px", borderTop: `1px solid ${T.border}`, fontSize: 12, color: T.dim, flexShrink: 0,
        display: "flex", alignItems: "center", justifyContent: "space-between"
      }}>
        <span>{vocab.length}{totalCount > vocab.length ? ` of ${totalCount}` : ""} words</span>
        {canLoadMore && (
          <button onClick={onLoadMore} style={{
            background: T.gold, border: "none", borderRadius: 3, padding: "2px 8px",
            color: T.bg, fontSize: 11, fontWeight: 600, cursor: "pointer",
          }}>Load more</button>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════
   SENTENCES TAB (inside FormsPanel)
   ═══════════════════════════════════════════════════ */
function SentencesTab({ lemmaId, lemma, works, activeWorkId }) {
  const [sentence, setSentence] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);

  const loadSentence = useCallback((off) => {
    if (!lemmaId || !activeWorkId) return;
    setLoading(true);
    fetch(`${API}/lemma/${lemmaId}/sentences?work_id=${activeWorkId}&limit=1&offset=${off}`)
      .then(r => r.json())
      .then(d => {
        setTotal(d.total || 0);
        if (d.sentences?.length > 0) { setSentence(d.sentences[0]); setError(null); }
        else setError("No sentence found for this lemma in the selected work.");
      })
      .catch(() => setError("Failed to load sentence."))
      .finally(() => setLoading(false));
  }, [lemmaId, activeWorkId]);

  // Auto-load first sentence when lemma or work changes
  useEffect(() => {
    setSentence(null);
    setError(null);
    setOffset(0);
    setTotal(0);
    if (!lemmaId || !activeWorkId) {
      setError("Select a work on the left to see an example sentence.");
      return;
    }
    loadSentence(0);
  }, [lemmaId, activeWorkId, loadSentence]);

  const nextSentence = () => {
    const next = (offset + 1) % total; // cycle back to 0
    setOffset(next);
    loadSentence(next);
  };

  if (loading) return <div style={{ color: T.dim, fontSize: 13, paddingTop: 8 }}>Loading...</div>;

  if (error) return <div style={{ color: T.dim, fontSize: 13, fontStyle: "italic", paddingTop: 8 }}>{error}</div>;

  if (!sentence) return null;

  return (
    <div style={{ paddingTop: 6 }}>
      <div style={{ fontSize: 11, color: T.goldDim, letterSpacing: 0.5, marginBottom: 4 }}>
        {sentence.work_author}, <em>{sentence.work_title}</em> {sentence.passage && `(${sentence.passage})`}
      </div>
      <div style={{ fontSize: 19, color: T.bright, fontFamily: T.font, lineHeight: 1.7 }}>
        {sentence.text}
      </div>
      {total > 1 && (
        <button onClick={nextSentence}
          style={{
            marginTop: 8, padding: "5px 12px", background: T.raised, color: T.gold,
            border: `1px solid ${T.border}`, borderRadius: 4, fontSize: 11, fontFamily: T.font,
            cursor: "pointer"
          }}>
          Another sentence ({offset + 1}/{total})
        </button>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════
   FORMS / DETAIL PANEL
   ═══════════════════════════════════════════════════ */
function FormsPanel({ lemmaId, workId, scope, language, word, family, onSelectMember }) {
  const activeWorkId = scope === "work" && workId ? workId : null;
  // we need to relocate all of these to some 'api' file/directory
  // this is not scalable
  // why? this tightly couples logic unpacking whatever was returned from the api to component level code
  // ideally, we'd have types and autocomplete and all of that joy coming from those api files
  const url = lemmaId
    ? `${API}/lemma/${lemmaId}${activeWorkId ? `?work_id=${activeWorkId}` : ""}`
    : null;
  const { data: fetched } = useApi(url);
  // Never show the previous word's forms under the new word's name.
  const data = fetched?.id === lemmaId ? fetched : null;
  const partsFamily = family?.members?.some(m => m.id === lemmaId) ? family : (data?.family || null);
  const [tab, setTab] = useState("forms");
  useEffect(() => setTab("forms"), [lemmaId]);

  const groupedForms = useMemo(() => {
    if (!data?.forms) return [];
    const groups = new Map();
    data.forms.forEach(f => {
      const key = [f.pos, f.tense, f.mood, f.voice].filter(Boolean).join(" ") || "other";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    });
    return [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [data?.forms]);

  if (!lemmaId) return (
    <div style={{
      display: "flex", alignItems: "center", justifyContent: "center",
      height: "100%", color: T.dim, fontSize: 14, fontStyle: "italic", padding: 16, textAlign: "center"
    }}>
      Click a word to see details</div>
  );
  const head = data || word || {};
  const header = <>
    <div style={{ padding: "12px 14px 8px", borderBottom: `1px solid ${T.border}`, flexShrink: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
        <span style={{ fontSize: 24, fontWeight: 700, fontFamily: T.font }}>
          <Word member={partsFamily?.members.find(m => m.id === lemmaId) || head} family={partsFamily} /></span>
        <span style={{ fontSize: 13, color: POS_CLR[head.pos] || T.dim, fontWeight: 600 }}>{head.pos}</span>
        <span style={{ fontSize: 11, color: T.dim, fontFamily: T.mono }}>
          {data ? `#${data.frequency_rank} · ` : ""}×{head.total_occurrences?.toLocaleString()}</span>
      </div>
      {head.short_def && (
        <div style={{ fontSize: 13, color: T.dim, fontStyle: "italic", marginTop: 2, lineHeight: 1.4 }}>
          {head.short_def.slice(0, 100)}</div>
      )}
    </div>
    {(partsFamily || data) && (
      <div style={{ padding: "8px 14px 10px", borderBottom: `1px solid ${T.border}`, flexShrink: 0, maxHeight: "46%", overflowY: "auto" }}>
        <PartsBreakdown word={head} family={partsFamily} onSelect={onSelectMember}
          dim="#a3977f" border={T.border} hover={T.hover} />
      </div>
    )}
  </>;
  if (!data) return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
      {header}
      <div style={{ padding: 16, textAlign: "center", color: T.dim }}>Loading...</div>
    </div>
  );

  let tabs = [
    { id: "forms", label: "Forms", n: data.forms?.length || 0 },
    { id: "works", label: "Works", n: data.top_works?.length || 0 },
    { id: "defs", label: "Defs", n: data.definitions?.length || 0 },
    { id: "sents", label: "Sents" },
    { id: "production", label: "Pronounce" },
  ];

  if (ELIDE_SPEECH_TRAINING) {
    tabs = [
      { id: "forms", label: "Forms", n: data.forms?.length || 0 },
      { id: "works", label: "Works", n: data.top_works?.length || 0 },
      { id: "defs", label: "Defs", n: data.definitions?.length || 0 },
      { id: "sents", label: "Sents" },
    ];
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
      {header}

      {/* Tabs */}
      <div data-tour="tour-details" style={{ display: "flex", borderBottom: `1px solid ${T.border}`, flexShrink: 0 }}>
        {tabs.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)} style={{
            flex: 1, padding: "7px 0", background: "none", border: "none",
            borderBottom: tab === t.id ? `2px solid ${T.gold}` : "2px solid transparent",
            color: tab === t.id ? T.gold : T.dim,
            fontSize: 12, fontFamily: T.font, letterSpacing: .6, cursor: "pointer",
          }}>
            {t.label.toUpperCase()}
            {t.n > 0 && <span style={{ opacity: .5, marginLeft: 2 }}>({t.n})</span>}
          </button>
        ))}
      </div>

      {/* Content */}
      <div style={{ flex: 1, overflowY: "auto", padding: "8px 12px" }}>
        {tab === "forms" && (
          <div>
            {groupedForms.map(([group, forms], gi) => (
              <div key={gi} style={{ marginBottom: 10 }}>
                <div style={{
                  fontSize: 11, color: T.goldDim, letterSpacing: 1, marginBottom: 3,
                  textTransform: "uppercase"
                }}>{group}</div>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <tbody>
                    {forms.map((f, fi) => (
                      <tr key={fi} style={{ borderBottom: `1px solid ${T.border}` }}>
                        <td style={{ padding: "3px 4px", color: T.bright, fontFamily: T.font, fontSize: 14, fontWeight: 500 }}>{f.form}</td>
                        <td style={{ padding: "3px 4px", color: T.dim, fontSize: 11 }}>
                          {[f.person, f.number, f.gender, f.gram_case, f.degree].filter(Boolean).join(", ")}</td>
                        <td style={{ padding: "3px 2px", color: T.dim, fontSize: 11, fontFamily: T.mono, textAlign: "right" }}>{f.morph_tag}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
            {groupedForms.length === 0 && (
              <div style={{ color: T.dim, fontSize: 13, fontStyle: "italic" }}>No forms recorded</div>
            )}
          </div>
        )}

        {tab === "works" && (data.top_works || []).map((w, i) => (
          <div key={i} style={{
            display: "flex", alignItems: "baseline", gap: 6, padding: "3px 0",
            borderBottom: `1px solid ${T.border}`
          }}>
            <span style={{ fontFamily: T.mono, fontSize: 12, color: T.gold, minWidth: 42, textAlign: "right" }}>×{w.count}</span>
            <span style={{ fontSize: 14, color: T.bright }}>{w.author}</span>
            <span style={{ fontSize: 13, color: T.dim, fontStyle: "italic" }}>{w.title}</span>
          </div>
        ))}

        {tab === "defs" && (
          <div>
            {data.definitions?.length > 0 ? data.definitions.map((d, i) => (
              <div key={i} style={{ borderBottom: `1px solid ${T.border}`, paddingBottom: 6, marginBottom: 6 }}>
                <div style={{ fontSize: 11, color: T.goldDim, letterSpacing: 1, marginBottom: 2 }}>{d.source?.toUpperCase()}</div>
                <div style={{ fontSize: 13, color: T.text, lineHeight: 1.5 }}>{(d.short_def || d.definition || "").slice(0, 400)}</div>
              </div>
            )) : data.lsj_def ? (
              <div style={{ fontSize: 13, color: T.text, lineHeight: 1.5 }}>{data.lsj_def.slice(0, 600)}</div>
            ) : (
              <div style={{ color: T.dim, fontSize: 13, fontStyle: "italic" }}>No definitions</div>
            )}
          </div>
        )}

        {tab === "sents" && <SentencesTab lemmaId={lemmaId} lemma={data.lemma} works={data.top_works} activeWorkId={activeWorkId || workId} />}
        {tab === "production" && <ProductionTraining language={2} toPronounce={data.lemma} />}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════
   SUPERUSER: Add Word Modal
   ═══════════════════════════════════════════════════ */
const RELATION_OPTIONS = [
  "root", "derived",
  "prefix ἀνά-", "prefix ἀντί-", "prefix ἀπό-", "prefix διά-",
  "prefix εἰσ-", "prefix ἐκ-", "prefix ἐν-", "prefix ἐπί-",
  "prefix κατά-", "prefix μετά-", "prefix παρά-", "prefix περί-",
  "prefix πρό-", "prefix σύν-", "prefix ὑπέρ-", "prefix ὑπό-",
  "prefix ἀ- (privative)", "prefix ἀν- (privative)",
  "prefix δυσ-", "prefix εὐ-",
];

function AddWordModal({ familyId, familyLabel, familyMembers, onClose, onDone }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState(null);
  const [relation, setRelation] = useState("derived");
  const [customRel, setCustomRel] = useState("");
  const [useCustom, setUseCustom] = useState(false);
  const [parentLemmaId, setParentLemmaId] = useState("");
  const [error, setError] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [saving, setSaving] = useState(false);

  const doSearch = useCallback(() => {
    if (!query.trim()) return;
    setSearching(true);
    fetch(`${API}/search?q=${encodeURIComponent(query.trim())}&limit=20`)
      .then(r => r.json()).then(d => { setResults(d.results || []); setSearching(false); })
      .catch(() => setSearching(false));
  }, [query]);

  const doAdd = useCallback(() => {
    if (!selected) return;
    setSaving(true);
    setError(null);
    setConflict(null);
    const rel = useCustom ? customRel.trim() : relation;
    const body = { lemma_id: selected.id, relation: rel };
    if (parentLemmaId) body.parent_lemma_id = parseInt(parentLemmaId);
    fetch(`${API}/family/${familyId}/add-member`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(async r => {
      const d = await r.json();
      if (r.ok) { onDone(); onClose(); }
      else if (d.conflict) { setConflict(d.conflict); setSaving(false); }
      else { setError(d.error || "Failed"); setSaving(false); }
    }).catch(() => { setError("Network error"); setSaving(false); });
  }, [selected, relation, customRel, useCustom, familyId, onDone, onClose]);

  const doMerge = useCallback(() => {
    if (!conflict) return;
    setSaving(true);
    fetch(`${API}/family/${familyId}/merge/${conflict.existing_family_id}`, { method: "POST" })
      .then(async r => {
        if (r.ok) { onDone(); onClose(); }
        else { setError("Merge failed"); setSaving(false); }
      }).catch(() => { setError("Network error"); setSaving(false); });
  }, [conflict, familyId, onDone, onClose]);

  return (
    <div style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", zIndex: 1000,
      display: "flex", alignItems: "center", justifyContent: "center"
    }}
      onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8,
        width: 420, maxHeight: "70vh", display: "flex", flexDirection: "column",
        boxShadow: "0 8px 32px rgba(0,0,0,.5)",
      }}>
        {/* Header */}
        <div style={{
          padding: "10px 14px", borderBottom: `1px solid ${T.border}`,
          display: "flex", alignItems: "center", justifyContent: "space-between"
        }}>
          <span style={{ fontSize: 14, color: T.gold, fontWeight: 600 }}>Add Word to Family</span>
          <button onClick={onClose} style={{
            background: "none", border: "none",
            color: T.dim, cursor: "pointer", fontSize: 18, padding: 0
          }}>x</button>
        </div>

        {/* Search */}
        <div style={{ padding: "8px 14px", display: "flex", gap: 6 }}>
          <input value={query} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => e.key === "Enter" && doSearch()}
            placeholder="Search lemma or definition..."
            style={{
              flex: 1, background: T.bg, border: `1px solid ${T.borderL}`,
              borderRadius: 4, padding: "6px 8px", color: T.text, fontSize: 14,
              fontFamily: T.font, outline: "none"
            }} autoFocus />
          <button onClick={doSearch} disabled={searching} style={{
            background: T.gold, border: "none", borderRadius: 4, padding: "6px 12px",
            color: T.bg, fontSize: 13, fontWeight: 600, cursor: "pointer",
          }}>Search</button>
        </div>

        {/* Results */}
        <div style={{ flex: 1, overflowY: "auto", maxHeight: 200 }}>
          {results.map(r => (
            <div key={r.id} onClick={() => { setSelected(r); setConflict(null); setError(null); }}
              style={{
                padding: "5px 14px", cursor: "pointer", fontSize: 14,
                background: selected?.id === r.id ? T.goldGlow : "transparent",
                borderLeft: selected?.id === r.id ? `3px solid ${T.gold}` : "3px solid transparent",
                display: "flex", alignItems: "baseline", gap: 6,
              }}>
              <span style={{ color: selected?.id === r.id ? T.gold : T.bright, fontWeight: 500 }}>{r.lemma}</span>
              <span style={{ fontSize: 11, color: POS_CLR[r.pos] || T.dim }}>{r.pos}</span>
              <span style={{
                fontSize: 12, color: T.dim, fontStyle: "italic", flex: 1,
                overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap"
              }}>{r.short_def}</span>
            </div>
          ))}
          {searching && <div style={{ padding: 12, color: T.dim, fontSize: 13, textAlign: "center" }}>Searching...</div>}
        </div>

        {/* Relation picker + action */}
        {selected && !conflict && (
          <div style={{
            padding: "8px 14px", borderTop: `1px solid ${T.border}`,
            display: "flex", flexDirection: "column", gap: 6
          }}>
            <div style={{ fontSize: 12, color: T.dim }}>
              Adding <strong style={{ color: T.bright }}>{selected.lemma}</strong> to <strong style={{ color: T.gold }}>{familyLabel}</strong>
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <select value={useCustom ? "__custom__" : relation}
                onChange={e => {
                  if (e.target.value === "__custom__") setUseCustom(true);
                  else { setUseCustom(false); setRelation(e.target.value); }
                }}
                style={{
                  background: T.bg, border: `1px solid ${T.borderL}`, borderRadius: 4,
                  padding: "4px 6px", color: T.text, fontSize: 13, fontFamily: T.font, flex: 1
                }}>
                {RELATION_OPTIONS.map(r => <option key={r} value={r}>{r}</option>)}
                <option value="__custom__">Custom...</option>
              </select>
              {useCustom && (
                <input value={customRel} onChange={e => setCustomRel(e.target.value)}
                  placeholder="Custom relation..."
                  style={{
                    background: T.bg, border: `1px solid ${T.borderL}`, borderRadius: 4,
                    padding: "4px 6px", color: T.text, fontSize: 13, fontFamily: T.font, flex: 1
                  }} />
              )}
            </div>
            {/* Parent picker */}
            {familyMembers?.length > 0 && (
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 12, color: T.dim, flexShrink: 0 }}>Derives from:</span>
                <select value={parentLemmaId} onChange={e => setParentLemmaId(e.target.value)}
                  style={{
                    background: T.bg, border: `1px solid ${T.borderL}`, borderRadius: 4,
                    padding: "4px 6px", color: T.text, fontSize: 13, fontFamily: T.font, flex: 1
                  }}>
                  <option value="">Root (direct)</option>
                  {familyMembers.map(m => (
                    <option key={m.id} value={m.id}>{m.lemma} ({m.pos})</option>
                  ))}
                </select>
              </div>
            )}
            {error && <div style={{ fontSize: 12, color: T.red }}>{error}</div>}
            <button onClick={doAdd} disabled={saving} style={{
              background: T.gold, border: "none", borderRadius: 4, padding: "6px 0",
              color: T.bg, fontSize: 13, fontWeight: 600, cursor: "pointer",
            }}>{saving ? "Adding..." : "Add to Family"}</button>
          </div>
        )}

        {/* Merge prompt */}
        {conflict && (
          <div style={{
            padding: "10px 14px", borderTop: `1px solid ${T.border}`,
            display: "flex", flexDirection: "column", gap: 6
          }}>
            <div style={{ fontSize: 13, color: T.orange }}>
              <strong>{selected?.lemma}</strong> already belongs to family: <strong>{conflict.existing_family_label}</strong>
            </div>
            <div style={{ fontSize: 12, color: T.dim }}>Merge that family into this one?</div>
            {error && <div style={{ fontSize: 12, color: T.red }}>{error}</div>}
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={doMerge} disabled={saving} style={{
                flex: 1, background: T.gold, border: "none", borderRadius: 4, padding: "6px 0",
                color: T.bg, fontSize: 13, fontWeight: 600, cursor: "pointer",
              }}>{saving ? "Merging..." : "Merge Families"}</button>
              <button onClick={() => setConflict(null)} style={{
                flex: 1, background: T.raised, border: `1px solid ${T.border}`, borderRadius: 4,
                padding: "6px 0", color: T.text, fontSize: 13, cursor: "pointer",
              }}>Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════
   SUPERUSER: Node Action Popover
   ═══════════════════════════════════════════════════ */
function NodeActionPopover({ member, familyId, familyMembers, familyRootId, x, y, onClose, onDone }) {
  const [editingRel, setEditingRel] = useState(false);
  const [editingParent, setEditingParent] = useState(false);
  const [editingDef, setEditingDef] = useState(false);
  const [mergingLemma, setMergingLemma] = useState(false);
  const [addingToFamily, setAddingToFamily] = useState(false);
  const [relation, setRelation] = useState(member.relation || "derived");
  const [parentLemmaId, setParentLemmaId] = useState(member.parent_lemma_id || "");
  const [shortDef, setShortDef] = useState(member.short_def || "");
  const [pos, setPos] = useState(member.pos || "");
  const [mergeSearch, setMergeSearch] = useState("");
  const [mergeResults, setMergeResults] = useState([]);
  const [mergeTarget, setMergeTarget] = useState(null);
  const [familySearch, setFamilySearch] = useState("");
  const [familySearchResults, setFamilySearchResults] = useState([]);
  const [targetFamily, setTargetFamily] = useState(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmSplit, setConfirmSplit] = useState(false);
  const [splitting, setSplitting] = useState(false);

  const doUpdateRelation = () => {
    fetch(`${API}/family/${familyId}/member/${member.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ relation }),
    }).then(r => { if (r.ok) { onDone(); onClose(); } });
  };

  const doUpdateParent = () => {
    fetch(`${API}/family/${familyId}/member/${member.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parent_lemma_id: parentLemmaId ? parseInt(parentLemmaId) : null }),
    }).then(r => { if (r.ok) { onDone(); onClose(); } });
  };

  const doRemove = () => {
    fetch(`${API}/family/${familyId}/member/${member.id}`, { method: "DELETE" })
      .then(r => { if (r.ok) { onDone(); onClose(); } });
  };

  const doSplit = () => {
    setSplitting(true);
    fetch(`${API}/family/${familyId}/split/${member.id}`, { method: "POST" })
      .then(r => { if (r.ok) { onDone(); onClose(); } else setSplitting(false); })
      .catch(() => setSplitting(false));
  };

  const doUpdateDef = () => {
    fetch(`${API}/lemma/${member.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ short_def: shortDef, pos }),
    }).then(r => { if (r.ok) { onDone(); onClose(); } });
  };

  const doMergeSearch = (q) => {
    setMergeSearch(q);
    if (q.trim().length < 2) { setMergeResults([]); return; }
    fetch(`${API}/search?q=${encodeURIComponent(q.trim())}&limit=10`)
      .then(r => r.json())
      .then(d => setMergeResults((d.results || []).filter(r => r.id !== member.id)))
      .catch(() => setMergeResults([]));
  };

  const doMergeLemma = () => {
    if (!mergeTarget) return;
    if (!window.confirm(`Merge "${mergeTarget.lemma}" (id:${mergeTarget.id}) INTO "${member.lemma}" (id:${member.id})? This will delete "${mergeTarget.lemma}" and move all its forms/occurrences.`)) return;
    fetch(`${API}/lemma/${member.id}/merge/${mergeTarget.id}`, { method: "POST" })
      .then(r => { if (r.ok) { onDone(); onClose(); } });
  };

  const doFamilySearch = (q) => {
    setFamilySearch(q);
    if (q.trim().length < 2) { setFamilySearchResults([]); return; }
    fetch(`${API}/family/search?q=${encodeURIComponent(q.trim())}&limit=10`)
      .then(r => r.json())
      .then(d => setFamilySearchResults((d.results || []).filter(r => r.id !== familyId)))
      .catch(() => setFamilySearchResults([]));
  };

  const doAddToFamily = () => {
    if (!targetFamily) return;
    fetch(`${API}/family/${targetFamily.id}/add-member?allow_multi=1`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lemma_id: member.id, relation: "derived" }),
    }).then(r => { if (r.ok) { onDone(); onClose(); } });
  };

  // Other members this node could derive from (exclude self)
  const parentOptions = (familyMembers || []).filter(m => m.id !== member.id);

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 999 }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        position: "absolute", left: x, top: y,
        background: T.surface, border: `1px solid ${T.border}`, borderRadius: 6,
        padding: 8, minWidth: 200, boxShadow: "0 4px 16px rgba(0,0,0,.4)",
      }}>
        <div style={{ fontSize: 13, color: T.bright, fontWeight: 600, marginBottom: 6 }}>{member.lemma}</div>

        {!editingRel && !editingParent && !editingDef && !mergingLemma && !addingToFamily && !confirmRemove && !confirmSplit && (
          <>
            <button onClick={() => setEditingDef(true)} style={{
              display: "block", width: "100%", textAlign: "left", background: "none",
              border: "none", padding: "4px 6px", color: T.text, fontSize: 13,
              cursor: "pointer", borderRadius: 3,
            }}
              onMouseEnter={e => e.currentTarget.style.background = T.hover}
              onMouseLeave={e => e.currentTarget.style.background = "none"}>
              Edit Definition
            </button>
            <button onClick={() => setEditingRel(true)} style={{
              display: "block", width: "100%", textAlign: "left", background: "none",
              border: "none", padding: "4px 6px", color: T.text, fontSize: 13,
              cursor: "pointer", borderRadius: 3,
            }}
              onMouseEnter={e => e.currentTarget.style.background = T.hover}
              onMouseLeave={e => e.currentTarget.style.background = "none"}>
              Edit Relation ({member.relation})
            </button>
            <button onClick={() => setEditingParent(true)} style={{
              display: "block", width: "100%", textAlign: "left", background: "none",
              border: "none", padding: "4px 6px", color: T.text, fontSize: 13,
              cursor: "pointer", borderRadius: 3,
            }}
              onMouseEnter={e => e.currentTarget.style.background = T.hover}
              onMouseLeave={e => e.currentTarget.style.background = "none"}>
              Change Parent {member.parent_lemma_id
                ? `(${parentOptions.find(m => m.id === member.parent_lemma_id)?.lemma || "..."})`
                : "(root)"}
            </button>
            <button onClick={() => setMergingLemma(true)} style={{
              display: "block", width: "100%", textAlign: "left", background: "none",
              border: "none", padding: "4px 6px", color: T.text, fontSize: 13,
              cursor: "pointer", borderRadius: 3,
            }}
              onMouseEnter={e => e.currentTarget.style.background = T.hover}
              onMouseLeave={e => e.currentTarget.style.background = "none"}>
              Merge Duplicate Lemma
            </button>
            <button onClick={() => setAddingToFamily(true)} style={{
              display: "block", width: "100%", textAlign: "left", background: "none",
              border: "none", padding: "4px 6px", color: T.text, fontSize: 13,
              cursor: "pointer", borderRadius: 3,
            }}
              onMouseEnter={e => e.currentTarget.style.background = T.hover}
              onMouseLeave={e => e.currentTarget.style.background = "none"}>
              Add to Another Family
            </button>
            {member.id !== familyRootId && (
              <button onClick={() => setConfirmSplit(true)} style={{
                display: "block", width: "100%", textAlign: "left", background: "none",
                border: "none", padding: "4px 6px", color: T.blue, fontSize: 13,
                cursor: "pointer", borderRadius: 3,
              }}
                onMouseEnter={e => e.currentTarget.style.background = T.hover}
                onMouseLeave={e => e.currentTarget.style.background = "none"}>
                Split to Linked Family
              </button>
            )}
            <button onClick={() => setConfirmRemove(true)} style={{
              display: "block", width: "100%", textAlign: "left", background: "none",
              border: "none", padding: "4px 6px", color: T.red, fontSize: 13,
              cursor: "pointer", borderRadius: 3,
            }}
              onMouseEnter={e => e.currentTarget.style.background = T.hover}
              onMouseLeave={e => e.currentTarget.style.background = "none"}>
              Remove from Family
            </button>
          </>
        )}

        {editingRel && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <select value={relation} onChange={e => setRelation(e.target.value)}
              style={{
                background: T.bg, border: `1px solid ${T.borderL}`, borderRadius: 3,
                padding: "3px 5px", color: T.text, fontSize: 12, fontFamily: T.font
              }}>
              {RELATION_OPTIONS.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
            <button onClick={doUpdateRelation} style={{
              background: T.gold, border: "none", borderRadius: 3, padding: "4px 0",
              color: T.bg, fontSize: 12, fontWeight: 600, cursor: "pointer",
            }}>Save</button>
          </div>
        )}

        {editingParent && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 12, color: T.dim }}>Derives from:</div>
            <select value={parentLemmaId} onChange={e => setParentLemmaId(e.target.value)}
              style={{
                background: T.bg, border: `1px solid ${T.borderL}`, borderRadius: 3,
                padding: "3px 5px", color: T.text, fontSize: 12, fontFamily: T.font
              }}>
              <option value="">Root (direct)</option>
              {parentOptions.map(m => (
                <option key={m.id} value={m.id}>{m.lemma} ({m.pos})</option>
              ))}
            </select>
            <button onClick={doUpdateParent} style={{
              background: T.gold, border: "none", borderRadius: 3, padding: "4px 0",
              color: T.bg, fontSize: 12, fontWeight: 600, cursor: "pointer",
            }}>Save</button>
          </div>
        )}

        {confirmRemove && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 12, color: T.dim }}>Remove <strong>{member.lemma}</strong>?</div>
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={doRemove} style={{
                flex: 1, background: T.red, border: "none", borderRadius: 3, padding: "4px 0",
                color: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer",
              }}>Remove</button>
              <button onClick={() => setConfirmRemove(false)} style={{
                flex: 1, background: T.raised, border: `1px solid ${T.border}`, borderRadius: 3,
                padding: "4px 0", color: T.text, fontSize: 12, cursor: "pointer",
              }}>Cancel</button>
            </div>
          </div>
        )}

        {confirmSplit && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 12, color: T.dim }}>
              Split <strong>{member.lemma}</strong> and its children into a new linked family?
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={doSplit} disabled={splitting} style={{
                flex: 1, background: T.blue, border: "none", borderRadius: 3, padding: "4px 0",
                color: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer",
              }}>{splitting ? "Splitting..." : "Split"}</button>
              <button onClick={() => setConfirmSplit(false)} style={{
                flex: 1, background: T.raised, border: `1px solid ${T.border}`, borderRadius: 3,
                padding: "4px 0", color: T.text, fontSize: 12, cursor: "pointer",
              }}>Cancel</button>
            </div>
          </div>
        )}

        {editingDef && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 12, color: T.dim }}>Definition:</div>
            <input value={shortDef} onChange={e => setShortDef(e.target.value)}
              placeholder="Short definition"
              style={{
                background: T.bg, border: `1px solid ${T.borderL}`, borderRadius: 3,
                padding: "3px 5px", color: T.text, fontSize: 12, fontFamily: T.font
              }} />
            <div style={{ fontSize: 12, color: T.dim }}>POS:</div>
            <input value={pos} onChange={e => setPos(e.target.value)}
              placeholder="Part of speech"
              style={{
                background: T.bg, border: `1px solid ${T.borderL}`, borderRadius: 3,
                padding: "3px 5px", color: T.text, fontSize: 12, fontFamily: T.font
              }} />
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={doUpdateDef} style={{
                flex: 1, background: T.gold, border: "none", borderRadius: 3, padding: "4px 0",
                color: T.bg, fontSize: 12, fontWeight: 600, cursor: "pointer",
              }}>Save</button>
              <button onClick={() => setEditingDef(false)} style={{
                flex: 1, background: T.raised, border: `1px solid ${T.border}`, borderRadius: 3,
                padding: "4px 0", color: T.text, fontSize: 12, cursor: "pointer",
              }}>Cancel</button>
            </div>
          </div>
        )}

        {mergingLemma && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 12, color: T.dim }}>Search for duplicate lemma to merge into <strong>{member.lemma}</strong>:</div>
            <input value={mergeSearch} onChange={e => doMergeSearch(e.target.value)}
              placeholder="Type lemma to search..."
              autoFocus
              style={{
                background: T.bg, border: `1px solid ${T.borderL}`, borderRadius: 3,
                padding: "3px 5px", color: T.text, fontSize: 12, fontFamily: T.font
              }} />
            {mergeResults.length > 0 && (
              <div style={{
                maxHeight: 150, overflowY: "auto", border: `1px solid ${T.border}`,
                borderRadius: 3, background: T.bg
              }}>
                {mergeResults.map(r => (
                  <div key={r.id} onClick={() => setMergeTarget(r)}
                    style={{
                      padding: "3px 6px", fontSize: 12, cursor: "pointer",
                      color: mergeTarget?.id === r.id ? T.gold : T.text,
                      background: mergeTarget?.id === r.id ? T.hover : "none",
                    }}
                    onMouseEnter={e => { if (mergeTarget?.id !== r.id) e.currentTarget.style.background = T.hover; }}
                    onMouseLeave={e => { if (mergeTarget?.id !== r.id) e.currentTarget.style.background = "none"; }}>
                    {r.lemma} <span style={{ color: T.dim }}>({r.pos || "?"}) — {r.short_def || "no def"}</span>
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={doMergeLemma} disabled={!mergeTarget} style={{
                flex: 1, background: mergeTarget ? T.red : T.raised, border: "none", borderRadius: 3,
                padding: "4px 0", color: mergeTarget ? "#fff" : T.dim, fontSize: 12, fontWeight: 600,
                cursor: mergeTarget ? "pointer" : "default",
              }}>Merge</button>
              <button onClick={() => { setMergingLemma(false); setMergeSearch(""); setMergeResults([]); setMergeTarget(null); }} style={{
                flex: 1, background: T.raised, border: `1px solid ${T.border}`, borderRadius: 3,
                padding: "4px 0", color: T.text, fontSize: 12, cursor: "pointer",
              }}>Cancel</button>
            </div>
          </div>
        )}

        {addingToFamily && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 12, color: T.dim }}>Add <strong>{member.lemma}</strong> to another family:</div>
            <input value={familySearch} onChange={e => doFamilySearch(e.target.value)}
              placeholder="Search families by root..."
              autoFocus
              style={{
                background: T.bg, border: `1px solid ${T.borderL}`, borderRadius: 3,
                padding: "3px 5px", color: T.text, fontSize: 12, fontFamily: T.font
              }} />
            {familySearchResults.length > 0 && (
              <div style={{
                maxHeight: 150, overflowY: "auto", border: `1px solid ${T.border}`,
                borderRadius: 3, background: T.bg
              }}>
                {familySearchResults.map(r => (
                  <div key={r.id} onClick={() => setTargetFamily(r)}
                    style={{
                      padding: "3px 6px", fontSize: 12, cursor: "pointer",
                      color: targetFamily?.id === r.id ? T.gold : T.text,
                      background: targetFamily?.id === r.id ? T.hover : "none",
                    }}
                    onMouseEnter={e => { if (targetFamily?.id !== r.id) e.currentTarget.style.background = T.hover; }}
                    onMouseLeave={e => { if (targetFamily?.id !== r.id) e.currentTarget.style.background = "none"; }}>
                    {r.label || r.root} <span style={{ color: T.dim }}>({r.member_count || "?"} members)</span>
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={doAddToFamily} disabled={!targetFamily} style={{
                flex: 1, background: targetFamily ? T.blue : T.raised, border: "none", borderRadius: 3,
                padding: "4px 0", color: targetFamily ? "#fff" : T.dim, fontSize: 12, fontWeight: 600,
                cursor: targetFamily ? "pointer" : "default",
              }}>Add</button>
              <button onClick={() => { setAddingToFamily(false); setFamilySearch(""); setFamilySearchResults([]); setTargetFamily(null); }} style={{
                flex: 1, background: T.raised, border: `1px solid ${T.border}`, borderRadius: 3,
                padding: "4px 0", color: T.text, fontSize: 12, cursor: "pointer",
              }}>Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════
   SUPERUSER: Merge Family Modal
   Search for another family by root or word, then merge.
   ═══════════════════════════════════════════════════ */
function MergeFamilyModal({ familyId, familyLabel, onClose, onDone }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState(null);
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState(null);

  const doSearch = useCallback(() => {
    if (!query.trim()) return;
    setSearching(true);
    fetch(`${API}/family/search?q=${encodeURIComponent(query.trim())}&limit=20`)
      .then(r => r.json()).then(d => {
        // Filter out our own family
        setResults((d.results || []).filter(r => r.id !== familyId));
        setSearching(false);
      }).catch(() => setSearching(false));
  }, [query, familyId]);

  const doMerge = useCallback(() => {
    if (!selected) return;
    setMerging(true);
    setError(null);
    fetch(`${API}/family/${familyId}/merge/${selected.id}`, { method: "POST" })
      .then(async r => {
        if (r.ok) { onDone(); onClose(); }
        else { const d = await r.json(); setError(d.error || "Merge failed"); setMerging(false); }
      }).catch(() => { setError("Network error"); setMerging(false); });
  }, [selected, familyId, onDone, onClose]);

  return (
    <div style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", zIndex: 1000,
      display: "flex", alignItems: "center", justifyContent: "center"
    }}
      onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8,
        width: 420, maxHeight: "70vh", display: "flex", flexDirection: "column",
        boxShadow: "0 8px 32px rgba(0,0,0,.5)",
      }}>
        <div style={{
          padding: "10px 14px", borderBottom: `1px solid ${T.border}`,
          display: "flex", alignItems: "center", justifyContent: "space-between"
        }}>
          <span style={{ fontSize: 14, color: T.gold, fontWeight: 600 }}>Merge Another Family</span>
          <button onClick={onClose} style={{
            background: "none", border: "none",
            color: T.dim, cursor: "pointer", fontSize: 18, padding: 0
          }}>x</button>
        </div>
        <div style={{ padding: "6px 14px", fontSize: 12, color: T.dim }}>
          Merging into: <strong style={{ color: T.gold }}>{familyLabel}</strong>
        </div>

        <div style={{ padding: "8px 14px", display: "flex", gap: 6 }}>
          <input value={query} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => e.key === "Enter" && doSearch()}
            placeholder="Search by root, label, or word..."
            style={{
              flex: 1, background: T.bg, border: `1px solid ${T.borderL}`,
              borderRadius: 4, padding: "6px 8px", color: T.text, fontSize: 14,
              fontFamily: T.font, outline: "none"
            }} autoFocus />
          <button onClick={doSearch} disabled={searching} style={{
            background: T.gold, border: "none", borderRadius: 4, padding: "6px 12px",
            color: T.bg, fontSize: 13, fontWeight: 600, cursor: "pointer",
          }}>Search</button>
        </div>

        <div style={{ flex: 1, overflowY: "auto", maxHeight: 250 }}>
          {results.map(r => (
            <div key={r.id} onClick={() => { setSelected(r); setError(null); }}
              style={{
                padding: "6px 14px", cursor: "pointer", fontSize: 14,
                background: selected?.id === r.id ? T.goldGlow : "transparent",
                borderLeft: selected?.id === r.id ? `3px solid ${T.gold}` : "3px solid transparent",
                display: "flex", alignItems: "baseline", gap: 8,
              }}>
              <span style={{ color: selected?.id === r.id ? T.gold : T.bright, fontWeight: 500 }}>{r.label}</span>
              <span style={{ fontSize: 11, color: T.dim, fontFamily: T.mono }}>{r.member_count} words</span>
            </div>
          ))}
          {searching && <div style={{ padding: 12, color: T.dim, fontSize: 13, textAlign: "center" }}>Searching...</div>}
          {!searching && results.length === 0 && query && (
            <div style={{ padding: 12, color: T.dim, fontSize: 13, textAlign: "center", fontStyle: "italic" }}>
              No matching families found</div>
          )}
        </div>

        {selected && (
          <div style={{
            padding: "8px 14px", borderTop: `1px solid ${T.border}`,
            display: "flex", flexDirection: "column", gap: 6
          }}>
            <div style={{ fontSize: 12, color: T.dim }}>
              Merge <strong style={{ color: T.bright }}>{selected.label}</strong> ({selected.member_count} words) into <strong style={{ color: T.gold }}>{familyLabel}</strong>?
            </div>
            {error && <div style={{ fontSize: 12, color: T.red }}>{error}</div>}
            <button onClick={doMerge} disabled={merging} style={{
              background: T.gold, border: "none", borderRadius: 4, padding: "6px 0",
              color: T.bg, fontSize: 13, fontWeight: 600, cursor: "pointer",
            }}>{merging ? "Merging..." : "Merge Families"}</button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════
   SUPERUSER: Rename Family Modal
   ═══════════════════════════════════════════════════ */
function RenameFamilyModal({ familyId, currentRoot, currentLabel, onClose, onDone }) {
  const [root, setRoot] = useState(currentRoot || "");
  const [label, setLabel] = useState(currentLabel || "");
  const [saving, setSaving] = useState(false);

  const doSave = () => {
    setSaving(true);
    fetch(`${API}/family/${familyId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ root: root.trim(), label: label.trim() }),
    }).then(r => {
      if (r.ok) { onDone(); onClose(); }
      else setSaving(false);
    }).catch(() => setSaving(false));
  };

  return (
    <div style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", zIndex: 1000,
      display: "flex", alignItems: "center", justifyContent: "center"
    }}
      onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8,
        width: 340, boxShadow: "0 8px 32px rgba(0,0,0,.5)",
        display: "flex", flexDirection: "column", gap: 10, padding: 14,
      }}>
        <div style={{ fontSize: 14, color: T.gold, fontWeight: 600 }}>Rename Family</div>
        <div>
          <div style={{ fontSize: 11, color: T.dim, marginBottom: 3, letterSpacing: .5 }}>ROOT STEM</div>
          <input value={root} onChange={e => setRoot(e.target.value)}
            style={{
              width: "100%", background: T.bg, border: `1px solid ${T.borderL}`,
              borderRadius: 4, padding: "6px 8px", color: T.text, fontSize: 15,
              fontFamily: T.font, outline: "none", boxSizing: "border-box"
            }} />
        </div>
        <div>
          <div style={{ fontSize: 11, color: T.dim, marginBottom: 3, letterSpacing: .5 }}>LABEL</div>
          <input value={label} onChange={e => setLabel(e.target.value)}
            style={{
              width: "100%", background: T.bg, border: `1px solid ${T.borderL}`,
              borderRadius: 4, padding: "6px 8px", color: T.text, fontSize: 15,
              fontFamily: T.font, outline: "none", boxSizing: "border-box"
            }} />
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={doSave} disabled={saving} style={{
            flex: 1, background: T.gold, border: "none", borderRadius: 4, padding: "6px 0",
            color: T.bg, fontSize: 13, fontWeight: 600, cursor: "pointer",
          }}>{saving ? "Saving..." : "Save"}</button>
          <button onClick={onClose} style={{
            flex: 1, background: T.raised, border: `1px solid ${T.border}`, borderRadius: 4,
            padding: "6px 0", color: T.text, fontSize: 13, cursor: "pointer",
          }}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════
   SUPERUSER: Edit History Panel
   Shows recent edits with revert capability.
   ═══════════════════════════════════════════════════ */
const ACTION_LABELS = {
  update_lemma: "Edit Lemma",
  add_member: "Add Member",
  remove_member: "Remove Member",
  merge_families: "Merge Families",
  update_member_relation: "Update Relation",
  split_to_linked_family: "Split Family",
  move_member_cross_family: "Move Member",
  update_family: "Rename Family",
  create_link: "Create Link",
  delete_link: "Delete Link",
  unlink_families: "Unlink Families",
  update_member: "Update Member",
  split_family: "Split Family",
  merge: "Merge Families",
  remove_link: "Remove Link",
  create: "Create Family",
};

function formatAction(action) {
  return ACTION_LABELS[action] || action.replace(/_/g, " ");
}

function EditHistoryPanel({ onClose, onRevert }) {
  const [edits, setEdits] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [reverting, setReverting] = useState(null);
  const [offset, setOffset] = useState(0);
  const LIMIT = 30;

  const loadEdits = useCallback((off = 0) => {
    setLoading(true);
    fetch(`${API}/edit-history?limit=${LIMIT}&offset=${off}`)
      .then(r => r.json())
      .then(data => {
        setEdits(data.edits || []);
        setTotal(data.total || 0);
        setOffset(off);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  useEffect(() => { loadEdits(0); }, [loadEdits]);

  const doRevert = (editId) => {
    if (!confirm("Revert this edit? This will undo the change.")) return;
    setReverting(editId);
    fetch(`${API}/edit-history/${editId}/revert`, { method: "POST" })
      .then(r => r.json())
      .then(data => {
        setReverting(null);
        if (data.status === "ok") {
          loadEdits(offset);
          if (onRevert) onRevert();
        } else {
          alert(data.error || "Revert failed");
        }
      })
      .catch(() => { setReverting(null); alert("Revert request failed"); });
  };

  const formatTime = (ts) => {
    if (!ts) return "";
    const d = new Date(ts + "Z");
    const now = new Date();
    const diff = now - d;
    if (diff < 60000) return "just now";
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };

  const formatDetail = (edit) => {
    const parts = [];
    if (edit.lemma_name) parts.push(edit.lemma_name);
    if (edit.family_root && !parts.includes(edit.family_root)) parts.push(`family: ${edit.family_root}`);
    const d = edit.detail;
    if (d) {
      if (d.short_def) parts.push(`def: "${d.short_def}"`);
      if (d.relation) parts.push(`rel: ${d.relation}`);
      if (d.merged_from) parts.push(`merged from #${d.merged_from}`);
      if (d.other_family_id) parts.push(`linked #${d.other_family_id}`);
    }
    return parts.join(" · ") || "";
  };

  return (
    <div style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", zIndex: 1000,
      display: "flex", alignItems: "center", justifyContent: "center"
    }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8,
        width: 520, maxHeight: "80vh", boxShadow: "0 8px 32px rgba(0,0,0,.5)",
        display: "flex", flexDirection: "column", overflow: "hidden",
      }}>
        {/* Header */}
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "12px 16px", borderBottom: `1px solid ${T.border}`,
        }}>
          <span style={{ fontSize: 15, color: T.gold, fontWeight: 600 }}>Edit History</span>
          <span style={{ fontSize: 12, color: T.dim }}>{total} total edits</span>
        </div>

        {/* List */}
        <div style={{ flex: 1, overflowY: "auto", padding: "4px 0" }}>
          {loading ? (
            <div style={{ padding: 20, textAlign: "center", color: T.dim }}>Loading...</div>
          ) : edits.length === 0 ? (
            <div style={{ padding: 20, textAlign: "center", color: T.dim }}>No edits recorded yet</div>
          ) : edits.map(edit => (
            <div key={edit.id} style={{
              display: "flex", alignItems: "center", gap: 8, padding: "8px 16px",
              borderBottom: `1px solid ${T.border}22`,
              background: edit.action.startsWith("revert_") ? "rgba(107,156,107,0.06)" : "transparent",
            }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{
                    fontSize: 12, fontWeight: 600, color: edit.action.startsWith("revert_") ? T.green : T.text,
                  }}>{formatAction(edit.action)}</span>
                  <span style={{ fontSize: 11, color: T.dim }}>#{edit.id}</span>
                  <span style={{ fontSize: 11, color: T.dim, marginLeft: "auto" }}>{formatTime(edit.timestamp)}</span>
                </div>
                <div style={{
                  fontSize: 11, color: T.dim, marginTop: 2,
                  whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                }}>{formatDetail(edit)}</div>
              </div>
              {edit.reversible && !edit.action.startsWith("revert_") && (
                <button
                  onClick={() => doRevert(edit.id)}
                  disabled={reverting === edit.id}
                  style={{
                    background: T.raised, border: `1px solid ${T.borderL}`, borderRadius: 4,
                    padding: "3px 8px", color: T.gold, fontSize: 11, fontWeight: 600,
                    cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0,
                  }}
                >{reverting === edit.id ? "..." : "Revert"}</button>
              )}
            </div>
          ))}
        </div>

        {/* Pagination + Close */}
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "10px 16px", borderTop: `1px solid ${T.border}`,
        }}>
          <div style={{ display: "flex", gap: 6 }}>
            {offset > 0 && (
              <button onClick={() => loadEdits(Math.max(0, offset - LIMIT))} style={{
                background: T.raised, border: `1px solid ${T.border}`, borderRadius: 4,
                padding: "4px 10px", color: T.text, fontSize: 12, cursor: "pointer",
              }}>Newer</button>
            )}
            {offset + LIMIT < total && (
              <button onClick={() => loadEdits(offset + LIMIT)} style={{
                background: T.raised, border: `1px solid ${T.border}`, borderRadius: 4,
                padding: "4px 10px", color: T.text, fontSize: 12, cursor: "pointer",
              }}>Older</button>
            )}
          </div>
          <button onClick={onClose} style={{
            background: T.raised, border: `1px solid ${T.border}`, borderRadius: 4,
            padding: "4px 14px", color: T.text, fontSize: 12, cursor: "pointer",
          }}>Close</button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════
   SUPERUSER: LSJ Review Panel
   Two tabs: Definition review and Family review.
   ═══════════════════════════════════════════════════ */
function LSJReviewPanel({ onClose, onUpdate }) {
  const [tab, setTab] = useState("definitions"); // "definitions" | "families"
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState({});
  const [search, setSearch] = useState("");
  const [missingOnly, setMissingOnly] = useState(false);
  const [actionableOnly, setActionableOnly] = useState(true);
  const [acting, setActing] = useState(null); // id being acted on
  const [editDef, setEditDef] = useState({}); // {id: editedText}
  const LIMIT = 15;

  const loadItems = useCallback((off = 0) => {
    setLoading(true);
    const base = tab === "definitions"
      ? `${API}/lsj/review/definitions?status=pending&limit=${LIMIT}&offset=${off}${missingOnly ? "&missing_only=1" : ""}${search ? `&search=${encodeURIComponent(search)}` : ""}`
      : `${API}/lsj/review/families?status=pending&limit=${LIMIT}&offset=${off}${actionableOnly ? "&actionable=1" : ""}${search ? `&search=${encodeURIComponent(search)}` : ""}`;
    fetch(base)
      .then(r => r.json())
      .then(data => {
        setItems(data.items || []);
        setTotal(data.total || 0);
        setOffset(off);
        setStats(data.stats || {});
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [tab, missingOnly, actionableOnly, search]);

  useEffect(() => { loadItems(0); }, [loadItems]);

  const doAction = (id, action, body = {}) => {
    setActing(id);
    const url = tab === "definitions"
      ? `${API}/lsj/review/definitions/${id}/${action}`
      : `${API}/lsj/review/families/${id}/${action}`;
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
      .then(r => r.json())
      .then(data => {
        setActing(null);
        if (data.status === "ok") {
          loadItems(offset);
          if (onUpdate) onUpdate();
        } else {
          alert(data.error || "Action failed");
        }
      })
      .catch(() => { setActing(null); alert("Request failed"); });
  };

  const tabBtn = (label, value) => (
    <button onClick={() => { setTab(value); setOffset(0); }} style={{
      background: tab === value ? T.gold : T.raised,
      color: tab === value ? T.bg : T.text,
      border: tab === value ? "none" : `1px solid ${T.border}`,
      borderRadius: 4, padding: "4px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer",
    }}>{label}</button>
  );

  return (
    <div style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", zIndex: 1000,
      display: "flex", alignItems: "center", justifyContent: "center"
    }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8,
        width: 680, maxHeight: "85vh", boxShadow: "0 8px 32px rgba(0,0,0,.5)",
        display: "flex", flexDirection: "column", overflow: "hidden",
      }}>
        {/* Header */}
        <div style={{
          padding: "12px 16px", borderBottom: `1px solid ${T.border}`,
          display: "flex", alignItems: "center", gap: 8,
        }}>
          {tabBtn("Definitions", "definitions")}
          {tabBtn("Families", "families")}
          <div style={{ flex: 1 }} />
          <span style={{ fontSize: 11, color: T.dim }}>
            {tab === "definitions"
              ? `${stats.pending || 0} pending · ${stats.missing || 0} missing`
              : `${stats.actionable || 0} actionable · ${stats.pending || 0} pending`
            }
          </span>
        </div>

        {/* Filters */}
        <div style={{
          padding: "8px 16px", borderBottom: `1px solid ${T.border}`,
          display: "flex", alignItems: "center", gap: 8,
        }}>
          <input
            value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search lemma..."
            style={{
              flex: 1, background: T.bg, border: `1px solid ${T.borderL}`,
              borderRadius: 4, padding: "4px 8px", color: T.text, fontSize: 12,
              fontFamily: T.font, outline: "none",
            }}
            onKeyDown={e => { if (e.key === "Enter") loadItems(0); }}
          />
          {tab === "definitions" && (
            <label style={{ fontSize: 11, color: T.dim, display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
              <input type="checkbox" checked={missingOnly} onChange={e => setMissingOnly(e.target.checked)} />
              Missing only
            </label>
          )}
          {tab === "families" && (
            <label style={{ fontSize: 11, color: T.dim, display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
              <input type="checkbox" checked={actionableOnly} onChange={e => setActionableOnly(e.target.checked)} />
              Actionable only
            </label>
          )}
        </div>

        {/* Items list */}
        <div style={{ flex: 1, overflowY: "auto", padding: "4px 0" }}>
          {loading ? (
            <div style={{ padding: 20, textAlign: "center", color: T.dim }}>Loading...</div>
          ) : items.length === 0 ? (
            <div style={{ padding: 20, textAlign: "center", color: T.dim }}>No items to review</div>
          ) : tab === "definitions" ? (
            /* Definition review items */
            items.map(item => (
              <div key={item.id} style={{
                padding: "10px 16px", borderBottom: `1px solid ${T.border}22`,
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                  <span style={{ fontSize: 14, fontWeight: 600, color: T.gold, fontFamily: T.font }}>{item.lemma}</span>
                  <span style={{ fontSize: 10, color: T.dim, background: T.raised, padding: "1px 5px", borderRadius: 3 }}>{item.match_type}</span>
                  {item.missing_current_def ? (
                    <span style={{ fontSize: 10, color: T.red, background: "rgba(196,87,74,0.15)", padding: "1px 5px", borderRadius: 3 }}>MISSING DEF</span>
                  ) : null}
                </div>
                <div style={{ fontSize: 12, color: T.dim, marginBottom: 3 }}>
                  <b>Current:</b> {item.current_short_def || <i style={{ color: T.red }}>none</i>}
                </div>
                <div style={{ fontSize: 12, color: T.text, marginBottom: 4 }}>
                  <b>LSJ:</b> {item.lsj_short_def || item.lsj_full_def || <i style={{ color: T.dim }}>no definition</i>}
                </div>
                {/* Editable override */}
                <input
                  value={editDef[item.id] !== undefined ? editDef[item.id] : (item.lsj_short_def || item.lsj_full_def || "")}
                  onChange={e => setEditDef(prev => ({ ...prev, [item.id]: e.target.value }))}
                  style={{
                    width: "100%", background: T.bg, border: `1px solid ${T.borderL}`,
                    borderRadius: 4, padding: "4px 8px", color: T.text, fontSize: 12,
                    fontFamily: T.font, outline: "none", boxSizing: "border-box", marginBottom: 6,
                  }}
                />
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    onClick={() => doAction(item.id, "approve", {
                      definition: editDef[item.id] !== undefined ? editDef[item.id] : undefined
                    })}
                    disabled={acting === item.id}
                    style={{
                      background: T.green, border: "none", borderRadius: 4, padding: "3px 10px",
                      color: "#fff", fontSize: 11, fontWeight: 600, cursor: "pointer",
                    }}
                  >{acting === item.id ? "..." : "Approve"}</button>
                  <button
                    onClick={() => doAction(item.id, "reject")}
                    disabled={acting === item.id}
                    style={{
                      background: T.raised, border: `1px solid ${T.border}`, borderRadius: 4, padding: "3px 10px",
                      color: T.dim, fontSize: 11, cursor: "pointer",
                    }}
                  >Skip</button>
                </div>
              </div>
            ))
          ) : (
            /* Family review items */
            items.map(item => (
              <div key={item.id} style={{
                padding: "10px 16px", borderBottom: `1px solid ${T.border}22`,
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: T.text, fontFamily: T.font }}>{item.child_headword}</span>
                  <span style={{ fontSize: 11, color: T.dim }}>→</span>
                  <span style={{ fontSize: 13, fontWeight: 600, color: T.gold, fontFamily: T.font }}>{item.parent_headword}</span>
                  <span style={{ fontSize: 10, color: T.dim, background: T.raised, padding: "1px 5px", borderRadius: 3 }}>{item.relation_type}</span>
                </div>
                <div style={{ fontSize: 11, color: T.dim, marginBottom: 2 }}>
                  Child: {item.child_lemma_id ? `#${item.child_lemma_id}` : <span style={{ color: T.red }}>not in vocab</span>}
                  {item.child_family ? ` · Family: ${item.child_family.root}` : " · no family"}
                  {" | "}
                  Parent: {item.parent_lemma_id ? `#${item.parent_lemma_id}` : <span style={{ color: T.red }}>not in vocab</span>}
                  {item.parent_family ? ` · Family: ${item.parent_family.root}` : " · no family"}
                </div>
                {item.child_family && item.parent_family && item.child_family.id === item.parent_family.id ? (
                  <div style={{ fontSize: 11, color: T.green, marginBottom: 4 }}>Already in same family</div>
                ) : null}
                <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                  <button
                    onClick={() => doAction(item.id, "approve", { relation: "derived" })}
                    disabled={acting === item.id || !item.child_lemma_id || !item.parent_lemma_id}
                    style={{
                      background: (item.child_lemma_id && item.parent_lemma_id) ? T.green : T.raised,
                      border: "none", borderRadius: 4, padding: "3px 10px",
                      color: "#fff", fontSize: 11, fontWeight: 600,
                      cursor: (item.child_lemma_id && item.parent_lemma_id) ? "pointer" : "not-allowed",
                      opacity: (item.child_lemma_id && item.parent_lemma_id) ? 1 : 0.5,
                    }}
                  >{acting === item.id ? "..." : "Add to Family"}</button>
                  <button
                    onClick={() => doAction(item.id, "reject")}
                    disabled={acting === item.id}
                    style={{
                      background: T.raised, border: `1px solid ${T.border}`, borderRadius: 4, padding: "3px 10px",
                      color: T.dim, fontSize: 11, cursor: "pointer",
                    }}
                  >Skip</button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Pagination + Close */}
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "10px 16px", borderTop: `1px solid ${T.border}`,
        }}>
          <div style={{ display: "flex", gap: 6 }}>
            {offset > 0 && (
              <button onClick={() => loadItems(Math.max(0, offset - LIMIT))} style={{
                background: T.raised, border: `1px solid ${T.border}`, borderRadius: 4,
                padding: "4px 10px", color: T.text, fontSize: 12, cursor: "pointer",
              }}>Prev</button>
            )}
            {offset + LIMIT < total && (
              <button onClick={() => loadItems(offset + LIMIT)} style={{
                background: T.raised, border: `1px solid ${T.border}`, borderRadius: 4,
                padding: "4px 10px", color: T.text, fontSize: 12, cursor: "pointer",
              }}>Next</button>
            )}
            <span style={{ fontSize: 11, color: T.dim, alignSelf: "center" }}>
              {offset + 1}–{Math.min(offset + LIMIT, total)} of {total}
            </span>
          </div>
          <button onClick={onClose} style={{
            background: T.raised, border: `1px solid ${T.border}`, borderRadius: 4,
            padding: "4px 14px", color: T.text, fontSize: 12, cursor: "pointer",
          }}>Close</button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════
   SUPERUSER: Link Family Modal
   Search for another family and create a visual link.
   ═══════════════════════════════════════════════════ */
const LINK_TYPES = ["related", "cognate", "compound", "variant", "antonym"];

function LinkFamilyModal({ familyId, familyLabel, onClose, onDone }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState(null);
  const [linkType, setLinkType] = useState("related");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const doSearch = useCallback(() => {
    if (!query.trim()) return;
    setSearching(true);
    fetch(`${API}/family/search?q=${encodeURIComponent(query.trim())}&limit=20`)
      .then(r => r.json()).then(d => {
        setResults((d.results || []).filter(r => r.id !== familyId));
        setSearching(false);
      }).catch(() => setSearching(false));
  }, [query, familyId]);

  const doLink = useCallback(() => {
    if (!selected) return;
    setSaving(true); setError(null);
    fetch(`${API}/family/${familyId}/link/${selected.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ link_type: linkType, note: note.trim() }),
    }).then(async r => {
      if (r.ok) { onDone(); onClose(); }
      else { const d = await r.json(); setError(d.error || "Link failed"); setSaving(false); }
    }).catch(() => { setError("Network error"); setSaving(false); });
  }, [selected, familyId, linkType, note, onDone, onClose]);

  return (
    <div style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", zIndex: 1000,
      display: "flex", alignItems: "center", justifyContent: "center"
    }}
      onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8,
        width: 420, maxHeight: "70vh", display: "flex", flexDirection: "column",
        boxShadow: "0 8px 32px rgba(0,0,0,.5)",
      }}>
        <div style={{
          padding: "10px 14px", borderBottom: `1px solid ${T.border}`,
          display: "flex", alignItems: "center", justifyContent: "space-between"
        }}>
          <span style={{ fontSize: 14, color: T.gold, fontWeight: 600 }}>Link Another Family</span>
          <button onClick={onClose} style={{
            background: "none", border: "none",
            color: T.dim, cursor: "pointer", fontSize: 18, padding: 0
          }}>x</button>
        </div>
        <div style={{ padding: "6px 14px", fontSize: 12, color: T.dim }}>
          Linking to: <strong style={{ color: T.gold }}>{familyLabel}</strong>
        </div>

        <div style={{ padding: "8px 14px", display: "flex", gap: 6 }}>
          <input value={query} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => e.key === "Enter" && doSearch()}
            placeholder="Search by root, label, or word..."
            style={{
              flex: 1, background: T.bg, border: `1px solid ${T.borderL}`,
              borderRadius: 4, padding: "6px 8px", color: T.text, fontSize: 14,
              fontFamily: T.font, outline: "none"
            }} autoFocus />
          <button onClick={doSearch} disabled={searching} style={{
            background: T.gold, border: "none", borderRadius: 4, padding: "6px 12px",
            color: T.bg, fontSize: 13, fontWeight: 600, cursor: "pointer",
          }}>Search</button>
        </div>

        <div style={{ flex: 1, overflowY: "auto", maxHeight: 250 }}>
          {results.map(r => (
            <div key={r.id} onClick={() => { setSelected(r); setError(null); }}
              style={{
                padding: "6px 14px", cursor: "pointer", fontSize: 14,
                background: selected?.id === r.id ? T.goldGlow : "transparent",
                borderLeft: selected?.id === r.id ? `3px solid ${T.gold}` : "3px solid transparent",
                display: "flex", alignItems: "baseline", gap: 8,
              }}>
              <span style={{ color: selected?.id === r.id ? T.gold : T.bright, fontWeight: 500 }}>{r.label}</span>
              <span style={{ fontSize: 11, color: T.dim, fontFamily: T.mono }}>{r.member_count} words</span>
            </div>
          ))}
          {searching && <div style={{ padding: 12, color: T.dim, fontSize: 13, textAlign: "center" }}>Searching...</div>}
          {!searching && results.length === 0 && query && (
            <div style={{ padding: 12, color: T.dim, fontSize: 13, textAlign: "center", fontStyle: "italic" }}>
              No matching families found</div>
          )}
        </div>

        {selected && (
          <div style={{
            padding: "8px 14px", borderTop: `1px solid ${T.border}`,
            display: "flex", flexDirection: "column", gap: 6
          }}>
            <div style={{ fontSize: 12, color: T.dim }}>
              Link <strong style={{ color: T.bright }}>{selected.label}</strong> ({selected.member_count} words) to <strong style={{ color: T.gold }}>{familyLabel}</strong>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 11, color: T.dim, marginBottom: 2 }}>Link type</div>
                <select value={linkType} onChange={e => setLinkType(e.target.value)}
                  style={{
                    width: "100%", background: T.bg, border: `1px solid ${T.borderL}`,
                    borderRadius: 3, padding: "3px 5px", color: T.text, fontSize: 12, fontFamily: T.font
                  }}>
                  {LINK_TYPES.map(lt => <option key={lt} value={lt}>{lt}</option>)}
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 11, color: T.dim, marginBottom: 2 }}>Note (optional)</div>
                <input value={note} onChange={e => setNote(e.target.value)}
                  style={{
                    width: "100%", background: T.bg, border: `1px solid ${T.borderL}`,
                    borderRadius: 3, padding: "3px 5px", color: T.text, fontSize: 12,
                    fontFamily: T.font, outline: "none", boxSizing: "border-box"
                  }} />
              </div>
            </div>
            {error && <div style={{ fontSize: 12, color: T.red }}>{error}</div>}
            <button onClick={doLink} disabled={saving} style={{
              background: T.gold, border: "none", borderRadius: 4, padding: "6px 0",
              color: T.bg, fontSize: 13, fontWeight: 600, cursor: "pointer",
            }}>{saving ? "Linking..." : "Link Families"}</button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════
   SUPERUSER: Inline Search Bar
   ═══════════════════════════════════════════════════ */
function SuperuserSearch({ familyId, familyMembers, onDone }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(null); // word to add
  const [relation, setRelation] = useState("derived");
  const [parentLemmaId, setParentLemmaId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [mode, setMode] = useState("words"); // "words" | "families"
  const timerRef = useRef(null);
  const wrapRef = useRef(null);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) { setOpen(false); setSelected(null); } };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  // Debounced search as user types
  useEffect(() => {
    clearTimeout(timerRef.current);
    if (!query.trim()) { setResults([]); return; }
    timerRef.current = setTimeout(() => {
      const url = mode === "families"
        ? `${API}/family/search?q=${encodeURIComponent(query.trim())}&limit=15`
        : `${API}/search?q=${encodeURIComponent(query.trim())}&limit=15`;
      fetch(url).then(r => r.json()).then(d => {
        setResults(d.results || []);
        setOpen(true);
      }).catch(() => { });
    }, 250);
    return () => clearTimeout(timerRef.current);
  }, [query, mode]);

  const currentMemberIds = useMemo(() => new Set((familyMembers || []).map(m => m.id)), [familyMembers]);

  const doAdd = () => {
    if (!selected) return;
    setSaving(true); setError(null); setConflict(null);
    const body = { lemma_id: selected.id, relation };
    if (parentLemmaId) body.parent_lemma_id = parseInt(parentLemmaId);
    fetch(`${API}/family/${familyId}/add-member`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(async r => {
      const d = await r.json();
      if (r.ok) { onDone(); setSelected(null); setQuery(""); setOpen(false); }
      else if (d.conflict) { setConflict(d.conflict); setSaving(false); }
      else { setError(d.error || "Failed"); setSaving(false); }
    }).catch(() => { setError("Network error"); setSaving(false); });
  };

  const doMerge = () => {
    if (!conflict) return;
    setSaving(true);
    fetch(`${API}/family/${familyId}/merge/${conflict.existing_family_id}`, { method: "POST" })
      .then(async r => {
        if (r.ok) { onDone(); setSelected(null); setQuery(""); setOpen(false); setConflict(null); }
        else { setError("Merge failed"); setSaving(false); }
      }).catch(() => { setError("Network error"); setSaving(false); });
  };

  const doMergeFamily = (targetFamilyId) => {
    setSaving(true);
    fetch(`${API}/family/${familyId}/merge/${targetFamilyId}`, { method: "POST" })
      .then(async r => {
        if (r.ok) { onDone(); setSelected(null); setQuery(""); setOpen(false); }
        else { setError("Merge failed"); setSaving(false); }
      }).catch(() => { setError("Network error"); setSaving(false); });
  };

  const parentOptions = (familyMembers || []).filter(m => m.id !== selected?.id);

  return (
    <div ref={wrapRef} style={{ position: "relative", display: "flex", alignItems: "center", gap: 4 }}>
      {/* Mode toggle */}
      <select value={mode} onChange={e => { setMode(e.target.value); setResults([]); setSelected(null); }}
        style={{
          background: T.bg, border: `1px solid ${T.borderL}`, borderRadius: 3,
          padding: "2px 4px", color: T.dim, fontSize: 11, fontFamily: T.mono, cursor: "pointer"
        }}>
        <option value="words">Words</option>
        <option value="families">Families</option>
      </select>

      {/* Search input */}
      <input value={query} onChange={e => setQuery(e.target.value)}
        onFocus={() => { if (results.length > 0) setOpen(true); }}
        placeholder={mode === "families" ? "Search families..." : "Search words to add..."}
        style={{
          width: 180, background: T.bg, border: `1px solid ${T.borderL}`,
          borderRadius: 4, padding: "3px 8px", color: T.text, fontSize: 12,
          fontFamily: T.font, outline: "none"
        }} />

      {/* Dropdown */}
      {open && results.length > 0 && !selected && (
        <div style={{
          position: "absolute", top: "100%", left: 0, marginTop: 4,
          width: 360, maxHeight: 300, overflowY: "auto", zIndex: 1000,
          background: T.surface, border: `1px solid ${T.border}`, borderRadius: 6,
          boxShadow: "0 8px 24px rgba(0,0,0,.5)"
        }}>
          {mode === "words" ? results.map(r => {
            const inFamily = currentMemberIds.has(r.id);
            return (
              <div key={r.id} onClick={() => { if (!inFamily) setSelected(r); }}
                style={{
                  padding: "6px 12px", cursor: inFamily ? "default" : "pointer",
                  display: "flex", alignItems: "baseline", gap: 6,
                  background: inFamily ? "rgba(107,156,107,.08)" : "transparent",
                  borderBottom: `1px solid ${T.border}`
                }}
                onMouseEnter={e => { if (!inFamily) e.currentTarget.style.background = T.hover; }}
                onMouseLeave={e => { e.currentTarget.style.background = inFamily ? "rgba(107,156,107,.08)" : "transparent"; }}>
                <span style={{ color: T.bright, fontWeight: 500, fontSize: 14, fontFamily: T.font }}>{r.lemma}</span>
                <span style={{ color: POS_CLR[r.pos] || T.dim, fontSize: 11, fontWeight: 600 }}>{r.pos}</span>
                <span style={{
                  color: T.dim, fontSize: 11, fontStyle: "italic", flex: 1,
                  overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap"
                }}>
                  {(r.short_def || "").slice(0, 40)}</span>
                {inFamily && <span style={{ color: T.green, fontSize: 10, fontFamily: T.mono }}>IN FAMILY</span>}
              </div>
            );
          }) : results.map(r => (
            <div key={r.id} style={{
              padding: "6px 12px", cursor: "pointer",
              display: "flex", alignItems: "baseline", gap: 6,
              borderBottom: `1px solid ${T.border}`
            }}
              onMouseEnter={e => { e.currentTarget.style.background = T.hover; }}
              onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
              onClick={() => doMergeFamily(r.id)}>
              <span style={{ color: T.bright, fontWeight: 500, fontSize: 14, fontFamily: T.font }}>{r.label}</span>
              <span style={{ color: T.dim, fontSize: 11, fontFamily: T.mono }}>{r.member_count} words</span>
              <span style={{ color: T.gold, fontSize: 10, fontFamily: T.mono, marginLeft: "auto" }}>MERGE</span>
            </div>
          ))}
        </div>
      )}

      {/* Selected word — add flow */}
      {selected && (
        <div style={{
          position: "absolute", top: "100%", left: 0, marginTop: 4,
          width: 340, zIndex: 1000, background: T.surface,
          border: `1px solid ${T.border}`, borderRadius: 6, padding: 12,
          boxShadow: "0 8px 24px rgba(0,0,0,.5)"
        }}>
          <div style={{ fontSize: 14, color: T.bright, fontWeight: 600, marginBottom: 8 }}>
            Add <span style={{ color: T.gold }}>{selected.lemma}</span> ({selected.pos})
          </div>

          {conflict ? (
            <div>
              <div style={{ fontSize: 12, color: T.dim, marginBottom: 6 }}>
                Already in family "<strong>{conflict.existing_family_label}</strong>".
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button onClick={doMerge} disabled={saving} style={{
                  flex: 1, background: T.gold, border: "none", borderRadius: 4, padding: "5px 0",
                  color: T.bg, fontSize: 12, fontWeight: 600, cursor: "pointer",
                }}>Merge Families</button>
                <button onClick={() => { setConflict(null); setSelected(null); }} style={{
                  flex: 1, background: T.raised, border: `1px solid ${T.border}`, borderRadius: 4,
                  padding: "5px 0", color: T.text, fontSize: 12, cursor: "pointer",
                }}>Cancel</button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 11, color: T.dim, marginBottom: 2 }}>Relation</div>
                  <select value={relation} onChange={e => setRelation(e.target.value)}
                    style={{
                      width: "100%", background: T.bg, border: `1px solid ${T.borderL}`,
                      borderRadius: 3, padding: "3px 5px", color: T.text, fontSize: 12, fontFamily: T.font
                    }}>
                    {RELATION_OPTIONS.map(r => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 11, color: T.dim, marginBottom: 2 }}>Parent</div>
                  <select value={parentLemmaId} onChange={e => setParentLemmaId(e.target.value)}
                    style={{
                      width: "100%", background: T.bg, border: `1px solid ${T.borderL}`,
                      borderRadius: 3, padding: "3px 5px", color: T.text, fontSize: 12, fontFamily: T.font
                    }}>
                    <option value="">Root (direct)</option>
                    {parentOptions.map(m => (
                      <option key={m.id} value={m.id}>{m.lemma} ({m.pos})</option>
                    ))}
                  </select>
                </div>
              </div>
              {error && <div style={{ fontSize: 11, color: T.red, marginBottom: 4 }}>{error}</div>}
              <div style={{ display: "flex", gap: 6 }}>
                <button onClick={doAdd} disabled={saving} style={{
                  flex: 1, background: T.gold, border: "none", borderRadius: 4, padding: "5px 0",
                  color: T.bg, fontSize: 12, fontWeight: 600, cursor: "pointer",
                }}>{saving ? "Adding..." : "Add to Family"}</button>
                <button onClick={() => { setSelected(null); setError(null); setConflict(null); }} style={{
                  flex: 1, background: T.raised, border: `1px solid ${T.border}`, borderRadius: 4,
                  padding: "5px 0", color: T.text, fontSize: 12, cursor: "pointer",
                }}>Cancel</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}


function decodeB64String(str) {
  const binary = atob(str);
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  return new TextDecoder("utf-8").decode(bytes);
}


const languages = ['arabic', 'english', 'greek'];

function ProductionTraining({ language, toPronounce }) {
  console.log("lang", language);
  const [toSay, setToSay] = useState(toPronounce);
  const [mediaBlobUrl, setMediaBlobUrl] = useState('');
  const [lastWordsUttered, setlastWordsUttered] = useState('');
  const [recording, setRecording] = useState(false);
  async function getProductionTask() {
    try {
      const response = await fetch(`${BASE}/get_production_task?language=${languages[language]}`, {
        method: "GET",
      });

      const data = await response.json();
      return decodeB64String(data.text);
    } catch (err) {
      console.log("failed to get production task:", err);
      return null;
    }
  }
  async function sendAudioToServer(blob) {
    const copy = await fetch(blob).then((r) => r.blob());
    const formData = new FormData();
    formData.append("file", new File([copy], "recording.webm", { type: copy.type }));
    formData.append("language", languages[language]);

    try {
      const response = await fetch(`${BASE}/transcribe`, {
        method: "POST",
        body: formData
      });

      const data = await response.json();
      console.log(data);
      setlastWordsUttered(data.text.toLocaleLowerCase('el').toLocaleLowerCase('en'));
      return data.text;
    } catch (err) {
      console.log("Failed to send audio:", err);
      return null;
    }
  }
  return (
    <>
      {!toPronounce && <button style={{
        padding: "2px 7px", borderRadius: 3, fontSize: 11, fontWeight: 600,
        letterSpacing: .3, cursor: "pointer", fontFamily: T.font,
        background: false ? clr : "transparent",
        color: 'white',
        border: `1px solid ${false ? clr : T.borderL}`,
        opacity: false ? 1 : 0.6,
        width: '10%'
      }}
        onClick={async () => {
          setToSay((await getProductionTask()).toLocaleLowerCase('el').toLocaleLowerCase('en'))
          setlastWordsUttered('');
        }}>Get New Production Task</button>}
      <ReactMediaRecorder
        render={({ status, startRecording, stopRecording, mediaBlobUrl: blobUrl }) => {
          console.log(blobUrl);
          if (typeof blobUrl !== 'undefined') {
            setMediaBlobUrl(blobUrl);
          }
          return (
            <div>
              <button style={{
                padding: "2px 7px", borderRadius: 3, fontSize: 11, fontWeight: 600,
                letterSpacing: .3, cursor: "pointer", fontFamily: T.font,
                background: false ? clr : "transparent",
                color: 'white',
                border: `1px solid ${false ? clr : T.borderL}`,
                opacity: false ? 1 : 0.6,
              }}
                onClick={(e) => {
                  const innerRec = recording;
                  setRecording(!innerRec);
                  return innerRec ? stopRecording(e) : startRecording(e);
                }}>{recording ? 'Stop' : 'Start'} Recording</button>
              <div>
                {blobUrl && <video src={blobUrl} controls autoPlay loop />}</div>
            </div>
          )
        }}
      />

      <Flashcard callback={() => sendAudioToServer(mediaBlobUrl)} toSay={toSay} lastWordsUttered={lastWordsUttered} />
    </>
  )
}

const STUDENT_ANSWER = 'Student Answer';
const TEACHER_ASSIGN = 'Teacher Assign';
const TEACHER_GRADE = 'Teacher Grade';
/* ═══════════════════════════════════════════════════
   MAIN APP
   ═══════════════════════════════════════════════════ */
const NO_LINKS = [];

const NO_SEARCH = { greek: false, terms: [], english: [], words: [] };

/** Show `text` with the parts that start with any of `terms` highlighted. */
function Highlight({ text, terms }) {
  if (!terms || !terms.length) return text;
  const re = new RegExp(`\\b((?:${terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})[a-z]*)`, "gi");
  return text.split(re).map((part, i) => i % 2
    ? <mark key={i} style={{ background: "rgba(212,168,67,.28)", color: "inherit", borderRadius: 2, padding: "0 1px" }}>{part}</mark>
    : part);
}

export default function App() {
  const [selectedAuthors, setSelectedAuthors] = useState(new Set());
  const [selectedWorks, setSelectedWorks] = useState(new Set());
  const [vocabSort, setVocabSort] = useState("frequency");
  const [vocabSearch, setVocabSearch] = useState("");
  const [posFilter, setPosFilter] = useState(new Set());
  const [selectedWord, setSelectedWord] = useState(null);
  const [detailWord, setDetailWord] = useState(null);
  const [leftPinned, setLeftPinned] = useState(true);
    const [familyVersion, setFamilyVersion] = useState(0);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [showRenameModal, setShowRenameModal] = useState(false);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);
  const [showLSJReview, setShowLSJReview] = useState(false);
  // Links are stored by the family they belong to: one family's links can never
  // be drawn under another, and the tree can show several families at once.
  const [links, setLinks] = useState({});   // family id → linked families
  // A word can sit in several families and the API picks one as primary.
  // Following a branch in the tree asks for a particular one instead.
  const [familyPick, setFamilyPick] = useState(null); // { wordId, family }
  const [treeMap, setTreeMap] = useState(null);       // families open in the tree, see WordTree
  const [nodeAction, setNodeAction] = useState(null); // { member, x, y }
  const [familyScope, setFamilyScope] = useState("all"); // "all" | "work"
  // Kept separate from the word list's posFilter: narrowing the vocabulary
  // list on the left shouldn't silently reshape the family tree.
  const [vizPosFilter, setVizPosFilter] = useState(new Set());
  const [vocabLimit, setVocabLimit] = useState(500);
  const [headerSearch, setHeaderSearch] = useState("");
  const [headerResults, setHeaderResults] = useState(NO_SEARCH);
  const [headerSel, setHeaderSel] = useState(-1);
  const [headerSearching, setHeaderSearching] = useState(false);
  const [headerDropdownOpen, setHeaderDropdownOpen] = useState(false);
  const headerSearchRef = useRef(null);
  const headerDropdownRef = useRef(null);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e) => {
      if (headerSearchRef.current && !headerSearchRef.current.contains(e.target) &&
        headerDropdownRef.current && !headerDropdownRef.current.contains(e.target)) {
        setHeaderDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  // Pre-load λόγος on initial page load
  useEffect(() => {
    fetch(`${API}/lemma/by-name/${encodeURIComponent("λόγος")}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d && d.id) {
          setSelectedWord(d);
          setDetailWord(d);
        }
      })
      .catch(() => { });
  }, []);

  // Search as you type. The index (public/search_index.json, built by build_search_index.py)
  // is searched in the browser; the server is asked only if the index cannot be loaded.
  const headerSearchTimer = useRef(null);
  const headerSearchCount = useRef(0);
  const doHeaderSearch = useCallback((q) => {
    setHeaderSearch(q);
    setHeaderSel(-1);
    if (headerSearchTimer.current) clearTimeout(headerSearchTimer.current);
    const asked = ++headerSearchCount.current;
    const current = () => asked === headerSearchCount.current; // ignore answers to older searches
    if (!q.trim()) { setHeaderSearching(false); setHeaderResults(NO_SEARCH); setHeaderDropdownOpen(false); return; }
    const askServer = (base) => {
      setHeaderSearching(true);
      headerSearchTimer.current = setTimeout(() => {
        fetch(`${API}/search?q=${encodeURIComponent(q.trim())}&limit=12`)
          .then(r => r.json()).then(d => {
            if (!current()) return;
            setHeaderResults({ ...base, words: d.results || [] });
            setHeaderDropdownOpen(true);
            setHeaderSearching(false);
          }).catch(() => current() && setHeaderSearching(false));
      }, 250);
    };
    // Greek also needs the inflected forms; if they fail to load, search dictionary forms only.
    const greek = isGreek(q);
    Promise.all([loadSearchIndex(), greek ? loadFormsIndex().catch(() => null) : null]).then(([ix]) => {
      if (!current()) return;
      const found = searchWords(ix, q);
      setHeaderResults(found);
      setHeaderDropdownOpen(true);
      setHeaderSearching(false);
    }).catch(() => current() && askServer({ ...NO_SEARCH, greek }));
  }, []);

  const selectHeaderResult = useCallback((item) => {
    setFamilyPick(null);
    setSelectedWord(item);
    setDetailWord(item);
    setHeaderSearch("");
    setHeaderResults(NO_SEARCH);
    setHeaderSel(-1);
    setHeaderDropdownOpen(false);
  }, []);
  const [headerExpanded, setHeaderExpanded] = useState(false);
  const { is_lti_context, is_student } = getFieldsFromUrl();
  let views = ['Vocabulary Explorer', 'Speech Production', 'Speech Perception'];
  if (is_lti_context && is_student) {
    views = ['Vocabulary Explorer', 'Speech Production', 'Speech Perception', STUDENT_ANSWER];
  } else if (is_lti_context && !is_student) {
    views = ['Vocabulary Explorer', 'Speech Production', 'Speech Perception', TEACHER_ASSIGN, TEACHER_GRADE];
  }
  if (ELIDE_SPEECH_TRAINING) {
    views = ['Vocabulary Explorer'];
  }
  const [currentView, setCurrentView] = useState(0);


  // Global loading tracker
  const loading = useLoadingTracker();

  const { data: authData } = useApi(`${API}/authors`, loading);
  const authors = authData?.authors || [];

  const [worksMap, setWorksMap] = useState({});
  useEffect(() => {
    authors.forEach(a => {
      if (!worksMap[a.author]) {
        loading.start();
        fetch(`${API}/works?author=${encodeURIComponent(a.author)}`)
          .then(r => r.json()).then(d => {
            setWorksMap(prev => ({ ...prev, [a.author]: d.works || [] }));
          }).catch(() => { }).finally(() => loading.stop());
      }
    });
  }, [authors]);

  const vocabUrl = useMemo(() => {
    const al = [...selectedAuthors], wl = [...selectedWorks];
    if (al.length === 0 && wl.length === 0) return null;
    if (al.length > 0) return `${API}/vocab?author=${encodeURIComponent(al[0])}&limit=${vocabLimit}&sort=${vocabSort}&min_freq=1`;
    if (wl.length > 0) return `${API}/vocab?work_id=${wl[0]}&limit=${vocabLimit}&sort=${vocabSort}&min_freq=1`;
    return null;
  }, [selectedAuthors, selectedWorks, vocabSort, vocabLimit]);

  const { data: vocabData, loading: vocabLoading } = useApi(vocabUrl, loading);

  const [extraVocab, setExtraVocab] = useState([]);
  useEffect(() => {
    const al = [...selectedAuthors], wl = [...selectedWorks];
    const fetches = [];
    if (al.length > 1) al.slice(1).forEach(a => {
      fetches.push(fetch(`${API}/vocab?author=${encodeURIComponent(a)}&limit=${vocabLimit}&sort=frequency&min_freq=1`)
        .then(r => r.json()).then(d => d.vocab || []).catch(() => []));
    });
    const wf = al.length > 0 ? wl : [...wl].slice(1);
    wf.forEach(wid => {
      fetches.push(fetch(`${API}/vocab?work_id=${wid}&limit=${vocabLimit}&sort=frequency&min_freq=1`)
        .then(r => r.json()).then(d => d.vocab || []).catch(() => []));
    });
    if (fetches.length === 0) { setExtraVocab([]); return; }
    loading.start();
    Promise.all(fetches).then(r => setExtraVocab(r.flat())).finally(() => loading.stop());
  }, [selectedAuthors, selectedWorks, vocabLimit]);

  const vocab = useMemo(() => {
    const all = [...(vocabData?.vocab || []), ...extraVocab];
    const map = new Map();
    all.forEach(w => {
      const ex = map.get(w.id);
      if (!ex || (w.work_freq || 0) > (ex.work_freq || 0)) map.set(w.id, w);
    });
    let list = [...map.values()];
    if (vocabSearch) {
      const q = vocabSearch.toLowerCase();
      list = list.filter(w => w.lemma.toLowerCase().includes(q) || (w.short_def || "").toLowerCase().includes(q));
    }
    if (posFilter.size > 0) {
      list = list.filter(w => posFilter.has(w.pos));
    }
    if (vocabSort === "alpha") list.sort((a, b) => a.lemma.localeCompare(b.lemma, "el"));
    else list.sort((a, b) => (b.work_freq || b.total_occurrences || 0) - (a.work_freq || a.total_occurrences || 0));
    return list;
  }, [vocabData, extraVocab, vocabSort, vocabSearch, posFilter]);

  const { data: statusData } = useApi(`${API}/status`, loading);
  const connected = !!statusData;
  const superuser = !!statusData?.superuser;

  const { data: lemmaDetail } = useApi(selectedWord ? `${API}/lemma/${selectedWord.id}?v=${familyVersion}` : null, loading);
  const picked = familyPick && [lemmaDetail?.id, selectedWord?.id].includes(familyPick.wordId) ? familyPick : null;
  // Until the fresh copy arrives, the one that came with the link is used, so
  // the tree can move on without waiting for the network.
  const familyAll = picked
    ? (lemmaDetail?.id === picked.wordId
      && lemmaDetail.families?.find(f => f.id === picked.family.id && !f.members_omitted)) || picked.family
    : lemmaDetail?.family || null;
  const openFamily = useCallback((word, fam) => {
    setFamilyPick({ wordId: word.id, family: fam });
    setSelectedWord(word);
    setDetailWord(word);
  }, []);
  // A card in the tree for a word a compound is built with (θεός for θεολόγος) opens that word.
  const openWordByName = useCallback((lemma) => {
    fetch(`${API}/lemma/by-name/${encodeURIComponent(lemma)}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.id) { setFamilyPick(null); setSelectedWord(d); setDetailWord(d); } })
      .catch(() => { });
  }, []);
  // Related families arrive without their words; those are fetched when one is opened.
  const familyCache = useRef(new Map());
  const loadFamily = useCallback(id => {
    const cache = familyCache.current;
    if (!cache.has(id)) {
      cache.set(id, fetch(`${API}/family/${id}`)
        .then(r => { if (!r.ok) throw new Error(`family ${id}: ${r.status}`); return r.json(); })
        .catch(e => { cache.delete(id); throw e; }));
    }
    return cache.get(id);
  }, []);
  const bumpFamily = useCallback(() => setFamilyVersion(v => v + 1), []);


  const vocabIds = useMemo(() => new Set(vocab.map(w => w.id)), [vocab]);
  const hasWorkFilter = selectedAuthors.size > 0 || selectedWorks.size > 0;
  const family = useMemo(() => {
    if (!familyAll) return null;
    if (familyScope !== "work" || !hasWorkFilter) return familyAll;
    const filtered = familyAll.members.filter(m => vocabIds.has(m.id));
    if (filtered.length === 0) return familyAll; // fallback if no members match
    return { ...familyAll, members: filtered };
  }, [familyAll, familyScope, hasWorkFilter, vocabIds]);

  // Always fetch linked families (includes both explicit links and shared-member families)
  useEffect(() => {
    if (!family?.id) return;
    const familyId = family.id;
    let stale = false;
    fetch(`${API}/family/${familyId}/linked?brief=1`)
      .then(r => r.json()).then(d => { if (!stale) setLinks(prev => ({ ...prev, [familyId]: d.linked_families || NO_LINKS })); })
      .catch(() => { });
    return () => { stale = true; };
  }, [family?.id, familyVersion]);

  const togglePos = useCallback(pos => {
    setPosFilter(prev => { const n = new Set(prev); n.has(pos) ? n.delete(pos) : n.add(pos); return n; });
  }, []);

  const toggleVizPos = useCallback(pos => {
    setVizPosFilter(prev => { const n = new Set(prev); n.has(pos) ? n.delete(pos) : n.add(pos); return n; });
  }, []);
  const clearVizPos = useCallback(() => setVizPosFilter(new Set()), []);

  const toggleAuthor = useCallback(a => {
    setSelectedAuthors(prev => { const n = new Set(prev); n.has(a) ? n.delete(a) : n.add(a); return n; });
    setVocabLimit(500);
  }, []);
  const toggleWork = useCallback(id => {
    setSelectedWorks(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
    setVocabLimit(500);
  }, []);

  // TODO: pull into separate view jsx
  const [language, setLanguage] = useState(0);
  const [audioUrl, setAudioUrl] = useState(null);
  const [transcription, setTranscription] = useState("");
  const videoRef = useRef(null);


  const fetchTask = async () => {
    try {
      const params = '?' + languages[language] + '=1';
      const response = await fetch(`${BASE}/get_perception_task${params}`);
      console.log(response);
      const blob = await response.blob();
      setAudioUrl(URL.createObjectURL(blob));

      const encodedTranscription = response.headers.get("X-Transcription");
      console.log("hi", encodedTranscription);

      if (encodedTranscription) {
        setTranscription(decodeB64String(encodedTranscription));
      }
    } catch (err) {
      console.log("Error fetching perception task:", err);
    }
  };
  const [languageHeaderExpanded, setLanguageHeaderExpanded] = useState(false);

  // Guided tour state
  const [tourStep, setTourStep] = useState(-1); // -1 = inactive
  useEffect(() => {
    if (!localStorage.getItem("glossalearn_tour_seen")) {
      setTourStep(0);
    }
  }, []);
  const closeTour = useCallback(() => {
    setTourStep(-1);
    localStorage.setItem("glossalearn_tour_seen", "1");
  }, []);
  const nextTourStep = useCallback(() => {
    setTourStep(prev => prev < TOUR_STEPS.length - 1 ? prev + 1 : -1);
    if (tourStep >= TOUR_STEPS.length - 1) localStorage.setItem("glossalearn_tour_seen", "1");
  }, [tourStep]);
  const prevTourStep = useCallback(() => setTourStep(prev => Math.max(0, prev - 1)), []);

  return (
    <div style={{
      height: "100vh", display: "flex", flexDirection: "column",
      background: T.bg, color: T.text, fontFamily: T.font, overflow: "hidden"
    }}>
      <LoadingBar visible={loading.visible} />
      <link href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400;0,500;0,600;0,700;1,400&family=JetBrains+Mono:wght@300;400&display=swap" rel="stylesheet" />

      {/* Header */}
      <header style={{
        borderBottom: `1px solid ${T.border}`, padding: "7px 14px",
        display: "flex", alignItems: "center", gap: 10, flexShrink: 0
      }}>
        <span style={{ fontSize: 20, fontWeight: 700, color: T.bright, letterSpacing: 1 }}>ΓΛΩΣΣΑ</span>
        {!ELIDE_SPEECH_TRAINING && <span style={{ cursor: 'pointer' }} onClick={() => setHeaderExpanded(!headerExpanded)}>{headerExpanded ? "▾" : "▸"}</span>}
        <div>
          <div style={{ fontSize: 13, color: T.dim, letterSpacing: 1, textAlign: 'center' }}>{views[currentView]}
          </div>
          {views.map((_, idx) => <>
            {/* copied from above since we aren't using a scalable styling solution :( */}
            {(idx != currentView && headerExpanded) &&
              <div className='hover-color' onClick={() => {
                setCurrentView(idx);
                setHeaderExpanded(false);
              }} style={{ textAlign: 'center', cursor: 'pointer', fontSize: 13, color: T.dim, letterSpacing: 1 }}>{views[idx]}</div>}
          </>)}
        </div>
        {currentView !== 0 && <>
          <span style={{ cursor: 'pointer' }} onClick={() => setLanguageHeaderExpanded(!languageHeaderExpanded)}>{languageHeaderExpanded ? "▾" : "▸"}</span>

          <div>
            <div style={{ fontSize: 13, color: T.dim, letterSpacing: 1, textAlign: 'center' }}>
              Current Language: {languages[language]}
            </div>
            {/* copied, should be pulled out into separate component */}
            {languages.map((_, idx) => <>
              {/* copied from above since we aren't using a scalable styling solution :( */}
              {(idx != language && languageHeaderExpanded) &&
                <div className='hover-color' onClick={() => {
                  setLanguage(idx);
                  setLanguageHeaderExpanded(false);
                }} style={{ textAlign: 'center', cursor: 'pointer', fontSize: 13, color: T.dim, letterSpacing: 1 }}>{languages[idx]}</div>}
            </>)}
          </div></>}
        {currentView === 0 && <>
          <span style={{
            fontSize: 10, padding: "2px 6px", borderRadius: 3, letterSpacing: 1,
            background: connected ? "rgba(107,156,107,.15)" : "rgba(196,87,74,.15)",
            color: connected ? T.green : T.red,
            border: `1px solid ${connected ? "rgba(107,156,107,.3)" : "rgba(196,87,74,.3)"}`,
          }}>{connected ? "CONNECTED" : "CONNECTING"}
          </span></>

        }
        {superuser && (
          <span style={{
            fontSize: 10, padding: "2px 6px", borderRadius: 3, letterSpacing: 1,
            background: "rgba(212,168,67,.15)", color: T.gold,
            border: `1px solid rgba(212,168,67,.3)`,
          }}>SUPERUSER</span>
        )}
        {/* Quick Greek word search */}
        <div data-tour="tour-search" style={{ position: "relative", marginLeft: 12 }}>
          <input ref={headerSearchRef}
            value={headerSearch}
            onChange={e => doHeaderSearch(e.target.value)}
            onFocus={() => { loadSearchIndex().catch(() => { }); if (headerSearch.trim()) setHeaderDropdownOpen(true); }}
            placeholder="Greek word or English meaning…"
            aria-label="Search by Greek word or English meaning"
            role="combobox" aria-expanded={headerDropdownOpen} aria-controls="header-search-list"
            style={{
              width: 240
            }}
            className="glossalearn-input"
            onKeyDown={e => {
              const words = headerResults.words;
              if (e.key === "ArrowDown" && words.length) { e.preventDefault(); setHeaderDropdownOpen(true); setHeaderSel(i => Math.min(i + 1, words.length - 1)); }
              if (e.key === "ArrowUp" && words.length) { e.preventDefault(); setHeaderSel(i => Math.max(i - 1, 0)); }
              if (e.key === "Enter" && words.length > 0) selectHeaderResult(words[Math.max(headerSel, 0)]);
              if (e.key === "Escape") setHeaderDropdownOpen(false);
            }}
          />
          {headerSearching && <span style={{ position: "absolute", right: 8, top: 6, fontSize: 11, color: T.dim }}>...</span>}
          {headerDropdownOpen && headerSearch.trim() && (
            <div ref={headerDropdownRef} id="header-search-list" role="listbox" style={{
              position: "absolute", top: "100%", left: 0, width: 420, maxHeight: 460,
              overflowY: "auto", background: T.raised, border: `1px solid ${T.borderL}`,
              borderRadius: 4, marginTop: 4, zIndex: 9999, boxShadow: "0 4px 12px rgba(0,0,0,.5)",
            }}>
              {headerResults.english.length > 0 && (
                <div style={{ padding: "8px 10px 6px", borderBottom: `1px solid ${T.border}` }}>
                  <div style={{ fontSize: 10, letterSpacing: 1.2, color: T.dim, marginBottom: 6 }}>ENGLISH MEANINGS</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {headerResults.english.map(e => (
                      <button key={e.word} type="button"
                        onMouseDown={ev => ev.preventDefault() /* keep focus in the search box */}
                        onClick={() => doHeaderSearch([...headerResults.terms.slice(0, -1), e.word].join(" "))}
                        title={`${e.count} Greek word${e.count === 1 ? "" : "s"} have this meaning`}
                        style={{
                          fontSize: 12, padding: "2px 9px", borderRadius: 999, cursor: "pointer",
                          background: "transparent", color: T.text, border: `1px solid ${T.borderL}`,
                        }}>
                        {e.word} <span style={{ color: T.dim, fontSize: 11 }}>{e.count}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {!headerSearching && !headerResults.words.length && (
                <div style={{ padding: "8px 10px", color: T.dim, fontSize: 13 }}>
                  {headerResults.greek ? "No Greek words found." : "No words found. Try a simpler meaning, or type the word in Greek letters."}
                </div>
              )}
              {headerResults.words.length > 0 && !headerResults.greek && (
                <div style={{ fontSize: 10, letterSpacing: 1.2, color: T.dim, padding: "8px 10px 2px" }}>GREEK WORDS</div>
              )}
              {headerResults.words.map((r, i) => (
                <div key={r.id} role="option" aria-selected={i === headerSel}
                  onClick={() => selectHeaderResult(r)}
                  onMouseEnter={() => setHeaderSel(i)}
                  style={{
                    padding: "6px 10px", cursor: "pointer", display: "flex", alignItems: "baseline", gap: 8,
                    borderBottom: `1px solid ${T.border}`, background: i === headerSel ? T.hover : "transparent",
                  }}
                >
                  <span style={{ fontWeight: 600, color: T.bright, fontSize: T.md }}>{r.lemma}</span>
                  <span style={{ fontSize: 11, color: POS_CLR[r.pos] || T.dim }}>{r.pos}</span>
                  {r.form && <span style={{ fontSize: 11, color: T.dim, whiteSpace: "nowrap" }} title="Found by this inflected form">form: {r.form}</span>}
                  <span style={{ fontSize: 12, color: T.text, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    <Highlight text={r.meanings ? r.meanings.slice(0, 4).join("; ") : (r.short_def || "")} terms={headerResults.terms} />
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ flex: 1 }} />
        {selectedWord && (
          <span style={{ fontSize: 13, color: T.dim }}>
            Family: <strong style={{ color: T.gold }}>{family?.label || "loading..."}</strong>
          </span>
        )}
        <button onClick={() => setTourStep(0)}
          style={{
            fontSize: 11, letterSpacing: 1.5, color: T.dim, cursor: "pointer",
            fontFamily: T.mono, fontWeight: 600, padding: "2px 8px", borderRadius: 3,
            border: `1px solid ${T.border}`, background: "transparent", transition: "color 0.2s, border-color 0.2s"
          }}
          onMouseEnter={e => { e.currentTarget.style.color = T.gold; e.currentTarget.style.borderColor = T.goldDim; }}
          onMouseLeave={e => { e.currentTarget.style.color = T.dim; e.currentTarget.style.borderColor = T.border; }}
        >TOUR</button>
        <a href="/about.html"
          style={{
            fontSize: 11, letterSpacing: 1.5, color: T.dim, cursor: "pointer",
            fontFamily: T.mono, fontWeight: 600, padding: "2px 8px", borderRadius: 3,
            border: `1px solid ${T.border}`, textDecoration: "none", transition: "color 0.2s, border-color 0.2s"
          }}
          onMouseEnter={e => { e.currentTarget.style.color = T.gold; e.currentTarget.style.borderColor = T.goldDim; }}
          onMouseLeave={e => { e.currentTarget.style.color = T.dim; e.currentTarget.style.borderColor = T.border; }}
        >ABOUT</a>
      </header>

      {/* Guided Tour */}
      {tourStep >= 0 && (
        <GuidedTour step={tourStep} onNext={nextTourStep} onBack={prevTourStep} onClose={closeTour} />
      )}
      {/* Main layout */}
      {currentView === 0 && <>

        <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
          {/* LEFT: Works + Word list */}
          <CollapsiblePanel side="left" label="WORKS & VOCABULARY"
            // gah! why are we not using responsive units?
            // everything is not mobile responsive
            // we should also be using a css framework, as they simplify the actual grids
            expandedWidth={420} pinned={leftPinned} onTogglePin={() => setLeftPinned(p => !p)}>
            <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
              {/* Works panel */}
              <div data-tour="tour-works" style={{
                width: 200, flexShrink: 0, borderRight: `1px solid ${T.border}`,
                display: "flex", flexDirection: "column", overflow: "hidden"
              }}>
                <WorkSelector authors={authors} works={worksMap}
                  selectedAuthors={selectedAuthors} selectedWorks={selectedWorks}
                  onToggleAuthor={toggleAuthor} onToggleWork={toggleWork} />
              </div>
              {/* Word list */}
              <div data-tour="tour-wordlist" style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
                <WordList vocab={vocab} selectedId={selectedWord?.id}
                  onSelect={w => { setFamilyPick(null); setSelectedWord(w); setDetailWord(w); }}
                  sort={vocabSort} onSortChange={setVocabSort}
                  searchQ={vocabSearch} onSearchChange={setVocabSearch}
                  loading={vocabLoading}
                  posFilter={posFilter} onPosFilterChange={togglePos}
                  totalCount={vocabData?.count || vocab.length}
                  canLoadMore={(vocabData?.count || 0) >= vocabLimit}
                  onLoadMore={() => setVocabLimit(prev => prev + 500)} />
              </div>
            </div>
          </CollapsiblePanel>

          {/* CENTER: Family tree */}
          <div style={{
            flex: 1, display: "flex", flexDirection: "column",
            overflow: "hidden", position: "relative", background: T.bg
          }}>
            {/* Superuser toolbar */}
            {superuser && family && (
              <div style={{
                display: "flex", alignItems: "center", gap: 10, padding: "4px 12px",
                background: "rgba(212,168,67,0.08)", borderBottom: `1px solid ${T.goldDim}`,
                flexShrink: 0
              }}>
                <span style={{
                  fontSize: 11, fontFamily: T.mono, letterSpacing: 1.5, color: T.goldDim,
                  fontWeight: 700
                }}>EDIT MODE</span>
                <button onClick={() => setShowAddModal(true)} style={{
                  background: T.gold, border: "none", borderRadius: 4, padding: "3px 10px",
                  color: T.bg, fontSize: 12, fontWeight: 600, cursor: "pointer",
                }}>+ Add Word</button>
                <button onClick={() => setShowMergeModal(true)} style={{
                  background: T.raised, border: `1px solid ${T.borderL}`, borderRadius: 4, padding: "3px 10px",
                  color: T.text, fontSize: 12, fontWeight: 600, cursor: "pointer",
                }}>Merge Family</button>
                <button onClick={() => setShowRenameModal(true)} style={{
                  background: T.raised, border: `1px solid ${T.borderL}`, borderRadius: 4, padding: "3px 10px",
                  color: T.text, fontSize: 12, fontWeight: 600, cursor: "pointer",
                }}>Rename Root</button>
                <button onClick={() => setShowLinkModal(true)} style={{
                  background: T.raised, border: `1px solid ${T.borderL}`, borderRadius: 4, padding: "3px 10px",
                  color: T.text, fontSize: 12, fontWeight: 600, cursor: "pointer",
                }}>Link Family</button>
                <button onClick={() => setShowHistoryPanel(true)} style={{
                  background: T.raised, border: `1px solid ${T.borderL}`, borderRadius: 4, padding: "3px 10px",
                  color: T.text, fontSize: 12, fontWeight: 600, cursor: "pointer",
                }}>History</button>
                <button onClick={() => setShowLSJReview(true)} style={{
                  background: T.raised, border: `1px solid ${T.borderL}`, borderRadius: 4, padding: "3px 10px",
                  color: T.text, fontSize: 12, fontWeight: 600, cursor: "pointer",
                }}>LSJ Review</button>
                <SuperuserSearch familyId={family.id} familyMembers={family.members} onDone={bumpFamily} />
                <div style={{ flex: 1 }} />
                <span style={{ fontSize: 11, color: T.dim, fontStyle: "italic" }}>Right-click a word to edit</span>
              </div>)}
            {/* Superuser: Add Word Modal */}
            {showAddModal && family && (
              <AddWordModal familyId={family.id} familyLabel={family.label}
                familyMembers={family.members}
                onClose={() => setShowAddModal(false)} onDone={bumpFamily} />
            )}

            {/* Superuser: Node Action Popover */}
            {nodeAction && family && (
              <NodeActionPopover member={nodeAction.member} familyId={family.id}
                familyMembers={family.members}
                x={nodeAction.x} y={nodeAction.y}
                onClose={() => setNodeAction(null)} onDone={bumpFamily} />
            )}

            {/* Superuser: Merge Family Modal */}
            {showMergeModal && family && (
              <MergeFamilyModal familyId={family.id} familyLabel={family.label}
                onClose={() => setShowMergeModal(false)} onDone={bumpFamily} />
            )}

            {/* Superuser: Rename Family Modal */}
            {showRenameModal && family && (
              <RenameFamilyModal familyId={family.id} currentRoot={family.root} currentLabel={family.label}
                onClose={() => setShowRenameModal(false)} onDone={bumpFamily} />
            )}
            <div style={{
              alignItems: "center", gap: 6, padding: "3px 12px",
              borderBottom: `1px solid ${T.border}`, flexShrink: 0, background: T.surface
            }}>
              {hasWorkFilter && (
                <div data-tour="tour-scope">
                  <span style={{ fontSize: 11, color: T.dim }}>Scope:</span>
                  {["all", "work"].map(s => (
                    <button key={s} onClick={() => setFamilyScope(s)} style={{
                      background: familyScope === s ? T.bright : "transparent",
                      color: familyScope === s ? T.bg : T.dim,
                      border: `1px solid ${familyScope === s ? T.bright : T.borderL}`,
                      borderRadius: 3, padding: "1px 8px", fontSize: 11, fontWeight: 600, cursor: "pointer",
                    }}>{s === "all" ? "All Works" : "This Work"}</button>
                  ))}
                  {familyScope === "work" && family && (
                    <span style={{ fontSize: 11, color: T.dim, fontStyle: "italic" }}>
                      ({family.members.length} of {familyAll?.members?.length || 0} members)
                    </span>
                  )}
                </div>
              )}
              {family && (
                <VizPosFilter members={family.members} filter={vizPosFilter}
                  onToggle={toggleVizPos} onClear={clearVizPos} />
              )}

            </div>

            <div data-tour="tour-family" style={{ flex: 1, position: "relative" }}>
              <WordTree family={family} noFamily={!!lemmaDetail && lemmaDetail.id === selectedWord?.id && !lemmaDetail.family} selectedWord={selectedWord} detailWord={detailWord}
                onSelectMember={m => setDetailWord(m)}
                onNodeAction={superuser ? (m, x, y) => setNodeAction({ member: m, x, y }) : undefined}
                map={treeMap} onMapChange={setTreeMap} onOpenFamily={openFamily} loadFamily={loadFamily} onOpenWord={openWordByName}
                posFilter={vizPosFilter} links={links} posColors={POS_CLR} />
            </div>
          </div>

          {/* RIGHT: Details */}
          <CollapsiblePanel side="right" label="DETAILS"
            expandedWidth={350} pinned>
            <FormsPanel lemmaId={detailWord?.id} workId={[...selectedWorks][0] || null} scope={familyScope} language={language}
              word={detailWord} family={family} onSelectMember={m => setDetailWord(m)} />
          </CollapsiblePanel>
        </div>

        {/* Superuser: Add Word Modal */}
        {showAddModal && family && (
          <AddWordModal familyId={family.id} familyLabel={family.label}
            familyMembers={family.members}
            onClose={() => setShowAddModal(false)} onDone={bumpFamily} />
        )}

        {/* Superuser: Node Action Popover */}
        {nodeAction && family && (
          <NodeActionPopover member={nodeAction.member} familyId={family.id}
            familyMembers={family.members}
            familyRootId={(() => {
              const members = family.members || [];
              const roots = members.filter(m => m.relation === "root");
              if (roots.length > 0) return roots.reduce((a, b) => (a.total_occurrences || 0) >= (b.total_occurrences || 0) ? a : b).id;
              return members[0]?.id;
            })()}
            x={nodeAction.x} y={nodeAction.y}
            onClose={() => setNodeAction(null)} onDone={bumpFamily} />
        )}

        {/* Superuser: Merge Family Modal */}
        {showMergeModal && family && (
          <MergeFamilyModal familyId={family.id} familyLabel={family.label}
            onClose={() => setShowMergeModal(false)} onDone={bumpFamily} />
        )}

        {/* Superuser: Rename Family Modal */}
        {showRenameModal && family && (
          <RenameFamilyModal familyId={family.id} currentRoot={family.root} currentLabel={family.label}
            onClose={() => setShowRenameModal(false)} onDone={bumpFamily} />
        )}

        {/* Superuser: Link Family Modal */}
        {showLinkModal && family && (
          <LinkFamilyModal familyId={family.id} familyLabel={family.label}
            onClose={() => setShowLinkModal(false)} onDone={bumpFamily} />
        )}

        {/* Superuser: Edit History Panel */}
        {showHistoryPanel && (
          <EditHistoryPanel
            onClose={() => setShowHistoryPanel(false)}
            onRevert={bumpFamily}
          />
        )}

        {/* Superuser: LSJ Review Panel */}
        {showLSJReview && (
          <LSJReviewPanel
            onClose={() => setShowLSJReview(false)}
            onUpdate={bumpFamily}
          />
        )}

      </>}


      {currentView === 1 && <ProductionTraining language={language} />}

      {currentView === 2 && <>
        <div style={{ margin: '2rem' }}>
          <button style={{
            padding: "2px 7px", borderRadius: 3, fontSize: 11, fontWeight: 600,
            letterSpacing: .3, cursor: "pointer", fontFamily: T.font,
            background: false ? clr : "transparent",
            color: 'white',
            border: `1px solid ${false ? clr : T.borderL}`,
            opacity: false ? 1 : 0.6,
          }} onClick={fetchTask}>Load New Task</button>
          <Perception audioUrl={audioUrl} videoRef={videoRef} transcription={transcription} />
        </div>
      </>}
      <div className='glossalearn-lti-container'>
        {views[currentView] === STUDENT_ANSWER && <StudentAnswer />}
        {views[currentView] === TEACHER_ASSIGN && <TeacherAssign />}
        {views[currentView] === TEACHER_GRADE && <TeacherGrade />}
      </div>
    </div>)
}
