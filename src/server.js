'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { URL } = require('node:url');

const { initDatabase, getSessionSecret } = require('./db');
const { sendJson, serveStaticFile } = require('./utils');
const { handleAuthRoutes } = require('./routes/authRoutes');
const { handleMemberRoutes } = require('./routes/memberRoutes');
const { handleContributionRoutes } = require('./routes/contributionRoutes');
const { handleChatRoutes } = require('./routes/chatRoutes');
const { handleMediaRoutes } = require('./routes/mediaRoutes');
const { handleAdminRoutes } = require('./routes/adminRoutes');
const { handleNotificationRoutes } = require('./routes/notificationRoutes');
const { evaluateAndDispatchReminders } = require('./reminders');

function createApp(options = {}) {
  const rootDir = options.rootDir || path.resolve(__dirname, '..');
  const dataDir = options.dataDir || process.env.DATA_DIR || path.join(rootDir, 'data');
  const dbPath = options.dbPath || path.join(dataDir, 'church.db');
  const uploadDir = options.uploadDir || path.join(dataDir, 'uploads');
  const publicDir = options.publicDir || path.join(rootDir, 'public');
  const pkgVersion = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')).version || '1.1.0';
    } catch {
      return '1.1.0';
    }
  })();
  const appVersion = options.appVersion || pkgVersion;

  fs.mkdirSync(uploadDir, { recursive: true });
  const db = initDatabase(dbPath);
  const sessionSecret = options.sessionSecret || getSessionSecret(dataDir);

  const ctx = { db, sessionSecret, uploadDir, publicDir };

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = decodeURIComponent(urlObj.pathname);

      // Health & App Version endpoints (used by installed PWAs to prompt for updates)
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { status: 'ok', version: appVersion, app: '፳፯ • 27' });
      }
      if (req.method === 'GET' && pathname === '/api/version') {
        return sendJson(res, 200, { version: appVersion, name: '፳፯ • 27' });
      }

      // API routing
      if (pathname.startsWith('/api/')) {
        const handled =
          (await handleAuthRoutes(req, res, pathname, ctx)) !== false ||
          (await handleMemberRoutes(req, res, pathname, urlObj, ctx)) !== false ||
          (await handleContributionRoutes(req, res, pathname, urlObj, ctx)) !== false ||
          (await handleChatRoutes(req, res, pathname, urlObj, ctx)) !== false ||
          (await handleMediaRoutes(req, res, pathname, urlObj, ctx)) !== false ||
          (await handleAdminRoutes(req, res, pathname, urlObj, ctx)) !== false ||
          (await handleNotificationRoutes(req, res, pathname, urlObj, ctx)) !== false;

        if (!handled && !res.writableEnded) {
          return sendJson(res, 404, { error: 'API route not found' });
        }
        return;
      }

      // Uploaded files (/uploads/...)
      if (pathname.startsWith('/uploads/')) {
        const relPath = pathname.slice('/uploads/'.length);
        const safeTarget = path.resolve(uploadDir, relPath);
        if (!safeTarget.startsWith(path.resolve(uploadDir) + path.sep)) {
          res.writeHead(403);
          return res.end('Forbidden');
        }
        return serveStaticFile(req, res, safeTarget);
      }

      // Static PWA assets from public/
      const cleanRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const targetFile = path.resolve(publicDir, cleanRel);
      if (targetFile.startsWith(path.resolve(publicDir)) && fs.existsSync(targetFile) && fs.statSync(targetFile).isFile()) {
        return serveStaticFile(req, res, targetFile);
      }

      // SPA fallback to index.html for client-side routes
      return serveStaticFile(req, res, path.join(publicDir, 'index.html'));
    } catch (err) {
      if (res.writableEnded) return;
      const status = err.statusCode || 500;
      sendJson(res, status, { error: err.message || 'Internal server error' });
    }
  });

  // Evaluate 27th-day monthly reminders on startup and hourly
  evaluateAndDispatchReminders(db);
  const reminderTimer = setInterval(() => {
    try {
      evaluateAndDispatchReminders(db);
    } catch {
      // ignore transient error
    }
  }, 60 * 60 * 1000);
  if (typeof reminderTimer.unref === 'function') reminderTimer.unref();

  server.closeDb = () => {
    clearInterval(reminderTimer);
    try {
      db.close();
    } catch {
      // ignore
    }
  };

  return { server, db, ctx };
}

if (require.main === module) {
  const PORT = parseInt(process.env.PORT || '3000', 10);
  const { server } = createApp();
  server.listen(PORT, () => {
    console.log(`Church Community Management System (PWA) running at http://localhost:${PORT}`);
  });
}

module.exports = { createApp };
