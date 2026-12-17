import { apiRequest, esc, formatDate, renderAvatar, showToast } from '../api.js';
import { formatEthiopianDate } from '../ethiopianCalendar.js';

export async function renderVisitorView(container, ctx) {
  const { t, lang, setLang, onLoginSuccess } = ctx;
  let announcements = [];
  try {
    const res = await apiRequest('/api/announcements');
    announcements = res.announcements || [];
  } catch {
    announcements = [];
  }

  let authTab = 'login';
  let resetStep = 1;
  let issuedCodeHint = '';

  function paint() {
    container.innerHTML = `
      <div class="visitor-shell">
        <header class="visitor-hero">
          <div class="visitor-hero-inner">
            <div style="display:flex;align-items:center;gap:1rem;">
              <img class="brand-icon-img" src="/icons/app-icon.jpg" alt="${esc(t('appName'))}" style="width:56px;height:56px;" />
              <div>
                <h1 style="margin:0;font-size:1.55rem;">${esc(t('appName'))} — ${esc(t('appSubtitle'))}</h1>
                <p style="margin:0.35rem 0 0;opacity:0.92;max-width:650px;">${esc(t('welcomeSubtitle'))}</p>
              </div>
            </div>
            <div style="display:flex;gap:0.5rem;align-items:center;">
              <span class="badge" style="background:rgba(255,255,255,0.18);color:#fff;">📅 ${esc(formatEthiopianDate(new Date(), lang, false))}</span>
              <button class="btn btn-secondary btn-sm" id="visitor-lang-btn">${esc(t('languageLabel'))}</button>
            </div>
          </div>
        </header>

        <main class="visitor-grid">
          <section class="card">
            <div class="card-header">
              <h2 class="card-title">📢 ${esc(t('announcements'))}</h2>
            </div>
            ${announcements.length === 0 ? `<p style="color:var(--text-muted);">${esc(t('noAnnouncements'))}</p>` : `
              <div class="grid" style="gap:0.85rem;">
                ${announcements.map((a) => `
                  <article style="border:1px solid var(--border);border-radius:10px;padding:0.95rem;background:var(--bg);">
                    <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.35rem;">
                      ${a.is_pinned ? `<span class="badge badge-hymn">📌 ${esc(t('pinned'))}</span>` : ''}
                      <span class="badge badge-${esc(a.priority)}">${esc(a.priority.toUpperCase())}</span>
                      <span style="font-size:0.78rem;color:var(--text-muted);margin-left:auto;">${esc(formatDate(a.created_at))}</span>
                    </div>
                    <h3 style="margin:0 0 0.35rem;font-size:1rem;">${esc(a.title)}</h3>
                    <p style="margin:0;color:var(--text-muted);white-space:pre-wrap;font-size:0.92rem;">${esc(a.body)}</p>
                  </article>
                `).join('')}
              </div>
            `}
          </section>

          <section class="card">
            <div class="login-hero-art">
              <img src="/icons/app-icon.jpg" alt="${esc(t('appName'))}" />
              <div>
                <div style="font-size:1.15rem;font-weight:800;color:var(--primary);">${esc(t('appName'))}</div>
                <div style="font-size:0.84rem;color:var(--text-muted);">${esc(t('appSubtitle'))}</div>
                <div style="font-size:0.78rem;color:var(--text-muted);margin-top:0.2rem;">📅 ${esc(formatEthiopianDate(new Date(), lang, false))}</div>
              </div>
            </div>

            <div class="tabs">
              <button class="tab-btn ${authTab === 'login' ? 'active' : ''}" data-auth-tab="login">${esc(t('login'))}</button>
              <button class="tab-btn ${authTab === 'register' ? 'active' : ''}" data-auth-tab="register">${esc(t('register'))}</button>
              <button class="tab-btn ${authTab === 'reset' ? 'active' : ''}" data-auth-tab="reset">${esc(t('resetPassword'))}</button>
            </div>

            ${authTab === 'login' ? `
              <form id="login-form">
                <div class="form-group">
                  <label>${esc(t('email'))}</label>
                  <input class="input" type="email" name="email" required placeholder="member@church.local" />
                </div>
                <div class="form-group">
                  <label>${esc(t('password'))}</label>
                  <input class="input" type="password" name="password" required placeholder="••••••" />
                </div>
                <button class="btn btn-primary" type="submit" style="width:100%;">${esc(t('login'))}</button>
              </form>
              <div style="margin-top:1rem;padding-top:0.85rem;border-top:1px solid var(--border);">
                <div style="font-size:0.8rem;color:var(--text-muted);margin-bottom:0.5rem;font-weight:600;">${esc(t('demoAccounts'))}:</div>
                <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
                  <button type="button" class="btn btn-secondary btn-sm" id="fill-admin-btn">${esc(t('demoAdmin'))} (admin@church.local)</button>
                  <button type="button" class="btn btn-secondary btn-sm" id="fill-member-btn">${esc(t('demoMember'))} (abebe@church.local)</button>
                </div>
              </div>
            ` : ''}

            ${authTab === 'register' ? `
              <form id="register-form">
                <div class="form-group">
                  <label>${esc(t('fullName'))}</label>
                  <input class="input" type="text" name="full_name" required minlength="2" placeholder="Abebe Kebede" />
                </div>
                <div class="form-group">
                  <label>${esc(t('email'))}</label>
                  <input class="input" type="email" name="email" required placeholder="you@church.local" />
                </div>
                <div class="form-group">
                  <label>${esc(t('phone'))}</label>
                  <input class="input" type="tel" name="phone" placeholder="+251 9..." />
                </div>
                <div class="form-group">
                  <label>${esc(t('password'))}</label>
                  <input class="input" type="password" name="password" required minlength="6" placeholder="Min 6 characters" />
                </div>
                <button class="btn btn-primary" type="submit" style="width:100%;">${esc(t('register'))}</button>
              </form>
            ` : ''}

            ${authTab === 'reset' ? `
              ${resetStep === 1 ? `
                <form id="reset-req-form">
                  <div class="form-group">
                    <label>${esc(t('email'))}</label>
                    <input class="input" type="email" name="email" required placeholder="you@church.local" />
                  </div>
                  <button class="btn btn-primary" type="submit" style="width:100%;">${esc(t('requestResetCode'))}</button>
                </form>
              ` : `
                <form id="reset-confirm-form">
                  ${issuedCodeHint ? `<div class="badge badge-approved" style="margin-bottom:0.75rem;display:block;padding:0.55rem;">Code: <strong>${esc(issuedCodeHint)}</strong></div>` : ''}
                  <div class="form-group">
                    <label>${esc(t('email'))}</label>
                    <input class="input" type="email" name="email" required id="reset-email-input" />
                  </div>
                  <div class="form-group">
                    <label>${esc(t('resetCode'))}</label>
                    <input class="input" type="text" name="code" required maxlength="6" placeholder="123456" />
                  </div>
                  <div class="form-group">
                    <label>${esc(t('newPassword'))}</label>
                    <input class="input" type="password" name="new_password" required minlength="6" />
                  </div>
                  <div style="display:flex;gap:0.5rem;">
                    <button class="btn btn-secondary" type="button" id="reset-back-btn">${esc(t('cancel'))}</button>
                    <button class="btn btn-primary" type="submit" style="flex:1;">${esc(t('confirmReset'))}</button>
                  </div>
                </form>
              `}
            ` : ''}
          </section>
        </main>
      </div>
    `;

    container.querySelector('#visitor-lang-btn')?.addEventListener('click', () => {
      setLang(lang === 'en' ? 'am' : 'en');
    });

    container.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        authTab = btn.dataset.authTab;
        resetStep = 1;
        paint();
      });
    });

    container.querySelector('#fill-admin-btn')?.addEventListener('click', () => {
      const form = container.querySelector('#login-form');
      form.email.value = 'admin@church.local';
      form.password.value = 'Admin@123';
    });

    container.querySelector('#fill-member-btn')?.addEventListener('click', () => {
      const form = container.querySelector('#login-form');
      form.email.value = 'abebe@church.local';
      form.password.value = 'Member@123';
    });

    container.querySelector('#login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await apiRequest('/api/auth/login', {
          method: 'POST',
          body: Object.fromEntries(fd.entries())
        });
        showToast(`Welcome, ${res.user.full_name}`, 'success');
        onLoginSuccess(res.user);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    container.querySelector('#register-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await apiRequest('/api/auth/register', {
          method: 'POST',
          body: Object.fromEntries(fd.entries())
        });
        showToast(`Account created for ${res.user.full_name}`, 'success');
        onLoginSuccess(res.user);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    let lastResetEmail = '';
    container.querySelector('#reset-req-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      lastResetEmail = String(fd.get('email') || '');
      try {
        const res = await apiRequest('/api/auth/reset-password/request', {
          method: 'POST',
          body: { email: lastResetEmail }
        });
        issuedCodeHint = res.reset_code || '';
        resetStep = 2;
        paint();
        const emailInput = container.querySelector('#reset-email-input');
        if (emailInput) emailInput.value = lastResetEmail;
        showToast(res.message, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    container.querySelector('#reset-back-btn')?.addEventListener('click', () => {
      resetStep = 1;
      paint();
    });

    container.querySelector('#reset-confirm-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await apiRequest('/api/auth/reset-password/confirm', {
          method: 'POST',
          body: Object.fromEntries(fd.entries())
        });
        showToast(res.message, 'success');
        authTab = 'login';
        resetStep = 1;
        paint();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  paint();
}

export async function renderProfileView(container, ctx) {
  const { user, t, refreshUser } = ctx;
  const colors = ['#7B1E3B', '#1F5E5B', '#9A6B16', '#2C4A7A', '#5B3A70', '#8C3B1F'];

  container.innerHTML = `
    <div class="grid grid-2">
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">👤 ${esc(t('manageProfile'))}</h2>
          <span class="badge badge-${esc(user.role)}">${esc(user.role.toUpperCase())}</span>
        </div>
        <div style="display:flex;align-items:center;gap:1rem;margin-bottom:1rem;padding-bottom:0.9rem;border-bottom:1px solid var(--border);">
          <div id="profile-avatar-preview">${renderAvatar(user, 68)}</div>
          <div>
            <strong style="font-size:1.05rem;">${esc(user.full_name)}</strong>
            <div style="font-size:0.82rem;color:var(--text-muted);">${esc(user.ministry_title || 'Member')}</div>
          </div>
        </div>
        <form id="profile-form">
          <div class="form-group">
            <label>${esc(t('profilePhoto'))}</label>
            <input class="input" type="file" name="avatar" id="profile-avatar-input" accept=".jpg,.jpeg,.png,.webp,.gif" />
            ${user.avatar_path ? `
              <label style="display:flex;align-items:center;gap:0.4rem;margin-top:0.35rem;font-weight:500;">
                <input type="checkbox" name="remove_avatar" value="1" /> ${esc(t('removePhoto'))}
              </label>
            ` : ''}
          </div>
          <div class="form-group">
            <label>${esc(t('fullName'))}</label>
            <input class="input" name="full_name" required value="${esc(user.full_name)}" />
          </div>
          <div class="form-group">
            <label>${esc(t('email'))}</label>
            <input class="input" value="${esc(user.email)}" disabled />
          </div>
          <div class="form-group">
            <label>${esc(t('phone'))}</label>
            <input class="input" name="phone" value="${esc(user.phone || '')}" />
          </div>
          <div class="form-group">
            <label>${esc(t('bio'))}</label>
            <textarea class="input" name="bio" rows="3">${esc(user.bio || '')}</textarea>
          </div>
          <div class="form-group">
            <label>${esc(t('avatarColor'))}</label>
            <select name="avatar_color">
              ${colors.map((c) => `<option value="${c}" ${user.avatar_color === c ? 'selected' : ''}>${c}</option>`).join('')}
            </select>
          </div>
          <button class="btn btn-primary" type="submit">${esc(t('saveProfile'))}</button>
        </form>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">🔒 ${esc(t('changePassword'))}</h2>
        </div>
        <form id="password-form">
          <div class="form-group">
            <label>${esc(t('currentPassword'))}</label>
            <input class="input" type="password" name="current_password" required />
          </div>
          <div class="form-group">
            <label>${esc(t('newPassword'))}</label>
            <input class="input" type="password" name="new_password" required minlength="6" />
          </div>
          <button class="btn btn-teal" type="submit">${esc(t('changePassword'))}</button>
        </form>
      </section>
    </div>
  `;

  container.querySelector('#profile-avatar-input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const preview = container.querySelector('#profile-avatar-preview');
    if (preview) {
      preview.innerHTML = `<img class="avatar-img" src="${url}" alt="Preview" style="width:68px;height:68px;" />`;
    }
  });

  container.querySelector('#profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await apiRequest('/api/auth/profile', {
        method: 'PUT',
        body: fd
      });
      refreshUser(res.user);
      showToast('Profile updated', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  container.querySelector('#password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiRequest('/api/auth/password', {
        method: 'PUT',
        body: Object.fromEntries(fd.entries())
      });
      e.target.reset();
      showToast('Password changed successfully', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}
