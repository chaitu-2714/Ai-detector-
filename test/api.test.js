'use strict';
/**
 * End-to-end API test: boots the real server on a throwaway data file and
 * drives it over HTTP the way the browser does.
 */
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 3999 + Math.floor(Math.random() * 200);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_FILE = path.join(os.tmpdir(), `verity-test-${process.pid}-${Date.now()}.json`);

let child;
const cookieJar = {};

function cookieHeader() {
  return Object.entries(cookieJar).map(([k, v]) => k + '=' + v).join('; ');
}

async function call(method, p, body, opts) {
  const o = Object.assign({ method, headers: {} }, opts || {});
  const jar = cookieHeader();
  if (jar) o.headers.Cookie = jar;
  if (body !== undefined) {
    o.headers['Content-Type'] = 'application/json';
    o.body = JSON.stringify(body);
  }
  const res = await fetch(BASE + p, o);
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of setCookie) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    const name = pair.slice(0, i);
    const value = pair.slice(i + 1);
    if (value === '') delete cookieJar[name]; else cookieJar[name] = value;
  }
  let json = null;
  try { json = await res.json(); } catch (_) {}
  return { status: res.status, body: json };
}

function start() {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
      env: Object.assign({}, process.env, { PORT: String(PORT), DATA_FILE, ADMIN_EMAIL: 'boss@example.com' }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error('server did not start: ' + out)), 15000);
    child.stdout.on('data', (d) => {
      out += d.toString();
      if (/listening on/.test(out)) { clearTimeout(timer); resolve(); }
    });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('exit', (code) => { if (code && code !== 0) reject(new Error('server exited ' + code + ': ' + out)); });
  });
}

test.before(async () => { await start(); });
test.after(() => {
  if (child) child.kill('SIGTERM');
  try { fs.unlinkSync(DATA_FILE); } catch (_) {}
});

const ESSAY = 'In today\'s fast-paced world, social media has become an integral part of our daily lives. It is important to note that while these platforms offer numerous benefits, they also present significant challenges. Furthermore, the impact of social media on mental health has been widely documented. Moreover, excessive usage can lead to decreased productivity and strained relationships. In conclusion, a balanced approach that leverages the benefits while addressing the drawbacks is essential for fostering a healthier digital environment.';

test('health check responds', async () => {
  const r = await call('GET', '/healthz');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.ok, true);
});

test('guest can analyse text without an account', async () => {
  const r = await call('POST', '/api/analyze', { text: ESSAY });
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.analysis.score > 50);
  assert.ok(Array.isArray(r.body.analysis.sentences));
});

test('rejects an empty analysis', async () => {
  const r = await call('POST', '/api/analyze', { text: '   ' });
  assert.strictEqual(r.status, 400);
});

test('rejects a cross-origin write', async () => {
  const r = await call('POST', '/api/analyze', { text: ESSAY }, { headers: { Origin: 'https://evil.example' } });
  assert.strictEqual(r.status, 403);
});

test('first signup becomes admin and sets a session cookie', async () => {
  const r = await call('POST', '/api/signup', { email: 'first@example.com', password: 'correct-horse-1' });
  assert.strictEqual(r.status, 201);
  assert.strictEqual(r.body.user.role, 'admin');
  assert.ok(cookieJar.verity_session, 'expected a session cookie');
});

test('me returns the signed-in user', async () => {
  const r = await call('GET', '/api/me');
  assert.strictEqual(r.body.user.email, 'first@example.com');
});

test('duplicate email is refused', async () => {
  const r = await call('POST', '/api/signup', { email: 'first@example.com', password: 'correct-horse-1' });
  assert.strictEqual(r.status, 409);
});

test('weak password is refused', async () => {
  const r = await call('POST', '/api/signup', { email: 'weak@example.com', password: 'short' });
  assert.strictEqual(r.status, 400);
});

test('saving a report recomputes the score server-side', async () => {
  const r = await call('POST', '/api/reports', { title: 'Media essay', text: ESSAY });
  assert.strictEqual(r.status, 201);
  assert.ok(r.body.report.id);
  assert.ok(r.body.report.score > 50);
  assert.strictEqual(r.body.report.title, 'Media essay');
});

