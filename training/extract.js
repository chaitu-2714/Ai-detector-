'use strict';
const fs = require('fs');
const readline = require('readline');
const D = require('../src/detector');

const KEYS = D.features.map((f) => f.key);
const out = [];
let n = 0, skipped = 0;
const t0 = Date.now();

(async () => {
  const rl = readline.createInterface({ input: fs.createReadStream('data/docs.jsonl'), crlfDelay: Infinity });
  const w = fs.createWriteStream('data/features.jsonl');
  for await (const line of rl) {
    if (!line.trim()) continue;
    const d = JSON.parse(line);
    let a;
    try { a = D.analyze(d.text); } catch (e) { skipped++; continue; }
    if (!a.ok) { skipped++; continue; }
    const feats = {};
    for (const f of a.features) feats[f.key] = f.na ? null : f.value;
    /* extra candidates not in the current engine */
    const toks = D.tokenize(d.text);
    const chars = d.text.length;
    feats.avgWordLen = toks.reduce((s, t) => s + t.length, 0) / Math.max(1, toks.length);
    feats.uniqueRatio = new Set(toks).size / Math.max(1, toks.length);
    feats.punctRate = ((d.text.match(/[;:—–()]/g) || []).length / Math.max(1, toks.length)) * 100;
    feats.paraWords = toks.length / Math.max(1, a.stats.paragraphs);
    w.write(JSON.stringify({
      label: d.label, source: d.source, split: d.split, words: a.stats.words,
      engineScore: a.score, feats
    }) + '\n');
    n++;
    if (n % 2000 === 0) console.error(n, 'docs', ((Date.now() - t0) / 1000).toFixed(1) + 's');
  }
  w.end();
  console.log(JSON.stringify({ written: n, skipped, seconds: ((Date.now() - t0) / 1000).toFixed(1), keys: KEYS }));
})();
