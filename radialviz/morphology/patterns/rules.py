import pickle,random,json,re,time,sys
sys.dont_write_bytecode=True
from ask import ask
import mine_share as S
random.seed(2);d=S.d
pick=[r for r in d['res'] if r[0][0]=='end'][:100]+[r for r in d['res'] if r[0][0]=='vowel'][:40]
L=[]
for n,(k,cnt,rate,s,ps) in enumerate(pick):
    yes=[p for p in ps if S.share(*p)];no=[p for p in ps if p[0][6] and p[1][6] and not S.share(*p)]
    f=lambda q:'; '.join(f"{a[1]} '{a[3][:32]}' / {b[1]} '{b[3][:32]}'" for a,b in random.sample(q,min(4,len(q))))
    L.append(f"#{n} {k[0]} | {k[1]} {k[2]} ~ {k[3]} {k[4]} | {cnt} pairs, {rate:.0%} share an English word\n  share: {f(yes)}\n  do not share: {f(no)}")
SYS='''You are an expert in Ancient Greek word formation. A program compared 33,000 dictionary words and found letter swaps that recur between pairs of words (accents removed, final sigma written as σ). Kind "end": the pair shares its beginning and only the ending differs. Kind "vowel": a stem vowel also differs; "ε-ω ~ ο-η" means ε+consonant+ω against ο+consonant+η, and LL marks a doubled consonant.
Merge the raw swaps into the real word-formation rules behind them. Several raw swaps often show one rule (the split point may fall inside a suffix). Use every # exactly once; put accidental ones, or ones too mixed to use, in a rule with verdict "reject".
verdict: "family" = when two words fit this swap and the meanings are compatible, they belong to one word family; "check" = real, but many look-alikes fit it by accident, so the meaning must be checked every time; "reject".
Answer with a JSON array and nothing else. Each item: {"name": short name such as "-έω verb and -ία noun", "patterns":[numbers], "verdict":"family|check|reject", "explain": one plain-English sentence for a reader who knows Greek but not linguistics, "example":"word / word", "trap": the commonest way this rule links unrelated words, with one Greek pair from the list if there is one, else ""}. Aim for 25 to 45 rules.'''
t=time.time();r=ask('claude-opus-5-5',SYS,'\n'.join(L),'high')
json.dump(r,open('rules_raw.json','w'),ensure_ascii=False)
print(r.get('err') or '',round(time.time()-t),'s $',r.get('total_cost_usd'))
R=json.loads(re.search(r'\[.*\]',r['result'],re.S).group())
used=[x for q in R for x in q['patterns']]
print(len(R),'rules; used',len(used),'distinct',len(set(used)),'of',len(pick))
pickle.dump((R,[p[0] for p in pick]),open('rules.pkl','wb'))
for q in R:print(q['verdict'],'|',q['name'],'|',len(q['patterns']),'|',q['example'],'|',q['trap'])
