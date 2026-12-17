'use strict';

const { getAuthenticatedUser, requireAuth } = require('../auth');
const { sendJson, readJsonBody, nowIso } = require('../utils');
const {
  getReminderSettings,
  getCountdownInfo,
  evaluateAndDispatchReminders,
  registerNotificationClient,
  unregisterNotificationClient
} = require('../reminders');

async function handleNotificationRoutes(req, res, pathname, _urlObj, { db, sessionSecret }) {
  // Real-time SSE notification stream for logged-in member/admin
  if (req.method === 'GET' && pathname === '/api/notifications/stream') {
    const user = getAuthenticatedUser(req, db, sessionSecret);
    if (!user) return sendJson(res, 401, { error: 'Authentication required' });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive'
    });
    res.write('event: connected\ndata: {"ok":true}\n\n');
    registerNotificationClient(res, user.id);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        unregisterNotificationClient(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unregisterNotificationClient(res);
    });
    return;
  }

  // Get current user's notifications + reminder countdown status
  if (req.method === 'GET' && pathname === '/api/notifications') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    // Ensure today's reminder window is evaluated on fetch
    evaluateAndDispatchReminders(db);

    const notifications = db.prepare(`
      SELECT * FROM notifications
      WHERE user_id = ?
      ORDER BY is_read ASC, id DESC
      LIMIT 40
    `).all(user.id);

    const unreadCount = db.prepare(`
      SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0
    `).get(user.id).cnt;

    const countdown = getCountdownInfo(db);

    // Check whether current user already paid/declared this month
    const paidRow = db.prepare(`
      SELECT status FROM contributions
      WHERE member_id = ? AND year = ? AND month = ? AND status IN ('approved', 'pending')
      LIMIT 1
    `).get(user.id, countdown.year, countdown.month);

    return sendJson(res, 200, {
      notifications,
      unread_count: unreadCount,
      countdown: {
        ...countdown,
        current_month_paid_status: paidRow ? paidRow.status : 'unpaid'
      }
    });
  }

  // Mark one notification as read
  const readMatch = pathname.match(/^\/api\/notifications\/(\d+)\/read$/);
  if (req.method === 'PATCH' && readMatch) {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;
    const id = parseInt(readMatch[1], 10);
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(id, user.id);
    return sendJson(res, 200, { ok: true });
  }

  // Mark all notifications as read
  if (req.method === 'PATCH' && pathname === '/api/notifications/read-all') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(user.id);
    return sendJson(res, 200, { ok: true });
  }

  // Reminder settings (GET for authenticated, PUT for Admin)
  if (req.method === 'GET' && pathname === '/api/reminders/settings') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;
    return sendJson(res, 200, {
      settings: getReminderSettings(db),
      countdown: getCountdownInfo(db)
    });
  }

  if (req.method === 'PUT' && pathname === '/api/reminders/settings') {
    const admin = requireAuth(req, res, db, sessionSecret, 'admin');
    if (!admin) return;
    const body = await readJsonBody(req);
    const dueDay = parseInt(body.due_day ?? 27, 10);
    const leadDays = parseInt(body.lead_days ?? 5, 10);
    const enabled = body.enabled === false || body.enabled === 0 ? 0 : 1;

    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) {
      return sendJson(res, 400, { error: 'Due day must be between 1 and 28' });
    }
    if (!Number.isInteger(leadDays) || leadDays < 1 || leadDays > 15) {
      return sendJson(res, 400, { error: 'Reminder lead days must be between 1 and 15' });
    }

    db.prepare(`
      UPDATE reminder_settings
      SET due_day = ?, lead_days = ?, enabled = ?, updated_at = ?
      WHERE id = 1
    `).run(dueDay, leadDays, enabled, nowIso());

    return sendJson(res, 200, {
      settings: getReminderSettings(db),
      countdown: getCountdownInfo(db)
    });
  }

  // Admin: trigger reminder dispatch immediately (supports optional reference_date for testing or force=true)
  if (req.method === 'POST' && pathname === '/api/reminders/trigger') {
    const admin = requireAuth(req, res, db, sessionSecret, 'admin');
    if (!admin) return;
    const body = await readJsonBody(req);
    const result = evaluateAndDispatchReminders(db, {
      force: body.force !== false,
      referenceDate: body.reference_date || undefined
    });
    return sendJson(res, 200, result);
  }

  return false;
}

module.exports = { handleNotificationRoutes };
