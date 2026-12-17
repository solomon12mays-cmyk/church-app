import { apiRequest, esc, formatDate, openModal, closeModal, showToast } from './api.js';

export function playAlarmBell() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [659.25, 987.77, 1318.51]; // E5, B5, E6 warm church chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.9);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.95);
    });
  } catch {
    // Ignore autoplay restriction before user interaction
  }
}

export async function showBrowserNotification(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && reg.showNotification) {
        await reg.showNotification(title, {
          body,
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          tag: 'church-monthly-payment-reminder'
        });
        return;
      }
    }
    new Notification(title, { body, icon: '/icons/icon-192.png' });
  } catch {
    // ignore
  }
}

export function openNotificationsModal({ notifications, countdown, lang, t, navigate, onUpdated }) {
  const canEnableBrowser = 'Notification' in window && Notification.permission === 'default';

  const modal = openModal(`
    <div style="display:flex;justify-content:space-between;align-items:center;gap:0.6rem;margin-bottom:0.85rem;">
      <h3 style="margin:0;">🔔 ${esc(t('notificationsTitle'))}</h3>
      <button class="btn btn-secondary btn-sm" id="notif-close">${esc(t('close'))}</button>
    </div>

    <div style="padding:0.85rem;border-radius:10px;background:var(--accent-soft);border:1px solid var(--border);margin-bottom:0.9rem;">
      <div style="font-weight:700;font-size:0.92rem;">
        📅 ${esc(t('nextDueLabel'))}: ${esc((lang === 'am' ? countdown?.next_due_date_am : countdown?.next_due_date_en) || countdown?.next_due_date || '')}
      </div>
      <div style="font-size:0.82rem;color:var(--text-muted);margin-top:0.2rem;">
        ${lang === 'am'
          ? `በየኢትዮጵያዊ ወሩ ${countdown?.due_day || 27} ቀን የክፍያ ቀን ሲሆን፣ ${countdown?.lead_days || 5} ቀን ሲቀረው ጀምሮ ማንቂያ ይላካል።`
          : `Due on day ${countdown?.due_day || 27} of every Ethiopian month. Daily reminders start ${countdown?.lead_days || 5} days prior.`}
      </div>
      <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-top:0.65rem;">
        <button class="btn btn-secondary btn-sm" id="test-bell-btn">🔔 ${esc(t('testAlarmBell'))}</button>
        ${canEnableBrowser ? `<button class="btn btn-teal btn-sm" id="enable-browser-notif">${esc(t('enableBrowserAlerts'))}</button>` : ''}
        ${notifications.some((n) => !n.is_read) ? `<button class="btn btn-primary btn-sm" id="mark-all-read-btn">${esc(t('markAllRead'))}</button>` : ''}
      </div>
    </div>

    ${notifications.length === 0 ? `<p style="color:var(--text-muted);">${esc(t('noNotifications'))}</p>` : `
      <div class="grid" style="gap:0.6rem;">
        ${notifications.map((n) => {
          const title = lang === 'am' ? n.title_am : n.title_en;
          const body = lang === 'am' ? n.body_am : n.body_en;
          return `
            <div style="padding:0.8rem;border-radius:10px;border:1px solid ${n.is_read ? 'var(--border)' : 'var(--primary)'};background:${n.is_read ? 'var(--bg)' : 'var(--primary-soft)'};">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
                <strong style="font-size:0.92rem;">${esc(title)}</strong>
                <span style="font-size:0.74rem;color:var(--text-muted);">${esc(formatDate(n.created_at))}</span>
              </div>
              <p style="margin:0.35rem 0 0.55rem;font-size:0.88rem;">${esc(body)}</p>
              <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
                ${n.type === 'payment_reminder' ? `<button class="btn btn-primary btn-sm" data-notif-pay="${n.id}">${esc(t('payNow'))}</button>` : ''}
                ${!n.is_read ? `<button class="btn btn-secondary btn-sm" data-notif-read="${n.id}">${esc(t('markRead'))}</button>` : ''}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `}
  `);

  modal.querySelector('#notif-close').addEventListener('click', closeModal);
  modal.querySelector('#test-bell-btn').addEventListener('click', () => {
    playAlarmBell();
    showToast(lang === 'am' ? '🔔 የማንቂያ ደወል ድምፅ ተሞክሯል!' : '🔔 Reminder alarm bell tested!', 'info');
  });

  modal.querySelector('#enable-browser-notif')?.addEventListener('click', async () => {
    const perm = await Notification.requestPermission();
    showToast(perm === 'granted' ? 'Browser notifications enabled' : `Notification permission: ${perm}`, perm === 'granted' ? 'success' : 'info');
    closeModal();
  });

  modal.querySelector('#mark-all-read-btn')?.addEventListener('click', async () => {
    await apiRequest('/api/notifications/read-all', { method: 'PATCH', body: {} });
    closeModal();
    onUpdated();
  });

  modal.querySelectorAll('[data-notif-read]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await apiRequest(`/api/notifications/${btn.dataset.notifRead}/read`, { method: 'PATCH', body: {} });
      closeModal();
      onUpdated();
    });
  });

  modal.querySelectorAll('[data-notif-pay]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await apiRequest(`/api/notifications/${btn.dataset.notifPay}/read`, { method: 'PATCH', body: {} });
      closeModal();
      navigate('contributions');
      onUpdated();
    });
  });
}
