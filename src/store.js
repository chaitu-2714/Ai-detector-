'use strict';
/**
 * Tiny persistent store: one JSON document, atomic writes, in-memory index.
 *
 * Chosen over SQLite deliberately: no native build step, so the app deploys
 * on Render/Fly/Docker/any VPS with `npm start` and nothing to compile.
 * Good to a few thousand users on a single instance. If you outgrow that,
 * swap this file for Postgres — nothing outside this module knows the shape.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const EMPTY = () => ({ version: 1, users: [], reports: [], sessions: [], activity: [] });

class Store {
  constructor(file) {
    this.file = file;
    this.data = EMPTY();
    this._timer = null;
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = Object.assign(EMPTY(), parsed);
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.error('[store] could not read %s: %s', this.file, err.message);
        // Keep the unreadable file rather than silently overwriting real data.
        const bak = this.file + '.corrupt-' + Date.now();
        try { fs.copyFileSync(this.file, bak); console.error('[store] copied to %s', bak); } catch (_) {}
      }
      this.data = EMPTY();
    }
    this.pruneSessions();
  }

  /** Atomic: write temp file in the same dir, then rename over the target. */
  save() {
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, '.store-' + process.pid + '.tmp');
    fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  /** Coalesce bursts of writes into one disk hit. */
  touch() {
    if (this._timer) return;
    this._timer = setTimeout(() => { this._timer = null; try { this.save(); } catch (e) { console.error('[store] save failed: %s', e.message); } }, 40);
  }

  flush() {
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    this.save();
  }

  /* ------------------------------------------------------------- users */

  findUserByEmail(email) {
    const e = String(email || '').trim().toLowerCase();
    return this.data.users.find((u) => u.email === e) || null;
  }
  findUserById(id) { return this.data.users.find((u) => u.id === id) || null; }

  createUser({ email, passwordHash, role }) {
    const user = {
      id: crypto.randomUUID(),
      email: String(email).trim().toLowerCase(),
      passwordHash,
      role: role || 'user',
      status: 'active',
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
      reportCount: 0
    };
    this.data.users.push(user);
    this.touch();
    return user;
  }

  deleteUser(id) {
    const before = this.data.users.length;
    this.data.users = this.data.users.filter((u) => u.id !== id);
    this.data.reports = this.data.reports.filter((r) => r.userId !== id);
    this.data.sessions = this.data.sessions.filter((s) => s.userId !== id);
    if (this.data.users.length !== before) { this.touch(); return true; }
    return false;
  }

  /* ----------------------------------------------------------- sessions */

  createSession(userId, meta) {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    const session = {
      id: crypto.randomUUID(),
      tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
      userId,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 1000 * 60 * 60 * 24 * 14).toISOString(),
      ip: (meta && meta.ip) || null,
      userAgent: (meta && meta.userAgent || '').slice(0, 200)
    };
    this.data.sessions.push(session);
    this.touch();
    return { token, session };
  }

  sessionByToken(token) {
    if (!token) return null;
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const s = this.data.sessions.find((x) => x.tokenHash === hash);
    if (!s) return null;
    if (new Date(s.expiresAt).getTime() < Date.now()) {
      this.data.sessions = this.data.sessions.filter((x) => x.id !== s.id);
      this.touch();
      return null;
    }
    return s;
  }

  destroySession(token) {
    if (!token) return;
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const n = this.data.sessions.length;
    this.data.sessions = this.data.sessions.filter((x) => x.tokenHash !== hash);
    if (this.data.sessions.length !== n) this.touch();
  }

  destroyUserSessions(userId) {
    this.data.sessions = this.data.sessions.filter((s) => s.userId !== userId);
    this.touch();
  }

  pruneSessions() {
    const now = Date.now();
    const n = this.data.sessions.length;
    this.data.sessions = this.data.sessions.filter((s) => new Date(s.expiresAt).getTime() > now);
    if (this.data.sessions.length !== n) this.touch();
  }

  /* ------------------------------------------------------------ reports */

  createReport({ userId, title, text, analysis }) {
    const report = {
      id: crypto.randomUUID(),
      userId,
      title,
      text,
      wordCount: analysis.stats.words,
      score: analysis.score,
      band: analysis.band,
      bandKey: analysis.bandKey,
      confidence: analysis.confidence.value,
      engineVersion: analysis.version,
      summary: {
        stats: analysis.stats,
        features: analysis.features,
        highlights: analysis.highlights,
        warnings: analysis.warnings
      },
      createdAt: new Date().toISOString()
    };
    this.data.reports.unshift(report);
    const user = this.findUserById(userId);
    if (user) user.reportCount = (user.reportCount || 0) + 1;
    this.touch();
    return report;
  }

  listReports(userId) {
    return this.data.reports
      .filter((r) => r.userId === userId)
      .map((r) => ({
        id: r.id, title: r.title, wordCount: r.wordCount, score: r.score,
        band: r.band, bandKey: r.bandKey, confidence: r.confidence, createdAt: r.createdAt
      }));
  }

  getReport(id, userId) {
    const r = this.data.reports.find((x) => x.id === id);
    if (!r) return null;
    if (userId && r.userId !== userId) return null;
    return r;
  }

  deleteReport(id, userId) {
    const r = this.getReport(id, userId);
    if (!r) return false;
    this.data.reports = this.data.reports.filter((x) => x.id !== id);
    const user = this.findUserById(r.userId);
    if (user && user.reportCount > 0) user.reportCount--;
    this.touch();
    return true;
  }

  /* ----------------------------------------------------------- activity */

  log(type, userId, detail) {
    this.data.activity.unshift({
      id: crypto.randomUUID(),
      type,
      userId: userId || null,
      detail: detail || '',
      at: new Date().toISOString()
    });
    if (this.data.activity.length > 500) this.data.activity.length = 500;
    this.touch();
  }

  stats() {
    const now = Date.now();
    const day = 86400000;
    const users = this.data.users;
    const reports = this.data.reports;
    const avg = reports.length ? reports.reduce((a, r) => a + r.score, 0) / reports.length : 0;
    return {
      users: users.length,
      admins: users.filter((u) => u.role === 'admin').length,
      suspended: users.filter((u) => u.status !== 'active').length,
      reports: reports.length,
      reports24h: reports.filter((r) => now - new Date(r.createdAt).getTime() < day).length,
      signups7d: users.filter((u) => now - new Date(u.createdAt).getTime() < 7 * day).length,
      avgScore: Math.round(avg),
      bandCounts: {
        ai: reports.filter((r) => r.bandKey === 'ai').length,
        mixed: reports.filter((r) => r.bandKey === 'mixed').length,
        human: reports.filter((r) => r.bandKey === 'human').length
      }
    };
  }
}

module.exports = { Store };
