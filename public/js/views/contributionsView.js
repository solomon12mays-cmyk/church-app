import { apiRequest, esc, formatEtb, formatDate, openModal, closeModal, showToast } from '../api.js';
import { getCurrentEthiopianYear, getCurrentEthiopianMonth } from '../ethiopianCalendar.js';
import { openRejectModal } from './dashboardView.js';

export async function renderContributionsView(container, ctx) {
  const { user, t, lang } = ctx;
  const isAdmin = user.role === 'admin';

  let activeTab = 'table'; // table | history | verify | settings | report
  let selectedYear = getCurrentEthiopianYear();
  let tableScope = isAdmin ? 'all' : 'mine';

  async function paint() {
    const years = [selectedYear - 1, selectedYear, selectedYear + 1];
    const months = t('monthsShort');

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">💰 ${esc(t('table12Month'))}</h2>
          </div>
          <div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;">
            <select id="contrib-year-select" style="width:auto;">
              ${years.map((y) => `<option value="${y}" ${y === selectedYear ? 'selected' : ''}>${y} ${lang === 'am' ? 'ዓ.ም' : 'E.C.'}</option>`).join('')}
            </select>
            <button class="btn btn-primary btn-sm" id="open-declare-btn">+ ${esc(t('declarePayment'))}</button>
          </div>
        </div>

        <div class="tabs no-print">
          <button class="tab-btn ${activeTab === 'table' ? 'active' : ''}" data-ctab="table">${esc(t('table12Month'))}</button>
          <button class="tab-btn ${activeTab === 'history' ? 'active' : ''}" data-ctab="history">${esc(t('contributionHistory'))}</button>
          ${isAdmin ? `
            <button class="tab-btn ${activeTab === 'verify' ? 'active' : ''}" data-ctab="verify">${esc(t('verifyQueue'))}</button>
            <button class="tab-btn ${activeTab === 'settings' ? 'active' : ''}" data-ctab="settings">${esc(t('monthlyAmountSettings'))}</button>
            <button class="tab-btn ${activeTab === 'report' ? 'active' : ''}" data-ctab="report">${esc(t('contributionReport'))}</button>
          ` : ''}
        </div>

        <div id="contrib-tab-body">
          <div class="spinner"></div>
        </div>
      </div>
    `;

    container.querySelector('#contrib-year-select').addEventListener('change', (e) => {
      selectedYear = parseInt(e.target.value, 10);
      paint();
    });

    container.querySelector('#open-declare-btn').addEventListener('click', () => {
      openDeclareModal(selectedYear, null, t, paint);
    });

    container.querySelectorAll('[data-ctab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.ctab;
        paint();
      });
    });

    const bodyEl = container.querySelector('#contrib-tab-body');

    if (activeTab === 'table') {
      const tableRes = await apiRequest(`/api/contributions/table?year=${selectedYear}&scope=${tableScope}`);
      const { setting, rows, monthTotals } = tableRes;

      if (tableScope === 'mine' || !isAdmin) {
        const myRow = rows[0] || { months: [], total_approved: 0, total_pending: 0, paid_months: 0, expected_annual: setting.monthly_amount * 12 };
        bodyEl.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.75rem;margin-bottom:1rem;">
            <div>
              <strong>${esc(t('monthlyRate'))}:</strong> <span class="badge badge-hymn">${esc(formatEtb(setting.monthly_amount))}</span>
              &nbsp;·&nbsp;
              <strong>${esc(t('approved'))}:</strong> ${esc(formatEtb(myRow.total_approved))} (${myRow.paid_months}/12)
            </div>
            ${isAdmin ? `
              <div style="display:flex;gap:0.4rem;">
                <button class="btn btn-secondary btn-sm" id="scope-mine-btn">${esc(t('myTable'))}</button>
                <button class="btn btn-primary btn-sm" id="scope-all-btn">${esc(t('allMembersMatrix'))}</button>
              </div>
            ` : ''}
          </div>
          <div class="month-grid">
            ${myRow.months.map((m) => `
              <div class="month-card status-${esc(m.status)}" data-declare-month="${m.month}" data-month-status="${esc(m.status)}">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <strong>${esc(months[m.month - 1])} ${selectedYear}</strong>
                  <span class="badge badge-${esc(m.status)}">${esc(t(m.status))}</span>
                </div>
                <div style="font-size:1rem;font-weight:700;">${m.amount ? esc(formatEtb(m.amount)) : esc(formatEtb(m.expected_amount))}</div>
                <div style="font-size:0.76rem;color:var(--text-muted);">
                  ${m.status === 'unpaid' ? `Click to ${t('declarePayment')}` : (m.admin_remark || (m.status === 'rejected' ? 'Click to re-declare' : 'Recorded'))}
                </div>
              </div>
            `).join('')}
          </div>
        `;

        bodyEl.querySelectorAll('[data-declare-month]').forEach((card) => {
          card.addEventListener('click', () => {
            const st = card.dataset.monthStatus;
            if (st === 'approved' || st === 'pending') {
              showToast(`Month is already ${st}`, 'info');
              return;
            }
            openDeclareModal(selectedYear, parseInt(card.dataset.declareMonth, 10), t, paint);
          });
        });
      } else {
        // Admin All-Members 12-Month Matrix
        bodyEl.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.75rem;margin-bottom:1rem;">
            <div>
              <strong>${esc(t('monthlyRate'))}:</strong> <span class="badge badge-hymn">${esc(formatEtb(setting.monthly_amount))}</span>
            </div>
            <div style="display:flex;gap:0.4rem;">
              <button class="btn btn-primary btn-sm" id="scope-mine-btn">${esc(t('myTable'))}</button>
              <button class="btn btn-secondary btn-sm" id="scope-all-btn">${esc(t('allMembersMatrix'))}</button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>${esc(t('fullName'))}</th>
                  ${months.map((m) => `<th style="text-align:center;">${esc(m)}</th>`).join('')}
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((r) => `
                  <tr>
                    <td>
                      <div style="font-weight:700;">${esc(r.full_name)}</div>
                      <div style="font-size:0.75rem;color:var(--text-muted);">${r.paid_months}/12</div>
                    </td>
                    ${r.months.map((cell) => `
                      <td>
                        <div class="matrix-cell ${esc(cell.status)}" title="${esc(cell.status)} ${cell.amount ? formatEtb(cell.amount) : ''}">
                          ${cell.status === 'approved' ? '✓' : cell.status === 'pending' ? '⏳' : cell.status === 'rejected' ? '✕' : '—'}
                        </div>
                      </td>
                    `).join('')}
                    <td><strong>${esc(formatEtb(r.total_approved))}</strong></td>
                  </tr>
                `).join('')}
              </tbody>
              <tfoot>
                <tr style="background:var(--surface-alt);font-weight:700;">
                  <td>Monthly Totals</td>
                  ${monthTotals.map((mt) => `<td style="text-align:center;font-size:0.75rem;">${mt.approved_amount ? mt.approved_amount : '-'}</td>`).join('')}
                  <td>${esc(formatEtb(rows.reduce((a, b) => a + b.total_approved, 0)))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        `;
      }

      bodyEl.querySelector('#scope-mine-btn')?.addEventListener('click', () => {
        tableScope = 'mine';
        paint();
      });
      bodyEl.querySelector('#scope-all-btn')?.addEventListener('click', () => {
        tableScope = 'all';
        paint();
      });
    }

    if (activeTab === 'history') {
      const res = await apiRequest(`/api/contributions?year=${selectedYear}&scope=${isAdmin ? 'all' : 'mine'}`);
      const items = res.contributions || [];
      bodyEl.innerHTML = renderContributionsTable(items, months, false, t);
    }

    if (activeTab === 'verify' && isAdmin) {
      const res = await apiRequest('/api/contributions?status=pending&scope=all');
      const items = res.contributions || [];
      bodyEl.innerHTML = items.length === 0
        ? `<p style="color:var(--text-muted);">No pending payment declarations waiting for verification.</p>`
        : renderContributionsTable(items, months, true, t);

      bodyEl.querySelectorAll('[data-approve-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await apiRequest(`/api/contributions/${btn.dataset.approveId}/approve`, { method: 'POST', body: {} });
            showToast('Payment approved', 'success');
            paint();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });

      bodyEl.querySelectorAll('[data-reject-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          openRejectModal(btn.dataset.rejectId, t, paint);
        });
      });
    }

    if (activeTab === 'settings' && isAdmin) {
      const [res, remRes] = await Promise.all([
        apiRequest('/api/contributions/settings'),
        apiRequest('/api/reminders/settings')
      ]);
      const current = (res.settings || []).find((s) => s.year === selectedYear) || { year: selectedYear, monthly_amount: 500, currency: 'ETB', notes: '' };
      const rem = remRes.settings || { due_day: 27, lead_days: 5, enabled: 1 };
      const cd = remRes.countdown || {};

      bodyEl.innerHTML = `
        <div class="grid grid-2">
          <form id="rate-settings-form">
            <h3 style="margin-top:0;">${esc(t('monthlyAmountSettings'))}</h3>
            <div class="form-group">
              <label>${esc(t('year'))}</label>
              <input class="input" type="number" name="year" value="${selectedYear}" required />
            </div>
            <div class="form-group">
              <label>${esc(t('monthlyRate'))}</label>
              <input class="input" type="number" step="0.01" min="1" name="monthly_amount" value="${current.monthly_amount}" required />
            </div>
            <div class="form-group">
              <label>${esc(t('notes'))}</label>
              <input class="input" name="notes" value="${esc(current.notes || '')}" />
            </div>
            <button class="btn btn-primary" type="submit">${esc(t('saveRate'))}</button>
          </form>

          <div>
            <h3 style="margin-top:0;">🔔 ${esc(t('alarmSettingsTitle'))}</h3>
            <p style="font-size:0.84rem;color:var(--text-muted);margin-top:0;">
              ${esc(t('nextDueLabel'))}: <strong>${esc((lang === 'am' ? cd.next_due_date_am : cd.next_due_date_en) || cd.next_due_date || '')}</strong>
            </p>
            <form id="reminder-settings-form">
              <div class="grid grid-2">
                <div class="form-group">
                  <label>${esc(t('dueDayLabel'))}</label>
                  <input class="input" type="number" min="1" max="28" name="due_day" value="${rem.due_day}" required />
                </div>
                <div class="form-group">
                  <label>${esc(t('leadDaysLabel'))}</label>
                  <input class="input" type="number" min="1" max="15" name="lead_days" value="${rem.lead_days}" required />
                </div>
              </div>
              <div class="form-group">
                <label style="display:flex;align-items:center;gap:0.5rem;">
                  <input type="checkbox" name="enabled" ${rem.enabled ? 'checked' : ''} /> ${esc(t('reminderEnabled'))}
                </label>
              </div>
              <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
                <button class="btn btn-primary" type="submit">${esc(t('saveReminderSettings'))}</button>
                <button class="btn btn-teal" type="button" id="trigger-reminder-now-btn">🔔 ${esc(t('triggerReminderNow'))}</button>
              </div>
            </form>
          </div>
        </div>
      `;
      bodyEl.querySelector('#rate-settings-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiRequest('/api/contributions/settings', {
            method: 'PUT',
            body: {
              year: Number(fd.get('year')),
              monthly_amount: Number(fd.get('monthly_amount')),
              currency: 'ETB',
              notes: fd.get('notes')
            }
          });
          showToast('Monthly contribution rate updated', 'success');
          paint();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      bodyEl.querySelector('#reminder-settings-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiRequest('/api/reminders/settings', {
            method: 'PUT',
            body: {
              due_day: Number(fd.get('due_day')),
              lead_days: Number(fd.get('lead_days')),
              enabled: fd.get('enabled') === 'on'
            }
          });
          showToast('Monthly reminder alarm settings saved', 'success');
          paint();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      bodyEl.querySelector('#trigger-reminder-now-btn').addEventListener('click', async () => {
        try {
          const trig = await apiRequest('/api/reminders/trigger', {
            method: 'POST',
            body: { force: true }
          });
          showToast(`Reminder sent to ${trig.dispatched} unpaid member(s)`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    if (activeTab === 'report' && isAdmin) {
      const rep = await apiRequest(`/api/contributions/report?year=${selectedYear}`);
      const { summary, members } = rep;
      bodyEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.75rem;margin-bottom:1rem;">
          <div>
            <strong>${selectedYear} Stewardship Summary</strong>
          </div>
          <div class="no-print" style="display:flex;gap:0.5rem;">
            <a class="btn btn-teal btn-sm" href="/api/contributions/report?year=${selectedYear}&format=csv">${esc(t('exportCsv'))}</a>
            <button class="btn btn-secondary btn-sm" id="print-report-btn">${esc(t('printReport'))}</button>
          </div>
        </div>
        <div class="grid grid-4" style="margin-bottom:1rem;">
          <div class="kpi-card"><span class="kpi-label">Members</span><span class="kpi-value">${summary.total_members}</span></div>
          <div class="kpi-card"><span class="kpi-label">Total Approved</span><span class="kpi-value">${esc(formatEtb(summary.total_approved))}</span></div>
          <div class="kpi-card"><span class="kpi-label">Total Pending</span><span class="kpi-value">${esc(formatEtb(summary.total_pending))}</span></div>
          <div class="kpi-card"><span class="kpi-label">Collection Rate</span><span class="kpi-value">${summary.collection_rate_pct}%</span></div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>${esc(t('fullName'))}</th>
                <th>Paid Months</th>
                <th>Approved (ETB)</th>
                <th>Pending (ETB)</th>
                <th>Annual Target</th>
              </tr>
            </thead>
            <tbody>
              ${members.map((m) => `
                <tr>
                  <td>${esc(m.full_name)}</td>
                  <td>${m.paid_months} / 12</td>
                  <td><strong>${esc(formatEtb(m.total_approved))}</strong></td>
                  <td>${esc(formatEtb(m.total_pending))}</td>
                  <td>${esc(formatEtb(m.expected_annual))}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
      bodyEl.querySelector('#print-report-btn')?.addEventListener('click', () => window.print());
    }
  }

  await paint();
}

