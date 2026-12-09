'use strict';
/* Shared browser helpers: API calls, escaping, nav, toasts. */
(function () {
  const VERSION = '1.0.0';
  const BUILD = '2026-12-08';

  async function api(path, options) {
    const opts = Object.assign({ headers: {} }, options || {});
    if (opts.body && typeof opts.body !== 'string') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(path, opts);
    let data = null;
    try { data = await res.json(); } catch (_) { data = null; }
    if (!res.ok) {
      const err = new Error((data && data.error) || 'Request failed (' + res.status + ')');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) +
      ' ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }

  function toast(msg) {
    let el = document.querySelector('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function bandClass(key) {
    return key === 'ai' ? 'ai' : key === 'human' ? 'human' : 'mixed';
  }

  function footer(el) {
    if (!el) return;
    el.innerHTML = 'Verity is a statistical screening tool, not proof of authorship. ' +
      '<span class="build">v' + VERSION + ' · build ' + BUILD + '</span>';
  }

  async function nav() {
    const slot = document.getElementById('nav-links');
    if (!slot) return null;
    let me = null;
    try { me = (await api('/api/me')).user; } catch (_) { me = null; }
    if (me) {
      slot.innerHTML =
        '<a href="/dashboard">Reports</a>' +
        (me.role === 'admin' ? '<a href="/admin">Admin</a>' : '') +
        '<span class="nav-user">' + esc(me.email) + '</span>' +
        '<a href="#" id="logout">Sign out</a>';
      const out = document.getElementById('logout');
      if (out) out.addEventListener('click', async (e) => {
        e.preventDefault();
        await api('/api/logout', { method: 'POST' });
        location.href = '/';
      });
    } else {
      slot.innerHTML = '<a href="/login">Sign in</a><a class="btn primary sm" href="/signup">Create account</a>';
    }
    return me;
  }

  window.V = { api, esc, fmtDate, toast, bandClass, footer, nav, VERSION, BUILD };
})();
