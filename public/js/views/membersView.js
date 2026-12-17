import { apiRequest, esc, formatEtb, openModal, closeModal, renderAvatar, showToast } from '../api.js';

export async function renderMembersView(container, ctx) {
  const { user, t } = ctx;
  let search = '';
  let statusFilter = '';

  async function loadAndPaint() {
    const params = new URLSearchParams();
    if (search) params.set('q', search);
    if (statusFilter) params.set('status', statusFilter);

    const res = await apiRequest(`/api/members?${params.toString()}`);
    const members = res.members || [];

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">👥 ${esc(t('memberManagement'))} (${members.length})</h2>
          <button class="btn btn-primary btn-sm" id="add-member-btn">+ ${esc(t('addMember'))}</button>
        </div>

        <div style="display:flex;gap:0.65rem;flex-wrap:wrap;margin-bottom:1rem;">
          <input class="input" id="member-search" style="max-width:300px;" placeholder="${esc(t('searchMembers'))}" value="${esc(search)}" />
          <select id="member-status-filter" style="max-width:180px;">
            <option value="">All Statuses</option>
            <option value="active" ${statusFilter === 'active' ? 'selected' : ''}>${esc(t('statusActive'))}</option>
            <option value="suspended" ${statusFilter === 'suspended' ? 'selected' : ''}>${esc(t('statusSuspended'))}</option>
          </select>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>${esc(t('fullName'))}</th>
                <th>${esc(t('email'))} / ${esc(t('phone'))}</th>
                <th>${esc(t('ministryTitle'))}</th>
                <th>Role</th>
                <th>${esc(t('status'))}</th>
                <th>Approved Total</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${members.map((m) => `
                <tr>
                  <td>
                    <div style="display:flex;align-items:center;gap:0.55rem;">
                      ${renderAvatar(m, 34)}
                      <strong>${esc(m.full_name)}</strong>
                    </div>
                  </td>
                  <td>
                    <div>${esc(m.email)}</div>
                    <div style="font-size:0.78rem;color:var(--text-muted);">${esc(m.phone || '-')}</div>
                  </td>
                  <td>${esc(m.ministry_title || 'Member')}</td>
                  <td><span class="badge badge-${esc(m.role)}">${esc(m.role === 'admin' ? t('roleAdmin') : t('roleMember'))}</span></td>
                  <td><span class="badge badge-${esc(m.status)}">${esc(m.status === 'active' ? t('statusActive') : t('statusSuspended'))}</span></td>
                  <td><strong>${esc(formatEtb(m.total_approved_amount))}</strong></td>
                  <td>
                    <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
                      <button class="btn btn-secondary btn-sm" data-edit-member="${m.id}">${esc(t('editMember'))}</button>
                      <button class="btn btn-secondary btn-sm" data-role-member="${m.id}">${esc(t('assignRole'))}</button>
                      ${m.id !== user.id ? `
                        <button class="btn ${m.status === 'active' ? 'btn-danger' : 'btn-success'} btn-sm" data-toggle-status="${m.id}" data-next-status="${m.status === 'active' ? 'suspended' : 'active'}">
                          ${m.status === 'active' ? esc(t('suspend')) : esc(t('activate'))}
                        </button>
                      ` : ''}
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelector('#member-search').addEventListener('input', (e) => {
      search = e.target.value;
      clearTimeout(window.__memberSearchTimer);
      window.__memberSearchTimer = setTimeout(loadAndPaint, 250);
    });

    container.querySelector('#member-status-filter').addEventListener('change', (e) => {
      statusFilter = e.target.value;
      loadAndPaint();
    });

    container.querySelector('#add-member-btn').addEventListener('click', () => {
      openMemberModal(null, t, loadAndPaint);
    });

    container.querySelectorAll('[data-edit-member]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = members.find((x) => String(x.id) === btn.dataset.editMember);
        if (m) openMemberModal(m, t, loadAndPaint);
      });
    });

    container.querySelectorAll('[data-role-member]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = members.find((x) => String(x.id) === btn.dataset.roleMember);
        if (m) openRoleModal(m, t, loadAndPaint);
      });
    });

    container.querySelectorAll('[data-toggle-status]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/members/${btn.dataset.toggleStatus}/status`, {
            method: 'PATCH',
            body: { status: btn.dataset.nextStatus }
          });
          showToast('Member status updated', 'success');
          loadAndPaint();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  await loadAndPaint();
}

function openMemberModal(existing, t, onDone) {
  const modal = openModal(`
    <h3 style="margin-top:0;">${existing ? esc(t('editMember')) : esc(t('addMember'))}</h3>
    <form id="member-modal-form">
      <div class="form-group">
        <label>${esc(t('fullName'))}</label>
        <input class="input" name="full_name" required value="${esc(existing?.full_name || '')}" />
      </div>
      ${!existing ? `
        <div class="form-group">
          <label>${esc(t('email'))}</label>
          <input class="input" type="email" name="email" required />
        </div>
      ` : ''}
      <div class="form-group">
        <label>${esc(t('phone'))}</label>
        <input class="input" name="phone" value="${esc(existing?.phone || '')}" />
      </div>
      <div class="form-group">
        <label>${esc(t('ministryTitle'))}</label>
        <input class="input" name="ministry_title" value="${esc(existing?.ministry_title || 'Member')}" />
      </div>
      <div class="form-group">
        <label>${existing ? `${esc(t('newPassword'))} (optional)` : esc(t('password'))}</label>
        <input class="input" type="password" name="${existing ? 'new_password' : 'password'}" ${existing ? '' : 'required minlength="6"'} placeholder="${existing ? 'Leave blank to keep current' : 'Min 6 chars'}" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
        <button type="button" class="btn btn-secondary" id="mem-cancel">${esc(t('cancel'))}</button>
        <button type="submit" class="btn btn-primary">${esc(t('save'))}</button>
      </div>
    </form>
  `);

  modal.querySelector('#mem-cancel').addEventListener('click', closeModal);
  modal.querySelector('#member-modal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = Object.fromEntries(fd.entries());
    try {
      await apiRequest(existing ? `/api/members/${existing.id}` : '/api/members', {
        method: existing ? 'PUT' : 'POST',
        body
      });
      closeModal();
      showToast('Member saved', 'success');
      onDone();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function openRoleModal(member, t, onDone) {
  const modal = openModal(`
    <h3 style="margin-top:0;">${esc(t('assignRole'))}: ${esc(member.full_name)}</h3>
    <form id="role-modal-form">
      <div class="form-group">
        <label>System Role</label>
        <select name="role">
          <option value="member" ${member.role === 'member' ? 'selected' : ''}>${esc(t('roleMember'))}</option>
          <option value="admin" ${member.role === 'admin' ? 'selected' : ''}>${esc(t('roleAdmin'))}</option>
        </select>
      </div>
      <div class="form-group">
        <label>${esc(t('ministryTitle'))}</label>
        <input class="input" name="ministry_title" value="${esc(member.ministry_title || 'Member')}" placeholder="e.g. Choir, Deacon, Treasurer" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
        <button type="button" class="btn btn-secondary" id="role-cancel">${esc(t('cancel'))}</button>
        <button type="submit" class="btn btn-primary">${esc(t('save'))}</button>
      </div>
    </form>
  `);

  modal.querySelector('#role-cancel').addEventListener('click', closeModal);
  modal.querySelector('#role-modal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiRequest(`/api/members/${member.id}/role`, {
        method: 'PATCH',
        body: Object.fromEntries(fd.entries())
      });
      closeModal();
      showToast('Role assigned', 'success');
      onDone();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}
