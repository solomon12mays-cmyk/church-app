'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('./auth');
const { nowIso } = require('./utils');
const { getCurrentEthiopianYear } = require('./ethiopianCalendar');

/**
 * Initialize SQLite database, run schema migrations, and seed initial data if empty.
 */
function initDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT DEFAULT '',
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member', 'admin')),
      ministry_title TEXT DEFAULT 'Member',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended')),
      bio TEXT DEFAULT '',
      avatar_color TEXT DEFAULT '#7B1E3B',
      avatar_path TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contribution_settings (
      year INTEGER PRIMARY KEY,
      monthly_amount REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'ETB',
      notes TEXT DEFAULT '',
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contributions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      year INTEGER NOT NULL,
      month INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12),
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      reference_number TEXT DEFAULT '',
      receipt_path TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      declared_at TEXT NOT NULL,
      verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      verified_at TEXT,
      admin_remark TEXT DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_contributions_member_year ON contributions(member_id, year, month);
    CREATE INDEX IF NOT EXISTS idx_contributions_status ON contributions(status);

    CREATE TABLE IF NOT EXISTS chat_channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name_en TEXT NOT NULL,
      name_am TEXT NOT NULL,
      description_en TEXT DEFAULT '',
      description_am TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id INTEGER NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_messages_channel ON chat_messages(channel_id, id);

    CREATE TABLE IF NOT EXISTS media_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      media_type TEXT NOT NULL CHECK(media_type IN ('audio', 'video', 'image', 'document', 'hymn')),
      category TEXT NOT NULL DEFAULT 'General',
      description TEXT DEFAULT '',
      file_path TEXT DEFAULT '',
      mime_type TEXT DEFAULT '',
      lyrics TEXT DEFAULT '',
      hymn_number TEXT DEFAULT '',
      hymn_key TEXT DEFAULT '',
      uploaded_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      is_featured INTEGER NOT NULL DEFAULT 0,
      play_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('normal', 'important', 'urgent')),
      is_pinned INTEGER NOT NULL DEFAULT 0,
      is_published INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reminder_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      due_day INTEGER NOT NULL DEFAULT 27 CHECK(due_day BETWEEN 1 AND 28),
      lead_days INTEGER NOT NULL DEFAULT 5 CHECK(lead_days BETWEEN 1 AND 15),
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL DEFAULT 'payment_reminder',
      title_en TEXT NOT NULL,
      title_am TEXT NOT NULL,
      body_en TEXT NOT NULL,
      body_am TEXT NOT NULL,
      year INTEGER NOT NULL,
      month INTEGER NOT NULL,
      reminder_date TEXT NOT NULL,
      days_left INTEGER NOT NULL DEFAULT 0,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_unique_daily
      ON notifications(user_id, type, year, month, reminder_date);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_read
      ON notifications(user_id, is_read, id);
  `);

  db.prepare(`
    INSERT OR IGNORE INTO reminder_settings (id, due_day, lead_days, enabled, updated_at)
    VALUES (1, 27, 5, 1, ?)
  `).run(nowIso());

  // Safe migration for existing databases lacking avatar_path
  const userCols = db.prepare('PRAGMA table_info(users)').all();
  if (!userCols.some((c) => c.name === 'avatar_path')) {
    db.exec("ALTER TABLE users ADD COLUMN avatar_path TEXT DEFAULT ''");
  }

  seedIfEmpty(db);
  return db;
}

/**
 * Resolve or generate a persistent HMAC secret for session cookies.
 */
function getSessionSecret(dataDir) {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  fs.mkdirSync(dataDir, { recursive: true });
  const secretFile = path.join(dataDir, '.session_secret');
  if (fs.existsSync(secretFile)) {
    return fs.readFileSync(secretFile, 'utf8').trim();
  }
  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretFile, secret, { mode: 0o600 });
  return secret;
}

function seedIfEmpty(db) {
  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount > 0) return;

  const now = nowIso();
  const currentYear = getCurrentEthiopianYear();

  const insertUser = db.prepare(`
    INSERT INTO users (full_name, email, phone, password_hash, role, ministry_title, status, bio, avatar_color, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const adminId = insertUser.run(
    'Pastor Dawit Tesfaye',
    'admin@church.local',
    '+251 911 234 567',
    hashPassword('Admin@123'),
    'admin',
    'Senior Pastor / Admin',
    'active',
    'Serving the congregation and coordinating community stewardship.',
    '#7B1E3B',
    now,
    now
  ).lastInsertRowid;

  const member1Id = insertUser.run(
    'Abebe Kebede',
    'abebe@church.local',
    '+251 912 345 678',
    hashPassword('Member@123'),
    'member',
    'Choir Member',
    'active',
    'Worship choir vocalist and youth fellowship mentor.',
    '#1F5E5B',
    now,
    now
  ).lastInsertRowid;

  const member2Id = insertUser.run(
    'Selamawit Bekele',
    'selam@church.local',
    '+251 913 456 789',
    hashPassword('Member@123'),
    'member',
    'Sunday School Teacher',
    'active',
    'Teaching children and organizing community outreach.',
    '#9A6B16',
    now,
    now
  ).lastInsertRowid;

  const member3Id = insertUser.run(
    'Yohannes Tadesse',
    'yohannes@church.local',
    '+251 914 567 890',
    hashPassword('Member@123'),
    'member',
    'Deacon',
    'active',
    'Supporting weekly liturgy and hospitality ministry.',
    '#2C4A7A',
    now,
    now
  ).lastInsertRowid;

  // Contribution settings for currentYear and next/previous year
  const insertSetting = db.prepare(`
    INSERT INTO contribution_settings (year, monthly_amount, currency, notes, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertSetting.run(currentYear, 500, 'ETB', 'Standard monthly community contribution (ወርሃዊ መዋጮ)', adminId, now);
  insertSetting.run(currentYear - 1, 400, 'ETB', 'Previous year monthly contribution rate', adminId, now);

  // Seed 12-month sample contributions for currentYear
  const insertContrib = db.prepare(`
    INSERT INTO contributions (member_id, year, month, amount, payment_method, reference_number, receipt_path, notes, status, declared_at, verified_by, verified_at, admin_remark)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (let m = 1; m <= 6; m++) {
    insertContrib.run(
      member1Id, currentYear, m, 500, 'Telebirr', `TB-${currentYear}0${m}98`, '', 'Monthly tithe & fellowship',
      'approved', now, adminId, now, 'Verified via Telebirr receipt'
    );
  }
  // Pending payment for month 7
  insertContrib.run(
    member1Id, currentYear, 7, 500, 'CBE Birr', `CBE-${currentYear}0721`, '', 'July monthly contribution',
    'pending', now, null, null, ''
  );

  // Member 2 approved Jan-Aug
  for (let m = 1; m <= 8; m++) {
    insertContrib.run(
      member2Id, currentYear, m, 500, 'Bank Transfer', `BANK-${currentYear}0${m}44`, '', 'Paid via CBE',
      'approved', now, adminId, now, 'Confirmed on bank statement'
    );
  }

  // Member 3 approved Jan-Mar, rejected Apr
  for (let m = 1; m <= 3; m++) {
    insertContrib.run(
      member3Id, currentYear, m, 500, 'Cash', `CASH-${currentYear}0${m}12`, '', 'Sunday offering desk',
      'approved', now, adminId, now, 'Received at treasury desk'
    );
  }
  insertContrib.run(
    member3Id, currentYear, 4, 500, 'Telebirr', 'TB-UNMATCHED-04', '', 'April transfer',
    'rejected', now, adminId, now, 'Reference number did not match statement; please resubmit.'
  );

  // Admin contributions Jan-Jun
  for (let m = 1; m <= 6; m++) {
    insertContrib.run(
      adminId, currentYear, m, 500, 'CBE Birr', `ADM-${currentYear}0${m}`, '', 'Monthly stewardship',
      'approved', now, adminId, now, 'Auto-verified'
    );
  }

  // Chat channels
  const insertChannel = db.prepare(`
    INSERT INTO chat_channels (slug, name_en, name_am, description_en, description_am)
    VALUES (?, ?, ?, ?, ?)
  `);
  const chGeneral = insertChannel.run(
    'general', 'General Fellowship', 'ጠቅላላ ኅብረት',
    'Community fellowship, greetings, and daily updates', 'የማኅበረሰብ ኅብረት፣ ሰላምታ እና ዕለታዊ መረጃዎች'
  ).lastInsertRowid;
  const chPrayer = insertChannel.run(
    'prayer', 'Prayer Requests', 'የጸሎት ጥያቄዎች',
    'Share prayer requests and intercede for one another', 'የጸሎት ርዕሶችን ያጋሩ እና እርስ በርስ እንጸልይ'
  ).lastInsertRowid;
  const chChoir = insertChannel.run(
    'choir', 'Choir & Hymns', 'መዘምራን እና መዝሙር',
    'Rehearsal schedules, hymns, and worship notes', 'የልምምድ ሰዓት፣ መዝሙሮች እና የአምልኮ ማስታወሻዎች'
  ).lastInsertRowid;

  const insertMsg = db.prepare(`
    INSERT INTO chat_messages (channel_id, sender_id, content, is_pinned, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  insertMsg.run(chGeneral, adminId, 'ሰላም ለእናንተ ይሁን! Welcome to our Church Community Management System. Feel free to check your 12-month contributions and join fellowship here.', 1, now);
  insertMsg.run(chGeneral, member1Id, 'አሜን! በዚህ አዲስ መተግበሪያ መገናኘታችን በጣም ደስ ይላል።', 0, now);
  insertMsg.run(chPrayer, member2Id, 'Please keep our Sunday School outreach program this Saturday in your prayers.', 0, now);
  insertMsg.run(chChoir, member1Id, 'Choir rehearsal is scheduled for Thursday at 5:30 PM. Please review Hymn #104 in the Media library.', 0, now);

  // Hymns & Media
  const insertMedia = db.prepare(`
    INSERT INTO media_items (title, media_type, category, description, file_path, mime_type, lyrics, hymn_number, hymn_key, uploaded_by, is_featured, play_count, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertMedia.run(
    'ምስጋና ለእግዚአብሔር (Praise to the Lord)',
    'hymn',
    'Hymn',
    'Traditional congregational hymn of thanksgiving in Amharic and English.',
    '',
    'text/plain',
    `[Verse 1]\nምስጋና ለእግዚአብሔር ለዘላለም ይሁን\nበቸርነቱ ሁልጊዜ የሚጠብቀን\nስሙን ከፍ እናድርግ በአንድ ልብ ሆነን\nበጸጋው ስለመራን እስከ ዛሬ ድረስ።\n\n[Chorus]\nሃሌሉያ ሃሌሉያ ክብር ለጌታ\nምስጋና ይድረሰው በጠዋትና በማታ።\n\n[Verse 2]\nPraise to the Lord, the Almighty, the King of creation!\nO my soul, praise Him, for He is thy health and salvation!`,
    '104',
    'G Major',
    adminId,
    1,
    14,
    now
  );
  insertMedia.run(
    'በጸጋው ቆመናል (Standing by Grace)',
    'hymn',
    'Choir',
    'Sunday worship choir opening hymn with lyrics.',
    '',
    'text/plain',
    `[Verse 1]\nበጸጋው ቆመናል በፍቅሩ ታቅፈን\nየዘላለም ጌታ ሆይ ስምህ ይመስገን\nብርሃንህ በላይችን ሁልጊዜ ያበራል\nየልባችን ጸሎት ወደ አንተ ይደርሳል።\n\n[Chorus]\nቅዱስ ቅዱስ ቅዱስ የሠራዊት ጌታ\nክብርህ ሞልቶታል ምድርን ከዳር እስከ ዳር።`,
    '208',
    'D Major',
    member1Id,
    0,
    8,
    now
  );
  insertMedia.run(
    'Stewardship & Community Unity Sermon Notes',
    'document',
    'Teaching',
    'Summary guide on monthly community stewardship and supporting church ministries.',
    '',
    'text/plain',
    'Weekly Study: 2 Corinthians 9:6-8 — Each of you should give what you have decided in your heart to give, not reluctantly or under compulsion, for God loves a cheerful giver.',
    '',
    '',
    adminId,
    0,
    5,
    now
  );

  // Announcements
  const insertAnnouncement = db.prepare(`
    INSERT INTO announcements (title, body, priority, is_pinned, is_published, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertAnnouncement.run(
    'Monthly Contribution & 12-Month Tracking Open | የወርሃዊ መዋጮ ክትትል ተከፍቷል',
    `Members can now declare monthly contributions (${currentYear} rate: 500 ETB/month) directly via Telebirr, CBE Birr, or Bank Transfer and track all 12 months in real time.`,
    'important',
    1,
    1,
    adminId,
    now,
    now
  );
  insertAnnouncement.run(
    'Sunday Worship & Fellowship Gathering | የእሁድ የአምልኮ ፕሮግራም',
    'Join us every Sunday morning from 8:30 AM to 11:30 AM followed by community tea fellowship and youth Bible study.',
    'normal',
    0,
    1,
    adminId,
    now,
    now
  );
}

module.exports = {
  initDatabase,
  getSessionSecret
};
