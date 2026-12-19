import re,json,time,sys,concurrent.futures as cf,random
sys.dont_write_bytecode=True
from ask import ask
from group import edge,R,by
SYS=re.search(r"SYS='''(.*?)'''",open('judge.py').read(),re.S).group(1)
E=sorted(e for e,x in edge.items() if not x[1] and x[0]!={43});random.Random(3).shuffle(E)
def run(b,tries=2):
    t='\n'.join(f"{i}: {by[e[0]][1]} ({by[e[0]][2]}; {by[e[0]][3][:60]}) / {by[e[1]][1]} ({by[e[1]][2]}; {by[e[1]][3][:60]})" for i,e in b)
    r=ask('claude-haiku-5-5',SYS,t,'medium');got={}
    for l in (r.get('result') or '').splitlines():
        p=[c.strip().lower() for c in l.split('|')]
        if len(p)>=3 and p[0].isdigit():got[int(p[0])]=(p[1]=='yes',p[2]=='sure')
    c=r.get('total_cost_usd',0);miss=[(i,e) for i,e in b if i not in got]
    if miss and tries:g2,c2=run(miss,tries-1);got.update(g2);c+=c2
    return got,c
B=list(enumerate(E));K=[B[k:k+150] for k in range(0,len(B),150)];t=time.time()
with cf.ThreadPoolExecutor(6) as x:out=list(x.map(run,K))
V={i:v for g,_ in out for i,v in g.items() if i<len(E)}
json.dump([[*E[i],*v] for i,v in sorted(V.items())],open('haiku_all.json','w'))
print('judged',len(V),'of',len(E),'$',round(sum(c for _,c in out),3),'sec',round(time.time()-t),'yes',sum(v[0] for v in V.values()),'no',sum(not v[0] for v in V.values()),'unsure',sum(not v[1] for v in V.values()))
