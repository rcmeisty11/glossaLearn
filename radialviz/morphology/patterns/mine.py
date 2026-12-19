"""Find ending swaps (X+a / X+b) and vowel swaps across all words. Evidence: how many pairs, and how much more
often the two English meanings share a word than chance. Never looks at the existing families to choose patterns."""
import sys,re,math,random,collections as C,pickle
sys.dont_write_bytecode=True
import os;M=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))+'/';sys.path.insert(0,M)
from splitter import bare; import build as B
random.seed(1)
src=B.open_source(M+'../greek_vocab.db')
STOP=set('a an the of to in on at for by with from and or not be is are was as it its that which one ones who whom being having make made makes do any also esp especially e g i ii iii cf like used more most very up out off upon into than without no good well ill much many person thing things something kind sort name man men word sense adj adv subst usu etc so such all other another against over under through about between before after because own same belonging fit able pertaining relating concerning become becoming had has have his her he she they them their there this these those when where while gen dat acc pass act med pl sg fem masc neut poet ion att dor epic aeol prob dub part perf aor fut pres inf'.split())
def st(w):
    for s in('ations','ation','ingly','ness','ment','ing','ers','ion','ed','er','or','es','ly','al','s','e'):
        if w.endswith(s) and len(w)-len(s)>=3:
            w=w[:-len(s)];break
    if len(w)>3 and w[-1]==w[-2]:w=w[:-1]
    return w[:-1]+'i' if w.endswith('y') else w
rows=[]
for i,l,p,g,n in src.execute("select id,lemma,coalesce(pos,''),coalesce(short_def,''),coalesce(total_occurrences,0) from lemmas"):
    if p in('noun','verb','adjective','adverb') and l[:1]==l[:1].lower() and ' ' not in l:
        b=bare(l)
        if p=='adverb' and b.endswith('οσ'):p='adjective'
        if len(b)>=4:rows.append((i,l,p,g,n,b,frozenset(st(w) for w in re.findall('[a-z]+',g.lower()) if len(w)>2 and w not in STOP)))
df=C.Counter(t for r in rows for t in r[6])
N=len(rows)
def share(a,b):
    return any(df[t]<N*.01 for t in a[6]&b[6])
W=[r for r in rows if r[6]]
base=sum(share(*random.sample(W,2)) for _ in range(200000))/200000
V='αεηιουω'
pairs=C.defaultdict(list)
buck=C.defaultdict(list)
for k,r in enumerate(rows):
    b=r[5]
    for c in range(3,len(b)+1):
        if len(b)-c<=6:buck[b[:c]].append(k)
for s,ks in buck.items():
    if len(ks)>400:continue
    for x in range(len(ks)):
        for y in range(x+1,len(ks)):
            a,b=rows[ks[x]],rows[ks[y]];ea,eb=a[5][len(s):],b[5][len(s):]
            if ea[:1]==eb[:1] :continue
            if (a[2],ea)>(b[2],eb):a,b,ea,eb=b,a,eb,ea
            pairs[('end',a[2],ea,b[2],eb)].append((a,b))
# vowel swaps: P v1 C e1 / P v2 C e2
vb=C.defaultdict(list)
for k,r in enumerate(rows):
    b=r[5]
    for m in re.finditer('[%s]+'%V,b):
        i,j=m.span()
        m2=re.match('[^%s]+'%V,b[j:])
        if not m2:continue
        cns=m2.group();e=b[j+len(cns):]
        if 1<=len(e)<=4 and i>=1 and not(cns in('σ','τ','στ','μ','ντ') and e in('ισ','α','αι')):
            for cc in {cns,re.sub(r'(.)\1',r'\1',cns)}: vb[(b[:i],cc)].append((k,m.group(),e,cns))
for (p,cc),L in vb.items():
    if len(p)<1 or len(L)>200:continue
    for x in range(len(L)):
        for y in range(x+1,len(L)):
            k1,v1,e1,c1=L[x];k2,v2,e2,c2=L[y]
            if v1==v2 or k1==k2:continue
            a,b=rows[k1],rows[k2]
            if a[2]!='verb' and b[2]=='verb' or (a[2]==b[2] and (v1,e1)>(v2,e2)):a,b,v1,e1,c1,v2,e2,c2=b,a,v2,e2,c2,v1,e1,c1
            pairs[('vowel',a[2],v1+('-LL-' if len(c1)>len(cc) else '-')+e1,b[2],v2+('-LL-' if len(c2)>len(cc) else '-')+e2)].append((a,b))
res=[]
for k,ps in pairs.items():
    u={(a[0],b[0]):(a,b) for a,b in ps};ps=list(u.values())
    g=[(a,b) for a,b in ps if a[6] and b[6]]
    if len(ps)<12 or len(g)<8:continue
    s=sum(share(a,b) for a,b in g);rate=s/len(g)
    res.append((k,len(ps),rate,s,ps))
res.sort(key=lambda r:-(r[3]*max(0,r[2]-.05)))
pickle.dump(dict(rows=rows,res=res,base=base,df=df),open('mined.pkl','wb'))
print('words',N,'chance',round(base,4),'patterns',len(res))
old=C.defaultdict(set)
for l,f in src.execute("select m.lemma_id,m.family_id from lemma_families m join derivational_families f on f.id=m.family_id where f.kind is null"):old[l].add(f)
def oldsame(ps):
    q=[bool(old[a[0]]&old[b[0]]) for a,b in ps if old[a[0]] and old[b[0]]];return round(sum(q)/max(1,len(q)),2)
for kind in('end','vowel'):
    print(kind)
    for k,n,r,s,ps in [x for x in res if x[0][0]==kind][:60]:print(k[1][:4],k[2],'~',k[3][:4],k[4],n,round(r,2),'oldsame',oldsame(ps),' '.join(a[1]+'/'+b[1] for a,b in random.sample(ps,min(3,len(ps)))))
