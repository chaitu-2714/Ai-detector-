'use strict';
/**
 * Password hashing and cookie helpers, built on node:crypto only.
 * scrypt (N=16384, r=8, p=1) — memory-hard, no native dependency.
 */
const crypto = require('crypto');

const PARAMS = { N: 16384, r: 8, p: 1, keylen: 64 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, PARAMS.keylen, { N: PARAMS.N, r: PARAMS.r, p: PARAMS.p }).toString('hex');
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt, hash].join('$');
}

function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
  const salt = parts[4], expected = Buffer.from(parts[5], 'hex');
  let actual;
  try {
    actual = crypto.scryptSync(password, salt, expected.length, { N, r, p });
  } catch (_) {
    return false;
  }
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

/* Deliberately loose: enough to reject typos, not a gatekeeper. */
function validateEmail(email) {
  return typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

function validatePassword(pw) {
  if (typeof pw !== 'string') return 'Password is required.';
  if (pw.length < 8) return 'Password must be at least 8 characters.';
  if (pw.length > 200) return 'Password must be 200 characters or fewer.';
  return null;
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  header.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const k = part.slice(0, i).trim();
    if (!k) return;
    out[k] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function serializeCookie(name, value, opts) {
  const o = opts || {};
  const bits = [name + '=' + encodeURIComponent(value)];
  bits.push('Path=' + (o.path || '/'));
  bits.push('HttpOnly');
  bits.push('SameSite=' + (o.sameSite || 'Lax'));
  if (o.maxAge != null) bits.push('Max-Age=' + Math.floor(o.maxAge));
  if (o.secure) bits.push('Secure');
  return bits.join('; ');
}

module.exports = { hashPassword, verifyPassword, validateEmail, validatePassword, parseCookies, serializeCookie };
