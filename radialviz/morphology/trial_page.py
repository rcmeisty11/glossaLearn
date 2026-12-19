"""Writes trial.html: each root family before and after, and the few questions left."""
import json, sqlite3
from collections import defaultdict
from splitter import RULES, Splitter, bare


def write(source, db_path, out):
    src = sqlite3.connect(f"file:{source}?mode=ro&immutable=1", uri=True)
    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    q = lambda s, *a: db.execute(s, a).fetchall()
    count = dict(src.execute("SELECT family_id, count(*) FROM lemma_families GROUP BY 1"))
    src.close()
    added = {w for w, in q("SELECT DISTINCT w.entry_id FROM word_family f JOIN word w ON w.id = f.word_id WHERE f.source = 'pattern'")}
    short = lambda g: (g or "").replace(",,", ",").strip(" ,;.")[:70]
    pilot = set(json.loads((RULES / "reviewed.json").read_text())["roots"])
    roots = []
    for fid, gloss in q("SELECT id, gloss FROM family WHERE parent_id IS NULL ORDER BY id"):
        before = [[r, count.get(o, 0)] for o, r in q("SELECT s.source_family_id, s.source_root FROM family_source s JOIN family f ON f.id = s.family_id WHERE f.top_id = ?", fid)]
        secs = defaultdict(list)
        for s, w, lemma, g, c in q("SELECT section_id, word_id, lemma, gloss, compound FROM family_page WHERE family_id = ? ORDER BY sort, compound, occurrences DESC, word_id", fid):
            secs[s].append([lemma, short(g), c, int(w in added)])
        info = {i: (n, l, g, p is None) for i, n, l, g, p in q("SELECT id, name, label, gloss, parent_id FROM family WHERE top_id = ?", fid)}
        roots.append(dict(id=fid, new=int(fid not in pilot), g=gloss, n=len({x[0] for v in secs.values() for x in v}), before=sorted(before, key=lambda x: -x[1]),
                          secs=[dict(name=info[s][0], label=info[s][1], g=info[s][2], root=info[s][3], words=v) for s, v in secs.items()]))
    roots.sort(key=lambda r: (not r["new"], -r["n"]))
    advice = json.loads((RULES / "opinions.json").read_text())["words"]
    segs = defaultdict(list)
    for w, x, t in q("SELECT a.word_id, s.text, coalesce(m.type,'element') FROM analysis a JOIN segment s ON s.analysis_id = a.id LEFT JOIN morpheme m ON m.id = s.morpheme_id WHERE a.chosen = 1 ORDER BY a.word_id, s.position"):
        segs[w].append((x, t))
    checks = {(w, f): (v == "yes", s == "sure") for w, f, v, s in json.loads((RULES / "checks.json").read_text())["checks"]}
    top = dict(q("SELECT id, top_id FROM family"))
    settled = {w for w, in q("SELECT word_id FROM word_family WHERE source = 'placed'")}
    placed = set(q("SELECT word_id, family_id FROM word_family"))
    ask, likely, names, named = [], [], 0, {i: (n if i == t else f"{t} › {l}") for i, n, t, l in q("SELECT id, name, top_id, label FROM family")}
    for kind, w, lemma, g, fam, detail in q("SELECT r.kind, w.id, w.lemma, w.gloss, r.family_id, r.detail FROM review r JOIN word w ON w.id = r.word_id WHERE w.entry_id = w.id ORDER BY w.occurrences DESC, w.id"):
        item = dict(id=w, w=lemma, g=short(g), fam=fam, fn=named.get(fam, fam))
        op = advice.get(str(w))
        yes, sure = checks.get((w, fam)) or checks.get((w, top.get(fam)), (None, False))
        if yes is False and sure and (w, fam) not in placed: continue          # not in, and should not be
        if yes and sure and (w, fam) in placed: continue                       # in, and should be
        if kind == "likely new member": likely.append(dict(item, k=detail.split(" (")[0]))
        elif kind == "pattern suggests": (likely if yes and sure else ask).append(dict(item, k=detail.split(" | ")[0], why=f"Looks like {detail.split(' | ')[1]}."))
        elif kind == "second opinion": ask.append(dict(item, k="", why="The current database has it here. Opus thinks it does not belong."))
        elif kind in ("unsure split", "no root found"):
            if lemma == fam or w in settled: continue        # the family is named after it, or Opus placed it
            if lemma[:1].isupper(): names += 1; continue
            k = Splitter.notation(segs[w]) if segs[w] else ""
            if k and op and op["sure"] and (bare(op["split"]) == bare(k) or op.get("verdict") == "other half"): continue        # settled
            if yes is not None:
                if yes and sure: likely.append(dict(item, k=k)); continue
                ask.append(dict(item, k=k, why=f"Opus thinks it {'belongs' if yes else 'does not belong'}{'' if sure else ', but is not sure'}.")); continue
            ask.append(dict(item, k=k, why=(f"Opus: {op['split'] if op['split'] != 'X' else 'does not belong'}. {op['why']}" if op else "Splitting was uncertain.")))
    data = json.dumps(dict(roots=roots, ask=ask, likely=likely, names=names), ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    out.write_text(PAGE.replace("/*DATA*/", data))


PAGE = r"""<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Families before and after</title><style>
:root{--b:#faf8f4;--c:#fff;--t:#23211d;--m:#6b665c;--l:#ddd7ca;--a:#1f5f78}@media(prefers-color-scheme:dark){:root{--b:#1b1a18;--c:#262421;--t:#ece8df;--m:#a8a195;--l:#3d3a34;--a:#7dbdd6}}
*{box-sizing:border-box}body{margin:0 auto;max-width:780px;padding:20px 16px 110px;background:var(--b);color:var(--t);font:17px/1.5 system-ui,sans-serif}h1{font-size:25px;margin:0}h2{font-size:20px;margin:28px 0 4px}p{margin:6px 0}.m,small{color:var(--m);font-size:15px}
details{border-top:1px solid var(--l)}summary{cursor:pointer;min-height:48px;padding:11px 0}summary b{font-size:19px}details details{margin-left:14px}details details summary b{font-size:17px}.w{padding:5px 0 5px 14px}.w small{display:block}.q{border-top:1px solid var(--l);padding:12px 0}.q b{font-size:20px}.r{display:flex;gap:8px;margin-top:8px;flex-wrap:wrap}
button{font:inherit;font-size:15px;min-height:44px;padding:8px 14px;border:1px solid var(--l);border-radius:8px;background:transparent;color:var(--t);cursor:pointer}button[aria-pressed=true]{background:var(--a);border-color:var(--a);color:var(--b)}:focus-visible{outline:2px solid var(--a);outline-offset:2px}
textarea{width:100%;font-size:16px}#f{position:fixed;inset:auto 0 0;background:var(--c);border-top:1px solid var(--l);padding:10px 16px calc(10px + env(safe-area-inset-bottom));display:flex;gap:12px;align-items:center;justify-content:center}</style>
<h1>Families before and after</h1><p>Your questions come first, then every family. Nothing here is on the site yet.</p>
<h2>Questions for you</h2><p class="m" id="qi"></p><div id="q"></div><h2>Probably missing words</h2><p class="m">These are not in the families yet. Add them all, then turn off any that are wrong.</p><button id="all">Add them all</button><div id="k"></div><h2>All families</h2><p class="m">Tap a family to see how the current database divides it and how the new one does.</p><div id="r"></div>
<div id="f"><span id="n" class="m"></span><button id="c">Copy my answers</button></div><textarea id="o" hidden readonly rows="6" aria-label="Your answers"></textarea>
<script>const D=/*DATA*/,K="glossa-batch-2",$=i=>document.getElementById(i);let S={};try{S=JSON.parse(localStorage.getItem(K))||{}}catch{}
const h=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])),P=(n,w)=>n+" "+(n===1?w:w==="family"?"families":w+"s");
const show=k=>h(k.replace(/[+=]/g,"·").replace("]","]·").replace(/·$/,"")).replace(/\[(.+?)\]/,'<u>$1</u>');
$("r").innerHTML=D.roots.map(r=>`<details><summary><b lang="grc">${h(r.id)}</b> ${h(r.g)} <small>· ${r.new?"new · ":""}${P(r.before.length,"family")} before, ${r.secs.length===1?"1 section":"1 with "+P(r.secs.length-1,"sub-family").replace("sub-familys","sub-families")} now</small></summary><p><b>Before:</b> <span class="m">${r.before.map(b=>`<span lang="grc">${h(b[0])}</span> (${b[1]})`).join(", ")}</span></p><p><b>Now:</b></p>${r.secs.map(s=>`<details><summary><b lang="grc">${s.root?h(s.name):h(s.label)+(s.name===s.label?"":" · "+h(s.name))}</b> ${h(s.g)} <small>· ${P(s.words.length,"word")}</small></summary>${s.words.map(w=>`<div class="w"><span lang="grc">${h(w[0])}</span>${w[2]?' <small style="display:inline">compound</small>':""}${w[3]?' <small style="display:inline">newly added</small>':""}<small>${h(w[1])}</small></div>`).join("")}</details>`).join("")}</details>`).join("");
$("qi").textContent=`${D.ask.length} words the rules couldn't settle. ${P(D.names,"proper name")} left for later.`;
const b=(i,a,t)=>`<button data-i="${i}" data-a="${a}" aria-pressed="false">${t}</button>`;
$("q").innerHTML=D.ask.map(w=>`<div class="q"><b lang="grc">${h(w.w)}</b> ${w.k?`<span lang="grc">${show(w.k)}</span>`:""}<small style="display:block">${h(w.g)}${w.g?". ":""}Family: <span lang="grc">${h(w.fn)}</span>. ${h(w.why)}</small><div class="r">${b(w.id,"yes","Belongs")}${b(w.id,"no","Doesn't belong")}</div></div>`).join("");
$("k").innerHTML=D.likely.map(w=>`<div class="q"><b lang="grc">${h(w.w)}</b> <span lang="grc">${show(w.k)}</span><small style="display:block">${h(w.g)}${w.g?". ":""}Family: <span lang="grc">${h(w.fn)}</span></small><div class="r">${b(w.id,"yes","Add")}${b(w.id,"no","Doesn't belong")}</div></div>`).join("");
const W=Object.fromEntries([...D.ask,...D.likely].map(w=>[w.id,w]));
function draw(){document.querySelectorAll("[data-i]").forEach(x=>x.setAttribute("aria-pressed",S[x.dataset.i]===x.dataset.a));$("n").textContent=Object.keys(S).filter(i=>W[i]).length+" of "+Object.keys(W).length+" answered";try{localStorage.setItem(K,JSON.stringify(S))}catch{}}
onclick=e=>{const x=e.target.closest("[data-i]");if(!x)return;const i=x.dataset.i;if(S[i]===x.dataset.a)delete S[i];else S[i]=x.dataset.a;draw()};
$("all").onclick=()=>{D.likely.forEach(w=>S[w.id]=S[w.id]||"yes");draw()};
$("c").onclick=async()=>{const words={};for(const i in S)if(W[i])words[i]=S[i]==="yes"?(W[i].k?{split:W[i].k}:{in:[W[i].fam]}):{not_in:[W[i].fam]};const t=JSON.stringify({words});try{await navigator.clipboard.writeText(t);$("c").textContent="Copied"}catch{$("o").hidden=false;$("o").value=t;$("o").focus();$("o").select();$("c").textContent="Select and copy the text"}setTimeout(()=>$("c").textContent="Copy my answers",2500)};draw()</script></html>"""
