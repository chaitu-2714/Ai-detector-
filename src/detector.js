/*!
 * Verity detection engine — heuristic AI-text scoring.
 *
 * Honest framing: this is a statistical heuristic, NOT a trained classifier.
 * It measures surface properties that differ on average between human and
 * machine writing (sentence-length burstiness, formulaic phrasing, discourse
 * connectives, lexical diversity, contractions, first-person use, structural
 * uniformity, surface predictability). The weights and anchor points are
 * hand-set and calibrated on a small sample of texts (see test/calibrate.js),
 * not fitted on a labelled corpus. Treat the output as a screening signal.
 *
 * Runs identically in the browser (window.AIDetector) and in Node (module).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AIDetector = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = '1.0.0';

  /* ---------------------------------------------------------------- helpers */

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function round(v, d) { var p = Math.pow(10, d || 0); return Math.round(v * p) / p; }

  function mean(a) { if (!a.length) return 0; var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
  function sd(a) {
    if (a.length < 2) return 0;
    var m = mean(a), s = 0;
    for (var i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / (a.length - 1));
  }
  function cv(a) { var m = mean(a); return m > 0 ? sd(a) / m : 0; }

  /* Linear ramp. 'down' => smaller value means more AI-like. */
  function rampDown(v, hi, lo) {
    if (v >= hi) return 0.05;
    if (v <= lo) return 0.95;
    return 0.95 - ((v - lo) / (hi - lo)) * 0.90;
  }
  function rampUp(v, lo, hi) {
    if (v <= lo) return 0.05;
    if (v >= hi) return 0.95;
    return 0.05 + ((v - lo) / (hi - lo)) * 0.90;
  }

  /* -------------------------------------------------------------- lexicons */

  /* Top ~270 English words in rough frequency order. Used only for the
     vocabulary-richness signal and for skipping function words. */
  var COMMON = ('the be to of and a in that have i it for not on with he as you do at this but his by from they we say her she or an will my one ' +
    'all would there their what so up out if about who get which go me when make can like time no just him know take people into year your good ' +
    'some could them see other than then now look only come its over think also back after use two how our work first well way even new want ' +
    'because any these give day most us is are was were has had been said did may still between need feel three state never become last own off ' +
    'should old while much place might part where very great same another both few those under why ask went long right through small home read ' +
    'hand high different keep point school house world area money story fact month lot study book eye job word business issue side kind head ' +
    'service friend father power hour game line end member law car city community name president team minute idea kid body information parent ' +
    'face others level office door health person art war history party result change morning reason research girl guy moment air teacher force ' +
    'education support policy market process program question during without before again around however system data model').split(/\s+/);

  var RANK = (function () {
    var m = Object.create(null);
    for (var i = 0; i < COMMON.length; i++) if (!(COMMON[i] in m)) m[COMMON[i]] = i + 1;
    return m;
  })();

  /* Formulaic phrasing that shows up far more in generated prose than in
     ordinary writing. Longest first so alternation does not double-count. */
  var AI_PHRASES = [
    'it is important to note', "it's important to note", 'it is worth noting', 'it is crucial to',
    'in the ever-evolving', "in today's fast-paced world", 'in the fast-paced', 'fast-paced world',
    'delve into', 'delving into', 'delves into', 'a testament to', 'is a testament',
    'plays a pivotal role', 'plays a crucial role', 'plays a vital role', 'plays a key role',
    'pivotal role', 'crucial role', 'vital role', 'navigating the', 'tapestry of',
    'underscores the importance', 'underscore the importance', 'in conclusion', 'to sum up',
    'in summary', 'seamlessly', 'seamless integration', 'leveraging', 'leverage',
    'holistic approach', 'holistic', 'multifaceted', 'paradigm shift', 'game-changer',
    'cutting-edge', 'harness the power', 'foster a', 'fostering', 'nuanced understanding',
    'comprehensive understanding', 'unlock the potential', 'in the realm of', 'realm of',
    'a myriad of', 'myriad of', 'a plethora of', 'plethora of', 'embark on',
    'first and foremost', 'it should be noted', 'at its core', 'in an era of',
    'in the digital age', 'a growing number of', 'the importance of', 'robust framework',
    'valuable insights', 'further underscores', 'serves as a', 'shed light on'
  ].sort(function (a, b) { return b.length - a.length; });

  var AI_PHRASE_RE = new RegExp('\\b(?:' + AI_PHRASES.map(function (p) {
    return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('|') + ')\\b', 'gi');

  var CONNECTIVE_RE = /\b(however|moreover|furthermore|additionally|consequently|therefore|thus|hence|nevertheless|nonetheless|similarly|likewise|in addition|as a result|in contrast|on the contrary|for instance|in particular|overall)\b/gi;

  var CONTRACTION_RE = /\b(?:[a-z]+'(?:s|t|re|ve|ll|d|m)|can't|won't|isn't|aren't|doesn't|don't|didn't|couldn't|wouldn't|shouldn't|hasn't|haven't|hadn't|it's|that's|there's|let's)\b/gi;

  var FIRST_PERSON_RE = /\b(i|me|my|mine|we|us|our|ours|myself|ourselves)\b/gi;

  /* Latin-1 accents, Greek, Cyrillic, Hebrew, Arabic, Devanagari and other
     Indic ranges, CJK, Hangul. Used only to warn about unsupported languages. */
  var NON_LATIN_RE = /[\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0590-\u06FF\u0900-\u0DFF\u0E00-\u0EFF\u3040-\u9FFF\uAC00-\uD7AF]/g;

  var OPENER_RE = /^(the|this|that|these|those|it|there|in|as|by|for|with|when|while|such|its)\b/i;

  /* ---------------------------------------------------------------- parsing */

  function tokenize(str) {
    var m = str.toLowerCase().match(/[a-z][a-z'’-]*/g);
    if (!m) return [];
    var out = [];
    for (var i = 0; i < m.length; i++) {
      var t = m[i].replace(/['’-]+$/, '');
      if (t) out.push(t);
    }
    return out;
  }

  var ABBREV_RE = /(?:^|[\s(])(mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|fig|no|inc|ltd|co|u\.s|u\.k|a\.m|p\.m|approx|dept|est)\.?$/i;

  function paragraphRanges(text) {
    var ranges = [], re = /[^\n]+(?:\n(?![ \t]*\n)[^\n]+)*/g, m;
    while ((m = re.exec(text)) !== null) {
      ranges.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    }
    return ranges;
  }

  /* Sentence spans with character offsets, so the UI can highlight in place. */
  function splitSentences(text) {
    var out = [];
    var paras = paragraphRanges(text);

    for (var p = 0; p < paras.length; p++) {
      var para = paras[p], base = para.start, s = para.text;
      var start = 0, i = 0, len = s.length;

      function push(a, b) {
        var seg = s.slice(a, b);
        var lead = seg.length - seg.replace(/^\s+/, '').length;
        var trail = seg.length - seg.replace(/\s+$/, '').length;
        var textSpan = seg.slice(lead, seg.length - trail);
        if (!textSpan) return;
        var words = tokenize(textSpan).length;
        if (words === 0) return;
        var item = { text: textSpan, start: base + a + lead, end: base + b - trail, words: words };
        // Merge a tiny fragment only when it is clearly an artefact of the split
        // (an abbreviation, an initial, or a lowercase continuation) — never a
        // real short sentence such as "A third?".
        var prevS = out.length ? out[out.length - 1] : null;
        var fragment = words < 3 && prevS && prevS.paragraph === p &&
          (ABBREV_RE.test(prevS.text) || /^[a-z]/.test(textSpan) || /^[A-Z]\.?$/.test(textSpan.trim()));
        if (fragment) {
          var prev = out[out.length - 1];
          prev.text = text.slice(prev.start, item.end);
          prev.end = item.end;
          prev.words = tokenize(prev.text).length;
          return;
        }
        item.paragraph = p;
        out.push(item);
      }

      while (i < len) {
        var ch = s[i];
        if (ch === '.' || ch === '!' || ch === '?' || ch === '\u2026') {
          var j = i + 1;
          while (j < len && /["')\]\u201d\u2019]/.test(s[j])) j++;
          var after = s.slice(j);
          var boundary = j >= len || /^\s/.test(after) || /^\s*$/.test(after);
          if (boundary) {
            var before = s.slice(Math.max(0, i - 14), i + 1).trim();
            var seg = s.slice(start, j).trim();
            var isAbbrev = ABBREV_RE.test(before);
            var initialEnd = /(?:^|\s)[A-Z]\.$/.test(seg);   /* "J." or "J. K." */
            var continuation = /^[a-z]/.test(seg);           /* lower-case start */
            var nextCh = after.replace(/^\s+/, '').charAt(0);
            var nextOk = nextCh === '' || /[A-Z0-9"'\u2018\u201c(\[]/.test(nextCh);
            if (!isAbbrev && !initialEnd && !continuation && nextOk) {
              push(start, j);
              start = j;
              i = j;
              continue;
            }
          }
        }
        i++;
      }
      push(start, len);
    }
    return out;
  }

  /* --------------------------------------------------------------- features */

  /* Share of words with eight or more letters: a rough proxy for the
     "sophisticated vocabulary" register that generated prose defaults to.
     Genuinely dense human writing (academic, legal) also scores high. */
  function longWordShare(tokens) {
    if (!tokens.length) return 0;
    var c = 0;
    for (var i = 0; i < tokens.length; i++) if (tokens[i].length >= 8) c++;
    return c / tokens.length;
  }

  function mattr(tokens, win) {
    win = win || 50;
    if (tokens.length === 0) return 0;
    if (tokens.length <= win) {
      var set = Object.create(null), u = 0;
      for (var i = 0; i < tokens.length; i++) if (!set[tokens[i]]) { set[tokens[i]] = 1; u++; }
      return u / tokens.length;
    }
    var sum = 0, windows = 0;
    for (var start = 0; start + win <= tokens.length; start += 10) {
      var seen = Object.create(null), uniq = 0;
      for (var j = start; j < start + win; j++) if (!seen[tokens[j]]) { seen[tokens[j]] = 1; uniq++; }
      sum += uniq / win;
      windows++;
    }
    return windows ? sum / windows : 0;
  }

  function trigramRepetition(tokens) {
    if (tokens.length < 6) return 0;
    var seen = Object.create(null), total = 0, dup = 0;
    for (var i = 0; i + 3 <= tokens.length; i++) {
      var g = tokens[i] + ' ' + tokens[i + 1] + ' ' + tokens[i + 2];
      total++;
      if (seen[g]) dup++; else seen[g] = 1;
    }
    return total ? dup / total : 0;
  }

  function countMatches(text, re) {
    var m = text.match(re);
    return m ? m.length : 0;
  }

  function syllables(word) {
    var w = word.toLowerCase().replace(/[^a-z]/g, '');
    if (!w) return 0;
    if (w.length <= 3) return 1;
    w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
    var g = w.match(/[aeiouy]{1,2}/g);
    return g ? g.length : 1;
  }

  /* --------------------------------------------------------------- scoring */

  /* Weights are not hand-set any more. A logistic regression was fitted on
     35,584 labelled documents (HC3: human answers vs ChatGPT answers across
     reddit_eli5 / wiki_csai / open_qa / medicine / finance), and the fitted
     coefficients are below. `coef` is the model weight on the 0-1 sub-score;
     `impute` is the training-set mean of that sub-score, used when a text is
     too short to measure the feature. See README for the evaluation. */
  var MODEL = {
    intercept: -6.4647,
    dataset: 'HC3 (human answers vs ChatGPT answers)',
    docs: 35584,
    auc: 0.911,              /* in-dataset held-out */
    holdout: { n: 301, auc: 0.927, recallAtAi: 0.722, fprAtAi: 0.100, recallAtMixed: 0.894, fprAtMixed: 0.193 },
    bands: { ai: 0.79, mixed: 0.61 },
    trained: '2026-12-08'
  };

  var FEATURES = [
    { key: 'lenCV', label: 'Sentence-length variation', kind: 'down', hi: 0.55, lo: 0.22,
      coef: 2.338, impute: 0.461,
      note: 'Human prose mixes long and short sentences; generated prose tends to hold a steady rhythm.' },
    { key: 'phraseRate', label: 'Formulaic phrasing', kind: 'up', lo: 0.0, hi: 1.8,
      coef: 4.239, impute: 0.075,
      note: 'Density of stock phrases such as "it is important to note" or "plays a pivotal role".' },
    { key: 'trigramRep', label: 'Repeated phrasing', kind: 'up', lo: 0.002, hi: 0.03,
      coef: 3.225, impute: 0.714,
      note: 'Share of word trigrams that repeat inside the text.' },
    { key: 'openerUniformity', label: 'Repeated sentence openers', kind: 'up', lo: 0.15, hi: 0.62,
      coef: 2.139, impute: 0.519,
      note: 'Share of sentences opening with the / this / it / in / as.' },
    { key: 'longWordShare', label: 'Heavy vocabulary', kind: 'up', lo: 0.10, hi: 0.40,
      coef: 1.965, impute: 0.204,
      note: 'Share of words with 8+ letters. Dense human writing scores high here too.' },
    { key: 'mattr', label: 'Vocabulary diversity', kind: 'down', hi: 0.92, lo: 0.72,
      coef: 1.853, impute: 0.729,
      note: 'Moving-average type-token ratio over 50-word windows.' },
    { key: 'connectiveRate', label: 'Discourse connectives', kind: 'up', lo: 0.15, hi: 1.7,
      coef: 1.434, impute: 0.172,
      note: 'Density of however / moreover / furthermore / therefore style links.' },
    { key: 'firstPersonRate', label: 'First-person voice', kind: 'down', hi: 1.2, lo: 0.0,
      coef: 1.327, impute: 0.690,
      note: 'I / we / my / our per 100 words.' },
    { key: 'contractionRate', label: 'Contractions', kind: 'down', hi: 1.8, lo: 0.0,
      coef: -0.757, impute: 0.621,
      note: 'Contractions per 100 words. The fit found this runs opposite to intuition: in the training data, fewer contractions meant more human.' },
    { key: 'questionShare', label: 'Questions asked', kind: 'down', hi: 0.05, lo: 0.0,
      coef: 0.223, impute: 0.874,
      note: 'Share of sentences that are questions.' }
  ];

  /* Band cut-offs are the measured ROC operating points, not round numbers.
     0.79 is where 10% of human-written documents in the held-out set landed
     (72% of AI documents above it); 0.61 is the 20% false-positive point. */
  function band(prob) {
    if (prob >= MODEL.bands.ai) return { key: 'ai', label: 'Likely AI-generated' };
    if (prob >= MODEL.bands.mixed) return { key: 'mixed', label: 'Mixed signals' };
    return { key: 'human', label: 'Likely human-written' };
  }

  function confidenceOf(prob, words, subScores) {
    var base = words < 120 ? 0.34 : words < 300 ? 0.58 : words < 700 ? 0.76 : 0.84;
    var spread = sd(subScores);
    var agreement = clamp(1 - (spread - 0.18) * 0.9, 0.55, 1);
    var value = clamp(base * agreement, 0.1, 0.92);
    var label = value < 0.4 ? 'low' : value < 0.65 ? 'moderate' : 'higher';
    return { value: round(value, 2), label: label };
  }

  function analyze(text) {
    if (typeof text !== 'string') throw new TypeError('analyze(text) expects a string');
    var clean = text.replace(/\r\n?/g, '\n');
    var tokens = tokenize(clean);
    var n = tokens.length;

    /* Letters from non-Latin scripts: the tokenizer only reads Latin script,
       so a Hindi or Chinese paragraph produces zero tokens. */
    var foreignLetters = (clean.match(NON_LATIN_RE) || []).length;

    if (n === 0) {
      return foreignLetters > 0
        ? { ok: false, error: 'unsupported_language', message: 'This engine only analyses English text. The text you pasted is not in Latin script.' }
        : { ok: false, error: 'empty_text', message: 'No words found. Paste at least a few sentences.' };
    }

    var sentences = splitSentences(clean);
    var paragraphs = paragraphRanges(clean);
    var sentLens = sentences.map(function (s) { return s.words; }).filter(function (w) { return w > 0; });
    var paraLens = paragraphs.map(function (p) { return tokenize(p.text).length; }).filter(function (w) { return w > 0; });

    var lower = clean.toLowerCase();
    var phraseHits = countMatches(lower, AI_PHRASE_RE);
    var connHits = countMatches(lower, CONNECTIVE_RE);
    var contrHits = countMatches(lower, CONTRACTION_RE);
    var fpTokens = (lower.match(FIRST_PERSON_RE) || []).length;
    var questionSentences = sentences.filter(function (s) { return /\?\s*$/.test(s.text); }).length;
    var openerHits = sentences.filter(function (s) { return OPENER_RE.test(s.text.trim()); }).length;

    var raw = {
      lenCV: cv(sentLens),
      longWordShare: longWordShare(tokens),
      phraseRate: (phraseHits / n) * 100,
      connectiveRate: (connHits / n) * 100,
      trigramRep: trigramRepetition(tokens),
      mattr: mattr(tokens, 50),
      contractionRate: (contrHits / n) * 100,
      firstPersonRate: (fpTokens / n) * 100,
      questionShare: sentences.length ? questionSentences / sentences.length : 0,
      paraCV: cv(paraLens),
      openerUniformity: sentences.length ? openerHits / sentences.length : 0
    };

    /* A feature the text cannot support (one paragraph, too few sentences)
       is marked n/a and dropped, and the remaining weights are rescaled. */
    var available = {
      lenCV: sentences.length >= 4,
      mattr: n >= 50,
      questionShare: sentences.length >= 4,
      openerUniformity: sentences.length >= 4,
      trigramRep: n >= 30,
      longWordShare: n >= 30
    };

    var absTotal = FEATURES.reduce(function (acc, f) { return acc + Math.abs(f.coef); }, 0);

    var features = FEATURES.map(function (f) {
      var value = raw[f.key] || 0;
      var usable = available[f.key] !== false;
      var sub = usable
        ? (f.kind === 'down' ? rampDown(value, f.hi, f.lo) : rampUp(value, f.lo, f.hi))
        : f.impute;   /* too short to measure: use the training mean */
      return {
        key: f.key,
        label: f.label,
        value: value,
        display: usable ? formatFeature(f.key, value) : 'n/a',
        subScore: round(sub, 3),
        weight: round(Math.abs(f.coef) / absTotal, 3),
        coef: f.coef,
        contribution: round(sub * f.coef, 4),
        note: f.note,
        na: !usable
      };
    });

    /* fitted logistic regression over the sub-scores */
    var z = MODEL.intercept;
    for (var fi = 0; fi < features.length; fi++) z += features[fi].contribution;
    var weighted = 1 / (1 + Math.exp(-z));
    var prob = weighted;
    var score = Math.round(prob * 100);
    var b = band(prob);
    var confidence = confidenceOf(prob, n, features.filter(function (f) { return !f.na; }).map(function (f) { return f.subScore; }));

    /* sentence-level pass, using document context for typicality */
    var mLen = mean(sentLens), sdLen = sd(sentLens);
    var scored = sentences.map(function (s) {
      return {
        text: s.text,
        start: s.start,
        end: s.end,
        words: s.words,
        score: round(sentenceScore(s.text, s.words, mLen, sdLen), 3)
      };
    });

    var warnings = [];
    if (n < 100) {
      warnings.push('Short text (' + n + ' words): below about 100 words the score is close to chance. Measured on 32-word tweets, accuracy was 49% — the same as guessing.');
    } else if (n < 250) {
      warnings.push('Fairly short text (' + n + ' words): scores stabilise from about 250 words.');
    }
    if (sentences.length < 4) warnings.push('Too few sentences to measure rhythm and variation.');
    if (n > 0 && foreignLetters / Math.max(1, clean.length) > 0.04) {
      warnings.push('This text contains a lot of non-English characters: the engine is calibrated for English only.');
    }
    if (n > 0 && (contrHits + fpTokens) === 0 && n > 200) warnings.push('Formal academic or technical writing often reads as machine-like to any detector.');

    var stats = {
      words: n,
      sentences: sentences.length,
      paragraphs: paragraphs.length,
      avgSentenceLen: round(mLen, 1),
      avgParagraphLen: round(mean(paraLens), 1),
      vocabularyDiversity: round(raw.mattr, 3),
      readability: round(206.835 - 1.015 * mLen - 84.6 * (tokens.reduce(function (a, t) { return a + syllables(t); }, 0) / n), 0),
      characters: clean.length
    };
    stats.readingLevel = readingLevel(stats.readability);

    return {
      ok: true,
      version: VERSION,
      engine: 'verity-heuristic',
      score: score,
      probability: round(prob, 4),
      reliable: n >= 100,
      model: {
        dataset: MODEL.dataset,
        docs: MODEL.docs,
        auc: MODEL.auc,
        holdout: MODEL.holdout,
        trained: MODEL.trained,
        thresholds: { ai: MODEL.bands.ai, mixed: MODEL.bands.mixed }
      },
      band: b.label,
      bandKey: b.key,
      confidence: confidence,
      weighted: round(weighted, 4),
      stats: stats,
      features: features,
      sentences: scored,
      highlights: scored
        .map(function (s, i) { return { index: i, score: s.score, text: s.text }; })
        .filter(function (s) { return s.score >= 0.62; })
        .sort(function (a, b2) { return b2.score - a.score; })
        .slice(0, 5),
      warnings: warnings,
      disclaimer: 'This is a statistical estimate, not proof. It cannot identify an author or a specific AI model, and it produces false positives on edited, translated and formal writing. Do not use it as the sole basis for an accusation or a grade.'
    };
  }

  function readingLevel(r) {
    if (r >= 80) return 'Very easy';
    if (r >= 70) return 'Easy';
    if (r >= 60) return 'Plain English';
    if (r >= 50) return 'Fairly difficult';
    if (r >= 30) return 'Difficult';
    return 'Very difficult';
  }

  function formatFeature(key, v) {
    switch (key) {
      case 'lenCV': return round(v, 2) + ' CV';
      case 'charEntropy': return round(v, 2) + ' bits';
      case 'trigramRep': return round(v * 100, 1) + '%';
      case 'mattr': return round(v, 3);
      case 'longWordShare': return round(v * 100, 0) + '%';
      case 'questionShare':
      case 'openerUniformity': return round(v * 100, 0) + '%';
      case 'paraCV': return round(v, 2) + ' CV';
      default: return round(v, 2) + ' /100w';
    }
  }

  function sentenceScore(text, words, meanLen, sdLen) {
    if (!words) return 0;
    var z = sdLen > 0 ? Math.abs(words - meanLen) / sdLen : 0;
    var typicality = Math.exp(-z / 1.1);
    var lower = text.toLowerCase();
    var phraseHits = countMatches(lower, AI_PHRASE_RE);
    var phraseScore = Math.min(1, phraseHits / 1.5);
    var connective = CONNECTIVE_RE.test(lower) ? 1 : 0;
    CONNECTIVE_RE.lastIndex = 0;
    var humanMark = (/\b(i|we|my|our|me|us)\b/i.test(text) || /[a-z]'(s|t|re|ve|ll|d|m)\b/i.test(text)) ? 1 : 0;
    var rare = Math.min(1, text.split(/\s+/).filter(function (w) {
      var t = w.toLowerCase().replace(/[^a-z]/g, '');
      return t.length > 2 && !RANK[t];
    }).length / Math.max(1, words) / 0.55);

    var r = 0.30 * typicality + 0.30 * phraseScore + 0.16 * connective + 0.12 * rare + 0.12 * (1 - humanMark);
    var s = clamp((r - 0.28) / 0.55, 0, 1);
    if (words < 6) s = s * 0.6 + 0.15;   /* short sentences are unreliable */
    return s;
  }

  return {
    version: VERSION,
    analyze: analyze,
    splitSentences: splitSentences,
    tokenize: tokenize,
    features: FEATURES,
    band: band
  };
});
