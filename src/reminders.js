'use strict';

const { nowIso } = require('./utils');
const {
  toEthiopian,
  daysBetweenEthiopian,
  getMonthName,
  formatEthiopianDate
} = require('./ethiopianCalendar');

const notificationSseClients = new Map(); // res -> userId

function registerNotificationClient(res, userId) {
  notificationSseClients.set(res, userId);
}

function unregisterNotificationClient(res) {
  notificationSseClients.delete(res);
}

function notifyUserSse(userId, eventName, payload) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const [client, uid] of notificationSseClients.entries()) {
    if (uid === userId) {
      try {
        client.write(frame);
      } catch {
        notificationSseClients.delete(client);
      }
    }
  }
}

function getReminderSettings(db) {
  return (
    db.prepare('SELECT * FROM reminder_settings WHERE id = 1').get() || {
      id: 1,
      due_day: 27,
      lead_days: 5,
      enabled: 1,
      updated_at: nowIso()
    }
  );
}

function getNextEthiopianDueDate(ec, dueDay) {
  if (ec.month <= 12 && ec.day <= dueDay) {
    return { year: ec.year, month: ec.month, day: dueDay };
  }
  if (ec.month < 12) {
    return { year: ec.year, month: ec.month + 1, day: dueDay };
  }
  return { year: ec.year + 1, month: 1, day: dueDay };
}

function getCountdownInfo(db, referenceDate = new Date()) {
  const settings = getReminderSettings(db);
  const ec = toEthiopian(referenceDate);
  const dueDay = settings.due_day;
  const leadDays = settings.lead_days;

  const isRegularMonth = ec.month <= 12;
  const daysLeft = isRegularMonth ? dueDay - ec.day : -1;
  const inReminderWindow = Boolean(settings.enabled) && isRegularMonth && daysLeft >= 0 && daysLeft <= leadDays;

  const nextDue = getNextEthiopianDueDate(ec, dueDay);
  const daysUntilNextDue = daysBetweenEthiopian(ec, nextDue);

  return {
    calendar: 'ethiopic',
    due_day: dueDay,
    lead_days: leadDays,
    enabled: Boolean(settings.enabled),
    year: ec.year,
    month: ec.month > 12 ? 12 : ec.month,
    ec_month: ec.month,
    day: ec.day,
    days_left_this_month: daysLeft,
    days_until_next_due: daysUntilNextDue,
    in_reminder_window: inReminderWindow,
    today_ec_am: formatEthiopianDate(ec, 'am'),
    today_ec_en: formatEthiopianDate(ec, 'en'),
    next_due_date: `${nextDue.year}-${String(nextDue.month).padStart(2, '0')}-${String(nextDue.day).padStart(2, '0')}`,
    next_due_date_am: formatEthiopianDate(nextDue, 'am'),
    next_due_date_en: formatEthiopianDate(nextDue, 'en')
  };
}

/**
 * Evaluate whether referenceDate in Ethiopian Calendar falls within [due_day - lead_days .. due_day]
 * (e.g., days 22..27 of each Ethiopian month) and dispatch payment reminder notifications
 * to every active member who has not yet paid/declared for the current Ethiopian month.
 */
