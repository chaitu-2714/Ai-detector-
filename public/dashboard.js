'use strict';
(function () {
  const $ = (s) => document.querySelector(s);
  const list = $('#list');
  const detail = $('#detail');

  V.footer($('#foot'));

  V.nav().then((me) => {
    if (!me) { location.href = '/login'; return; }
    load();
  });

  async function load() {
    try {
      const out = await V.api('/api/reports');
      render(out.reports);
    } catch (e) {
      if (e.status === 401) { location.href = '/login'; return; }
      list.innerHTML = '<div class="empty">Could not load reports: ' + V.esc(e.message) + '</div>';
    }
  }

  function render(rows) {
    if (!rows.length) {
      list.innerHTML = '<div class="empty"><p>No saved reports yet.</p><p class="small">Run a check from the home page and choose “Save this report”.</p></div>';
      return;
    }
    const body = rows.map((r) =>
      '<tr>' +
        '<td><a href="#" data-open="' + V.esc(r.id) + '">' + V.esc(r.title) + '</a></td>' +
        '<td><span class="pill ' + V.bandClass(r.bandKey) + '">' + r.score + '</span></td>' +
        '<td class="num">' + r.wordCount + '</td>' +
        '<td class="small muted">' + V.esc(r.band) + '</td>' +
        '<td class="small muted">' + V.esc(V.fmtDate(r.createdAt)) + '</td>' +
        '<td style="text-align:right"><button class="btn danger sm" data-del="' + V.esc(r.id) + '">Delete</button></td>' +
      '</tr>').join('');

    list.innerHTML =
      '<div style="overflow-x:auto"><table><thead><tr>' +
        '<th>Title</th><th>Score</th><th>Words</th><th>Verdict</th><th>Saved</th><th></th>' +
      '</tr></thead><tbody>' + body + '</tbody></table></div>' +
      '<p class="small muted" style="margin:12px 0 0">Scores are stored as computed when you saved. They are estimates, not proof of authorship.</p>';
  }

  list.addEventListener('click', async (e) => {
    const openBtn = e.target.closest('[data-open]');
    const delBtn = e.target.closest('[data-del]');
    if (openBtn) {
      e.preventDefault();
      openReport(openBtn.dataset.open);
    }
    if (delBtn) {
      if (!confirm('Delete this report? This cannot be undone.')) return;
      delBtn.disabled = true;
      try {
        await V.api('/api/reports/' + delBtn.dataset.del, { method: 'DELETE' });
        V.toast('Report deleted');
        detail.hidden = true;
        detail.innerHTML = '';
        load();
      } catch (err) {
        delBtn.disabled = false;
        V.toast(err.message);
      }
    }
  });

  async function openReport(id) {
    try {
      const out = await V.api('/api/reports/' + id);
      const r = out.report;
      const s = r.summary || {};
      const stats = s.stats || {};
      const feats = (s.features || []).filter((f) => !f.na).map((f) =>
        '<div class="feature"><div class="head"><span class="name">' + V.esc(f.label) + '</span>' +
        '<span class="val">' + V.esc(f.display) + '</span></div>' +
        '<div class="bar"><i style="width:' + Math.round(f.subScore * 100) + '%"></i></div></div>').join('');

      detail.innerHTML =
        '<section class="card">' +
          '<div class="row between" style="margin-bottom:10px">' +
            '<h2 style="margin:0">' + V.esc(r.title) + '</h2>' +
            '<span class="pill ' + V.bandClass(r.bandKey) + '">' + r.score + ' · ' + V.esc(r.band) + '</span>' +
          '</div>' +
          '<p class="small muted">Saved ' + V.esc(V.fmtDate(r.createdAt)) + ' · ' + (stats.words || r.wordCount) +
            ' words · confidence ' + Math.round((r.confidence || 0) * 100) + '% · engine v' + V.esc(r.engineVersion) + '</p>' +
          '<div class="grid cols-4" style="margin:12px 0">' +
            '<div class="stat"><div class="k">Sentences</div><div class="v">' + (stats.sentences || '—') + '</div></div>' +
            '<div class="stat"><div class="k">Avg. sentence</div><div class="v">' + (stats.avgSentenceLen || '—') + '</div></div>' +
            '<div class="stat"><div class="k">Vocabulary</div><div class="v">' + (stats.vocabularyDiversity || '—') + '</div></div>' +
            '<div class="stat"><div class="k">Reading level</div><div class="v" style="font-size:15px">' + V.esc(stats.readingLevel || '—') + '</div></div>' +
          '</div>' +
          '<h3 style="margin-top:18px">Signals</h3>' + (feats || '<p class="small muted">No signal breakdown stored.</p>') +
          '<h3 style="margin-top:18px">Text as submitted</h3>' +
          '<div class="heat" style="max-height:340px">' + V.esc(r.text) + '</div>' +
          '<p class="small muted" style="margin-top:12px">This score is a statistical estimate. It is not proof that a person or a machine wrote the text.</p>' +
        '</section>';
      detail.hidden = false;
      detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      V.toast(err.message);
    }
  }
})();
