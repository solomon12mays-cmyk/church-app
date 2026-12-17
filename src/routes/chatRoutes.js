'use strict';

const { requireAuth, getAuthenticatedUser } = require('../auth');
const { sendJson, readJsonBody, nowIso } = require('../utils');

const sseClients = new Set();

function broadcastChatEvent(eventName, payload) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

async function handleChatRoutes(req, res, pathname, urlObj, { db, sessionSecret }) {
  // Real-time SSE stream for Church Chat (UC18 / UC20)
  if (req.method === 'GET' && pathname === '/api/chat/stream') {
    const user = getAuthenticatedUser(req, db, sessionSecret);
    if (!user) {
      return sendJson(res, 401, { error: 'Authentication required' });
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive'
    });
    res.write('event: connected\ndata: {"ok":true}\n\n');
    sseClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
    return;
  }

  // UC18: Access Church Chat - List Channels
  if (req.method === 'GET' && pathname === '/api/chat/channels') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    const channels = db.prepare(`
      SELECT c.*,
        (SELECT COUNT(*) FROM chat_messages m WHERE m.channel_id = c.id) AS message_count,
        (SELECT MAX(m.created_at) FROM chat_messages m WHERE m.channel_id = c.id) AS last_message_at
      FROM chat_channels c
      ORDER BY c.id ASC
    `).all();

    return sendJson(res, 200, { channels });
  }

  // UC20: View Messages in a channel
  const channelMsgMatch = pathname.match(/^\/api\/chat\/channels\/(\d+)\/messages$/);
  if (req.method === 'GET' && channelMsgMatch) {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    const channelId = parseInt(channelMsgMatch[1], 10);
    const channel = db.prepare('SELECT * FROM chat_channels WHERE id = ?').get(channelId);
    if (!channel) {
      return sendJson(res, 404, { error: 'Channel not found' });
    }

    const limit = Math.min(parseInt(urlObj.searchParams.get('limit') || '100', 10), 200);
    const messages = db.prepare(`
      SELECT m.*, u.full_name AS sender_name, u.role AS sender_role, u.ministry_title AS sender_ministry, u.avatar_color, u.avatar_path
      FROM chat_messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.channel_id = ?
      ORDER BY m.id DESC
      LIMIT ?
    `).all(channelId, limit).reverse();

    return sendJson(res, 200, { channel, messages });
  }

  // UC19: Send Message
  if (req.method === 'POST' && channelMsgMatch) {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    const channelId = parseInt(channelMsgMatch[1], 10);
    const channel = db.prepare('SELECT * FROM chat_channels WHERE id = ?').get(channelId);
    if (!channel) {
      return sendJson(res, 404, { error: 'Channel not found' });
    }

    const body = await readJsonBody(req);
    const content = String(body.content || '').trim();
    if (!content) {
      return sendJson(res, 400, { error: 'Message content cannot be empty' });
    }
    if (content.length > 2000) {
      return sendJson(res, 400, { error: 'Message exceeds 2000 characters' });
    }

    const now = nowIso();
    const info = db.prepare(`
      INSERT INTO chat_messages (channel_id, sender_id, content, is_pinned, created_at)
      VALUES (?, ?, ?, 0, ?)
    `).run(channelId, user.id, content, now);

    const message = db.prepare(`
      SELECT m.*, u.full_name AS sender_name, u.role AS sender_role, u.ministry_title AS sender_ministry, u.avatar_color, u.avatar_path
      FROM chat_messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.id = ?
    `).get(info.lastInsertRowid);

    broadcastChatEvent('message', { channel_id: channelId, message });
    return sendJson(res, 201, { message });
  }

  // Admin moderation: pin or delete a chat message
  const msgMatch = pathname.match(/^\/api\/chat\/messages\/(\d+)$/);
  if (msgMatch) {
    const msgId = parseInt(msgMatch[1], 10);
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    const existing = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(msgId);
    if (!existing) {
      return sendJson(res, 404, { error: 'Message not found' });
    }

    if (req.method === 'PATCH') {
      if (user.role !== 'admin') {
        return sendJson(res, 403, { error: 'Administrator privileges required' });
      }
      const body = await readJsonBody(req);
      const isPinned = body.is_pinned ? 1 : 0;
      db.prepare('UPDATE chat_messages SET is_pinned = ? WHERE id = ?').run(isPinned, msgId);
      broadcastChatEvent('pin', { channel_id: existing.channel_id, id: msgId, is_pinned: isPinned });
      return sendJson(res, 200, { ok: true, is_pinned: isPinned });
    }

    if (req.method === 'DELETE') {
      if (user.role !== 'admin' && existing.sender_id !== user.id) {
        return sendJson(res, 403, { error: 'You can only delete your own messages' });
      }
      db.prepare('DELETE FROM chat_messages WHERE id = ?').run(msgId);
      broadcastChatEvent('delete', { channel_id: existing.channel_id, id: msgId });
      return sendJson(res, 200, { ok: true });
    }
  }

  return false;
}

module.exports = { handleChatRoutes };
