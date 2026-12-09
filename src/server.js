'use strict';
/**
 * Verity — AI text detector. Zero runtime dependencies (node:http + node:crypto).
 *
 * Env:
 *   PORT          default 3000
 *   DATA_FILE     default ./data/app.json
 *   ADMIN_EMAIL   this address is made admin on signup
 *   COOKIE_SECURE 'true' | 'false' to override the auto-detect
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { Store } = require('./store');
const auth = require('./auth');
const DET = require('./detector');

const VERSION = '1.0.0';
const BUILD_TIME = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

const PORT = Number(process.env.PORT || 3000);
const DATA_FILE = process.env.DATA_FILE || (process.env.VERCEL
  ? path.join('/tmp', 'verity-data', 'app.json')
  : path.join(__dirname, '..', 'data', 'app.json'));
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const COOKIE = 'verity_session';
const MAX_BODY = 512 * 1024;
const MAX_TEXT = 100000;

const store = new Store(DATA_FILE);

/* ------------------------------------------------------------------ helpers */

function sendJSON(res, status, obj, headers) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  }, headers || {}));
  res.end(body);
}

function fail(res, status, message, extra) {
  sendJSON(res, status, Object.assign({ ok: false, error: message }, extra || {}));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('Payload too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
        resolve(parsed);
      } catch (_) {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

/* Simple fixed-window limiter, in memory, per IP + bucket. */
const limits = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const rec = limits.get(key);
  if (!rec || rec.resetAt < now) {
    limits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  rec.count++;
  if (rec.count > max) return false;
  return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of limits) if (v.resetAt < now) limits.delete(k);
}, 60000).unref();

function sessionFrom(req) {
  const cookies = auth.parseCookies(req.headers.cookie);
  const token = cookies[COOKIE];
  if (!token) return null;
  const session = store.sessionByToken(token);
  if (!session) return null;
  const user = store.findUserById(session.userId);
  if (!user || user.status !== 'active') return null;
  return { session, user, token };
}

function currentUser(req) {
  const s = sessionFrom(req);
  return s ? s.user : null;
}

