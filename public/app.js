'use strict';
(function () {
  const $ = (s) => document.querySelector(s);
  const ta = $('#text');
  const results = $('#results');
  const errEl = $('#err');
  const countEl = $('#count');

  let me = null;
  let current = null;   /* { text, analysis } */
  let showHeat = true;

  const SAMPLES = {
    ai: "In today's fast-paced world, social media has become an integral part of our daily lives. It is important to note that while these platforms offer numerous benefits, they also present significant challenges. Furthermore, the impact of social media on mental health has been widely documented. Moreover, excessive usage can lead to decreased productivity and strained relationships. Additionally, it is crucial to consider the role of digital literacy in mitigating these risks. Organizations must leverage comprehensive strategies to foster healthier digital environments. In conclusion, a balanced approach that addresses the drawbacks while unlocking the potential of these technologies is essential for navigating the ever-evolving landscape of online communication.",
    human: "Hey Anil, quick update on the vendor thing. I called them twice and got nothing back, so I've emailed the ops lead instead. Honestly I'm not sure they even check that inbox. Give me until Thursday? If it's still quiet I'll just show up at their office, it's ten minutes from here. Also — did you ever get the invoice from March? I can't find it anywhere and finance is asking again. I'll dig through my downloads tonight and send whatever I find.",
    academic: "This paper examines how small retailers in Pune adapted their inventory practices after the 2016 demonetisation. Drawing on 34 interviews conducted between 2017 and 2019, we argue that the shift to digital payments did not, on its own, produce the efficiency gains predicted in the literature. Instead, adaptation depended on pre-existing relationships with wholesalers, which determined both the pace of change and who absorbed the cost of it. The findings complicate accounts that treat payment infrastructure as a sufficient condition for formalisation, and they suggest that policy evaluations should track relational as well as technical change."
  };

  V.footer($('#foot'));
  V.nav().then((u) => { me = u; });

  function updateCount() {
    const text = ta.value;
    const words = (text.match(/[A-Za-z][A-Za-z'’-]*/g) || []).length;
    countEl.textContent = words + ' words · ' + text.length + ' characters';
  }

  ta.addEventListener('input', updateCount);
  updateCount();

  $('#clear').addEventListener('click', () => {
    ta.value = '';
    updateCount();
    results.hidden = true;
    results.innerHTML = '';
    current = null;
    errEl.textContent = '';
    ta.focus();
  });

  document.getElementById('samples').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sample]');
    if (!b) return;
    ta.value = SAMPLES[b.dataset.sample] || '';
    updateCount();
    run();
  });

  $('#analyze').addEventListener('click', run);

  function run() {
    errEl.textContent = '';
    const text = ta.value;
    if (!text.trim()) {
      errEl.textContent = 'Paste some text first.';
      return;
    }
    let analysis;
    try {
      analysis = AIDetector.analyze(text);
    } catch (e) {
      errEl.textContent = 'Could not analyse that text: ' + e.message;
      return;
    }
    if (!analysis.ok) {
      errEl.textContent = analysis.message || 'Could not analyse that text.';
      return;
    }
    current = { text, analysis };
    render();
    results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function gaugeColor(key) {
    return key === 'ai' ? 'var(--danger)' : key === 'human' ? 'var(--green)' : 'var(--amber)';
  }

  function render() {
    results.hidden = false;
    const a = current.analysis;
    const C = 2 * Math.PI * 52;
    const off = C * (1 - a.score / 100);
    const color = gaugeColor(a.bandKey);

    const stats = [
      ['Words', a.stats.words],
      ['Sentences', a.stats.sentences],
      ['Avg. sentence', a.stats.avgSentenceLen + ' words'],
      ['Reading level', a.stats.readingLevel]
    ].map(([k, v]) => '<div class="stat"><div class="k">' + V.esc(k) + '</div><div class="v">' + V.esc(v) + '</div></div>').join('');

    const warnings = (a.warnings || []).map((w) => '<div class="note warn" style="margin-top:10px">' + V.esc(w) + '</div>').join('');
    const unreliable = a.reliable === false;

    const features = a.features.map((f) => {
      if (f.na) {
        return '<div class="feature"><div class="head"><span class="name">' + V.esc(f.label) +
          '</span><span class="val">not enough text</span></div>' +
          '<div class="note">' + V.esc(f.note) + '</div></div>';
      }
      const pct = Math.round(f.subScore * 100);
      const col = f.subScore > 0.62 ? 'var(--danger)' : f.subScore > 0.38 ? 'var(--amber)' : 'var(--green)';
      return '<div class="feature">' +
        '<div class="head"><span class="name">' + V.esc(f.label) + '</span>' +
        '<span class="val">' + V.esc(f.display) + ' · weight ' + Math.round(f.weight * 100) + '%</span></div>' +
        '<div class="bar"><i style="width:' + pct + '%;background:' + col + '"></i></div>' +
        '<div class="note">' + V.esc(f.note) + '</div></div>';
    }).join('');

    const highlights = (a.highlights || []).length
      ? a.highlights.map((h) => '<li style="margin-bottom:8px">' + V.esc(h.text) +
          ' <span class="pill ai">' + Math.round(h.score * 100) + '%</span></li>').join('')
      : '<li class="muted">No individual sentence stood out strongly.</li>';

    results.innerHTML =
      '<section class="card">' +
        '<div class="row between" style="margin-bottom:6px">' +
          '<h2 style="margin:0">Result</h2>' +
          '<span class="pill ' + (a.reliable === false ? '' : V.bandClass(a.bandKey)) + '">' +
            V.esc(a.reliable === false ? 'Insufficient text' : a.band) + '</span>' +
        '</div>' +
        '<div class="score-panel">' +
          '<div class="gauge">' +
            '<svg width="132" height="132" viewBox="0 0 132 132">' +
              '<circle cx="66" cy="66" r="52" fill="none" stroke="#eceae4" stroke-width="11"></circle>' +
              '<circle cx="66" cy="66" r="52" fill="none" stroke="' + color + '" stroke-width="11" ' +
                'stroke-linecap="round" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '"></circle>' +
            '</svg>' +
            '<div class="val"><div class="num">' + a.score + '</div><div class="of">of 100</div></div>' +
          '</div>' +
          '<div class="score-meta">' +
            '<div class="small muted" style="letter-spacing:.04em;text-transform:uppercase;font-size:11.5px">AI-likelihood score</div>' +
            '<div class="band">' + V.esc(unreliable ? 'Not enough text to judge' : a.band) + '</div>' +
            '<p class="small muted" style="margin-bottom:10px">Confidence: <strong>' + V.esc(a.confidence.label) +
              '</strong> — based on ' + a.stats.words + ' words and how far the individual signals agree with each other.</p>' +
            '<div class="row">' +
              '<button class="btn ghost sm" id="toggle-heat">' + (showHeat ? 'Hide' : 'Show') + ' sentence highlighting</button>' +
              '<button class="btn ghost sm" id="save-report">Save this report</button>' +
            '</div>' +
            '<div id="save-slot"></div>' +
          '</div>' +
        '</div>' +
        '<div class="note info" style="margin-top:16px">' + V.esc(a.disclaimer) + '</div>' +
        '<div class="note" style="margin-top:10px">' +
          '<strong>What this band is worth.</strong> Trained on ' + a.model.docs.toLocaleString() + ' labelled documents (' +
          V.esc(a.model.dataset) + '). On ' + a.model.holdout.n + ' held-out documents the engine scored AUC ' +
          a.model.holdout.auc.toFixed(3) + '. At the ' + Math.round(a.model.thresholds.ai * 100) +
          ' threshold it caught ' + Math.round(a.model.holdout.recallAtAi * 100) + '% of AI text and flagged ' +
          Math.round(a.model.holdout.fprAtAi * 100) + '% of human text as AI. ' +
          'That last number is the one that matters if you are judging a person.' +
        '</div>' +
        warnings +
        '<div class="grid cols-4" style="margin-top:16px">' + stats + '</div>' +
      '</section>' +

      (showHeat ? '<section class="card">' +
        '<div class="row between"><h2 style="margin:0">Sentence by sentence</h2>' +
        '<span class="small muted">red = strongest AI signal · amber = some signal</span></div>' +
        '<p class="small muted">Highlighting marks sentences whose local profile matched the generated-text pattern most closely. A highlighted sentence is not evidence of anything on its own.</p>' +
        '<div class="heat" id="heat"></div>' +
      '</section>' : '') +

      '<section class="card">' +
        '<h2>Signals behind the score</h2>' +
        '<p class="small muted">Each bar shows how AI-like that one property looked, after mapping the measured value onto a fixed scale. Bars are not probabilities.</p>' +
        features +
      '</section>' +

      '<section class="card">' +
        '<h2>Most AI-like passages</h2>' +
        '<ol class="small" style="padding-left:20px;margin:0">' + highlights + '</ol>' +
      '</section>';

    if (showHeat) paintHeat();
    $('#toggle-heat').addEventListener('click', () => { showHeat = !showHeat; render(); });
    $('#save-report').addEventListener('click', openSave);
  }

  function paintHeat() {
    const a = current.analysis;
    const text = current.text;
    const box = $('#heat');
    let html = '';
    let cursor = 0;
    for (const s of a.sentences) {
      if (s.start > cursor) html += V.esc(text.slice(cursor, s.start));
      const cls = s.score >= 0.62 ? 'high' : s.score >= 0.38 ? 'mid' : '';
      html += cls
        ? '<mark class="' + cls + '" title="' + Math.round(s.score * 100) + '% AI-like">' + V.esc(text.slice(s.start, s.end)) + '</mark>'
        : V.esc(text.slice(s.start, s.end));
      cursor = s.end;
    }
    if (cursor < text.length) html += V.esc(text.slice(cursor));
    box.innerHTML = html;
  }

  function openSave() {
    const slot = $('#save-slot');
    if (!me) {
      slot.innerHTML = '<p class="small muted" style="margin-top:10px">' +
        '<a href="/login">Sign in</a> or <a href="/signup">create a free account</a> to keep this report.</p>';
      return;
    }
    const first = current.text.trim().split(/\n/)[0].slice(0, 60);
    slot.innerHTML =
      '<div class="row" style="margin-top:12px">' +
        '<input type="text" id="title-input" maxlength="120" value="' + V.esc(first) + '" style="flex:1 1 220px">' +
        '<button class="btn primary sm" id="confirm-save">Save</button>' +
      '</div>' +
      '<p class="err" id="save-err" style="margin:6px 0 0"></p>';
    $('#confirm-save').addEventListener('click', async () => {
      const btn = $('#confirm-save');
      btn.disabled = true;
      try {
        const out = await V.api('/api/reports', {
          method: 'POST',
          body: { title: $('#title-input').value, text: current.text }
        });
        slot.innerHTML = '<p class="small" style="margin-top:10px">Saved to your reports. <a href="/dashboard">Open dashboard</a></p>';
        V.toast('Report saved');
      } catch (e) {
        btn.disabled = false;
        const se = $('#save-err');
        if (se) se.textContent = e.message;
      }
    });
  }
})();
