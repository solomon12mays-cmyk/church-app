'use strict';

const path = require('node:path');
const { requireAuth } = require('../auth');
const { getCurrentEthiopianYear, ETH_MONTHS_EN } = require('../ethiopianCalendar');
const {
  sendJson,
  readJsonBody,
  readMultipartBody,
  saveUploadedFile,
  csvCell,
  nowIso
} = require('../utils');

const RECEIPT_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.pdf'];

function getMonthlySetting(db, year) {
  let setting = db.prepare('SELECT * FROM contribution_settings WHERE year = ?').get(year);
  if (!setting) {
    // Fall back to most recent configured year or default 500 ETB
    const latest = db.prepare('SELECT * FROM contribution_settings ORDER BY year DESC LIMIT 1').get();
    setting = {
      year,
      monthly_amount: latest ? latest.monthly_amount : 500,
      currency: latest ? latest.currency : 'ETB',
      notes: latest ? latest.notes : 'Default monthly contribution',
      is_default: true
    };
  }
  return setting;
}

function build12MonthTable(db, year, memberId = null) {
  const setting = getMonthlySetting(db, year);
  const members = memberId
    ? db.prepare('SELECT id, full_name, email, ministry_title, status FROM users WHERE id = ?').all(memberId)
    : db.prepare('SELECT id, full_name, email, ministry_title, status FROM users ORDER BY full_name ASC').all();

  const records = memberId
    ? db.prepare('SELECT * FROM contributions WHERE year = ? AND member_id = ? ORDER BY id ASC').all(year, memberId)
    : db.prepare('SELECT * FROM contributions WHERE year = ? ORDER BY id ASC').all(year);

  const byMemberMonth = new Map();
  for (const r of records) {
    const key = `${r.member_id}:${r.month}`;
    if (!byMemberMonth.has(key)) byMemberMonth.set(key, []);
    byMemberMonth.get(key).push(r);
  }

  const monthTotals = Array.from({ length: 12 }, (_, idx) => ({
    month: idx + 1,
    approved_amount: 0,
    pending_amount: 0,
    approved_count: 0,
    pending_count: 0
  }));

  const rows = members.map((m) => {
    const months = [];
    let memberApprovedTotal = 0;
    let memberPendingTotal = 0;
    let paidMonthsCount = 0;

    for (let month = 1; month <= 12; month++) {
      const list = byMemberMonth.get(`${m.id}:${month}`) || [];
      const approved = list.find((x) => x.status === 'approved');
      const pending = list.find((x) => x.status === 'pending');
      const latestRejected = [...list].reverse().find((x) => x.status === 'rejected');

      let cellStatus = 'unpaid';
      let activeRecord = null;
      if (approved) {
        cellStatus = 'approved';
        activeRecord = approved;
        memberApprovedTotal += approved.amount;
        paidMonthsCount++;
        monthTotals[month - 1].approved_amount += approved.amount;
        monthTotals[month - 1].approved_count++;
      } else if (pending) {
        cellStatus = 'pending';
        activeRecord = pending;
        memberPendingTotal += pending.amount;
        monthTotals[month - 1].pending_amount += pending.amount;
        monthTotals[month - 1].pending_count++;
      } else if (latestRejected) {
        cellStatus = 'rejected';
        activeRecord = latestRejected;
      }

      months.push({
        month,
        status: cellStatus,
        amount: activeRecord ? activeRecord.amount : 0,
        expected_amount: setting.monthly_amount,
        contribution_id: activeRecord ? activeRecord.id : null,
        admin_remark: activeRecord ? activeRecord.admin_remark : ''
      });
    }

    return {
      member_id: m.id,
      full_name: m.full_name,
      email: m.email,
      ministry_title: m.ministry_title,
      member_status: m.status,
      months,
      total_approved: memberApprovedTotal,
      total_pending: memberPendingTotal,
      paid_months: paidMonthsCount,
      expected_annual: setting.monthly_amount * 12
    };
  });

  return { year, setting, rows, monthTotals };
}

