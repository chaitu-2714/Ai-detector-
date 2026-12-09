import json, numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import roc_auc_score, confusion_matrix

FEATS = ["lenCV","phraseRate","connectiveRate","longWordShare","trigramRep","mattr",
         "contractionRate","firstPersonRate","openerUniformity","questionShare"]
SPEC = {"lenCV":('down',0.55,0.22),"phraseRate":('up',0.0,1.8),"connectiveRate":('up',0.15,1.7),
        "longWordShare":('up',0.10,0.40),"trigramRep":('up',0.002,0.03),"mattr":('down',0.92,0.72),
        "contractionRate":('down',1.8,0.0),"firstPersonRate":('down',1.2,0.0),
        "openerUniformity":('up',0.15,0.62),"questionShare":('down',0.05,0.0)}

rows=[json.loads(l) for l in open('data/features.jsonl')]
tr=[r for r in rows if r['split']=='train']; te=[r for r in rows if r['split']=='test']
ytr=np.array([r['label'] for r in tr]); yte=np.array([r['label'] for r in te])

def ramp(v,k):
    kind,a,b=SPEC[k]
    if v is None: v=0.0
    if kind=='down':
        if v>=a: return 0.05
        if v<=b: return 0.95
        return 0.95-((v-b)/(a-b))*0.90
    if v<=a: return 0.05
    if v>=b: return 0.95
    return 0.05+((v-a)/(b-a))*0.90

S_tr=np.array([[ramp(r['feats'].get(k),k) for k in FEATS] for r in tr])
S_te=np.array([[ramp(r['feats'].get(k),k) for k in FEATS] for r in te])
R_tr=np.array([[ (r['feats'].get(k) if r['feats'].get(k) is not None else 0.0) for k in FEATS] for r in tr])
R_te=np.array([[ (r['feats'].get(k) if r['feats'].get(k) is not None else 0.0) for k in FEATS] for r in te])

def ev(name,p,mask=None):
    y=yte if mask is None else yte[mask]; q=p if mask is None else p[mask]
    auc=roc_auc_score(y,q); pred=(q>=0.5).astype(int); tn,fp,fn,tp=confusion_matrix(y,pred).ravel()
    print(f'{name:<34} AUC {auc:.3f}  acc {(tp+tn)/len(y):.3f}  recall(AI) {tp/max(1,tp+fn):.3f}  FPR(human) {fp/max(1,fp+tn):.3f}')
    return auc

print('== in-dataset held-out test (3523 docs) ==')
ev('hand-set engine (shipped today)', np.array([r['engineScore']/100 for r in te]))
sc=StandardScaler().fit(R_tr); mA=LogisticRegression(max_iter=2000,C=0.5).fit(sc.transform(R_tr),ytr)
pA=mA.predict_proba(sc.transform(R_te))[:,1]; ev('fitted, 10 features (raw)',pA)
mB=LogisticRegression(max_iter=2000,C=0.5).fit(S_tr,ytr)
pB=mB.predict_proba(S_te)[:,1]; ev('fitted, 10 sub-scores (UI-safe)',pB)

# length-matched subset: keep human docs and the AI docs closest in length
hm=[i for i,r in enumerate(te) if r['label']==0]
am=[i for i,r in enumerate(te) if r['label']==1]
hw=np.array([te[i]['words'] for i in hm]); aw=np.array([te[i]['words'] for i in am])
keep=list(hm)
for i,w in zip(am,aw):
    if np.min(np.abs(hw-w))<=15: keep.append(i)
keep=np.array(keep)
print(f'\n== length-matched subset ({len(keep)} docs, AI share {yte[keep].mean():.2f}) ==')
ev('fitted, 10 sub-scores',pB,keep)
ev('fitted, 10 features (raw)',pA,keep)

print('\nper-source AUC (sub-score model):')
for s in sorted(set(r['source'] for r in te)):
    idx=np.array([i for i,r in enumerate(te) if r['source']==s])
    if len(idx)>60 and len(set(yte[idx]))>1: print(f'  {s:<14} n={len(idx):<5} AUC {roc_auc_score(yte[idx],pB[idx]):.3f}')

print('\nsub-score model coefficients:')
for k,c in zip(FEATS,mB.coef_[0]): print(f'  {k:<16} {c:+.3f}')
print('intercept', round(float(mB.intercept_[0]),4))
json.dump({'keys':FEATS,'coef':[float(x) for x in mB.coef_[0]],'intercept':float(mB.intercept_[0])},
          open('data/model_final.json','w'),indent=1)
json.dump({'keys':FEATS,'coef':[float(x) for x in mA.coef_[0]],'intercept':float(mA.intercept_[0]),
           'mean':[float(x) for x in sc.mean_],'scale':[float(x) for x in sc.scale_]},
          open('data/model_raw.json','w'),indent=1)
