import { apiRequest, esc, formatEtb, formatDate, openModal, closeModal, showToast } from '../api.js';
import { getCurrentEthiopianYear } from '../ethiopianCalendar.js';

export async function renderDashboardView(container, ctx) {
  const { user, t, navigate } = ctx;
  const currentYear = getCurrentEthiopianYear();

  const announcementsRes = await apiRequest(`/api/announcements${user.role === 'admin' ? '?all=1' : ''}`);
  const announcements = announcementsRes.announcements || [];

  if (user.role === 'admin') {
    const dash = await apiRequest(`/api/admin/dashboard?year=${currentYear}`);
    const { stats, monthly_series: series, pending_queue: pendingQueue, setting } = dash;
    const months = t('monthsShort');
    const maxVal = Math.max(setting.monthly_amount || 500, ...series.map((s) => s.approved_amount), 1);

    const seriesMap = new Map(series.map((s) => [s.month, s]));

    container.innerHTML = `
      <div class="grid" style="gap:1.25rem;">
        <div class="grid grid-4">
          <div class="kpi-card">
            <span class="kpi-label">${esc(t('totalMembers'))}</span>
            <span class="kpi-value">${stats.members.total_members}</span>
            <span class="kpi-sub">${stats.members.active_members} ${esc(t('activeMembers'))} · ${stats.members.suspended_members} ${esc(t('suspendedMembers'))}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">${esc(t('collectedThisYear'))} (${currentYear})</span>
            <span class="kpi-value">${esc(formatEtb(stats.contributions.approved_year_amount))}</span>
            <span class="kpi-sub">${stats.contributions.approved_year_count} approved · ${esc(formatEtb(setting.monthly_amount))}/mo</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">${esc(t('pendingApprovals'))}</span>
            <span class="kpi-value" style="color:var(--warning);">${stats.contributions.pending_verifications_count || 0}</span>
            <span class="kpi-sub">${esc(formatEtb(stats.contributions.pending_year_amount))} pending</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">${esc(t('mediaAndHymns'))} & ${esc(t('chatMessages'))}</span>
            <span class="kpi-value">${stats.media.total_media} / ${stats.chat_messages}</span>
            <span class="kpi-sub">${stats.media.hymns_count || 0} hymns · ${stats.media.total_plays || 0} plays</span>
          </div>
        </div>

        <div class="grid grid-2">
          <section class="card">
            <div class="card-header">
              <h2 class="card-title">📊 ${esc(t('monthlyTrend'))} (${currentYear})</h2>
              <button class="btn btn-secondary btn-sm" id="dash-go-contrib">${esc(t('table12Month'))}</button>
            </div>
            <div class="bar-chart">
              ${months.map((label, idx) => {
                const row = seriesMap.get(idx + 1) || { approved_amount: 0 };
                const pct = Math.max(4, Math.round((row.approved_amount / maxVal) * 100));
                return `
                  <div class="bar-col" title="${label}: ${formatEtb(row.approved_amount)}">
                    <div class="bar-fill" style="height:${pct}%;"></div>
                    <span class="bar-label">${esc(label)}</span>
                  </div>
                `;
              }).join('')}
            </div>
          </section>

          <section class="card">
            <div class="card-header">
              <h2 class="card-title">⏳ ${esc(t('verifyQueue'))}</h2>
              <button class="btn btn-secondary btn-sm" id="dash-go-verify">${esc(t('navContributions'))}</button>
            </div>
            ${pendingQueue.length === 0 ? `<p style="color:var(--text-muted);">All payment declarations are verified.</p>` : `
              <div class="grid" style="gap:0.6rem;">
                ${pendingQueue.slice(0, 4).map((p) => `
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;padding:0.65rem;border:1px solid var(--border);border-radius:9px;">
                    <div>
                      <div style="font-weight:700;font-size:0.9rem;">${esc(p.member_name)} — ${esc(months[p.month - 1])} ${p.year}</div>
                      <div style="font-size:0.78rem;color:var(--text-muted);">${esc(formatEtb(p.amount))} · ${esc(p.payment_method)} ${p.reference_number ? `(${esc(p.reference_number)})` : ''}</div>
                    </div>
                    <div style="display:flex;gap:0.35rem;">
                      <button class="btn btn-success btn-sm" data-quick-approve="${p.id}">✓</button>
                      <button class="btn btn-danger btn-sm" data-quick-reject="${p.id}">✕</button>
                    </div>
                  </div>
                `).join('')}
              </div>
            `}
          </section>
        </div>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">📢 ${esc(t('manageAnnouncements'))}</h2>
            <button class="btn btn-primary btn-sm" id="new-ann-btn">+ ${esc(t('newAnnouncement'))}</button>
          </div>
          ${renderAnnouncementsList(announcements, true, t)}
        </section>
      </div>
    `;

    container.querySelector('#dash-go-contrib')?.addEventListener('click', () => navigate('contributions'));
    container.querySelector('#dash-go-verify')?.addEventListener('click', () => navigate('contributions'));

    container.querySelectorAll('[data-quick-approve]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/contributions/${btn.dataset.quickApprove}/approve`, { method: 'POST', body: {} });
          showToast('Payment approved', 'success');
          renderDashboardView(container, ctx);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    container.querySelectorAll('[data-quick-reject]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openRejectModal(btn.dataset.quickReject, t, () => renderDashboardView(container, ctx));
      });
    });

    container.querySelector('#new-ann-btn')?.addEventListener('click', () => {
      openAnnouncementModal(null, t, () => renderDashboardView(container, ctx));
    });

    bindAnnouncementAdminActions(container, announcements, t, () => renderDashboardView(container, ctx));
    return;
  }

  // Member Home Dashboard
  const tableRes = await apiRequest(`/api/contributions/table?year=${currentYear}&scope=mine`);
  const row = tableRes.rows[0] || { paid_months: 0, total_approved: 0, expected_annual: 6000, months: [] };
  const pct = Math.min(100, Math.round((row.paid_months / 12) * 100));

  container.innerHTML = `
    <div class="grid" style="gap:1.25rem;">
      <div class="grid grid-2">
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">📅 ${esc(t('myYearProgress'))} (${currentYear})</h2>
            <span class="badge badge-approved">${row.paid_months} / 12</span>
          </div>
          <p style="margin:0 0 0.7rem;font-size:1.3rem;font-weight:800;">${esc(formatEtb(row.total_approved))} <span style="font-size:0.85rem;font-weight:500;color:var(--text-muted);">/ ${esc(formatEtb(row.expected_annual))}</span></p>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
          <div style="margin-top:1rem;display:flex;gap:0.6rem;flex-wrap:wrap;">
            <button class="btn btn-primary btn-sm" id="member-go-contrib">${esc(t('table12Month'))}</button>
            <button class="btn btn-teal btn-sm" id="member-go-chat">${esc(t('navChat'))}</button>
            <button class="btn btn-secondary btn-sm" id="member-go-media">${esc(t('navMedia'))}</button>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">🙏 ${esc(user.full_name)}</h2>
            <span class="badge badge-member">${esc(user.ministry_title || 'Member')}</span>
          </div>
          <p style="margin:0;color:var(--text-muted);font-size:0.92rem;">${esc(user.bio || 'Active church community member.')}</p>
          <div style="margin-top:1rem;">
            <button class="btn btn-secondary btn-sm" id="member-go-profile">${esc(t('manageProfile'))}</button>
          </div>
        </section>
      </div>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">📢 ${esc(t('announcements'))}</h2>
        </div>
        ${renderAnnouncementsList(announcements, false, t)}
      </section>
    </div>
  `;

  container.querySelector('#member-go-contrib')?.addEventListener('click', () => navigate('contributions'));
  container.querySelector('#member-go-chat')?.addEventListener('click', () => navigate('chat'));
  container.querySelector('#member-go-media')?.addEventListener('click', () => navigate('media'));
  container.querySelector('#member-go-profile')?.addEventListener('click', () => navigate('profile'));
}

