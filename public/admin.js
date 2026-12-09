'use strict';
(function () {
  const $ = (s) => document.querySelector(s);
  let me = null;

  V.footer($('#foot'));

  V.nav().then(async (user) => {
    me = user;
    if (!user) { location.href = '/login'; return; }
    if (user.role !== 'admin') {
      document.querySelector('main').innerHTML = '<div class="card" style="margin-top:40px"><h2>Admins only</h2><p class="muted">Your account does not have admin access. <a href="/dashboard">Go to your reports</a>.</p></div>';
      return;
    }
    loadAll();
  });

  async function loadAll() {
    const [stats, users, activity] = await Promise.all([
      V.api('/api/admin/stats').catch((e) => ({ error: e.message })),
      V.api('/api/admin/users').catch((e) => ({ error: e.message })),
      V.api('/api/admin/activity').catch((e) => ({ error: e.message }))
    ]);
    paintStats(stats.stats);
    paintUsers(users.users || []);
    paintActivity(activity.activity || []);
  }

  function paintStats(s) {
    if (!s) { $('#stats').innerHTML = ''; return; }
    const cards = [
      ['Accounts', s.users],
      ['Suspended', s.suspended],
      ['Reports', s.reports],
      ['Reports (24h)', s.reports24h],
      ['Signups (7d)', s.signups7d],
      ['Avg. score', s.avgScore],
      ['Flagged AI', s.bandCounts.ai],
      ['Flagged human', s.bandCounts.human]
    ];
    $('#stats').innerHTML = cards.map(([k, v]) =>
      '<div class="card tight" style="margin:0"><div class="k small muted" style="text-transform:uppercase;letter-spacing:.05em;font-size:12px">' +
      V.esc(k) + '</div><div style="font-size:24px;font-weight:700;letter-spacing:-.02em">' + V.esc(v) + '</div></div>').join('');
  }

  function paintUsers(rows) {
    $('#user-count').textContent = rows.length + ' account' + (rows.length === 1 ? '' : 's');
    if (!rows.length) { $('#users').innerHTML = '<div class="empty">No accounts yet.</div>'; return; }
    const body = rows.map((u) => {
      const self = me && u.id === me.id;
      const status = u.status === 'active' ? '<span class="pill human">active</span>' : '<span class="pill ai">suspended</span>';
      const role = u.role === 'admin' ? '<span class="pill accent">admin</span>' : '<span class="pill">user</span>';
      return '<tr>' +
        '<td>' + V.esc(u.email) + (self ? ' <span class="small muted">(you)</span>' : '') + '</td>' +
        '<td>' + role + '</td>' +
        '<td>' + status + '</td>' +
        '<td class="num">' + u.reportCount + '</td>' +
        '<td class="small muted">' + V.esc(V.fmtDate(u.createdAt)) + '</td>' +
        '<td style="text-align:right;white-space:nowrap">' +
          (self ? '<span class="small muted">—</span>' :
            '<button class="btn ghost sm" data-status="' + V.esc(u.id) + '" data-next="' + (u.status === 'active' ? 'suspended' : 'active') + '">' +
            (u.status === 'active' ? 'Suspend' : 'Restore') + '</button> ' +
            '<button class="btn danger sm" data-del="' + V.esc(u.id) + '">Delete</button>') +
        '</td>' +
      '</tr>';
    }).join('');

    $('#users').innerHTML =
      '<div style="overflow-x:auto"><table><thead><tr><th>Email</th><th>Role</th><th>Status</th><th>Reports</th><th>Joined</th><th></th></tr></thead>' +
      '<tbody>' + body + '</tbody></table></div>';
  }

  function paintActivity(rows) {
    if (!rows.length) { $('#activity').innerHTML = '<div class="empty">No activity recorded yet.</div>'; return; }
    const label = {
      signup: 'Signed up', login: 'Signed in', login_failed: 'Failed sign-in',
      report_saved: 'Saved a report', report_deleted: 'Deleted a report',
      user_suspended: 'Suspended an account', user_active: 'Restored an account', user_deleted: 'Deleted an account'
    };
    $('#activity').innerHTML = '<table><tbody>' + rows.map((a) =>
      '<tr><td class="small muted" style="white-space:nowrap">' + V.esc(V.fmtDate(a.at)) + '</td>' +
      '<td class="small">' + V.esc(label[a.type] || a.type) + '</td>' +
      '<td class="small muted">' + V.esc(a.email || a.detail || '') + '</td></tr>').join('') + '</tbody></table>';
  }

  $('#users').addEventListener('click', async (e) => {
    const statusBtn = e.target.closest('[data-status]');
    const delBtn = e.target.closest('[data-del]');

    if (statusBtn) {
      statusBtn.disabled = true;
      try {
        await V.api('/api/admin/users/' + statusBtn.dataset.status + '/status', {
          method: 'POST', body: { status: statusBtn.dataset.next }
        });
        V.toast('Account ' + statusBtn.dataset.next);
        loadAll();
      } catch (err) {
        statusBtn.disabled = false;
        V.toast(err.message);
      }
    }

    if (delBtn) {
      if (!confirm('Delete this account and all of its saved reports?')) return;
      delBtn.disabled = true;
      try {
        await V.api('/api/admin/users/' + delBtn.dataset.del, { method: 'DELETE' });
        V.toast('Account deleted');
        loadAll();
      } catch (err) {
        delBtn.disabled = false;
        V.toast(err.message);
      }
    }
  });
})();
