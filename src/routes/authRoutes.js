'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const {
  hashPassword,
  verifyPassword,
  createSessionToken,
  buildSessionCookie,
  buildClearSessionCookie,
  getAuthenticatedUser,
  requireAuth
} = require('../auth');
const { sendJson, readJsonBody, readMultipartBody, saveUploadedFile, nowIso } = require('../utils');

const AVATAR_COLORS = ['#7B1E3B', '#1F5E5B', '#9A6B16', '#2C4A7A', '#5B3A70', '#8C3B1F'];
const AVATAR_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];

async function handleAuthRoutes(req, res, pathname, { db, sessionSecret, uploadDir }) {
  // GET /api/auth/me
  if (req.method === 'GET' && pathname === '/api/auth/me') {
    const user = getAuthenticatedUser(req, db, sessionSecret);
    return sendJson(res, 200, { user: user || null });
  }

  // UC1: Register Account (Visitor)
  if (req.method === 'POST' && pathname === '/api/auth/register') {
    const body = await readJsonBody(req);
    const fullName = String(body.full_name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const password = String(body.password || '');

    if (!fullName || fullName.length < 2) {
      return sendJson(res, 400, { error: 'Full name is required (at least 2 characters)' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendJson(res, 400, { error: 'Valid email address is required' });
    }
    if (password.length < 6) {
      return sendJson(res, 400, { error: 'Password must be at least 6 characters' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return sendJson(res, 409, { error: 'An account with this email already exists' });
    }

    const now = nowIso();
    const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const info = db.prepare(`
      INSERT INTO users (full_name, email, phone, password_hash, role, ministry_title, status, bio, avatar_color, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'member', 'Member', 'active', '', ?, ?, ?)
    `).run(fullName, email, phone, hashPassword(password), color, now, now);

    const user = db.prepare(
      `SELECT id, full_name, email, phone, role, ministry_title, status, bio, avatar_color, avatar_path, created_at, updated_at
       FROM users WHERE id = ?`
    ).get(info.lastInsertRowid);

    const token = createSessionToken(user, sessionSecret);
    return sendJson(res, 201, { user, token }, { 'Set-Cookie': buildSessionCookie(token) });
  }

  // UC2: Login (Visitor / Member / Admin)
  if (req.method === 'POST' && pathname === '/api/auth/login') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!email || !password) {
      return sendJson(res, 400, { error: 'Email and password are required' });
    }

    const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      return sendJson(res, 401, { error: 'Invalid email or password' });
    }

    if (userRow.status !== 'active') {
      return sendJson(res, 403, { error: 'Your account is currently suspended. Please contact a church administrator.' });
    }

    const { password_hash: _pw, ...user } = userRow;
    const token = createSessionToken(user, sessionSecret);
    return sendJson(res, 200, { user, token }, { 'Set-Cookie': buildSessionCookie(token) });
  }

  // UC3: Logout (Member / Admin)
  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildClearSessionCookie() });
  }

  // UC4: Reset Password - Step 1: Request reset code
  if (req.method === 'POST' && pathname === '/api/auth/reset-password/request') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    if (!email) {
      return sendJson(res, 400, { error: 'Email is required' });
    }

    const user = db.prepare('SELECT id, email, full_name, status FROM users WHERE email = ?').get(email);
    if (!user) {
      // Return generic success message without leaking existence, unless local demo is needed
      return sendJson(res, 200, {
        ok: true,
        message: 'If an account matches this email, a reset verification code has been issued.'
      });
    }

    const code = String(crypto.randomInt(100000, 999999));
    const tokenHash = crypto.createHash('sha256').update(code).digest('hex');
    const now = nowIso();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    db.prepare('INSERT INTO password_resets (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
      user.id,
      tokenHash,
      expiresAt,
      now
    );

    // Since this is an offline-capable self-hosted PWA without external SMTP,
    // return the generated 6-digit verification code so the user can complete reset locally.
    return sendJson(res, 200, {
      ok: true,
      message: 'Verification code generated (valid for 15 minutes).',
      reset_code: code
    });
  }

  // UC4: Reset Password - Step 2: Confirm reset code & update password
  if (req.method === 'POST' && pathname === '/api/auth/reset-password/confirm') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    const newPassword = String(body.new_password || '');

    if (!email || !code || newPassword.length < 6) {
      return sendJson(res, 400, { error: 'Email, 6-digit code, and new password (min 6 chars) are required' });
    }

    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (!user) {
      return sendJson(res, 400, { error: 'Invalid email or reset code' });
    }

    const tokenHash = crypto.createHash('sha256').update(code).digest('hex');
    const resetRow = db.prepare(`
      SELECT * FROM password_resets
      WHERE user_id = ? AND token_hash = ? AND used_at IS NULL
      ORDER BY id DESC LIMIT 1
    `).get(user.id, tokenHash);

    if (!resetRow || new Date(resetRow.expires_at).getTime() < Date.now()) {
      return sendJson(res, 400, { error: 'Reset code is invalid or expired' });
    }

    const now = nowIso();
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      now,
      user.id
    );
    db.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(now, resetRow.id);

    return sendJson(res, 200, { ok: true, message: 'Password has been reset successfully.' });
  }

  // UC5: Manage Profile (update own profile + optional profile photo upload)
  if (req.method === 'PUT' && pathname === '/api/auth/profile') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    const contentType = req.headers['content-type'] || '';
    let body = {};
    let avatarPath = user.avatar_path || '';

    if (contentType.includes('multipart/form-data')) {
      const parsed = await readMultipartBody(req);
      body = parsed.fields;
      if (parsed.files.avatar) {
        const saved = saveUploadedFile(parsed.files.avatar, path.join(uploadDir, 'avatars'), AVATAR_EXTS);
        if (saved) avatarPath = `/uploads/avatars/${saved}`;
      }
    } else {
      body = await readJsonBody(req);
    }

    if (body.remove_avatar === '1' || body.remove_avatar === true) {
      avatarPath = '';
    }

    const fullName = body.full_name !== undefined ? String(body.full_name).trim() : user.full_name;
    const phone = body.phone !== undefined ? String(body.phone).trim() : user.phone;
    const bio = body.bio !== undefined ? String(body.bio).trim() : user.bio;
    const avatarColor = body.avatar_color !== undefined ? String(body.avatar_color).trim() : user.avatar_color;

    if (!fullName || fullName.length < 2) {
      return sendJson(res, 400, { error: 'Full name must be at least 2 characters' });
    }

    const now = nowIso();
    db.prepare(`
      UPDATE users SET full_name = ?, phone = ?, bio = ?, avatar_color = ?, avatar_path = ?, updated_at = ?
      WHERE id = ?
    `).run(fullName, phone, bio, avatarColor || user.avatar_color, avatarPath, now, user.id);

    const updated = db.prepare(
      `SELECT id, full_name, email, phone, role, ministry_title, status, bio, avatar_color, avatar_path, created_at, updated_at
       FROM users WHERE id = ?`
    ).get(user.id);

    return sendJson(res, 200, { user: updated });
  }

  // UC5: Change Password while authenticated
  if (req.method === 'PUT' && pathname === '/api/auth/password') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    const body = await readJsonBody(req);
    const currentPassword = String(body.current_password || '');
    const newPassword = String(body.new_password || '');

    if (!currentPassword || newPassword.length < 6) {
      return sendJson(res, 400, { error: 'Current password and new password (min 6 chars) are required' });
    }

    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
    if (!verifyPassword(currentPassword, row.password_hash)) {
      return sendJson(res, 400, { error: 'Current password is incorrect' });
    }

    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      nowIso(),
      user.id
    );
    return sendJson(res, 200, { ok: true, message: 'Password updated successfully' });
  }

  return false;
}

module.exports = { handleAuthRoutes };
