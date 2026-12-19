"""Writes review.html: every split, by family, with a way to correct it."""
import json, sqlite3
from collections import defaultdict
from splitter import RULES, Splitter, bare


def write(db_path, out):
    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    segs = defaultdict(list)
    for a, x, t in db.execute("SELECT s.analysis_id, s.text, m.type FROM segment s LEFT JOIN morpheme m ON m.id=s.morpheme_id ORDER BY 1, s.position"):
        segs[a].append((x, t or "element"))
    def clean(parts):
        """An unexplained piece after the root is part of the ending, not a first word."""
        out, seen = [], False
        for x, t in parts:
            seen = seen or t == "root"
            out.append([x, "ending" if seen and t == "element" else t])
        return out
    words = {i: dict(id=i, w=l, pos=p, g=(g or "").strip(" ,"), n=n, alt=[], fam=[]) for i, l, p, g, n in db.execute("SELECT id, lemma, pos, gloss, occurrences FROM word")}
    for a, w, chosen, conf in db.execute("SELECT id, word_id, chosen, confidence FROM analysis ORDER BY word_id, chosen DESC, cost, id"):
        s = clean(segs[a]); item = dict(s=s, k=Splitter.notation(s))
        if chosen: words[w].update(c=conf, **item)
        elif item["k"] not in [x["k"] for x in words[w]["alt"]] + [words[w].get("k")]: words[w]["alt"].append(item)
    for w, f in db.execute("SELECT word_id, family_id FROM word_family"): words[w]["fam"].append(f)
    for k, w, f, d in db.execute("SELECT kind, word_id, family_id, detail FROM review"):
        words[w].update(q=k, sug=f)
        if "new member" in k: words[w].update(detail=d.replace(" (in no family now)", ""), orphan="no family" in d)
    advice = RULES / "opinions.json"                 # shown as suggestions, never applied by the build
    for w, x in (json.loads(advice.read_text())["words"] if advice.exists() else {}).items():
        if int(w) not in words: continue
        if bare(x["split"]) == bare(words[int(w)].get("k", "")): x["verdict"] = "agrees"      # the rules may have improved since
        words[int(w)]["op"] = x
    fams = [dict(id=i, g=g, root=r.split(":")[1], up=p, rel=x) for i, g, r, p, x in db.execute("SELECT id, gloss, root_id, parent_id, relation FROM family ORDER BY id")]
    data = json.dumps(dict(words=list(words.values()), fams=fams), ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    out.write_text(PAGE.replace("/*DATA*/", data))


PAGE = r"""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Word splits to check</title><style>
*{box-sizing:border-box}body{margin:0;background:#12100c;color:#efe6d0;font:15px/1.45 system-ui,sans-serif;display:grid;grid-template-columns:230px 1fr;height:100vh}
button,input{font:inherit;color:inherit}button{background:#2a251b;border:1px solid #4a4130;border-radius:6px;padding:5px 11px;cursor:pointer}button:hover{border-color:#dcb050}
:focus-visible{outline:2px solid #dcb050;outline-offset:1px}nav{border-right:1px solid #3a3326;overflow:auto;padding:14px 8px}nav button{display:flex;justify-content:space-between;width:100%;border:0;background:none;text-align:left;gap:8px}
nav button.on{background:#352d1c}nav small{color:#b5a98a}nav hr{border:0;border-top:1px solid #3a3326;margin:10px 0}main{overflow:auto;padding:18px 26px 80px}h1{font-size:22px;margin:0}header p{margin:4px 0 12px;color:#c9bd9f;max-width:72ch}
.bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px}.bar input{background:#1d1912;border:1px solid #4a4130;border-radius:6px;padding:6px 10px;width:220px}
.row{display:grid;grid-template-columns:minmax(230px,1.1fr) minmax(160px,1.4fr) auto;gap:16px;align-items:center;padding:8px 10px;border-top:1px solid #2b261c}.sp{font:21px/1.3 "Gentium Plus","New Athena Unicode",Palatino,serif;white-space:nowrap}
.sp i{font-style:normal;color:#8d8268;padding:0 1px}.prefix{color:#ee86d6}.element{color:#7fb3d8}.root{color:#dcb050;font-weight:700}.g{color:#c9bd9f;font-size:14px}.g b{font-weight:500;color:#e0a77a}.act{display:flex;gap:6px;justify-content:flex-end}
.op .sp{font-size:17px}.op b{color:#9fc6a0}.bulk{margin-bottom:12px}.done{background:#1b2417}.edit{grid-column:1/-1;background:#1d1912;border-radius:8px;padding:12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}.edit input{background:#12100c;border:1px solid #4a4130;border-radius:6px;padding:6px 10px;font-size:18px;width:260px}.err{color:#ff9c86}
.key span{margin-right:14px}#pick{display:none}#out{width:100%;height:120px;background:#12100c;color:inherit;border:1px solid #4a4130;border-radius:6px;margin-bottom:12px}[hidden]{display:none!important}
@media(max-width:800px){body{display:block;height:auto}nav{display:none}main{padding:14px 14px 60px;overflow:visible}#pick{display:block;width:100%;margin-bottom:12px;background:#2a251b;color:inherit;border:1px solid #4a4130;border-radius:6px;padding:11px;font-size:16px}
.bar{position:sticky;top:0;background:#12100c;padding:8px 0;z-index:1}.bar input{flex:1 1 100%;font-size:16px}.row{grid-template-columns:minmax(0,1fr);gap:7px;padding:13px 6px}.act{justify-content:flex-start;flex-wrap:wrap}button{padding:10px 14px}.sp{white-space:normal;font-size:24px}.edit input{width:100%}}
</style><nav aria-label="Families"></nav><main><select id="pick" aria-label="List or family"></select><header></header><div class="bar"><input type="search" placeholder="Find a word" aria-label="Find a word"><button id="save">Save corrections (0)</button><button id="copy">Copy corrections</button>
<span class="key"><span class="prefix">prefix</span><span class="element">first word</span><span class="root">root</span><span>suffix and ending</span></span></div><textarea id="out" readonly hidden aria-label="Your corrections"></textarea><div id="list"></div></main>
<script>
const D=/*DATA*/,K="glossa-splits",$=s=>document.querySelector(s),bare=s=>s.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/ς/g,"σ");
let fix={};try{fix=JSON.parse(localStorage.getItem(K))||{}}catch{}
const agreed=w=>w.op&&w.op.verdict==="agrees"&&w.op.sure&&w.q==="unsure split"&&!fix[w.id],
SAYS={agrees:"Opus agrees",differs:"Opus splits it differently","other half":"Opus marks the other half of the compound as the root","not in family":"Opus says it doesn't belong","no root":"Opus"};
const LISTS=[["opus","Opus differs",w=>w.op&&w.op.verdict!=="agrees"&&w.op.verdict!=="no root","Opus gave its own answer without seeing this one. Where it marks the other half of a compound, both halves are real roots, so Right is usually fine."],["unsure","Not sure about",w=>w.q==="unsure split","The builder was least certain about these. Confirm them or change them."],["none","No root found",w=>w.q==="no root found","The old database puts these in a family, but the family's root isn't visible in the word."],
["likely","Likely missing",w=>w.q==="likely new member","Words the old database leaves out of these families. Nothing is added unless you say it belongs."],["possible","Possibly missing",w=>w.q==="possible new member","Weaker guesses than the list above. Several will be coincidences."]];
let view="opus",q="",open=null;const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const split=s=>{const e=el("span","sp");s.forEach(([x,t],i)=>{if(i)e.append(el("i",0,"·"));e.append(el("span",t,x))});return e};
const inFam=f=>w=>w.fam.includes(f);
function parse(w,t){t=t.normalize("NFC").trim();const m=t.match(/^((?:[^\[\]+=]+[+=])*)\[([^\[\]+=]+)\]([^\[\]+=]*)$/);if(!m||t.replace(/[+=\[\]]/g,"")!==w.w.normalize("NFC"))return null;
 const s=[...m[1].matchAll(/([^+=]+)([+=])/g)].map(x=>[x[1],x[2]==="+"?"prefix":"element"]);s.push([m[2],"root"]);if(m[3])s.push([m[3],"ending"]);return s}
function set(w,v){if(v)fix[w.id]=v;else delete fix[w.id];open=null;try{localStorage.setItem(K,JSON.stringify(fix))}catch{}draw()}
function nav(){const n=$("nav"),s=$("#pick");n.replaceChildren();s.replaceChildren();const b=(id,t,c)=>{const e=el("button",id===view?"on":"");e.append(el("span",0,t),el("small",0,c));e.onclick=()=>{view=id;q="";$("input").value="";open=null;draw();$("main").scrollTop=0};n.append(e);const o=el("option",0,`${t} (${c})`);o.value=id;o.selected=id===view;s.append(o)};
 LISTS.forEach(l=>b(l[0],l[1],D.words.filter(l[2]).length));n.append(el("hr"));
 const go=(up,d)=>D.fams.filter(f=>f.up===up).forEach(f=>{b(f.id,"\u2003".repeat(d)+f.id,D.words.filter(inFam(f.id)).length);go(f.id,d+1)});go(null,0)}
function row(w){const f=fix[w.id],r=el("div","row"+(f?" done":"")),sug=(w.q||"").includes("new member");
 const shown=f&&f.split?(parse(w,f.split)||w.s):sug?parse(w,w.detail):w.s;r.append(shown?split(shown):el("span","sp",w.w));
 const g=el("span","g",w.pos+(w.g?" · "+w.g.slice(0,90):""));if(sug)g.append(el("br"),el("b",0,"suggested for "+w.sug+(w.orphan?", in no family now":"")));
 if(f)g.append(el("br"),el("b",0,f.not_in?"not in "+f.not_in.join(", "):sug?"yes, belongs":f.split===w.k?"confirmed":"changed by you"));if(w.op){const o=el("span","op");o.append(el("b",0,SAYS[w.op.verdict]+(w.op.sure?"":", but isn't sure")+": "));const p=w.op.split!=="X"&&w.op.verdict!=="agrees"&&parse(w,w.op.split);if(p)o.append(split(p)," ");o.append(w.op.why);g.append(el("br"),o)}r.append(g);
 const a=el("div","act"),b=(t,fn)=>{const x=el("button",0,t);x.onclick=fn;a.append(x)};
 if(f)b("Undo",()=>set(w));else{if(sug)b("Belongs",()=>set(w,{split:w.detail}));else if(w.k)b("Right",()=>set(w,{split:w.k}));
 if(w.op&&w.op.verdict==="differs"&&w.op.usable)b("Use Opus's",()=>set(w,{split:w.op.split}));
 if(!sug)b("Change",()=>{open=open===w.id?null:w.id;draw()});const fs=w.fam.length?(w.fam.includes(view)?[view]:w.fam):sug?[w.sug]:[];if(fs.length)b("Doesn't belong",()=>set(w,{not_in:fs}))}r.append(a);
 if(open===w.id){const e=el("div","edit");w.alt.forEach(x=>{const y=el("button");y.append(split(x.s));y.onclick=()=>set(w,{split:x.k});e.append(y)});const i=el("input");i.value=w.k||w.w;i.setAttribute("aria-label","Your split");const er=el("span","err"),o=el("button",0,"Use this");
 o.onclick=()=>{parse(w,i.value)?set(w,{split:i.value.normalize("NFC").trim()}):er.textContent="Keep every letter of the word, and put the root in [ ]."};i.onkeydown=k=>{if(k.key==="Enter")o.click()};
 e.append(i,o,el("span","g","a+ is a prefix, b= is a first word, [c] is the root"),er);r.append(e)}return r}
function draw(){nav();const l=LISTS.find(x=>x[0]===view),f=D.fams.find(x=>x.id===view),h=$("header");h.replaceChildren(el("h1",0,q?"Search":l?l[1]:f.id),el("p",0,q?"":l?l[3]:`Root ${f.root}: ${f.g}.`+(f.up?` Under ${f.up}: ${f.rel}.`:"")));
 const ws=D.words.filter(q?w=>bare(w.w).includes(bare(q))||w.g.toLowerCase().includes(q.toLowerCase()):l?l[2]:inFam(view)).sort((a,b)=>b.n-a.n);$("#list").replaceChildren(...ws.slice(0,400).map(row));const ag=view==="unsure"&&!q?ws.filter(agreed):[];if(ag.length){const x=el("button","bulk",`Confirm the ${ag.length} Opus agrees with`);x.onclick=()=>{ag.slice(1).forEach(w=>fix[w.id]={split:w.k});set(ag[0],{split:ag[0].k})};$("#list").prepend(x)}if(!ws.length)$("#list").append(el("p","g","No words here."));$("#save").textContent=`Save corrections (${Object.keys(fix).length})`}
$("#pick").onchange=e=>{view=e.target.value;q="";$("input").value="";open=null;draw();scrollTo(0,0)};
$("input").oninput=e=>{q=e.target.value.trim();draw()};
$("#save").onclick=()=>{const a=el("a");a.href=URL.createObjectURL(new Blob([JSON.stringify({words:fix},null,1)],{type:"application/json"}));a.download="corrections.json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1e3)};
// some in-app viewers block downloads and the clipboard, so the text is also shown
$("#copy").onclick=async()=>{const o=$("#out");o.value=JSON.stringify({words:fix});o.hidden=false;o.focus();o.select();try{await navigator.clipboard.writeText(o.value);$("#copy").textContent="Copied"}catch{$("#copy").textContent="Select and copy the text below"}setTimeout(()=>$("#copy").textContent="Copy corrections",3e3)};
draw();
</script></html>"""
