import json, math, numpy as np
from collections import Counter
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score

WORD = __import__('re').compile(r"[a-z][a-z'’-]*")
rows=[json.loads(l) for l in open('data/features.jsonl')]
docs=[json.loads(l) for l in open('data/docs.jsonl')]
assert len(rows)==len(docs)

# unigram language model trained on the TRAIN half only (both classes = general English)
cnt=Counter()
for r,d in zip(rows,docs):
    if r['split']!='train': continue
    cnt.update(WORD.findall(d['text'].lower()))
total=sum(cnt.values()); V=len(cnt)
print(f'LM vocab {V}, tokens {total}')

def surprisal(text):
    toks=WORD.findall(text.lower())
    if not toks: return 0.0
    s=0.0
    for t in toks:
        s -= math.log2((cnt.get(t,0)+0.5)/(total+0.5*V))
    return s/len(toks)

for r,d in zip(rows,docs):
    r['lm']=surprisal(d['text'])

y=np.array([r['label'] for r in rows]); lm=np.array([r['lm'] for r in rows])
print('univariate AUC of mean surprisal:', round(roc_auc_score(y,lm),3))
print('  human mean %.2f | AI mean %.2f' % (lm[y==0].mean(), lm[y==1].mean()))

FEATS=["lenCV","phraseRate","connectiveRate","longWordShare","trigramRep","mattr",
       "contractionRate","firstPersonRate","openerUniformity","questionShare"]
SPEC={"lenCV":('down',0.55,0.22),"phraseRate":('up',0.0,1.8),"connectiveRate":('up',0.15,1.7),
      "longWordShare":('up',0.10,0.40),"trigramRep":('up',0.002,0.03),"mattr":('down',0.92,0.72),
      "contractionRate":('down',1.8,0.0),"firstPersonRate":('down',1.2,0.0),
      "openerUniformity":('up',0.15,0.62),"questionShare":('down',0.05,0.0)}
def ramp(v,k):
    kind,a,b=SPEC[k]
    if v is None: v=0.0
    if kind=='down':
        return 0.05 if v>=a else 0.95 if v<=b else 0.95-((v-b)/(a-b))*0.90
    return 0.05 if v<=a else 0.95 if v>=b else 0.05+((v-a)/(b-a))*0.90

def mat(rs, withlm):
    out=[]
    for r in rs:
        v=[ramp(r['feats'].get(k),k) for k in FEATS]
        if withlm:
            # calibrated on the train distribution: higher surprisal = less predictable
            q=(r['lm']-7.6)/1.6
            v.append(min(0.95,max(0.05,q)))
        out.append(v)
    return np.array(out)

tr=[r for r in rows if r['split']=='train']; te=[r for r in rows if r['split']=='test']
ytr=np.array([r['label'] for r in tr]); yte=np.array([r['label'] for r in te])
for withlm in (False,True):
    m=LogisticRegression(max_iter=3000,C=0.5).fit(mat(tr,withlm),ytr)
    p=m.predict_proba(mat(te,withlm))[:,1]
    print(('with LM surprisal' if withlm else '10 sub-scores only'), '-> test AUC', round(roc_auc_score(yte,p),4),
          '| coefs', [round(float(c),2) for c in m.coef_[0]])
