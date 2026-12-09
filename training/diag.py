import json, numpy as np
from collections import defaultdict
rows=[json.loads(l) for l in open('data/features.jsonl')]
by=defaultdict(list)
for r in rows: by[r['label']].append(r)
for lab in (0,1):
    w=np.array([r['words'] for r in by[lab]])
    print(('HUMAN' if lab==0 else 'AI   '), f'n={len(w)} mean_words={w.mean():.0f} median={np.median(w):.0f} p90={np.percentile(w,90):.0f}')
# how separable is length alone?
from sklearn.metrics import roc_auc_score
w=np.array([r['words'] for r in rows]); y=np.array([r['label'] for r in rows])
print('AUC using ONLY word count:', round(roc_auc_score(y,w),3))
# formatting: share of single-paragraph docs
for lab in (0,1):
    single=sum(1 for r in by[lab] if (r['feats'].get('paraCV') is None))
    print(('HUMAN' if lab==0 else 'AI   '), f'single-paragraph share: {single/len(by[lab]):.2%}')
