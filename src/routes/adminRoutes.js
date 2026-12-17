'use strict';

const { getAuthenticatedUser, requireAuth } = require('../auth');
const { sendJson, readJsonBody, nowIso } = require('../utils');
const { getCurrentEthiopianYear } = require('../ethiopianCalendar');

async function handleAdminRoutes(req, res, pathname, urlObj, { db, sessionSecret }) {
  // Public & authenticated announcements list
  if (req.method === 'GET' && pathname === '/api/announcements') {
    const user = getAuthenticatedUser(req, db, sessionSecret);
    const includeDrafts = user && user.role === 'admin' && urlObj.searchParams.get('all') === '1';

    const rows = db.prepare(`
      SELECT a.*, u.full_name AS author_name
      FROM announcements a
      JOIN users u ON u.id = a.created_by
      ${includeDrafts ? '' : 'WHERE a.is_published = 1'}
      ORDER BY a.is_pinned DESC, a.created_at DESC, a.id DESC
    `).all();

    return sendJson(res, 200, { announcements: rows });
  }

  // UC27: Manage Church Announcements (Create)
  if (req.method === 'POST' && pathname === '/api/announcements') {
    const admin = requireAuth(req, res, db, sessionSecret, 'admin');
    if (!admin) return;

    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    const content = String(body.body || '').trim();
    const priority = ['normal', 'important', 'urgent'].includes(body.priority) ? body.priority : 'normal';
    const isPinned = body.is_pinned ? 1 : 0;
    const isPublished = body.is_published === false ? 0 : 1;

    if (!title || !content) {
      return sendJson(res, 400, { error: 'Announcement title and body are required' });
    }

    const now = nowIso();
    const info = db.prepare(`
      INSERT INTO announcements (title, body, priority, is_pinned, is_published, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(title, content, priority, isPinned, isPublished, admin.id, now, now);

    const created = db.prepare(`
      SELECT a.*, u.full_name AS author_name
      FROM announcements a JOIN users u ON u.id = a.created_by
      WHERE a.id = ?
    `).get(info.lastInsertRowid);

    return sendJson(res, 201, { announcement: created });
  }

  // UC27: Manage Church Announcements (Update / Delete)
  const annMatch = pathname.match(/^\/api\/announcements\/(\d+)$/);
  if (annMatch) {
    const admin = requireAuth(req, res, db, sessionSecret, 'admin');
    if (!admin) return;
    const annId = parseInt(annMatch[1], 10);

    const existing = db.prepare('SELECT * FROM announcements WHERE id = ?').get(annId);
    if (!existing) return sendJson(res, 404, { error: 'Announcement not found' });

    if (req.method === 'PUT') {
      const body = await readJsonBody(req);
      const title = body.title !== undefined ? String(body.title).trim() : existing.title;
      const content = body.body !== undefined ? String(body.body).trim() : existing.body;
      const priority = ['normal', 'important', 'urgent'].includes(body.priority) ? body.priority : existing.priority;
      const isPinned = body.is_pinned !== undefined ? (body.is_pinned ? 1 : 0) : existing.is_pinned;
      const isPublished = body.is_published !== undefined ? (body.is_published ? 1 : 0) : existing.is_published;

      if (!title || !content) {
        return sendJson(res, 400, { error: 'Title and body cannot be empty' });
      }

      db.prepare(`
        UPDATE announcements
        SET title = ?, body = ?, priority = ?, is_pinned = ?, is_published = ?, updated_at = ?
        WHERE id = ?
      `).run(title, content, priority, isPinned, isPublished, nowIso(), annId);

      const updated = db.prepare(`
        SELECT a.*, u.full_name AS author_name
        FROM announcements a JOIN users u ON u.id = a.created_by
        WHERE a.id = ?
      `).get(annId);
      return sendJson(res, 200, { announcement: updated });
    }

    if (req.method === 'DELETE') {
      db.prepare('DELETE FROM announcements WHERE id = ?').run(annId);
      return sendJson(res, 200, { ok: true });
    }
  }

  // UC25 (View Admin Dashboard) & UC26 (<<include>> View System Statistics)
  if (req.method === 'GET' && pathname === '/api/admin/dashboard') {
    const admin = requireAuth(req, res, db, sessionSecret, 'admin');
    if (!admin) return;

    const year = parseInt(urlObj.searchParams.get('year') || String(getCurrentEthiopianYear()), 10);

    const memberStats = db.prepare(`
      SELECT
        COUNT(*) AS total_members,
        SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_members,
        SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) AS suspended_members,
        SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) AS admin_count
      FROM users
    `).get();

    const contribStats = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'approved' AND year = ? THEN amount ELSE 0 END), 0) AS approved_year_amount,
        COALESCE(SUM(CASE WHEN status = 'pending' AND year = ? THEN amount ELSE 0 END), 0) AS pending_year_amount,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_verifications_count,
        SUM(CASE WHEN status = 'approved' AND year = ? THEN 1 ELSE 0 END) AS approved_year_count
      FROM contributions
    `).get(year, year, year);

    const monthlySeries = db.prepare(`
      SELECT month,
        COALESCE(SUM(CASE WHEN status = 'approved' THEN amount ELSE 0 END), 0) AS approved_amount,
        COALESCE(SUM(CASE WHEN status = 'pending' THEN amount ELSE 0 END), 0) AS pending_amount
      FROM contributions
      WHERE year = ?
      GROUP BY month
      ORDER BY month ASC
    `).all(year);

    const mediaStats = db.prepare(`
      SELECT
        COUNT(*) AS total_media,
        SUM(CASE WHEN media_type = 'hymn' THEN 1 ELSE 0 END) AS hymns_count,
        COALESCE(SUM(play_count), 0) AS total_plays
      FROM media_items
    `).get();

    const chatCount = db.prepare('SELECT COUNT(*) AS total_messages FROM chat_messages').get().total_messages;
    const announcementCount = db.prepare('SELECT COUNT(*) AS total_announcements FROM announcements WHERE is_published = 1').get().total_announcements;

    const pendingQueue = db.prepare(`
      SELECT c.*, u.full_name AS member_name, u.email AS member_email
      FROM contributions c
      JOIN users u ON u.id = c.member_id
      WHERE c.status = 'pending'
      ORDER BY c.declared_at ASC
      LIMIT 8
    `).all();

    const settingRow = db.prepare('SELECT * FROM contribution_settings WHERE year = ?').get(year)
      || db.prepare('SELECT * FROM contribution_settings ORDER BY year DESC LIMIT 1').get()
      || { year, monthly_amount: 500, currency: 'ETB' };

    return sendJson(res, 200, {
      year,
      setting: settingRow,
      stats: {
        members: memberStats,
        contributions: contribStats,
        media: mediaStats,
        chat_messages: chatCount,
        published_announcements: announcementCount
      },
      monthly_series: monthlySeries,
      pending_queue: pendingQueue
    });
  }

  // Global Header Search across announcements, media/hymns, chat, and (for admin) members
  if (req.method === 'GET' && pathname === '/api/search') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    const q = (urlObj.searchParams.get('q') || '').trim();
    if (!q) {
      return sendJson(res, 200, { announcements: [], media: [], messages: [], members: [] });
    }
    const like = `%${q}%`;

    const announcements = db.prepare(`
      SELECT id, title, priority, created_at
      FROM announcements
      WHERE is_published = 1 AND (title LIKE ? OR body LIKE ?)
      ORDER BY id DESC LIMIT 6
    `).all(like, like);

    const media = db.prepare(`
      SELECT id, title, media_type, category, hymn_number
      FROM media_items
      WHERE title LIKE ? OR description LIKE ? OR lyrics LIKE ? OR hymn_number LIKE ?
      ORDER BY id DESC LIMIT 8
    `).all(like, like, like, like);

    const messages = db.prepare(`
      SELECT m.id, m.channel_id, m.content, m.created_at, u.full_name AS sender_name
      FROM chat_messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.content LIKE ?
      ORDER BY m.id DESC LIMIT 6
    `).all(like);

    const members = user.role === 'admin'
      ? db.prepare(`
          SELECT id, full_name, email, role, ministry_title, status
          FROM users
          WHERE full_name LIKE ? OR email LIKE ? OR phone LIKE ? OR ministry_title LIKE ?
          ORDER BY full_name ASC LIMIT 6
        `).all(like, like, like, like)
      : [];

    return sendJson(res, 200, { announcements, media, messages, members });
  }

  return false;
}

module.exports = { handleAdminRoutes };
