import json,sys,random,collections as C
sys.dont_write_bytecode=True
from group import edge,R,by,old,pre
HV={(a,b):(y,s) for a,b,y,s in json.load(open('haiku_all.json'))}
J=json.load(open('judged.json'));O=C.defaultdict(list)
for i,(e,n) in enumerate(J['S']):
    v=J['A']['claude-opus-5-5'].get(str(i))
    if v:O[n].append((tuple(e),v[0]))
opus={e:v for q in O.values() for e,v in q}
def ok(e):   # Opus where it looked, else shared English, else Haiku
    if e in opus:return opus[e]
    return True if edge[e][1] else HV.get(e,(False,))[0]
def split(e):return bool(old[e[0]] and old[e[1]] and not old[e[0]]&old[e[1]])
rnd=random.Random(4);out=[]
w=lambda e:[by[e[0]][1],by[e[0]][3][:45],by[e[1]][1],by[e[1]][3][:45]]
imp=lambda e:-min(by[e[0]][4],by[e[1]][4])
for n,q in enumerate(R):
    E=[e for e,x in edge.items() if n in x[0]]
    if q['verdict']=='reject' or n==43 or not E:continue
    Y=[e for e in E if ok(e)];X=[e for e in E if not ok(e)];D=[e for e in Y if split(e)]
    out.append(dict(id=n,name=q['name'],why=q['explain'],trap=q['trap'],pairs=len(E),yes=len(Y),no=len(X),split=len(D),
      known=sum(bool(old[e[0]] and old[e[1]]) for e in Y),opus=[sum(v for _,v in O[n]),len(O[n])],
      ex=[w(e) for e in sorted(Y,key=imp)[:6]],out=[w(e) for e in sorted(X,key=imp)[:12]],dis=[w(e) for e in sorted(D,key=imp)[:8]]))
out.sort(key=lambda r:-r['split'])
json.dump(out,open('patterns.json','w'),ensure_ascii=False,indent=1)
acc=[e for e in edge if edge[e][0]!={43} and ok(e)]
print('cards',len(out),'accepted',len(acc),'left out',sum(not ok(e) for e in edge if edge[e][0]!={43}),'split in old',sum(split(e) for e in acc))
print('top:',[(r['name'],r['split'],r['known']) for r in out[:12]])
c=0
for r in out:
    c+=r['split']
par={}
def f(x):
    while par.setdefault(x,x)!=x:par[x]=par[par[x]];x=par[x]
    return x
for a,b in acc+[x[:2] for x in pre if x[2]]:par[f(a)]=f(b)
g=C.defaultdict(list)
for x in list(par):g[f(x)].append(x)
G=sorted(g.values(),key=len,reverse=True);print('groups',len(G),'words',sum(map(len,G)),'of',len(by),'sizes',[len(x) for x in G[:10]])
for x in G[:4]:print(len(x),' '.join(by[i][1] for i in sorted(x,key=lambda i:-by[i][4])[:25]))
for t in('θετός','θέσις','στροφή'):
    i=next((i for i in by if by[i][1]==t),None)
    if i in par:print(t,len(g[f(i)]),' '.join(by[j][1] for j in g[f(i)][:25]))
