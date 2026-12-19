import random,json,re,time,sys,collections as C,concurrent.futures as cf,pickle
sys.dont_write_bytecode=True
from ask import ask
from group import edge,R,by,old
random.seed(5);S=[];seen=set()
for n,q in enumerate(R):
    for sh in(True,False):
        E=sorted(e for e,x in edge.items() if n in x[0] and x[1]==sh and e not in seen)
        for e in random.sample(E,min(5,len(E))):seen.add(e);S.append((e,n))
random.shuffle(S)
SYS='''You are an expert in Ancient Greek etymology. For each numbered pair of dictionary words, say whether the two words belong to the same word family: built on the same Greek root, whether one comes from the other or both come from a shared base word. Judge by real derivation, not by looks. Meanings are short and sometimes garbled. A prefixed word belongs with its unprefixed base. Sharing only a prefix, or only a first element of a compound, is not enough when the main roots differ.
Answer one line per pair and nothing else: number | yes or no | sure or unsure'''
def run(m,eff,b):
    t='\n'.join(f"{i}: {by[e[0]][1]} ({by[e[0]][2]}; {by[e[0]][3][:60]}) / {by[e[1]][1]} ({by[e[1]][2]}; {by[e[1]][3][:60]})" for i,(e,_) in b)
    t0=time.time();r=ask(m,SYS,t,eff);r['sec']=time.time()-t0;return m,r
B=list(enumerate(S));jobs=[('claude-haiku-5-5','medium',B[k::3]) for k in range(3)]+[('claude-opus-5-5','medium',B[k::3]) for k in range(3)]
with cf.ThreadPoolExecutor(6) as x:out=list(x.map(lambda j:run(*j),jobs))
A=C.defaultdict(dict);cost=C.Counter();sec=C.defaultdict(float)
for m,r in out:
    if r.get('is_error'):print('ERROR',m,r.get('err') or r.get('result'))
    cost[m]+=r.get('total_cost_usd',0);sec[m]=max(sec[m],r['sec'])
    for l in r.get('result','').splitlines():
        p=[c.strip().lower() for c in l.split('|')]
        if len(p)>=3 and p[0].isdigit():A[m][int(p[0])]=(p[1]=='yes',p[2]=='sure')
json.dump(dict(S=S,A=A),open('judged.json','w'));print(len(S),dict(cost),dict(sec),{m:len(a) for m,a in A.items()})
h,o=A['claude-haiku-5-5'],A['claude-opus-5-5'];both=[i for i in range(len(S)) if i in h and i in o]
print('agree',sum(h[i][0]==o[i][0] for i in both),len(both),'| both sure',sum(h[i][0]==o[i][0] for i in both if h[i][1] and o[i][1]),sum(h[i][1] and o[i][1] for i in both))
for sh in(True,False):
    q=[i for i in both if edge[S[i][0]][1]==sh];print('English shared' if sh else 'not shared','opus yes',sum(o[i][0] for i in q),len(q),'haiku yes',sum(h[i][0] for i in q))
q=[i for i in both if old[S[i][0][0]] and old[S[i][0][1]]]
t=C.Counter((bool(old[S[i][0][0]]&old[S[i][0][1]]),o[i][0]) for i in q);print('(old same, opus yes)',dict(t))
for n,r in enumerate(R):
    q=[i for i in both if S[i][1]==n]
    if q:print(n,r['verdict'],r['name'],'opus',sum(o[i][0] for i in q),'/',len(q),'| NO:',', '.join(by[S[i][0][0]][1]+'/'+by[S[i][0][1]][1] for i in q if not o[i][0]))
print('\nHaiku vs Opus:');[print(by[S[i][0][0]][1],by[S[i][0][1]][1],'haiku',h[i],'opus',o[i]) for i in both if h[i][0]!=o[i][0]]
