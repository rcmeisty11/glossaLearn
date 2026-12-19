import pickle,collections as C,sys,json,sqlite3,random
sys.dont_write_bytecode=True
import os;M=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))+'/';sys.path.insert(0,M)
import build as B, mine_share as S
from splitter import bare
R,keys=pickle.load(open('rules.pkl','rb'));d=S.d;rows=d['rows'];by={r[0]:r for r in rows}
src=B.open_source(M+'../greek_vocab.db')
old=C.defaultdict(set)
for l,f in src.execute("select m.lemma_id,m.family_id from lemma_families m join derivational_families f on f.id=m.family_id where f.kind is null"):old[l].add(f)
new=sqlite3.connect(f'file:{M}morphology.db?mode=ro',uri=True);pf=C.defaultdict(set)
top=dict(new.execute("with recursive u(i,t) as (select id,id from family where parent_id is null union all select f.id,u.t from family f join u on f.parent_id=u.i) select i,t from u"))
for w,f in new.execute('select word_id,family_id from word_family'):pf[w].add(top[f])
ps={k:p for k,_,_,_,p in d['res']}
edge={}   # pair -> (rule no, share)
for n,q in enumerate(R):
    if q['verdict']=='reject':continue
    for x in q['patterns']:
        for a,b in ps[keys[x]]:
            e=tuple(sorted((a[0],b[0])));sh=S.share(a,b)
            edge.setdefault(e,[set(),sh,bool(a[6] and b[6])])[0].add(n)
pre=[]
P=sorted({s for p in json.load(open(M+'rules/parts.json'))['prefixes'] for s in p.get('cons',[])+p.get('vow',[])},key=len,reverse=True)
idx=C.defaultdict(list)
for r in rows:idx[(r[5],r[2])].append(r)
for r in rows:
    for p in P:
        if len(p)>1 and r[5].startswith(p) and len(r[5])-len(p)>=4:
            for q in idx.get((r[5][len(p):],r[2]),[]):pre.append((r[0],q[0],S.share(r,q)))
if __name__=='__main__':
    o=lambda e:bool(old[e[0]]&old[e[1]]) if old[e[0]] and old[e[1]] else None
    def rate(E):
        v=[o(e) for e in E];v=[x for x in v if x is not None];return f"{sum(v)}/{len(v)} {sum(v)/max(1,len(v)):.2f}"
    for v in('family','check'):
        E=[e for e,x in edge.items() if any(R[n]['verdict']==v for n in x[0])]
        for sh in(True,False):print(v,'share' if sh else 'noshare','n',sum(edge[e][1]==sh for e in E),'old same',rate([e for e in E if edge[e][1]==sh]),'| pilot same',(lambda z:f"{sum(z)}/{len(z)}")([bool(pf[a]&pf[b]) for a,b in E if edge[(a,b)][1]==sh and a in pf and b in pf]))
    print('prefix share/no',[(s,sum(x[2]==s for x in pre),rate([x[:2] for x in pre if x[2]==s])) for s in(True,False)])
    print('words touched',len({w for e in edge for w in e}),'by share edges',len({w for e,x in edge.items() if x[1] for w in e}),'of',len(rows))
    def clusters(E):
        par={}
        def f(x):
            while par.setdefault(x,x)!=x:par[x]=par[par[x]];x=par[x]
            return x
        for a,b in E:par[f(a)]=f(b)
        g=C.defaultdict(list)
        for x in list(par):g[f(x)].append(x)
        return sorted(g.values(),key=len,reverse=True)
    for name,E in(('share only',[e for e,x in edge.items() if x[1]]),('share+prefix share',[e for e,x in edge.items() if x[1]]+[x[:2] for x in pre if x[2]]),('share+prefix all',[e for e,x in edge.items() if x[1]]+[x[:2] for x in pre])):
        c=clusters(E);pr=[];
        for g in c:
            cnt=C.Counter(f for w in g for f in old[w]);k=sum(1 for w in g if old[w]);
            if k>1:pr.append((cnt.most_common(1)[0][1],k))
        print(name,'groups',len(c),'words',sum(map(len,c)),'sizes',[len(g) for g in c[:8]],'purity vs old',round(sum(a for a,_ in pr)/sum(b for _,b in pr),3),'biggest:',' '.join(by[w][1] for w in c[0][:12]))
    print('\nRULE | pairs | share | old same when share | noshare old same')
    for n,q in enumerate(R):
        E=[e for e,x in edge.items() if n in x[0]]
        if E:print(n,q['name'],len(E),sum(edge[e][1] for e in E),rate([e for e in E if edge[e][1]]),rate([e for e in E if not edge[e][1]]))
