'use strict';

const path = require('node:path');
const { requireAuth } = require('../auth');
const {
  sendJson,
  readJsonBody,
  readMultipartBody,
  saveUploadedFile,
  nowIso
} = require('../utils');

const MEDIA_EXTS = [
  '.mp3', '.wav', '.ogg', '.m4a',
  '.mp4', '.webm',
  '.jpg', '.jpeg', '.png', '.gif', '.webp',
  '.pdf', '.txt'
];

async function handleMediaRoutes(req, res, pathname, urlObj, { db, sessionSecret, uploadDir }) {
  // UC22: View / Play Media - List media & hymns
  if (req.method === 'GET' && pathname === '/api/media') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    const mediaType = urlObj.searchParams.get('type') || '';
    const category = urlObj.searchParams.get('category') || '';
    const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();

    const rows = db.prepare(`
      SELECT m.*, u.full_name AS uploader_name, u.role AS uploader_role
      FROM media_items m
      JOIN users u ON u.id = m.uploaded_by
      ORDER BY m.is_featured DESC, m.created_at DESC, m.id DESC
    `).all();

    const filtered = rows.filter((item) => {
      if (mediaType && item.media_type !== mediaType) return false;
      if (category && item.category !== category) return false;
      if (q) {
        const hay = `${item.title} ${item.description} ${item.lyrics} ${item.hymn_number} ${item.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return sendJson(res, 200, { media: filtered });
  }

  // UC21 & UC24: Upload Media & Upload Hymns and Lyrics (<<extend>> Upload Media)
  if (req.method === 'POST' && pathname === '/api/media') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    const contentType = req.headers['content-type'] || '';
    let fields = {};
    let filePath = '';
    let mimeType = '';

    if (contentType.includes('multipart/form-data')) {
      const parsed = await readMultipartBody(req);
      fields = parsed.fields;
      if (parsed.files.file) {
        const saved = saveUploadedFile(parsed.files.file, path.join(uploadDir, 'media'), MEDIA_EXTS);
        if (saved) {
          filePath = `/uploads/media/${saved}`;
          mimeType = parsed.files.file.contentType || '';
        }
      }
    } else {
      fields = await readJsonBody(req);
    }

    const title = String(fields.title || '').trim();
    const mediaType = String(fields.media_type || 'audio').trim().toLowerCase();
    const category = String(fields.category || (mediaType === 'hymn' ? 'Hymn' : 'General')).trim();
    const description = String(fields.description || '').trim();
    const lyrics = String(fields.lyrics || '').trim();
    const hymnNumber = String(fields.hymn_number || '').trim();
    const hymnKey = String(fields.hymn_key || '').trim();
    const isFeatured = user.role === 'admin' && (fields.is_featured === '1' || fields.is_featured === true || fields.is_featured === 'true') ? 1 : 0;

    if (!title || title.length < 2) {
      return sendJson(res, 400, { error: 'Media title is required' });
    }
    if (!['audio', 'video', 'image', 'document', 'hymn'].includes(mediaType)) {
      return sendJson(res, 400, { error: 'Invalid media_type' });
    }
    // UC24: Uploading Hymns and Lyrics is an Admin-extended capability or lyrics-required check
    if (mediaType === 'hymn' && user.role !== 'admin') {
      return sendJson(res, 403, { error: 'Only administrators can publish official hymns and lyrics' });
    }
    if (mediaType === 'hymn' && !lyrics) {
      return sendJson(res, 400, { error: 'Lyrics text is required when uploading a hymn' });
    }
    if (mediaType !== 'hymn' && !filePath && !lyrics) {
      return sendJson(res, 400, { error: 'Please attach a media file or text content' });
    }

    const now = nowIso();
    const info = db.prepare(`
      INSERT INTO media_items (title, media_type, category, description, file_path, mime_type, lyrics, hymn_number, hymn_key, uploaded_by, is_featured, play_count, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(title, mediaType, category, description, filePath, mimeType, lyrics, hymnNumber, hymnKey, user.id, isFeatured, now);

    const created = db.prepare(`
      SELECT m.*, u.full_name AS uploader_name, u.role AS uploader_role
      FROM media_items m JOIN users u ON u.id = m.uploaded_by
      WHERE m.id = ?
    `).get(info.lastInsertRowid);

    return sendJson(res, 201, { media: created });
  }

  const itemMatch = pathname.match(/^\/api\/media\/(\d+)(?:\/(play))?$/);
  if (!itemMatch) return false;

  const mediaId = parseInt(itemMatch[1], 10);
  const action = itemMatch[2] || null;

  // UC22: Track Play / View Count
  if (req.method === 'POST' && action === 'play') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;
    db.prepare('UPDATE media_items SET play_count = play_count + 1 WHERE id = ?').run(mediaId);
    const updated = db.prepare('SELECT id, play_count FROM media_items WHERE id = ?').get(mediaId);
    if (!updated) return sendJson(res, 404, { error: 'Media item not found' });
    return sendJson(res, 200, updated);
  }

  // UC23: Manage Media Content (Admin Edit)
  if (req.method === 'PUT' && !action) {
    const admin = requireAuth(req, res, db, sessionSecret, 'admin');
    if (!admin) return;

    const existing = db.prepare('SELECT * FROM media_items WHERE id = ?').get(mediaId);
    if (!existing) return sendJson(res, 404, { error: 'Media item not found' });

    const body = await readJsonBody(req);
    const title = body.title !== undefined ? String(body.title).trim() : existing.title;
    const category = body.category !== undefined ? String(body.category).trim() : existing.category;
    const description = body.description !== undefined ? String(body.description).trim() : existing.description;
    const lyrics = body.lyrics !== undefined ? String(body.lyrics).trim() : existing.lyrics;
    const hymnNumber = body.hymn_number !== undefined ? String(body.hymn_number).trim() : existing.hymn_number;
    const hymnKey = body.hymn_key !== undefined ? String(body.hymn_key).trim() : existing.hymn_key;
    const isFeatured = body.is_featured !== undefined ? (body.is_featured ? 1 : 0) : existing.is_featured;

    if (!title) return sendJson(res, 400, { error: 'Title cannot be empty' });

    db.prepare(`
      UPDATE media_items
      SET title = ?, category = ?, description = ?, lyrics = ?, hymn_number = ?, hymn_key = ?, is_featured = ?
      WHERE id = ?
    `).run(title, category, description, lyrics, hymnNumber, hymnKey, isFeatured, mediaId);

    const updated = db.prepare(`
      SELECT m.*, u.full_name AS uploader_name, u.role AS uploader_role
      FROM media_items m JOIN users u ON u.id = m.uploaded_by
      WHERE m.id = ?
    `).get(mediaId);
    return sendJson(res, 200, { media: updated });
  }

  // UC23: Manage Media Content (Admin Delete)
  if (req.method === 'DELETE' && !action) {
    const admin = requireAuth(req, res, db, sessionSecret, 'admin');
    if (!admin) return;

    const existing = db.prepare('SELECT id FROM media_items WHERE id = ?').get(mediaId);
    if (!existing) return sendJson(res, 404, { error: 'Media item not found' });

    db.prepare('DELETE FROM media_items WHERE id = ?').run(mediaId);
    return sendJson(res, 200, { ok: true });
  }

  return false;
}

module.exports = { handleMediaRoutes };
