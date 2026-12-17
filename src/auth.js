'use strict';

const crypto = require('node:crypto');
const { parseCookies, sendJson } = require('./utils');

const COOKIE_NAME = 'church_pwa_session';
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Hash a plaintext password using scrypt and a random 16-byte salt.
 */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

/**
 * Verify a plaintext password against a stored salt:hash string.
 */
function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, original] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const originalBuf = Buffer.from(original, 'hex');
  if (derived.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derived, originalBuf);
}

/**
 * Create an HMAC-SHA256 signed session token.
 */
function createSessionToken(user, secret) {
  const payload = {
    uid: user.id,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

/**
 * Verify and decode a signed session token.
 */
function verifySessionToken(token, secret) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.uid || !payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function buildSessionCookie(token, maxAgeSec = Math.floor(TOKEN_TTL_MS / 1000)) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

function buildClearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

/**
 * Resolve the currently authenticated active user from cookie or Authorization Bearer token.
 */
function getAuthenticatedUser(req, db, secret) {
  const cookies = parseCookies(req);
  let token = cookies[COOKIE_NAME];
  if (!token && req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    token = req.headers.authorization.slice(7).trim();
  }
  const payload = verifySessionToken(token, secret);
  if (!payload) return null;

  const user = db.prepare(
    `SELECT id, full_name, email, phone, role, ministry_title, status, bio, avatar_color, avatar_path, created_at, updated_at
     FROM users WHERE id = ?`
  ).get(payload.uid);

  if (!user || user.status !== 'active') return null;
  return user;
}

/**
 * Enforce authentication (and optional role) in route handlers.
 */
function requireAuth(req, res, db, secret, requiredRole = null) {
  const user = getAuthenticatedUser(req, db, secret);
  if (!user) {
    sendJson(res, 401, { error: 'Authentication required' });
    return null;
  }
  if (requiredRole && user.role !== requiredRole) {
    sendJson(res, 403, { error: 'Administrator privileges required' });
    return null;
  }
  return user;
}

module.exports = {
  COOKIE_NAME,
  hashPassword,
  verifyPassword,
  createSessionToken,
  verifySessionToken,
  buildSessionCookie,
  buildClearSessionCookie,
  getAuthenticatedUser,
  requireAuth
};
