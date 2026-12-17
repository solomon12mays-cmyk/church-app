'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

/**
 * Send a JSON HTTP response.
 */
function sendJson(res, statusCode, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(payload);
}

/**
 * Read the full request body up to maxBytes.
 */
function readBodyBuffer(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * Parse JSON request body safely.
 */
async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const buf = await readBodyBuffer(req, maxBytes);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { statusCode: 400 });
  }
}

/**
 * Parse multipart/form-data cleanly using Buffer boundaries so binary uploads stay intact.
 * Returns { fields: Record<string, string>, files: Record<string, { filename, contentType, data }> }.
 */
async function readMultipartBody(req, maxBytes = 25 * 1024 * 1024) {
  const contentType = req.headers['content-type'] || '';
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!match) {
    throw Object.assign(new Error('Missing multipart boundary'), { statusCode: 400 });
  }
  const boundary = match[1] || match[2];
  const raw = await readBodyBuffer(req, maxBytes);

  const boundaryBuf = Buffer.from(`--${boundary}`);
  const headerSep = Buffer.from('\r\n\r\n');
  const fields = {};
  const files = {};

  let pos = raw.indexOf(boundaryBuf);
  while (pos !== -1) {
    const partStart = pos + boundaryBuf.length;
    // Check closing '--'
    if (raw.subarray(partStart, partStart + 2).equals(Buffer.from('--'))) {
      break;
    }
    // Skip leading CRLF
    const contentOffset = raw.subarray(partStart, partStart + 2).equals(Buffer.from('\r\n'))
      ? partStart + 2
      : partStart;

    const nextBoundary = raw.indexOf(boundaryBuf, contentOffset);
    if (nextBoundary === -1) break;

    // Trim trailing CRLF before next boundary
    let partEnd = nextBoundary;
    if (partEnd >= 2 && raw[partEnd - 2] === 13 && raw[partEnd - 1] === 10) {
      partEnd -= 2;
    }

    const part = raw.subarray(contentOffset, partEnd);
    const sepIdx = part.indexOf(headerSep);
    if (sepIdx !== -1) {
      const headerText = part.subarray(0, sepIdx).toString('utf8');
      const body = part.subarray(sepIdx + 4);

      const dispMatch = headerText.match(/Content-Disposition:\s*form-data;\s*([^\r\n]+)/i);
      if (dispMatch) {
        const nameMatch = dispMatch[1].match(/name="([^"]+)"/i);
        const fileMatch = dispMatch[1].match(/filename="([^"]*)"/i);
        const typeMatch = headerText.match(/Content-Type:\s*([^\r\n]+)/i);
        const fieldName = nameMatch ? nameMatch[1] : null;

        if (fieldName) {
          if (fileMatch && fileMatch[1]) {
            files[fieldName] = {
              filename: path.basename(fileMatch[1]),
              contentType: typeMatch ? typeMatch[1].trim() : 'application/octet-stream',
              data: body
            };
          } else if (!fileMatch) {
            fields[fieldName] = body.toString('utf8');
          }
        }
      }
    }
    pos = nextBoundary;
  }

  return { fields, files };
}

/**
 * Save an uploaded file safely into uploadDir with a sanitized random filename.
 */
function saveUploadedFile(fileObj, uploadDir, allowedExts = null) {
  if (!fileObj || !fileObj.data || !fileObj.data.length) return '';
  const ext = path.extname(fileObj.filename || '').toLowerCase();
  if (allowedExts && !allowedExts.includes(ext)) {
    throw Object.assign(
      new Error(`Unsupported file type "${ext || 'unknown'}". Allowed: ${allowedExts.join(', ')}`),
      { statusCode: 400 }
    );
  }
  fs.mkdirSync(uploadDir, { recursive: true });
  const safeName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  const fullPath = path.join(uploadDir, safeName);
  fs.writeFileSync(fullPath, fileObj.data);
  return safeName;
}

/**
 * Parse cookies from HTTP Cookie header.
 */
function parseCookies(req) {
  const header = req.headers.cookie || '';
  const result = {};
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

/**
 * Escape CSV cell safely (also protects against spreadsheet formula injection).
 */
function csvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8'
};

/**
 * Serve static files with HTTP Range support for audio/video playback.
 */
function serveStaticFile(req, res, filePath) {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const range = req.headers.range;

  if (range) {
    const match = range.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
      if (start >= stat.size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': contentType
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }
  }

  const headers = {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes'
  };
  if (path.basename(filePath) === 'sw.js') {
    headers['Cache-Control'] = 'no-cache';
  }
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
}

function nowIso() {
  return new Date().toISOString();
}

module.exports = {
  sendJson,
  readJsonBody,
  readMultipartBody,
  saveUploadedFile,
  parseCookies,
  csvCell,
  serveStaticFile,
  nowIso
};