function renderAnnouncementsList(list, isAdmin, t) {
  if (!list.length) return `<p style="color:var(--text-muted);">${esc(t('noAnnouncements'))}</p>`;
  return `
    <div class="grid" style="gap:0.75rem;">
      ${list.map((a) => `
        <article style="border:1px solid var(--border);border-radius:10px;padding:0.9rem;background:var(--bg);">
          <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;margin-bottom:0.35rem;">
            ${a.is_pinned ? `<span class="badge badge-hymn">📌 ${esc(t('pinned'))}</span>` : ''}
            <span class="badge badge-${esc(a.priority)}">${esc(a.priority.toUpperCase())}</span>
            ${!a.is_published ? `<span class="badge badge-unpaid">DRAFT</span>` : ''}
            <span style="font-size:0.76rem;color:var(--text-muted);margin-left:auto;">${esc(formatDate(a.created_at))}</span>
          </div>
          <h3 style="margin:0 0 0.25rem;font-size:0.98rem;">${esc(a.title)}</h3>
          <p style="margin:0;color:var(--text-muted);white-space:pre-wrap;font-size:0.9rem;">${esc(a.body)}</p>
          ${isAdmin ? `
            <div style="margin-top:0.65rem;display:flex;gap:0.4rem;">
              <button class="btn btn-secondary btn-sm" data-edit-ann="${a.id}">${esc(t('editMember'))}</button>
              <button class="btn btn-danger btn-sm" data-del-ann="${a.id}">${esc(t('deleteMedia'))}</button>
            </div>
          ` : ''}
        </article>
      `).join('')}
    </div>
  `;
}