async function handleContributionRoutes(req, res, pathname, urlObj, { db, sessionSecret, uploadDir }) {
  // UC10: View 12-Month Contribution Table
  if (req.method === 'GET' && pathname === '/api/contributions/table') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    const year = parseInt(urlObj.searchParams.get('year') || String(getCurrentEthiopianYear()), 10);
    const scope = urlObj.searchParams.get('scope') || (user.role === 'admin' ? 'all' : 'mine');

    const targetMemberId = user.role === 'admin' && scope === 'all' ? null : user.id;
    const table = build12MonthTable(db, year, targetMemberId);
    return sendJson(res, 200, table);
  }

  // UC12 & UC13: View Contribution History / Admin Verification Queue
  if (req.method === 'GET' && pathname === '/api/contributions') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    const status = urlObj.searchParams.get('status') || '';
    const year = urlObj.searchParams.get('year');
    const scope = urlObj.searchParams.get('scope') || (user.role === 'admin' ? 'all' : 'mine');

    const conditions = [];
    const params = [];

    if (user.role !== 'admin' || scope === 'mine') {
      conditions.push('c.member_id = ?');
      params.push(user.id);
    }
    if (status) {
      conditions.push('c.status = ?');
      params.push(status);
    }
    if (year) {
      conditions.push('c.year = ?');
      params.push(parseInt(year, 10));
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const items = db.prepare(`
      SELECT c.*, u.full_name AS member_name, u.email AS member_email, u.ministry_title,
             v.full_name AS verified_by_name
      FROM contributions c
      JOIN users u ON u.id = c.member_id
      LEFT JOIN users v ON v.id = c.verified_by
      ${where}
      ORDER BY c.declared_at DESC, c.id DESC
    `).all(...params);

    return sendJson(res, 200, { contributions: items });
  }

  // UC11: Declare Monthly Payment (Member / Admin)
  if (req.method === 'POST' && pathname === '/api/contributions/declare') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;

    const contentType = req.headers['content-type'] || '';
    let fields = {};
    let receiptPath = '';

    if (contentType.includes('multipart/form-data')) {
      const parsed = await readMultipartBody(req);
      fields = parsed.fields;
      if (parsed.files.receipt) {
        const saved = saveUploadedFile(parsed.files.receipt, path.join(uploadDir, 'receipts'), RECEIPT_EXTS);
        if (saved) receiptPath = `/uploads/receipts/${saved}`;
      }
    } else {
      fields = await readJsonBody(req);
    }

    const year = parseInt(fields.year, 10);
    const month = parseInt(fields.month, 10);
    const setting = getMonthlySetting(db, year);
    const amount = fields.amount !== undefined && fields.amount !== '' ? Number(fields.amount) : setting.monthly_amount;
    const paymentMethod = String(fields.payment_method || 'Telebirr').trim();
    const referenceNumber = String(fields.reference_number || '').trim();
    const notes = String(fields.notes || '').trim();

    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return sendJson(res, 400, { error: 'Valid year is required' });
    }
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      return sendJson(res, 400, { error: 'Month must be between 1 and 12' });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return sendJson(res, 400, { error: 'Amount must be greater than 0' });
    }
    if (!paymentMethod) {
      return sendJson(res, 400, { error: 'Payment method is required' });
    }

    const existing = db.prepare(`
      SELECT id, status FROM contributions
      WHERE member_id = ? AND year = ? AND month = ? AND status IN ('pending', 'approved')
    `).get(user.id, year, month);

    if (existing) {
      return sendJson(res, 409, {
        error: existing.status === 'approved'
          ? `Month ${month}/${year} is already approved and paid.`
          : `Month ${month}/${year} already has a pending payment declaration.`
      });
    }

    const now = nowIso();
    const info = db.prepare(`
      INSERT INTO contributions (member_id, year, month, amount, payment_method, reference_number, receipt_path, notes, status, declared_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(user.id, year, month, amount, paymentMethod, referenceNumber, receiptPath, notes, now);

    db.prepare(`
      UPDATE notifications SET is_read = 1
      WHERE user_id = ? AND type = 'payment_reminder' AND year = ? AND month = ?
    `).run(user.id, year, month);

    const created = db.prepare(`
      SELECT c.*, u.full_name AS member_name, u.email AS member_email
      FROM contributions c JOIN users u ON u.id = c.member_id
      WHERE c.id = ?
    `).get(info.lastInsertRowid);

    return sendJson(res, 201, { contribution: created });
  }

  // UC13 / UC14 / UC15: Verify Payment Declaration (Approve or Reject)
  const verifyMatch = pathname.match(/^\/api\/contributions\/(\d+)\/(approve|reject)$/);
  if (req.method === 'POST' && verifyMatch) {
    const admin = requireAuth(req, res, db, sessionSecret, 'admin');
    if (!admin) return;

    const contribId = parseInt(verifyMatch[1], 10);
    const decision = verifyMatch[2];
    const body = await readJsonBody(req);
    const remark = String(body.admin_remark || '').trim();

    const row = db.prepare('SELECT * FROM contributions WHERE id = ?').get(contribId);
    if (!row) {
      return sendJson(res, 404, { error: 'Contribution declaration not found' });
    }
    if (row.status !== 'pending') {
      return sendJson(res, 409, { error: `Declaration is already ${row.status}` });
    }
    if (decision === 'reject' && !remark) {
      return sendJson(res, 400, { error: 'Please provide a reason when rejecting a payment declaration' });
    }

    const newStatus = decision === 'approve' ? 'approved' : 'rejected';
    const now = nowIso();
    db.prepare(`
      UPDATE contributions
      SET status = ?, verified_by = ?, verified_at = ?, admin_remark = ?
      WHERE id = ?
    `).run(newStatus, admin.id, now, remark, contribId);

    const updated = db.prepare(`
      SELECT c.*, u.full_name AS member_name, u.email AS member_email, v.full_name AS verified_by_name
      FROM contributions c
      JOIN users u ON u.id = c.member_id
      LEFT JOIN users v ON v.id = c.verified_by
      WHERE c.id = ?
    `).get(contribId);

    return sendJson(res, 200, { contribution: updated });
  }

  // UC16: Manage Monthly Contribution Amount (GET current/all & PUT update)
  if (req.method === 'GET' && pathname === '/api/contributions/settings') {
    const user = requireAuth(req, res, db, sessionSecret);
    if (!user) return;
    const settings = db.prepare('SELECT * FROM contribution_settings ORDER BY year DESC').all();
    return sendJson(res, 200, { settings });
  }

  if (req.method === 'PUT' && pathname === '/api/contributions/settings') {
    const admin = requireAuth(req, res, db, sessionSecret, 'admin');
    if (!admin) return;

    const body = await readJsonBody(req);
    const year = parseInt(body.year, 10);
    const monthlyAmount = Number(body.monthly_amount);
    const currency = String(body.currency || 'ETB').trim().toUpperCase();
    const notes = String(body.notes || '').trim();

    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return sendJson(res, 400, { error: 'Valid year is required' });
    }
    if (!Number.isFinite(monthlyAmount) || monthlyAmount <= 0) {
      return sendJson(res, 400, { error: 'Monthly amount must be greater than 0' });
    }

    const now = nowIso();
    db.prepare(`
      INSERT INTO contribution_settings (year, monthly_amount, currency, notes, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(year) DO UPDATE SET
        monthly_amount = excluded.monthly_amount,
        currency = excluded.currency,
        notes = excluded.notes,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `).run(year, monthlyAmount, currency, notes, admin.id, now);

    const setting = db.prepare('SELECT * FROM contribution_settings WHERE year = ?').get(year);
    return sendJson(res, 200, { setting });
  }

  // UC17: Generate Contribution Report (Admin) - JSON or CSV
  if (req.method === 'GET' && pathname === '/api/contributions/report') {
    const admin = requireAuth(req, res, db, sessionSecret, 'admin');
    if (!admin) return;

    const year = parseInt(urlObj.searchParams.get('year') || String(getCurrentEthiopianYear()), 10);
    const format = (urlObj.searchParams.get('format') || 'json').toLowerCase();
    const table = build12MonthTable(db, year, null);

    const totalMembers = table.rows.length;
    const totalExpectedAnnual = totalMembers * table.setting.monthly_amount * 12;
    const totalApproved = table.rows.reduce((acc, r) => acc + r.total_approved, 0);
    const totalPending = table.rows.reduce((acc, r) => acc + r.total_pending, 0);
    const collectionRatePct = totalExpectedAnnual > 0
      ? Number(((totalApproved / totalExpectedAnnual) * 100).toFixed(1))
      : 0;

    if (format === 'csv') {
      const monthHeaders = ETH_MONTHS_EN.slice(0, 12);
      const header = ['Member', 'Email', 'Ministry', ...monthHeaders, 'Paid Months', `Total Approved (${table.setting.currency})`, `Total Pending (${table.setting.currency})`];
      const lines = [header.map(csvCell).join(',')];

      for (const r of table.rows) {
        const monthCells = r.months.map((m) => (m.status === 'approved' ? m.amount : m.status.toUpperCase()));
        lines.push([
          r.full_name,
          r.email,
          r.ministry_title,
          ...monthCells,
          r.paid_months,
          r.total_approved,
          r.total_pending
        ].map(csvCell).join(','));
      }

      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="church-contribution-report-${year}.csv"`
      });
      res.end('\uFEFF' + lines.join('\r\n'));
      return;
    }

    return sendJson(res, 200, {
      year,
      generated_at: nowIso(),
      setting: table.setting,
      summary: {
        total_members: totalMembers,
        total_expected_annual: totalExpectedAnnual,
        total_approved: totalApproved,
        total_pending: totalPending,
        collection_rate_pct: collectionRatePct
      },
      month_totals: table.monthTotals,
      members: table.rows
    });
  }

  return false;
}

module.exports = { handleContributionRoutes };
