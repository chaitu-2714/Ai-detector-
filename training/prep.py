import json, re, glob, hashlib

WORD = re.compile(r"[A-Za-z][A-Za-z'’-]*")
docs = []
for path in sorted(glob.glob('data/hc3_*.jsonl')):
    source = path.split('hc3_')[1].replace('.jsonl', '')
    for line in open(path):
        r = json.loads(line)
        q = (r.get('question') or '').strip()
        h = (r.get('human_answers') or [])
        a = (r.get('chatgpt_answers') or [])
        if not h or not a:
            continue
        for label, text in ((0, h[0]), (1, a[0])):
            t = (text or '').strip()
            n = len(WORD.findall(t))
            if n < 80 or n > 900:
                continue
            docs.append({'label': label, 'source': source, 'question': q, 'text': t, 'words': n})

# split by question so the same question never appears in both halves
def bucket(q):
    return int(hashlib.md5(q.encode()).hexdigest(), 16) % 10

for d in docs:
    d['split'] = 'test' if bucket(d['question']) == 0 else 'train'

with open('data/docs.jsonl', 'w') as f:
    for d in docs:
        f.write(json.dumps(d) + '\n')

from collections import Counter
print('total docs:', len(docs))
print('by label:', Counter(d['label'] for d in docs))
print('by source:', Counter(d['source'] for d in docs))
print('by split:', Counter(d['split'] for d in docs))
print('avg words:', sum(d['words'] for d in docs) // len(docs))
