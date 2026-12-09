'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../src/detector');
const SAMPLES = require('./samples');

function auc(pairs) {
  /* rank-based AUC: pairs = [[score, label]] with label 1 = AI */
  const pos = pairs.filter((p) => p[1] === 1).map((p) => p[0]);
  const neg = pairs.filter((p) => p[1] === 0).map((p) => p[0]);
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

test('held-out accuracy matches the published figure', () => {
  const docs = fs.readFileSync(path.join(__dirname, 'fixtures', 'holdout.jsonl'), 'utf8')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const pairs = docs.map((d) => [D.analyze(d.text).score / 100, d.label]);
  const score = auc(pairs);
  assert.ok(score >= 0.88, `held-out AUC ${score.toFixed(3)} is below the 0.88 floor`);

  const ai = pairs.filter((p) => p[1] === 1);
  const human = pairs.filter((p) => p[1] === 0);
  const flaggedAi = ai.filter((p) => p[0] >= 0.79).length / ai.length;
  const falsePos = human.filter((p) => p[0] >= 0.79).length / human.length;
  assert.ok(flaggedAi >= 0.55, `recall at the AI band ${flaggedAi.toFixed(2)} too low`);
  assert.ok(falsePos <= 0.20, `false-positive rate ${falsePos.toFixed(2)} too high`);
});

test('separates hand-written samples from generated ones', () => {
  const human = Object.entries(SAMPLES).filter(([k]) => k.startsWith('human'));
  const ai = Object.entries(SAMPLES).filter(([k]) => k.startsWith('ai'));
  human.forEach(([k, t]) => assert.ok(D.analyze(t).score < 50, `${k} scored ${D.analyze(t).score}`));
  ai.forEach(([k, t]) => assert.ok(D.analyze(t).score > 50, `${k} scored ${D.analyze(t).score}`));
});

test('sentence offsets map back to the original text', () => {
  const text = 'First sentence here. Second one follows! A third? And a fourth, which is longer than the rest of them put together.';
  const a = D.analyze(text);
  assert.ok(a.sentences.length >= 4);
  for (const s of a.sentences) {
    assert.strictEqual(text.slice(s.start, s.end), s.text);
    assert.ok(s.text.length > 0);
  }
  // offsets are ordered and do not overlap
  for (let i = 1; i < a.sentences.length; i++) {
    assert.ok(a.sentences[i].start >= a.sentences[i - 1].end);
  }
});

test('does not split on common abbreviations', () => {
  const a = D.analyze('Dr. Rao met Mr. Shah at 9 a.m. near the U.S. consulate. They spoke for an hour about the new policy on water rights.');
  assert.ok(a.sentences.length <= 3, 'abbreviations should not create sentence breaks: ' + JSON.stringify(a.sentences.map((s) => s.text)));
});

test('handles empty and whitespace-only input', () => {
  assert.strictEqual(D.analyze('').ok, false);
  assert.strictEqual(D.analyze('   \n\n  ').ok, false);
  assert.strictEqual(D.analyze('...').ok, false);
});

test('refuses non-Latin script with a clear message', () => {
  const a = D.analyze('यह पाठ हिंदी में लिखा गया है और इसमें कई शब्द हैं।');
  assert.strictEqual(a.ok, false);
  assert.strictEqual(a.error, 'unsupported_language');
  assert.ok(/English/.test(a.message));
});

test('an em dash is not mistaken for a foreign language', () => {
  const a = D.analyze('Hey Anil, quick update on the vendor thing — I called twice. It is ten minutes from here and I cannot find the invoice anywhere.');
  assert.ok(!a.warnings.some((w) => /non-English/i.test(w)));
});

test('is deterministic', () => {
  const t = SAMPLES['ai: chatgpt essay'];
  const a = D.analyze(t);
  const b = D.analyze(t);
  assert.strictEqual(a.score, b.score);
  assert.deepStrictEqual(a.features, b.features);
});

test('imputes features a short text cannot support', () => {
  const short = 'This is short. It has a few sentences. But not many words at all.';
  const a = D.analyze(short);
  const na = a.features.filter((f) => f.na);
  assert.ok(na.length > 0, 'a short text should leave some features unmeasurable');
  na.forEach((f) => {
    assert.strictEqual(f.display, 'n/a');
    assert.ok(typeof f.subScore === 'number', 'n/a features are imputed, not dropped');
  });
  assert.strictEqual(a.reliable, false);
  assert.ok(a.score >= 0 && a.score <= 100);
});

test('flags short text with a warning and low confidence', () => {
  const a = D.analyze('The cat sat on the mat. It was a good mat.');
  assert.ok(a.warnings.some((w) => /Short text/i.test(w)));
  assert.strictEqual(a.confidence.label, 'low');
});

test('long text keeps score in range and raises confidence', () => {
  const long = Array(12).fill(SAMPLES['ai: blog post']).join('\n\n');
  const a = D.analyze(long);
  assert.ok(a.score >= 0 && a.score <= 100);
  assert.ok(a.stats.words > 700);
  assert.ok(['moderate', 'higher'].includes(a.confidence.label), 'got ' + a.confidence.label);
});

test('every model feature has a fitted coefficient and a note', () => {
  assert.strictEqual(D.features.length, 10);
  D.features.forEach((f) => {
    assert.ok(typeof f.coef === 'number' && f.coef !== 0, f.key + ' has no coefficient');
    assert.ok(typeof f.impute === 'number', f.key + ' has no imputation value');
    assert.ok(f.note && f.label);
  });
});