test('report list, read and delete work for the owner', async () => {
  const list = await call('GET', '/api/reports');
  assert.strictEqual(list.status, 200);
  assert.strictEqual(list.body.reports.length, 1);
  const id = list.body.reports[0].id;

  const one = await call('GET', '/api/reports/' + id);
  assert.strictEqual(one.status, 200);
  assert.strictEqual(one.body.report.text, ESSAY);
  assert.ok(one.body.report.summary.features.length > 0);

  const del = await call('DELETE', '/api/reports/' + id);
  assert.strictEqual(del.status, 200);
  const after = await call('GET', '/api/reports');
  assert.strictEqual(after.body.reports.length, 0);
});

test('a second user cannot read another user\'s report', async () => {
  const saved = await call('POST', '/api/reports', { title: 'Owner only', text: ESSAY });
  const id = saved.body.report.id;

  const adminCookie = Object.assign({}, cookieJar);
  cookieJar.verity_session = null;
  delete cookieJar.verity_session;

  const signup = await call('POST', '/api/signup', { email: 'second@example.com', password: 'another-pass-2' });
  assert.strictEqual(signup.status, 201);
  assert.strictEqual(signup.body.user.role, 'user');

  const attempt = await call('GET', '/api/reports/' + id);
  assert.strictEqual(attempt.status, 404);

  const adminOnly = await call('GET', '/api/admin/stats');
  assert.strictEqual(adminOnly.status, 403);

  // sign back in as the admin
  await call('POST', '/api/logout');
  const login = await call('POST', '/api/login', { email: 'first@example.com', password: 'correct-horse-1' });
  assert.strictEqual(login.status, 200);
  assert.ok(adminCookie);
});

test('admin sees stats and can suspend an account', async () => {
  const stats = await call('GET', '/api/admin/stats');
  assert.strictEqual(stats.status, 200);
  assert.strictEqual(stats.body.stats.users, 2);

  const users = await call('GET', '/api/admin/users');
  const target = users.body.users.find((u) => u.email === 'second@example.com');
  assert.ok(target);

  const suspend = await call('POST', '/api/admin/users/' + target.id + '/status', { status: 'suspended' });
  assert.strictEqual(suspend.status, 200);
  assert.strictEqual(suspend.body.user.status, 'suspended');

  const login = await call('POST', '/api/login', { email: 'second@example.com', password: 'another-pass-2' });
  assert.strictEqual(login.status, 403);
});

test('admin cannot suspend or delete their own account', async () => {
  const me = await call('GET', '/api/me');
  const self = await call('POST', '/api/admin/users/' + me.body.user.id + '/status', { status: 'suspended' });
  assert.strictEqual(self.status, 400);
  const del = await call('DELETE', '/api/admin/users/' + me.body.user.id);
  assert.strictEqual(del.status, 400);
});

test('wrong password is refused and logout clears the session', async () => {
  const bad = await call('POST', '/api/login', { email: 'first@example.com', password: 'wrong-password' });
  assert.strictEqual(bad.status, 401);

  const out = await call('POST', '/api/logout');
  assert.strictEqual(out.status, 200);
  const me = await call('GET', '/api/me');
  assert.strictEqual(me.body.user, null);
});

test('static pages and the shared detector script are served', async () => {
  for (const p of ['/', '/login', '/dashboard', '/admin', '/styles.css', '/app.js', '/assets/detector.js']) {
    const res = await fetch(BASE + p);
    assert.strictEqual(res.status, 200, p + ' should be 200');
  }
  const det = await (await fetch(BASE + '/assets/detector.js')).text();
  assert.ok(/AIDetector/.test(det));
});

test('unknown paths 404 and directory traversal is refused', async () => {
  assert.strictEqual((await call('GET', '/nope')).status, 404);
  const trav = await fetch(BASE + '/../package.json');
  assert.ok(trav.status === 404 || trav.status === 400, 'got ' + trav.status);
});
