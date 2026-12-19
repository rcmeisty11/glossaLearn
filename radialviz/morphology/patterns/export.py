"""Writes rules/patterns.json: the patterns, whether each is trusted, and the word pairs they link.
status: strong = may add words; weak = suggestions only. Change a status by hand, then run build.py."""
import json, sys, os
sys.dont_write_bytecode = True
os.chdir(os.path.dirname(os.path.abspath(__file__)))
from group import edge, R
HV = {(a, b): (y, s) for a, b, y, s in json.load(open('haiku_all.json'))}
J = json.load(open('judged.json')); tally = {}; opus = {}
for i, (e, n) in enumerate(J['S']):
    v = J['A']['claude-opus-5-5'].get(str(i))
    if v: t = tally.setdefault(n, [0, 0]); t[0] += v[0]; t[1] += 1; opus[tuple(e)] = v[0]
pats = []
for n, q in enumerate(R):
    if q['verdict'] == 'reject' or n == 43: continue
    ok, of = tally[n]
    pats.append(dict(id=n, name=q['name'], explain=q['explain'], sampled=of, right=ok, status='strong' if q['verdict'] == 'family' and ok >= .9 * of else 'weak'))
good = {p['id'] for p in pats}; pairs = []
for e, (ns, share, _) in sorted(edge.items()):
    ns = sorted(ns & good)
    if not ns: continue
    ev = ('opus' if opus[e] else None) if e in opus else 'meaning' if share else 'haiku' if HV.get(e, (0, 0)) == (True, True) else 'haiku unsure' if HV.get(e, (0,))[0] else None
    if ev: pairs.append([*e, ns, ev])
with open('../rules/patterns.json', 'w') as f:
    f.write('{"_about":"Made by patterns/export.py. Pairs are [word id, word id, pattern ids, evidence].",\n"patterns":[\n' + ',\n'.join(json.dumps(p, ensure_ascii=False) for p in pats) + '\n],\n"pairs":[\n' + ',\n'.join(json.dumps(p, ensure_ascii=False) for p in pairs) + '\n]}\n')
print(len(pats), 'patterns,', sum(p['status'] == 'strong' for p in pats), 'strong;', len(pairs), 'pairs')
