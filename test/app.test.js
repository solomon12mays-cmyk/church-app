'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createApp } = require('../src/server');
const { toEthiopian, getCurrentEthiopianYear } = require('../src/ethiopianCalendar');

async function request(baseUrl, pathname, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body = options.body;
  if (body && !(body instanceof FormData) && typeof body === 'object') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method || 'GET',
    headers,
    body
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
}

test('Church Community Management System PWA - Full Use-Case Suite (UC1-UC27)', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'church-pwa-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadDir = path.join(tmpDir, 'uploads');

  const { server } = createApp({
    dataDir: tmpDir,
    dbPath,
    uploadDir,
    sessionSecret: 'test-secret-key-123456'
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    server.closeDb();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // PWA assets & public announcements
  await t.test('PWA shell, manifest, service worker, app icon, and visitor announcements', async () => {
    const html = await request(baseUrl, '/');
    assert.equal(html.status, 200);
    assert.match(html.data, /፳፯ • 27/);

    const manifest = await request(baseUrl, '/manifest.webmanifest');
    assert.equal(manifest.status, 200);
    assert.match(manifest.data, /"short_name": "፳፯ • 27"/);
    assert.match(manifest.data, /"display": "standalone"/);

    const iconRes = await fetch(`${baseUrl}/icons/app-icon.jpg`);
    assert.equal(iconRes.status, 200);

    const sw = await request(baseUrl, '/sw.js');
    assert.equal(sw.status, 200);
    assert.match(sw.data, /CACHE_NAME/);

    const anns = await request(baseUrl, '/api/announcements');
    assert.equal(anns.status, 200);
    assert.ok(anns.data.announcements.length >= 2);
  });

  let visitorToken = '';
  let visitorId = 0;

  // UC1, UC2, UC3, UC4, UC5
  await t.test('Authentication: Register (UC1), Login (UC2), Logout (UC3), Reset Password (UC4), Profile (UC5)', async () => {
    // UC1 Register
    const reg = await request(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        full_name: 'Hanna Tesfaye',
        email: 'hanna@church.local',
        phone: '+251911000111',
        password: 'Password123'
      }
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.user.role, 'member');
    visitorToken = reg.data.token;
    visitorId = reg.data.user.id;

    // UC5 Manage Profile + Profile Photo upload
    const profFd = new FormData();
    profFd.append('full_name', 'Hanna Tesfaye M.');
    profFd.append('bio', 'Youth Choir');
    profFd.append('avatar', new Blob([Buffer.from('fake-avatar-jpg')], { type: 'image/jpeg' }), 'avatar.jpg');

    const prof = await request(baseUrl, '/api/auth/profile', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${visitorToken}` },
      body: profFd
    });
    assert.equal(prof.status, 200);
    assert.equal(prof.data.user.full_name, 'Hanna Tesfaye M.');
    assert.ok(prof.data.user.avatar_path.startsWith('/uploads/avatars/'));

    const avatarServe = await fetch(`${baseUrl}${prof.data.user.avatar_path}`);
    assert.equal(avatarServe.status, 200);

    // UC4 Reset Password
    const reqReset = await request(baseUrl, '/api/auth/reset-password/request', {
      method: 'POST',
      body: { email: 'hanna@church.local' }
    });
    assert.equal(reqReset.status, 200);
    assert.ok(reqReset.data.reset_code);

    const confReset = await request(baseUrl, '/api/auth/reset-password/confirm', {
      method: 'POST',
      body: {
        email: 'hanna@church.local',
        code: reqReset.data.reset_code,
        new_password: 'NewPassword456'
      }
    });
    assert.equal(confReset.status, 200);

    // UC2 Login with new password
    const login = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'hanna@church.local', password: 'NewPassword456' }
    });
    assert.equal(login.status, 200);
    visitorToken = login.data.token;

    // UC3 Logout
    const logout = await request(baseUrl, '/api/auth/logout', { method: 'POST' });
    assert.equal(logout.status, 200);
  });

  // Login Admin
  const adminLogin = await request(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@church.local', password: 'Admin@123' }
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;

  // RBAC guard check
  await t.test('RBAC prevents member from accessing admin routes', async () => {
    const res = await request(baseUrl, '/api/admin/dashboard', {
      headers: { Authorization: `Bearer ${visitorToken}` }
    });
    assert.equal(res.status, 403);
  });

  // UC6, UC7, UC8, UC9: Member Management
  await t.test('Member Management: View (UC6), Create/Update (UC7), Role (UC8), Suspend/Activate (UC9)', async () => {
    const list = await request(baseUrl, '/api/members', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(list.status, 200);
    assert.ok(list.data.members.some((m) => m.id === visitorId));

    // UC8 Assign role/ministry
    const roleUpd = await request(baseUrl, `/api/members/${visitorId}/role`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { role: 'member', ministry_title: 'Treasurer Assistant' }
    });
    assert.equal(roleUpd.status, 200);
    assert.equal(roleUpd.data.member.ministry_title, 'Treasurer Assistant');

    // UC9 Suspend member & verify login blocked
    const susp = await request(baseUrl, `/api/members/${visitorId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { status: 'suspended' }
    });
    assert.equal(susp.status, 200);
    assert.equal(susp.data.member.status, 'suspended');

    const blockedLogin = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'hanna@church.local', password: 'NewPassword456' }
    });
    assert.equal(blockedLogin.status, 403);

    // Reactivate member
    const act = await request(baseUrl, `/api/members/${visitorId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { status: 'active' }
    });
    assert.equal(act.status, 200);
    assert.equal(act.data.member.status, 'active');
  });

  // UC10 - UC17: Contributions (Ethiopian Calendar Years & Months)
  await t.test('Contributions: 12-Month Table (UC10), Declare (UC11), History (UC12), Verify/Approve/Reject (UC13-15), Rate (UC16), Report (UC17)', async () => {
    const currentYear = getCurrentEthiopianYear();

    // UC16 Admin updates monthly amount
    const setRate = await request(baseUrl, '/api/contributions/settings', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { year: currentYear, monthly_amount: 600, currency: 'ETB', notes: 'Updated stewardship rate' }
    });
    assert.equal(setRate.status, 200);
    assert.equal(setRate.data.setting.monthly_amount, 600);

    // UC11 Member declares payment for Month 9 with receipt upload (multipart)
    const fd = new FormData();
    fd.append('year', String(currentYear));
    fd.append('month', '9');
    fd.append('amount', '600');
    fd.append('payment_method', 'Telebirr');
    fd.append('reference_number', 'TB-HANNA-09');
    fd.append('receipt', new Blob([Buffer.from('fake-png-receipt')], { type: 'image/png' }), 'receipt.png');

    const decl9 = await request(baseUrl, '/api/contributions/declare', {
      method: 'POST',
      headers: { Authorization: `Bearer ${visitorToken}` },
      body: fd
    });
    assert.equal(decl9.status, 201);
    assert.equal(decl9.data.contribution.status, 'pending');
    assert.ok(decl9.data.contribution.receipt_path.startsWith('/uploads/receipts/'));

    // Declare Month 10 to test rejection
    const decl10 = await request(baseUrl, '/api/contributions/declare', {
      method: 'POST',
      headers: { Authorization: `Bearer ${visitorToken}` },
      body: { year: currentYear, month: 10, amount: 600, payment_method: 'CBE Birr', reference_number: 'BAD-REF' }
    });
    assert.equal(decl10.status, 201);

    // UC14 Admin approves Month 9
    const approve = await request(baseUrl, `/api/contributions/${decl9.data.contribution.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { admin_remark: 'Confirmed' }
    });
    assert.equal(approve.status, 200);
    assert.equal(approve.data.contribution.status, 'approved');

    // UC15 Admin rejects Month 10 (requires reason)
    const badReject = await request(baseUrl, `/api/contributions/${decl10.data.contribution.id}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { admin_remark: '' }
    });
    assert.equal(badReject.status, 400);

    const reject = await request(baseUrl, `/api/contributions/${decl10.data.contribution.id}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { admin_remark: 'Invalid reference' }
    });
    assert.equal(reject.status, 200);
    assert.equal(reject.data.contribution.status, 'rejected');

    // UC10 View 12-Month Table
    const table = await request(baseUrl, `/api/contributions/table?year=${currentYear}&scope=mine`, {
      headers: { Authorization: `Bearer ${visitorToken}` }
    });
    assert.equal(table.status, 200);
    const months = table.data.rows[0].months;
    assert.equal(months.length, 12);
    assert.equal(months[8].status, 'approved'); // Month 9
    assert.equal(months[9].status, 'rejected'); // Month 10

    // UC12 History
    const hist = await request(baseUrl, `/api/contributions?year=${currentYear}`, {
      headers: { Authorization: `Bearer ${visitorToken}` }
    });
    assert.equal(hist.status, 200);
    assert.equal(hist.data.contributions.length, 2);

    // UC17 Report JSON & CSV
    const repJson = await request(baseUrl, `/api/contributions/report?year=${currentYear}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(repJson.status, 200);
    assert.ok(repJson.data.summary.total_approved > 0);

    const repCsv = await request(baseUrl, `/api/contributions/report?year=${currentYear}&format=csv`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(repCsv.status, 200);
    assert.match(repCsv.data, /Meskerem,Tikimt/);
    assert.match(repCsv.data, /Hanna Tesfaye M\./);
  });

  // UC18, UC19, UC20: Chat
  await t.test('Church Chat: Channels (UC18), Send (UC19), View (UC20)', async () => {
    const chRes = await request(baseUrl, '/api/chat/channels', {
      headers: { Authorization: `Bearer ${visitorToken}` }
    });
    assert.equal(chRes.status, 200);
    const chId = chRes.data.channels[0].id;

    const sendRes = await request(baseUrl, `/api/chat/channels/${chId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${visitorToken}` },
      body: { content: 'ሰላም ወንድሞች እና እህቶች!' }
    });
    assert.equal(sendRes.status, 201);

    const msgRes = await request(baseUrl, `/api/chat/channels/${chId}/messages`, {
      headers: { Authorization: `Bearer ${visitorToken}` }
    });
    assert.equal(msgRes.status, 200);
    assert.ok(msgRes.data.messages.some((m) => m.content === 'ሰላም ወንድሞች እና እህቶች!'));
  });

  // UC21, UC22, UC23, UC24: Media & Hymns
  await t.test('Media Management: Upload Media (UC21), View/Play (UC22), Manage (UC23), Upload Hymns & Lyrics (UC24)', async () => {
    // Member uploads audio media
    const fd = new FormData();
    fd.append('title', 'Sunday Choir Practice');
    fd.append('media_type', 'audio');
    fd.append('category', 'Choir');
    fd.append('file', new Blob([Buffer.from('ID3dummy-mp3')], { type: 'audio/mpeg' }), 'choir.mp3');

    const upMedia = await request(baseUrl, '/api/media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${visitorToken}` },
      body: fd
    });
    assert.equal(upMedia.status, 201);
    assert.ok(upMedia.data.media.file_path.endsWith('.mp3'));

    // Upload image & video and verify direct display/range streaming
    const imgFd = new FormData();
    imgFd.append('title', 'Church Gathering Photo');
    imgFd.append('media_type', 'image');
    imgFd.append('file', new Blob([Buffer.from('fake-jpg-bytes')], { type: 'image/jpeg' }), 'photo.jpg');
    const upImg = await request(baseUrl, '/api/media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${visitorToken}` },
      body: imgFd
    });
    assert.equal(upImg.status, 201);
    const imgGet = await fetch(`${baseUrl}${upImg.data.media.file_path}`);
    assert.equal(imgGet.status, 200);

    const vidFd = new FormData();
    vidFd.append('title', 'Choir Video Clip');
    vidFd.append('media_type', 'video');
    vidFd.append('file', new Blob([Buffer.from('0123456789abcdef')], { type: 'video/mp4' }), 'clip.mp4');
    const upVid = await request(baseUrl, '/api/media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${visitorToken}` },
      body: vidFd
    });
    assert.equal(upVid.status, 201);
    const vidRange = await fetch(`${baseUrl}${upVid.data.media.file_path}`, {
      headers: { Range: 'bytes=0-3' }
    });
    assert.equal(vidRange.status, 206);

    // Member cannot publish official hymn (UC24)
    const memberHymnDeny = await request(baseUrl, '/api/media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${visitorToken}` },
      body: { title: 'Test Hymn', media_type: 'hymn', lyrics: 'Line 1' }
    });
    assert.equal(memberHymnDeny.status, 403);

    // Admin uploads hymn with lyrics (UC24)
    const adminHymn = await request(baseUrl, '/api/media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        title: 'አዲስ መዝሙር',
        media_type: 'hymn',
        hymn_number: '301',
        hymn_key: 'C Major',
        lyrics: 'ሃሌሉያ ለዘላለም'
      }
    });
    assert.equal(adminHymn.status, 201);

    // UC22 Play count
    const play = await request(baseUrl, `/api/media/${adminHymn.data.media.id}/play`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${visitorToken}` },
      body: {}
    });
    assert.equal(play.status, 200);
    assert.equal(play.data.play_count, 1);

    // UC23 Admin edits media
    const edit = await request(baseUrl, `/api/media/${upMedia.data.media.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { is_featured: true, title: 'Sunday Choir Practice (Edited)' }
    });
    assert.equal(edit.status, 200);
    assert.equal(edit.data.media.is_featured, 1);
  });

  // UC25, UC26, UC27: Administration
  await t.test('Administration: Dashboard (UC25), System Statistics (UC26), Announcements (UC27)', async () => {
    const dash = await request(baseUrl, '/api/admin/dashboard', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(dash.status, 200);
    assert.ok(dash.data.stats.members.total_members >= 4);
    assert.ok(dash.data.stats.chat_messages >= 4);

    const ann = await request(baseUrl, '/api/announcements', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { title: 'Fasting & Prayer Week', body: 'Starts Monday 6:00 PM', priority: 'important', is_pinned: true }
    });
    assert.equal(ann.status, 201);

    const delAnn = await request(baseUrl, `/api/announcements/${ann.data.announcement.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(delAnn.status, 200);
  });

  // 27th-Day Monthly Reminder Alarm in Ethiopian Calendar (5 days prior: 22nd..27th)
  await t.test('Monthly 27th Payment Reminder Alarm & Notifications in Ethiopian Calendar', async () => {
    // Verify Ethiopian Calendar conversion accuracy
    assert.deepEqual(toEthiopian(new Date(2023, 8, 11)), { year: 2015, month: 13, day: 6 });
    assert.deepEqual(toEthiopian(new Date(2026, 8, 11)), { year: 2019, month: 1, day: 1 });
    assert.deepEqual(toEthiopian(new Date(2026, 11, 17)), { year: 2019, month: 4, day: 8 });

    // Verify default settings (due_day = 27, lead_days = 5)
    const setRes = await request(baseUrl, '/api/reminders/settings', {
      headers: { Authorization: `Bearer ${visitorToken}` }
    });
    assert.equal(setRes.status, 200);
    assert.equal(setRes.data.settings.due_day, 27);
    assert.equal(setRes.data.settings.lead_days, 5);
    assert.equal(setRes.data.countdown.calendar, 'ethiopic');

    // Tahsas 21, 2019 E.C. (2026-12-30) -> 6 days before 27th, outside 5-day window
    const day21 = await request(baseUrl, '/api/reminders/trigger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { force: false, reference_date: '2026-12-30T12:00:00Z' }
    });
    assert.equal(day21.status, 200);
    assert.equal(day21.data.ethiopian.day, 21);
    assert.equal(day21.data.in_window, false);
    assert.equal(day21.data.dispatched, 0);

    // Tahsas 22, 2019 E.C. (2026-12-31) -> 5 days before 27th, dispatches to every unpaid active member
    const day22 = await request(baseUrl, '/api/reminders/trigger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { force: false, reference_date: '2026-12-31T12:00:00Z' }
    });
    assert.equal(day22.status, 200);
    assert.equal(day22.data.ethiopian.day, 22);
    assert.equal(day22.data.in_window, true);
    assert.equal(day22.data.days_left, 5);
    assert.equal(day22.data.dispatched, 2); // Only Yohannes (rejected) & Hanna (unpaid) for Tahsas 2019 E.C.

    // Re-running same Ethiopian day does not duplicate
    const day22Again = await request(baseUrl, '/api/reminders/trigger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { force: false, reference_date: '2026-12-31T18:00:00Z' }
    });
    assert.equal(day22Again.data.dispatched, 0);

    // Member receives Amharic & English Ethiopian Calendar notification in inbox
    const memberNotifs = await request(baseUrl, '/api/notifications', {
      headers: { Authorization: `Bearer ${visitorToken}` }
    });
    assert.equal(memberNotifs.status, 200);
    assert.ok(memberNotifs.data.unread_count >= 1);
    const first = memberNotifs.data.notifications[0];
    assert.match(first.body_am, /ወርሃዊ ክፍያህን ክፈል/);
    assert.match(first.body_am, /ታኅሣሥ 27 ቀን 2019 ዓ\.ም/);
    assert.match(first.body_en, /Pay your monthly contribution/);

    // Mark notification as read
    const readRes = await request(baseUrl, `/api/notifications/${first.id}/read`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${visitorToken}` },
      body: {}
    });
    assert.equal(readRes.status, 200);

    // Tahsas 27, 2019 E.C. (2027-01-05) -> due day (days_left = 0)
    const day27 = await request(baseUrl, '/api/reminders/trigger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { force: false, reference_date: '2027-01-05T12:00:00Z' }
    });
    assert.equal(day27.status, 200);
    assert.equal(day27.data.ethiopian.day, 27);
    assert.equal(day27.data.in_window, true);
    assert.equal(day27.data.days_left, 0);
    assert.equal(day27.data.dispatched, 2);
  });

  // Global Header Search
  await t.test('Global Search API across hymns, announcements, chat, and members', async () => {
    const adminSearch = await request(baseUrl, '/api/search?q=104', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(adminSearch.status, 200);
    assert.ok(adminSearch.data.media.length >= 1);

    const memberSearch = await request(baseUrl, '/api/search?q=Abebe', {
      headers: { Authorization: `Bearer ${visitorToken}` }
    });
    assert.equal(memberSearch.status, 200);
    // Members do not receive private member directory records in search
    assert.equal(memberSearch.data.members.length, 0);
  });

  // PWA Update Detection (/api/version & Service Worker)
  await t.test('PWA version endpoint and service worker update messaging', async () => {
    const verRes = await request(baseUrl, '/api/version');
    assert.equal(verRes.status, 200);
    assert.equal(verRes.headers.get('cache-control'), 'no-store');
    assert.equal(verRes.data.name, '፳፯ • 27');
    assert.ok(verRes.data.version);

    const clientVerRes = await request(baseUrl, '/js/version.js');
    assert.equal(clientVerRes.status, 200);
    assert.match(clientVerRes.data, new RegExp(verRes.data.version));

    const swRes = await request(baseUrl, '/sw.js');
    assert.equal(swRes.status, 200);
    assert.match(swRes.data, /SKIP_WAITING/);
    assert.match(swRes.data, /CLEAR_CACHES/);
  });
});