T='''<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Word patterns to check</title><style>
:root{--b:#faf8f4;--c:#fff;--t:#23211d;--m:#6b665c;--l:#ddd7ca;--a:#1f5f78}@media(prefers-color-scheme:dark){:root{--b:#1b1a18;--c:#262421;--t:#ece8df;--m:#a8a195;--l:#3d3a34;--a:#7dbdd6}}
*{box-sizing:border-box}body{margin:0 auto;max-width:760px;padding:20px 16px 110px;background:var(--b);color:var(--t);font:17px/1.5 system-ui,sans-serif}h1{font-size:25px;margin:0 0 6px}h2{font-size:19px;margin:0}p{margin:6px 0}.m{color:var(--m);font-size:15px}
.k{background:var(--c);border:1px solid var(--l);border-radius:10px;padding:16px;margin:16px 0}.k.d{border-color:var(--a)}ul{list-style:none;margin:6px 0;padding:0}li{padding:5px 0;border-top:1px solid var(--l)}li small{color:var(--m);display:block;font-size:14px}
button{font:inherit;font-size:15px;min-height:44px;padding:8px 12px;border:1px solid var(--l);border-radius:8px;background:transparent;color:var(--t);cursor:pointer}button[aria-pressed=true]{background:var(--a);border-color:var(--a);color:var(--b)}:focus-visible{outline:2px solid var(--a);outline-offset:2px}
.r{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0}.x{display:flex;justify-content:space-between;gap:10px;align-items:center}.x button{flex:none}summary{cursor:pointer;min-height:44px;padding:10px 0;color:var(--a)}textarea{width:100%;font:inherit;font-size:16px;padding:8px;border:1px solid var(--l);border-radius:8px;background:transparent;color:var(--t)}
#f{position:fixed;inset:auto 0 0;background:var(--c);border-top:1px solid var(--l);padding:10px 16px calc(10px + env(safe-area-inset-bottom));display:flex;gap:12px;align-items:center;justify-content:center}</style>
<h1>Word patterns to check</h1><p>Each card is one pattern. Your answer applies to every pair it covers. Cards that would change the most in the current database come first.</p><div id="l"></div><div id="f"><span id="n" class="m"></span><button id="c">Copy my answers</button></div><textarea id="o" hidden readonly rows="6" aria-label="Your answers"></textarea>
<script>const D=/*D*/;const K='glossa-patterns';let S={};try{S=JSON.parse(localStorage.getItem(K))||{}}catch(e){}
const A=[['same','Same family'],['sub','Related, but its own sub-family'],['check','Only if the meaning fits'],['no','Not a real pattern']];
const h=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const li=p=>`<b lang="grc">${h(p[0])}</b> / <b lang="grc">${h(p[2])}</b><small>${h(p[1]||'no meaning given')} / ${h(p[3]||'no meaning given')}</small>`;
function save(){try{localStorage.setItem(K,JSON.stringify(S))}catch(e){}n.textContent=D.filter(d=>S[d.id]&&S[d.id].a).length+' of '+D.length+' answered'}
const n=document.getElementById('n'),l=document.getElementById('l'),o=document.getElementById('o');
l.innerHTML=D.map(d=>{const s=S[d.id]||{};return `<section class="k ${s.a?'d':''}" data-i="${d.id}"><h2>${h(d.name)}</h2><p>${h(d.why)}</p><p class="m">Links ${d.yes} pairs. The current database puts ${d.split} of them in different families. Opus agreed with the pattern on ${d.opus[0]} of ${d.opus[1]} sampled pairs.</p>
<ul>${d.ex.map(p=>`<li>${li(p)}</li>`).join('')}</ul><div class="r">${A.map(a=>`<button data-a="${a[0]}" aria-pressed="${s.a===a[0]}">${a[1]}</button>`).join('')}</div>
${d.dis.length?`<details><summary>Pairs the current database separates</summary><ul>${d.dis.map(p=>`<li>${li(p)}</li>`).join('')}</ul></details>`:''}
${d.out.length?`<details><summary>Look-alikes left out (${d.no}${d.no>d.out.length?', showing the '+d.out.length+' commonest':''})</summary>${d.trap?`<p class="m">${h(d.trap)}</p>`:''}<ul>${d.out.map(p=>`<li class="x"><span>${li(p)}</span><button data-p="${h(p[0]+'/'+p[2])}" aria-pressed="${!!(s.r||[]).includes(p[0]+'/'+p[2])}">Related</button></li>`).join('')}</ul></details>`:''}
<textarea rows="1" placeholder="Note (optional)" aria-label="Note for ${h(d.name)}">${h(s.t||'')}</textarea></section>`}).join('');
l.onclick=e=>{const b=e.target.closest('button');if(!b)return;const k=b.closest('.k'),s=S[k.dataset.i]=S[k.dataset.i]||{};if(b.dataset.a){s.a=s.a===b.dataset.a?'':b.dataset.a;k.querySelectorAll('[data-a]').forEach(x=>x.setAttribute('aria-pressed',x.dataset.a===s.a));k.classList.toggle('d',!!s.a)}else{const p=b.dataset.p;s.r=s.r||[];const on=!s.r.includes(p);s.r=on?[...s.r,p]:s.r.filter(x=>x!==p);b.setAttribute('aria-pressed',on)}save()};
l.oninput=e=>{const k=e.target.closest('.k');(S[k.dataset.i]=S[k.dataset.i]||{}).t=e.target.value;save()};
document.getElementById('c').onclick=async e=>{const r={patterns:D.filter(d=>S[d.id]&&(S[d.id].a||S[d.id].t||(S[d.id].r||[]).length)).map(d=>({id:d.id,name:d.name,answer:S[d.id].a||'',related:S[d.id].r||[],note:S[d.id].t||''}))};const t=JSON.stringify(r);try{await navigator.clipboard.writeText(t);e.target.textContent='Copied'}catch(x){o.hidden=false;o.value=t;o.focus();o.select();e.target.textContent='Select and copy the text'}setTimeout(()=>e.target.textContent='Copy my answers',2500)};save()</script></html>'''
open('patterns.html','w').write(T.replace('/*D*/',json.dumps(out,ensure_ascii=False).replace('</','<\\/')))