function isSecure(req) {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  return (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function setSessionCookie(req, res, token) {
  res.setHeader('Set-Cookie', auth.serializeCookie(COOKIE, token, {
    maxAge: 60 * 60 * 24 * 14, secure: isSecure(req), sameSite: 'Lax'
  }));
}

function clearSessionCookie(req, res) {
  res.setHeader('Set-Cookie', auth.serializeCookie(COOKIE, '', {
    maxAge: 0, secure: isSecure(req), sameSite: 'Lax'
  }));
}

function publicUser(u) {
  return { id: u.id, email: u.email, role: u.role, status: u.status, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt, reportCount: u.reportCount || 0 };
}

/* Cross-site request guard: a mutating call must come from our own origin. */
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; /* non-browser client */
  try {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return new URL(origin).host === host;
  } catch (_) {
    return false;
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

function serveFile(res, absPath) {
  fs.readFile(absPath, (err, buf) => {
    if (err) return fail(res, 404, 'Not found');
    const ext = path.extname(absPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': buf.length,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(buf);
  });
}

const PAGES = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/login': 'login.html',
  '/signup': 'login.html',
  '/dashboard': 'dashboard.html',
  '/admin': 'admin.html'
};

/* ------------------------------------------------------------------- routes */

async function handle(req, res) {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();

  if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(req)) {
    return fail(res, 403, 'Cross-origin request blocked.');
  }

  /* ---- health */
  if (p === '/healthz') return sendJSON(res, 200, { ok: true, version: VERSION, uptime: Math.round(process.uptime()) });

  /* ---- auth */
  if (p === '/api/me' && method === 'GET') {
    const user = currentUser(req);
    return sendJSON(res, 200, { ok: true, user: user ? publicUser(user) : null, version: VERSION });
  }

  if (p === '/api/signup' && method === 'POST') {
    if (!rateLimit('signup:' + clientIp(req), 8, 10 * 60 * 1000)) return fail(res, 429, 'Too many signup attempts. Try again in a few minutes.');
    const body = await readBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = body.password;
    if (!auth.validateEmail(email)) return fail(res, 400, 'Enter a valid email address.');
    const pwErr = auth.validatePassword(password);
    if (pwErr) return fail(res, 400, pwErr);
    if (store.findUserByEmail(email)) return fail(res, 409, 'An account with that email already exists.');

    const isFirst = store.data.users.length === 0;
    const role = (ADMIN_EMAIL && email === ADMIN_EMAIL) || isFirst ? 'admin' : 'user';
    const user = store.createUser({ email, passwordHash: auth.hashPassword(password), role });
    const { token } = store.createSession(user.id, { ip: clientIp(req), userAgent: req.headers['user-agent'] });
    store.log('signup', user.id, email + (role === 'admin' ? ' (admin)' : ''));
    setSessionCookie(req, res, token);
    return sendJSON(res, 201, { ok: true, user: publicUser(user) });
  }

  if (p === '/api/login' && method === 'POST') {
    if (!rateLimit('login:' + clientIp(req), 12, 10 * 60 * 1000)) return fail(res, 429, 'Too many login attempts. Try again in a few minutes.');
    const body = await readBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const user = store.findUserByEmail(email);
    /* constant-ish work either way, so a wrong email is not faster than a wrong password */
    const stored = user ? user.passwordHash : auth.hashPassword('placeholder-password');
    const ok = auth.verifyPassword(password, stored);
    if (!user || !ok) {
      store.log('login_failed', user ? user.id : null, email);
      return fail(res, 401, 'Email or password is incorrect.');
    }
    if (user.status !== 'active') return fail(res, 403, 'This account has been suspended.');
    user.lastLoginAt = new Date().toISOString();
    const { token } = store.createSession(user.id, { ip: clientIp(req), userAgent: req.headers['user-agent'] });
    store.log('login', user.id, user.email);
    setSessionCookie(req, res, token);
    return sendJSON(res, 200, { ok: true, user: publicUser(user) });
  }

  if (p === '/api/logout' && method === 'POST') {
    const cookies = auth.parseCookies(req.headers.cookie);
    store.destroySession(cookies[COOKIE]);
    clearSessionCookie(req, res);
    return sendJSON(res, 200, { ok: true });
  }

  /* ---- analysis (no storage; the browser normally runs this locally) */
  if (p === '/api/analyze' && method === 'POST') {
    if (!rateLimit('analyze:' + clientIp(req), 60, 60 * 1000)) return fail(res, 429, 'Slow down a little.');
    const body = await readBody(req);
    const text = String(body.text || '');
    if (text.length > MAX_TEXT) return fail(res, 413, 'Text is too long. Limit is ' + MAX_TEXT + ' characters.');
    const analysis = DET.analyze(text);
    if (!analysis.ok) return fail(res, 400, analysis.message || 'Could not analyse that text.');
    return sendJSON(res, 200, { ok: true, analysis });
  }

  /* ---- reports */
  if (p === '/api/reports' && method === 'GET') {
    const user = currentUser(req);
    if (!user) return fail(res, 401, 'Sign in to see saved reports.');
    return sendJSON(res, 200, { ok: true, reports: store.listReports(user.id) });
  }

  if (p === '/api/reports' && method === 'POST') {
    const user = currentUser(req);
    if (!user) return fail(res, 401, 'Sign in to save a report.');
    const body = await readBody(req);
    const text = String(body.text || '');
    if (!text.trim()) return fail(res, 400, 'Nothing to save.');
    if (text.length > MAX_TEXT) return fail(res, 413, 'Text is too long. Limit is ' + MAX_TEXT + ' characters.');
    /* Recompute server-side so a stored score always matches the stored text. */
    const analysis = DET.analyze(text);
    if (!analysis.ok) return fail(res, 400, analysis.message || 'Could not analyse that text.');
    const title = String(body.title || '').trim().slice(0, 120) || defaultTitle(text);
    const report = store.createReport({ userId: user.id, title, text, analysis });
    store.log('report_saved', user.id, title);
    return sendJSON(res, 201, { ok: true, report: { id: report.id, title: report.title, score: report.score, band: report.band, bandKey: report.bandKey, createdAt: report.createdAt }, analysis });
  }

  const reportMatch = p.match(/^\/api\/reports\/([A-Za-z0-9-]{8,64})$/);
  if (reportMatch) {
    const user = currentUser(req);
    if (!user) return fail(res, 401, 'Sign in to view saved reports.');
    const report = store.getReport(reportMatch[1], user.id);
    if (!report) return fail(res, 404, 'Report not found.');
    if (method === 'GET') return sendJSON(res, 200, { ok: true, report });
    if (method === 'DELETE') {
      store.deleteReport(report.id, user.id);
      store.log('report_deleted', user.id, report.title);
      return sendJSON(res, 200, { ok: true });
    }
    return fail(res, 405, 'Method not allowed.');
  }

  /* ---- admin */
  if (p.startsWith('/api/admin/')) {
    const user = currentUser(req);
    if (!user) return fail(res, 401, 'Sign in required.');
    if (user.role !== 'admin') return fail(res, 403, 'Admin access only.');

    if (p === '/api/admin/stats' && method === 'GET') {
      return sendJSON(res, 200, { ok: true, stats: store.stats(), version: VERSION, build: BUILD_TIME });
    }
    if (p === '/api/admin/users' && method === 'GET') {
      const users = store.data.users.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(publicUser);
      return sendJSON(res, 200, { ok: true, users });
    }
    if (p === '/api/admin/activity' && method === 'GET') {
      const rows = store.data.activity.slice(0, 60).map((a) => {
        const u = a.userId ? store.findUserById(a.userId) : null;
        return { id: a.id, type: a.type, at: a.at, detail: a.detail, email: u ? u.email : a.detail };
      });
      return sendJSON(res, 200, { ok: true, activity: rows });
    }
    const statusMatch = p.match(/^\/api\/admin\/users\/([A-Za-z0-9-]{8,64})\/status$/);
    if (statusMatch && method === 'POST') {
      const body = await readBody(req);
      const next = body.status === 'suspended' ? 'suspended' : 'active';
      const target = store.findUserById(statusMatch[1]);
      if (!target) return fail(res, 404, 'User not found.');
      if (target.id === user.id) return fail(res, 400, 'You cannot change your own account status.');
      target.status = next;
      if (next === 'suspended') store.destroyUserSessions(target.id);
      store.log('user_' + next, user.id, target.email);
      return sendJSON(res, 200, { ok: true, user: publicUser(target) });
    }
    const deleteMatch = p.match(/^\/api\/admin\/users\/([A-Za-z0-9-]{8,64})$/);
    if (deleteMatch && method === 'DELETE') {
      const target = store.findUserById(deleteMatch[1]);
      if (!target) return fail(res, 404, 'User not found.');
      if (target.id === user.id) return fail(res, 400, 'You cannot delete your own account.');
      if (target.role === 'admin' && store.stats().admins <= 1) return fail(res, 400, 'That is the last admin account.');
      store.deleteUser(target.id);
      store.log('user_deleted', user.id, target.email);
      return sendJSON(res, 200, { ok: true });
    }
    return fail(res, 404, 'Unknown admin endpoint.');
  }

  /* ---- pages and static assets */
  if (method === 'GET' || method === 'HEAD') {
    if (PAGES[p]) return serveFile(res, path.join(PUBLIC_DIR, PAGES[p]));
    if (p === '/assets/detector.js') return serveFile(res, path.join(__dirname, 'detector.js'));
    if (/^\/[A-Za-z0-9._-]+\.(css|js|svg|png|ico|txt|woff2)$/.test(p)) {
      const abs = path.join(PUBLIC_DIR, path.basename(p));
      return serveFile(res, abs);
    }
  }

  return fail(res, 404, 'Not found');
}

function defaultTitle(text) {
  const first = text.trim().split(/\n/)[0].replace(/\s+/g, ' ').slice(0, 60);
  return first || 'Untitled check';
}

function requestHandler(req, res) {
  handle(req, res).catch((err) => {
    const status = err.status || 500;
    if (status >= 500) console.error('[server] %s %s -> %s', req.method, req.url, err.stack || err.message);
    if (!res.headersSent) fail(res, status, status >= 500 ? 'Server error.' : err.message);
  });
}

const server = http.createServer(requestHandler);

function shutdown() {
  try { store.flush(); } catch (e) { console.error(e.message); }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

if (require.main === module) {
  server.listen(PORT, () => {
    console.log('Verity v%s listening on http://localhost:%s', VERSION, PORT);
    console.log('data file: %s', DATA_FILE);
    console.log('admin email: %s', ADMIN_EMAIL || '(first account to sign up becomes admin)');
  });
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { server, store, handler: requestHandler };
