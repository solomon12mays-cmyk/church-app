'use strict';

const { hashPassword, requireAuth } = require('../auth');
const { sendJson, readJsonBody, nowIso } = require('../utils');

async function handleMemberRoutes(req, res, pathname, urlObj, { db, sessionSecret }) {
  // UC6: View Members (Admin)
  if (req.method === 'GET' && pathname === '/api/members') {
    const admin = requireAuth(req, res, db, sessionSecret, 'admin');
    if (!admin) return;

    const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
    const roleFilter = urlObj.searchParams.get('role') || '';
    const statusFilter = urlObj.searchParams.get('status') || '';

    const rows = db.prepare(`
      SELECT u.id, u.full_name, u.email, u.phone, u.role, u.ministry_title, u.status, u.bio, u.avatar_color, u.avatar_path, u.created_at, u.updated_at,
        COALESCE((SELECT SUM(c.amount) FROM contributions c WHERE c.member_id = u.id AND c.status = 'approved'), 0) AS total_approved_amount,
        COALESCE((SELECT COUNT(*) FROM contributions c WHERE c.member_id = u.id AND c.status = 'pending'), 0) AS pending_count
      FROM users u
      ORDER BY u.role DESC, u.full_name ASC
    `).all();

    const filtered = rows.filter((m) => {
      if (roleFilter && m.role !== roleFilter) return false;
      if (statusFilter && m.status !== statusFilter) return false;
      if (q) {
        const hay = `${m.full_name} ${m.email} ${m.phone} ${m.ministry_title}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return sendJson(res, 200, { members: filtered });
  }

  // UC7: Create Member Account (Admin)
  if (req.method === 'POST' && pathname === '/api/members') {
    const admin = requireAuth(req, res, db, sessionSecret, 'admin');
    if (!admin) return;

    const body = await readJsonBody(req);
    const fullName = String(body.full_name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const password = String(body.password || 'Member@123');
    const role = body.role === 'admin' ? 'admin' : 'member';
    const ministryTitle = String(body.ministry_title || 'Member').trim();

    if (!fullName || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendJson(res, 400, { error: 'Valid full name and email are required' });
    }
    if (password.length < 6) {
      return sendJson(res, 400, { error: 'Password must be at least 6 characters' });
    }

    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (exists) {
      return sendJson(res, 409, { error: 'Email already registered' });
    }

    const now = nowIso();
    const info = db.prepare(`
      INSERT INTO users (full_name, email, phone, password_hash, role, ministry_title, status, bio, avatar_color, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', '', '#1F5E5B', ?, ?)
    `).run(fullName, email, phone, hashPassword(password), role, ministryTitle, now, now);

    const member = db.prepare(
      `SELECT id, full_name, email, phone, role, ministry_title, status, bio, avatar_color, created_at, updated_at
       FROM users WHERE id = ?`
    ).get(info.lastInsertRowid);

    return sendJson(res, 201, { member });
  }

  // Match /api/members/:id and sub-actions
  const memberMatch = pathname.match(/^\/api\/members\/(\d+)(?:\/(role|status))?$/);
  if (!memberMatch) return false;

  const targetId = parseInt(memberMatch[1], 10);
  const action = memberMatch[2] || null;

  const admin = requireAuth(req, res, db, sessionSecret, 'admin');
  if (!admin) return;

  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
  if (!target) {
    return sendJson(res, 404, { error: 'Member not found' });
  }

  // UC7: Update Member Account
  if (req.method === 'PUT' && !action) {
    const body = await readJsonBody(req);
    const fullName = body.full_name !== undefined ? String(body.full_name).trim() : target.full_name;
    const phone = body.phone !== undefined ? String(body.phone).trim() : target.phone;
    const ministryTitle = body.ministry_title !== undefined ? String(body.ministry_title).trim() : target.ministry_title;
    const bio = body.bio !== undefined ? String(body.bio).trim() : target.bio;

    if (!fullName || fullName.length < 2) {
      return sendJson(res, 400, { error: 'Full name must be at least 2 characters' });
    }

    const now = nowIso();
    db.prepare(`
      UPDATE users SET full_name = ?, phone = ?, ministry_title = ?, bio = ?, updated_at = ?
      WHERE id = ?
    `).run(fullName, phone, ministryTitle || 'Member', bio, now, targetId);

    if (body.new_password && String(body.new_password).length >= 6) {
      db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
        hashPassword(String(body.new_password)),
        now,
        targetId
      );
    }

    const updated = db.prepare(
      `SELECT id, full_name, email, phone, role, ministry_title, status, bio, avatar_color, created_at, updated_at
       FROM users WHERE id = ?`
    ).get(targetId);
    return sendJson(res, 200, { member: updated });
  }

  // UC7: Delete Member Account
  if (req.method === 'DELETE' && !action) {
    if (targetId === admin.id) {
      return sendJson(res, 400, { error: 'You cannot delete your own administrator account' });
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
    return sendJson(res, 200, { ok: true });
  }

  // UC8: Assign Member Role
  if (req.method === 'PATCH' && action === 'role') {
    const body = await readJsonBody(req);
    const role = body.role;
    const ministryTitle = body.ministry_title !== undefined ? String(body.ministry_title).trim() : target.ministry_title;

    if (role !== 'member' && role !== 'admin') {
      return sendJson(res, 400, { error: 'Role must be "member" or "admin"' });
    }
    if (targetId === admin.id && role !== 'admin') {
      return sendJson(res, 400, { error: 'You cannot demote your own administrator account' });
    }

    db.prepare('UPDATE users SET role = ?, ministry_title = ?, updated_at = ? WHERE id = ?').run(
      role,
      ministryTitle || (role === 'admin' ? 'Administrator' : 'Member'),
      nowIso(),
      targetId
    );

    const updated = db.prepare(
      `SELECT id, full_name, email, phone, role, ministry_title, status, bio, avatar_color, created_at, updated_at
       FROM users WHERE id = ?`
    ).get(targetId);
    return sendJson(res, 200, { member: updated });
  }

  // UC9: Suspend / Activate Member
  if (req.method === 'PATCH' && action === 'status') {
    const body = await readJsonBody(req);
    const status = body.status;
    if (status !== 'active' && status !== 'suspended') {
      return sendJson(res, 400, { error: 'Status must be "active" or "suspended"' });
    }
    if (targetId === admin.id && status === 'suspended') {
      return sendJson(res, 400, { error: 'You cannot suspend your own administrator account' });
    }

    db.prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), targetId);

    const updated = db.prepare(
      `SELECT id, full_name, email, phone, role, ministry_title, status, bio, avatar_color, created_at, updated_at
       FROM users WHERE id = ?`
    ).get(targetId);
    return sendJson(res, 200, { member: updated });
  }

  return false;
}

module.exports = { handleMemberRoutes };