function evaluateAndDispatchReminders(db, options = {}) {
  const settings = getReminderSettings(db);
  const d = options.referenceDate ? new Date(options.referenceDate) : new Date();
  const force = Boolean(options.force);

  const ec = toEthiopian(d);
  const year = ec.year;
  const month = ec.month > 12 ? 12 : ec.month;
  const day = ec.day;
  const dateKey = `${ec.year}-${String(ec.month).padStart(2, '0')}-${String(ec.day).padStart(2, '0')}`;

  const dueDay = settings.due_day;
  const leadDays = settings.lead_days;
  const isRegularMonth = ec.month <= 12;
  const daysLeft = isRegularMonth ? dueDay - day : -1;
  const inWindow = Boolean(settings.enabled) && isRegularMonth && daysLeft >= 0 && daysLeft <= leadDays;

  if (!force && !inWindow) {
    return { dispatched: 0, in_window: false, days_left: daysLeft, date: dateKey, ethiopian: ec, calendar: 'ethiopic' };
  }

  const rateRow = db.prepare('SELECT monthly_amount, currency FROM contribution_settings WHERE year = ?').get(year)
    || db.prepare('SELECT monthly_amount, currency FROM contribution_settings ORDER BY year DESC LIMIT 1').get()
    || { monthly_amount: 500, currency: 'ETB' };

  const unpaidMembers = db.prepare(`
    SELECT u.id, u.full_name, u.email
    FROM users u
    WHERE u.status = 'active'
      AND NOT EXISTS (
        SELECT 1 FROM contributions c
        WHERE c.member_id = u.id
          AND c.year = ?
          AND c.month = ?
          AND c.status IN ('approved', 'pending')
      )
  `).all(year, month);

  const monthAm = getMonthName(month, 'am');
  const monthEn = getMonthName(month, 'en');

  const titleEn = 'Monthly Contribution Reminder (E.C.)';
  const titleAm = 'የወርሃዊ ክፍያ ማንቂያ (ዓ.ም)';

  let bodyEn;
  let bodyAm;
  if (daysLeft === 0) {
    bodyAm = `ወርሃዊ ክፍያህን ክፈል! ዛሬ ${monthAm} ${dueDay} ቀን ${year} ዓ.ም የመጨረሻው የክፍያ ቀን ነው (${rateRow.monthly_amount} ${rateRow.currency})።`;
    bodyEn = `Pay your monthly contribution! Today (${monthEn} ${dueDay}, ${year} E.C.) is the monthly payment due date (${rateRow.monthly_amount} ${rateRow.currency}).`;
  } else if (daysLeft > 0) {
    bodyAm = `ወርሃዊ ክፍያህን ክፈል! ${monthAm} ${dueDay} ቀን ${year} ዓ.ም ከመድረሱ ${daysLeft} ቀን ቀርቷል (${rateRow.monthly_amount} ${rateRow.currency})።`;
    bodyEn = `Pay your monthly contribution! ${daysLeft} day(s) remaining before ${monthEn} ${dueDay}, ${year} E.C. (${rateRow.monthly_amount} ${rateRow.currency}).`;
  } else {
    bodyAm = `ወርሃዊ ክፍያህን ክፈል! የ${monthAm} ${year} ዓ.ም መዋጮ (${rateRow.monthly_amount} ${rateRow.currency}) በየወሩ ${dueDay}ኛ ቀን ይከፈላል።`;
    bodyEn = `Pay your monthly contribution! ${monthEn} ${year} E.C. stewardship (${rateRow.monthly_amount} ${rateRow.currency}) is due on the ${dueDay}th of every Ethiopian month.`;
  }

  const now = nowIso();
  const stmt = force
    ? db.prepare(`
        INSERT INTO notifications (user_id, type, title_en, title_am, body_en, body_am, year, month, reminder_date, days_left, is_read, created_at)
        VALUES (?, 'payment_reminder', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT(user_id, type, year, month, reminder_date) DO UPDATE SET
          title_en = excluded.title_en,
          title_am = excluded.title_am,
          body_en = excluded.body_en,
          body_am = excluded.body_am,
          days_left = excluded.days_left,
          is_read = 0,
          created_at = excluded.created_at
      `)
    : db.prepare(`
        INSERT OR IGNORE INTO notifications (user_id, type, title_en, title_am, body_en, body_am, year, month, reminder_date, days_left, is_read, created_at)
        VALUES (?, 'payment_reminder', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `);

  let dispatched = 0;
  for (const member of unpaidMembers) {
    const res = stmt.run(
      member.id,
      titleEn,
      titleAm,
      bodyEn,
      bodyAm,
      year,
      month,
      dateKey,
      Math.max(0, daysLeft),
      now
    );
    if (res.changes > 0) {
      dispatched++;
      const created = db.prepare(`
        SELECT * FROM notifications
        WHERE user_id = ? AND type = 'payment_reminder' AND year = ? AND month = ? AND reminder_date = ?
      `).get(member.id, year, month, dateKey);
      if (created) {
        notifyUserSse(member.id, 'notification', { notification: created });
      }
    }
  }

  return {
    dispatched,
    eligible_unpaid_members: unpaidMembers.length,
    in_window: inWindow,
    days_left: daysLeft,
    date: dateKey,
    ethiopian: ec,
    calendar: 'ethiopic'
  };
}

module.exports = {
  getReminderSettings,
  getCountdownInfo,
  evaluateAndDispatchReminders,
  registerNotificationClient,
  unregisterNotificationClient,
  notifyUserSse
};