function openAnnouncementModal(existing, t, onDone) {
  const modal = openModal(`
    <h3 style="margin-top:0;">${existing ? esc(t('editMember')) : esc(t('newAnnouncement'))}</h3>
    <form id="ann-form">
      <div class="form-group">
        <label>Title</label>
        <input class="input" name="title" required value="${esc(existing?.title || '')}" />
      </div>
      <div class="form-group">
        <label>Message</label>
        <textarea class="input" name="body" rows="4" required>${esc(existing?.body || '')}</textarea>
      </div>
      <div class="grid grid-2">
        <div class="form-group">
          <label>Priority</label>
          <select name="priority">
            <option value="normal" ${existing?.priority === 'normal' ? 'selected' : ''}>Normal</option>
            <option value="important" ${existing?.priority === 'important' ? 'selected' : ''}>Important</option>
            <option value="urgent" ${existing?.priority === 'urgent' ? 'selected' : ''}>Urgent</option>
          </select>
        </div>
        <div class="form-group" style="justify-content:center;">
          <label style="display:flex;align-items:center;gap:0.5rem;cursor:pointer;">
            <input type="checkbox" name="is_pinned" ${existing?.is_pinned ? 'checked' : ''} /> Pin to top
          </label>
          <label style="display:flex;align-items:center;gap:0.5rem;cursor:pointer;margin-top:0.4rem;">
            <input type="checkbox" name="is_published" ${existing?.is_published !== 0 ? 'checked' : ''} /> Published (visible to visitors & members)
          </label>
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:0.5rem;margin-top:0.75rem;">
        <button type="button" class="btn btn-secondary" id="ann-cancel">${esc(t('cancel'))}</button>
        <button type="submit" class="btn btn-primary">${esc(t('save'))}</button>
      </div>
    </form>
  `);
  modal.querySelector('#ann-cancel').addEventListener('click', closeModal);
  modal.querySelector('#ann-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = {
      title: fd.get('title'),
      body: fd.get('body'),
      priority: fd.get('priority'),
      is_pinned: fd.get('is_pinned') === 'on',
      is_published: fd.get('is_published') === 'on'
    };
    try {
      await apiRequest(existing ? `/api/announcements/${existing.id}` : '/api/announcements', {
        method: existing ? 'PUT' : 'POST',
        body: payload
      });
      closeModal();
      showToast('Announcement saved', 'success');
      onDone();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function bindAnnouncementAdminActions(container, list, t, onDone) {
  container.querySelectorAll('[data-edit-ann]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = list.find((a) => String(a.id) === btn.dataset.editAnn);
      if (item) openAnnouncementModal(item, t, onDone);
    });
  });
  container.querySelectorAll('[data-del-ann]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiRequest(`/api/announcements/${btn.dataset.delAnn}`, { method: 'DELETE' });
        showToast('Announcement deleted', 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

export function openRejectModal(contribId, t, onDone) {
  const modal = openModal(`
    <h3 style="margin-top:0;">${esc(t('reject'))}</h3>
    <form id="reject-form">
      <div class="form-group">
        <label>${esc(t('rejectionReason'))}</label>
        <textarea class="input" name="admin_remark" rows="3" required placeholder="e.g., Transaction reference did not match bank statement"></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
        <button type="button" class="btn btn-secondary" id="rej-cancel">${esc(t('cancel'))}</button>
        <button type="submit" class="btn btn-danger">${esc(t('reject'))}</button>
      </div>
    </form>
  `);
  modal.querySelector('#rej-cancel').addEventListener('click', closeModal);
  modal.querySelector('#reject-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiRequest(`/api/contributions/${contribId}/reject`, {
        method: 'POST',
        body: { admin_remark: fd.get('admin_remark') }
      });
      closeModal();
      showToast('Payment rejected', 'info');
      onDone();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}
