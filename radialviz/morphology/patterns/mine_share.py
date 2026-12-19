import pickle,os
d=pickle.load(open(os.path.dirname(os.path.abspath(__file__))+'/mined.pkl','rb'));df=d['df'];N=len(d['rows'])
def share(a,b):return any(df[t]<N*.01 for t in a[6]&b[6])