function renderContributionsTable(items, months, showVerifyActions, t) {
  if (!items.length) return `<p style="color:var(--text-muted);">No contribution records found.</p>`;
  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Member</th>
            <th>Period</th>
            <th>${esc(t('amount'))}</th>
            <th>Method / Ref</th>
            <th>${esc(t('status'))}</th>
            <th>Remark / Receipt</th>
            ${showVerifyActions ? '<th>Actions</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${items.map((c) => `
            <tr>
              <td><strong>${esc(c.member_name)}</strong></td>
              <td>${esc(months[c.month - 1])} ${c.year}</td>
              <td><strong>${esc(formatEtb(c.amount))}</strong></td>
              <td>
                <div>${esc(c.payment_method)}</div>
                <div style="font-size:0.76rem;color:var(--text-muted);">${esc(c.reference_number || '-')}</div>
              </td>
              <td><span class="badge badge-${esc(c.status)}">${esc(t(c.status))}</span></td>
              <td>
                <div style="font-size:0.8rem;">${esc(c.admin_remark || c.notes || '-')}</div>
                ${c.receipt_path ? `<a href="${esc(c.receipt_path)}" target="_blank" style="font-size:0.78rem;color:var(--primary);">View Receipt</a>` : ''}
                <div style="font-size:0.72rem;color:var(--text-muted);">${esc(formatDate(c.declared_at))}</div>
              </td>
              ${showVerifyActions ? `
                <td>
                  <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
                    <button class="btn btn-success btn-sm" data-approve-id="${c.id}">${esc(t('approve'))}</button>
                    <button class="btn btn-danger btn-sm" data-reject-id="${c.id}">${esc(t('reject'))}</button>
                  </div>
                </td>
              ` : ''}
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function openDeclareModal(year, preselectedMonth, t, onDone) {
  let defaultAmount = 500;
  try {
    const res = await apiRequest('/api/contributions/settings');
    const found = (res.settings || []).find((s) => s.year === year) || (res.settings || [])[0];
    if (found) defaultAmount = found.monthly_amount;
  } catch {
    // fallback
  }

  const months = t('monthsShort');
  const currentMonth = preselectedMonth || getCurrentEthiopianMonth();

  const modal = openModal(`
    <h3 style="margin-top:0;">💳 ${esc(t('declarePayment'))}</h3>
    <form id="declare-payment-form">
      <div class="grid grid-2">
        <div class="form-group">
          <label>${esc(t('year'))}</label>
          <input class="input" type="number" name="year" value="${year}" required />
        </div>
        <div class="form-group">
          <label>${esc(t('month'))}</label>
          <select name="month" required>
            ${months.map((m, idx) => `<option value="${idx + 1}" ${idx + 1 === currentMonth ? 'selected' : ''}>${idx + 1} - ${esc(m)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="grid grid-2">
        <div class="form-group">
          <label>${esc(t('amount'))}</label>
          <input class="input" type="number" step="0.01" min="1" name="amount" value="${defaultAmount}" required />
        </div>
        <div class="form-group">
          <label>${esc(t('paymentMethod'))}</label>
          <select name="payment_method">
            <option value="Telebirr">Telebirr</option>
            <option value="CBE Birr">CBE Birr</option>
            <option value="Bank Transfer">Bank Transfer</option>
            <option value="Cash">Cash</option>
          </select>
        </div>
      </div>
      <div class="form-group">
        <label>${esc(t('referenceNumber'))}</label>
        <input class="input" name="reference_number" placeholder="e.g. TB-992014" />
      </div>
      <div class="form-group">
        <label>${esc(t('receiptFile'))}</label>
        <input class="input" type="file" name="receipt" accept=".jpg,.jpeg,.png,.webp,.gif,.pdf" />
      </div>
      <div class="form-group">
        <label>${esc(t('notes'))}</label>
        <textarea class="input" name="notes" rows="2"></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
        <button type="button" class="btn btn-secondary" id="dec-cancel">${esc(t('cancel'))}</button>
        <button type="submit" class="btn btn-primary">${esc(t('declarePayment'))}</button>
      </div>
    </form>
  `);

  modal.querySelector('#dec-cancel').addEventListener('click', closeModal);
  modal.querySelector('#declare-payment-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiRequest('/api/contributions/declare', {
        method: 'POST',
        body: fd
      });
      closeModal();
      showToast('Payment declaration submitted for verification', 'success');
      onDone();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}
