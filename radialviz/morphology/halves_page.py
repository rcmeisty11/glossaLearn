#!/usr/bin/env python3
"""Writes halves.html: the other halves of compounds that are not connected to a family.

    python3 morphology/halves_page.py

Reads rules/halves_suggested.json. Answers stay in the browser until they are copied out."""
from pathlib import Path

HERE = Path(__file__).resolve().parent

PAGE = r"""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Compound review</title><style>
*{box-sizing:border-box}body{margin:0;background:#12100c;color:#efe6d0;font:16px/1.45 system-ui,sans-serif}
.gk{font-family:"EB Garamond","Gentium Plus",Palatino,serif}
header,main{max-width:980px;margin:0 auto;padding:0 20px}h1{font-size:24px;margin:24px 0 4px}header p{color:#c9bd9f;margin:4px 0 14px;max-width:70ch}
button,input{font:inherit;color:inherit}button{background:#2a251b;border:1px solid #4a4130;border-radius:6px;padding:6px 13px;cursor:pointer}button:hover{border-color:#dcb050}
:focus-visible{outline:2px solid #dcb050;outline-offset:2px}
#top{position:sticky;top:0;background:#12100c;border-bottom:1px solid #3a3326;z-index:2}#top>div{max-width:980px;margin:0 auto;padding:10px 20px;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
#tabs{display:flex;flex-wrap:wrap;gap:6px;flex:1}#tabs button[aria-pressed=true]{background:#3a2f17;border-color:#dcb050}#tabs small{color:#b5a98a;margin-left:5px}#copy{background:#dcb050;color:#12100c;border-color:#dcb050;font-weight:600}
#note{display:flex;gap:14px;align-items:center;flex-wrap:wrap;color:#c9bd9f;margin:16px 0}#note span{flex:1 1 380px}
.q{border-top:1px solid #2b261c;padding:15px 0;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 20px}.q.done{opacity:.62}.ask{font-size:18px}.ask b{font-size:22px;font-weight:600;color:#dcb050}.ask b.h{color:#7fb3d8}
.why{color:#c9bd9f;font-size:15px}.words{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:5px}
.w{font-size:20px;padding:1px 9px;background:#1b1813;border-color:#2f2a20}.w .half{color:#7fb3d8}.w .root{color:#dcb050}.w .pre{color:#ee86d6}.w.out{text-decoration:line-through;opacity:.5}
.act{display:flex;gap:6px;align-items:start}.act button[aria-pressed=true]{background:#33451f;border-color:#8fb765}.other{grid-column:1/-1;display:flex;gap:8px;flex-wrap:wrap;align-items:center;color:#c9bd9f}.other input{background:#1d1912;border:1px solid #4a4130;border-radius:6px;padding:6px 10px;width:260px;font-size:18px}
#out{width:100%;height:130px;background:#1d1912;color:inherit;border:1px solid #4a4130;border-radius:6px;margin-top:14px}[hidden]{display:none!important}
@media(max-width:640px){.q{grid-template-columns:1fr}button{padding:9px 13px}}
</style><header><h1>Compound review</h1><p>Each question covers every compound that shares the same other half. Click a word to leave it out of your answer. Your answers are saved in this browser as you go, so you can stop and come back.</p></header>
<div id="top"><div><div id="tabs" role="group" aria-label="Kinds of question"></div><button id="copy">Copy answers</button></div></div>
<main><textarea id="out" class="gk" readonly hidden aria-label="Your answers"></textarea><div id="note"></div><div id="list"></div></main><datalist id="fams"></datalist>
<script>
const D=/*DATA*/,K="glossa-halves",$=s=>document.querySelector(s);let A={};try{A=JSON.parse(localStorage.getItem(K))||{}}catch{}
const TABS=[["family","Connect to a family","The other half clearly belongs to a family. Yes adds these compounds to it, so you can move between the two families."],
["prefix","Really a prefix","The first part is only a prefix in a changed spelling. Yes files these words with the prefixed words instead of the compounds."],
["none","Nothing to connect","The builder named the wrong word, or there is no family to point to. Yes removes the wrong name and leaves the rest alone."],
["ask","Your call","I'm unsure about these, or scholars disagree. The suggestion is only my best guess."],
["new","No family yet","The other word is real but has no family. I suggest starting one where three or more compounds share it."],
["auto","Already fixed","I connected these automatically, on your computer only. You don't need to answer; mark any that are wrong."]];
let tab="family",other=null;const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const save=()=>{try{localStorage.setItem(K,JSON.stringify(A))}catch{}};
for(const [f,g] of Object.entries(D.fams)){const o=el("option");o.value=f;o.label=g;$("#fams").append(o)}
const say=q=>{const s=el("div","ask"),half=q.words[0].parts.filter(p=>p[1]==="half").map(p=>p[0]).join("")||q.name,b=(t,c)=>el("b","gk "+(c||""),t),H=()=>b(q.tab==="auto"?q.name:half,"h"),fam=()=>[b(q.to)," ",D.fams[q.to]?`“${D.fams[q.to]}”`:""];
 if(q.kind==="family")s.append(H()," belongs to the family ",...fam());else if(q.kind==="prefix")s.append(H()," is the prefix ",b(q.to));
 else if(q.kind==="new")s.append("Start a family for ",b(q.name),q.gloss?` “${q.gloss}”`:"");else if(q.kind==="leave")s.append(q.name?b(q.name):H(),q.gloss?` “${q.gloss}”`:""," has no family: leave it");
 else s.append(H(),q.name?" is not from ":" connects to nothing",...(q.name?[b(q.name)]:[]));return s};
function set(q,v){const drop=A[q.id]?.drop;if(A[q.id]?.a===v.a&&v.a!=="other")delete A[q.id];else A[q.id]={...v,...(drop?.length?{drop}:{})};if(A[q.id]===undefined&&drop?.length)A[q.id]={drop};other=null;save();draw()}
function row(q){const a=A[q.id]||{},r=el("div","q"+(a.a?" done":""));r.dataset.id=q.id;const left=el("div");left.append(say(q));if(q.why)left.append(el("div","why",q.why.replace(/"([^"]*)"/g,"“$1”")));r.append(left);
 const act=el("div","act"),b=(t,v,on)=>{const x=el("button",0,t);x.setAttribute("aria-pressed",on);x.onclick=v;act.append(x)};
 if(q.tab==="auto")b("Wrong",()=>set(q,{a:"no"}),a.a==="no");else{b("Yes",()=>set(q,{a:"yes"}),a.a==="yes");b("No",()=>set(q,{a:"no"}),a.a==="no")}
 b("Something else",()=>{other=other===q.id?null:q.id;draw();$(".other input")?.focus()},a.a==="other");r.append(act);
 const ws=el("div","words");q.words.forEach(w=>{const x=el("button","w gk"+(a.drop?.includes(w.id)?" out":""));w.parts.forEach(p=>x.append(el("span",p[1],p[0])));x.title=(w.g||"no meaning listed")+" · in "+w.f.join(", ");x.setAttribute("aria-pressed",!!a.drop?.includes(w.id));
  x.onclick=()=>{const d=new Set(a.drop||[]);d.has(w.id)?d.delete(w.id):d.add(w.id);A[q.id]={...a,drop:[...d]};if(!d.size)delete A[q.id].drop;if(!Object.keys(A[q.id]).length)delete A[q.id];save();draw()};ws.append(x)});r.append(ws);
 if(other===q.id||a.a==="other"){const o=el("div","other"),i=el("input","gk");i.value=a.to||"";i.setAttribute("list","fams");i.setAttribute("aria-label","The right word, or a note");i.placeholder="the right word, or a note";const go=()=>{if(i.value.trim())set(q,{a:"other",to:i.value.normalize("NFC").trim()})},s=el("button",0,a.a==="other"?"Change":"Use this");s.onclick=go;i.onkeydown=e=>{if(e.key==="Enter")go()};o.append(i,s);if(a.a==="other"){const u=el("button",0,"Undo");u.onclick=()=>{delete A[q.id];save();draw()};o.append(u)}r.append(o)}return r}
function draw(){const y=scrollY;$("#tabs").replaceChildren(...TABS.map(([id,name])=>{const qs=D.groups.filter(q=>q.tab===id),b=el("button",0,name);b.append(el("small",0,id==="auto"?qs.length:`${qs.filter(q=>A[q.id]?.a).length}/${qs.length}`));b.setAttribute("aria-pressed",id===tab);b.onclick=()=>{tab=id;other=null;draw();scrollTo(0,0)};return b}));
 const qs=D.groups.filter(q=>q.tab===tab).sort((a,b)=>b.words.length-a.words.length),open=qs.filter(q=>!A[q.id]?.a);$("#note").replaceChildren(el("span",0,TABS.find(t=>t[0]===tab)[2]));
 if(open.length&&["family","prefix","none","new"].includes(tab)){const x=el("button",0,`Yes to the ${open.length} left`);x.onclick=()=>{open.forEach(q=>A[q.id]={...A[q.id],a:"yes"});save();draw()};$("#note").append(x)}
 $("#list").replaceChildren(...qs.map(row));scrollTo(0,y)}
$("#copy").onclick=async()=>{const by=Object.fromEntries(D.groups.map(q=>[q.id,q])),out={};for(const [id,a] of Object.entries(A)){const q=by[id];if(q)out[id]={...a,suggested:q.kind,...(a.a==="yes"&&q.to?{to:q.to}:{}),words:q.words.map(w=>w.id).filter(w=>!a.drop?.includes(w))}}
 const o=$("#out");o.value=JSON.stringify({halves:out});o.hidden=false;o.select();let t="Copied: paste it to Claude";try{await navigator.clipboard.writeText(o.value)}catch{t="Copy the text below"}$("#copy").textContent=t;setTimeout(()=>$("#copy").textContent="Copy answers",4e3)};
draw();
</script></html>"""


def write(out=HERE / "halves.html"):
    data = (HERE / "rules" / "halves_suggested.json").read_text().replace("<", "\\u003c")
    Path(out).write_text(PAGE.replace("/*DATA*/", data))
    return out


if __name__ == "__main__":
    print(write())
