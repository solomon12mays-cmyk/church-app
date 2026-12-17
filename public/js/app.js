import { createTranslator } from './i18n.js';
import { CLIENT_VERSION } from './version.js';
import { formatEthiopianDate } from './ethiopianCalendar.js';
import { apiRequest, esc, openModal, closeModal, renderAvatar, showToast } from './api.js';
import { renderVisitorView, renderProfileView } from './views/authView.js';
import { renderDashboardView } from './views/dashboardView.js';
import { renderContributionsView } from './views/contributionsView.js';
import { renderChatView } from './views/chatView.js';
import { renderMediaView } from './views/mediaView.js';
import { renderMembersView } from './views/membersView.js';
import { playAlarmBell, showBrowserNotification, openNotificationsModal } from './notifications.js';

const ICONS = {
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  forward: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
  appearance: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  lang: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>'
};

const state = {
  user: null,
  route: 'dashboard',
  navHistory: ['dashboard'],
  navIndex: 0,
  lang: localStorage.getItem('church_lang') || 'en',
  theme: localStorage.getItem('church_theme') || 'light',
  fontSize: localStorage.getItem('church_font') || 'normal',
  deferredPrompt: null,
  notifications: [],
  unreadCount: 0,
  countdown: null,
  notifSource: null,
  ringedIds: new Set(),
  swRegistration: null,
  pendingUpdateVersion: null,
  cleanups: []
};

function stopNotifStream() {
  if (state.notifSource) {
    try { state.notifSource.close(); } catch { /* ignore */ }
    state.notifSource = null;
  }
}

async function refreshNotifications(triggerAlarmIfNew = false) {
  if (!state.user) {
    state.notifications = [];
    state.unreadCount = 0;
    state.countdown = null;
    stopNotifStream();
    return;
  }
  try {
    const res = await apiRequest('/api/notifications');
    state.notifications = res.notifications || [];
    state.unreadCount = res.unread_count || 0;
    state.countdown = res.countdown || null;

    if (triggerAlarmIfNew) {
      const unreadReminder = state.notifications.find((n) => !n.is_read && n.type === 'payment_reminder' && !state.ringedIds.has(n.id));
      if (unreadReminder) {
        state.ringedIds.add(unreadReminder.id);
        playAlarmBell();
        const title = state.lang === 'am' ? unreadReminder.title_am : unreadReminder.title_en;
        const body = state.lang === 'am' ? unreadReminder.body_am : unreadReminder.body_en;
        showBrowserNotification(title, body);
      }
    }
  } catch {
    // ignore offline/transient errors
  }
}

function ensureNotifStream() {
  if (!state.user || state.notifSource) return;
  const es = new EventSource('/api/notifications/stream');
  es.addEventListener('notification', async (e) => {
    try {
      const data = JSON.parse(e.data);
      const n = data.notification;
      if (n && !state.ringedIds.has(n.id)) {
        state.ringedIds.add(n.id);
        playAlarmBell();
        const title = state.lang === 'am' ? n.title_am : n.title_en;
        const body = state.lang === 'am' ? n.body_am : n.body_en;
        showToast(`🔔 ${body}`, 'info');
        showBrowserNotification(title, body);
      }
    } catch {
      // ignore
    }
    await refreshNotifications(false);
    updateBellBadgeDom();
  });
  state.notifSource = es;
}

function updateBellBadgeDom() {
  const badge = document.getElementById('bell-unread-badge');
  if (!badge) return;
  if (state.unreadCount > 0) {
    badge.textContent = String(state.unreadCount);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function applyAppearance() {
  document.documentElement.setAttribute('data-theme', state.theme);
  document.documentElement.setAttribute('data-font', state.fontSize);
}

function registerCleanup(fn) {
  state.cleanups.push(fn);
}

function runCleanups() {
  while (state.cleanups.length) {
    const fn = state.cleanups.pop();
    try { fn(); } catch { /* ignore */ }
  }
}

function setLang(nextLang) {
  state.lang = nextLang;
  localStorage.setItem('church_lang', nextLang);
  const banner = document.getElementById('update-banner');
  if (banner && !banner.classList.contains('hidden')) {
    showUpdateBanner(state.pendingUpdateVersion);
  }
  render();
}

function setTheme(nextTheme) {
  state.theme = nextTheme;
  localStorage.setItem('church_theme', nextTheme);
  applyAppearance();
}

function setFontSize(nextSize) {
  state.fontSize = nextSize;
  localStorage.setItem('church_font', nextSize);
  applyAppearance();
}

function navigate(route, pushHistory = true) {
  if (pushHistory && state.route !== route) {
    state.navHistory = state.navHistory.slice(0, state.navIndex + 1);
    state.navHistory.push(route);
    state.navIndex = state.navHistory.length - 1;
  }
  state.route = route;
  window.location.hash = `#/${route}`;
  render();
}

function goBack() {
  if (state.navIndex > 0) {
    state.navIndex--;
    navigate(state.navHistory[state.navIndex], false);
  }
}

function goForward() {
  if (state.navIndex < state.navHistory.length - 1) {
    state.navIndex++;
    navigate(state.navHistory[state.navIndex], false);
  }
}

function openSearchModal(t) {
  const modal = openModal(`
    <div style="display:flex;justify-content:space-between;align-items:center;gap:0.6rem;margin-bottom:0.8rem;">
      <h3 style="margin:0;">🔍 ${esc(t('search'))}</h3>
      <button class="btn btn-secondary btn-sm" id="search-close">${esc(t('close'))}</button>
    </div>
    <div class="form-group">
      <input class="input" id="global-search-input" placeholder="${esc(t('searchPlaceholder'))}" autofocus />
    </div>
    <div id="global-search-results" class="grid" style="gap:0.5rem;">
      <p style="color:var(--text-muted);font-size:0.88rem;margin:0;">${esc(t('searchPlaceholder'))}</p>
    </div>
  `);

  modal.querySelector('#search-close').addEventListener('click', closeModal);
  const input = modal.querySelector('#global-search-input');
  const resultsEl = modal.querySelector('#global-search-results');
  setTimeout(() => input.focus(), 40);

  let timer = null;
  input.addEventListener('input', () => {
    const q = input.value.trim();
    clearTimeout(timer);
    if (!q) {
      resultsEl.innerHTML = `<p style="color:var(--text-muted);font-size:0.88rem;margin:0;">${esc(t('searchPlaceholder'))}</p>`;
      return;
    }
    timer = setTimeout(async () => {
      try {
        const res = await apiRequest(`/api/search?q=${encodeURIComponent(q)}`);
        const items = [];
        for (const m of res.media || []) {
          items.push({ route: 'media', badge: m.media_type.toUpperCase(), title: m.title, sub: m.category });
        }
        for (const a of res.announcements || []) {
          items.push({ route: 'dashboard', badge: t('announcements'), title: a.title, sub: a.priority });
        }
        for (const msg of res.messages || []) {
          items.push({ route: 'chat', badge: t('navChat'), title: msg.content.slice(0, 70), sub: msg.sender_name });
        }
        for (const mem of res.members || []) {
          items.push({ route: 'members', badge: t('navMembers'), title: mem.full_name, sub: mem.email });
        }

        if (!items.length) {
          resultsEl.innerHTML = `<p style="color:var(--text-muted);font-size:0.88rem;margin:0;">${esc(t('noSearchResults'))}</p>`;
          return;
        }

        resultsEl.innerHTML = items.map((it) => `
          <button type="button" class="search-result-item" data-search-route="${esc(it.route)}">
            <div>
              <div style="font-weight:700;font-size:0.9rem;">${esc(it.title)}</div>
              <div style="font-size:0.76rem;color:var(--text-muted);">${esc(it.sub)}</div>
            </div>
            <span class="badge badge-member">${esc(it.badge)}</span>
          </button>
        `).join('');

        resultsEl.querySelectorAll('[data-search-route]').forEach((btn) => {
          btn.addEventListener('click', () => {
            closeModal();
            navigate(btn.dataset.searchRoute);
          });
        });
      } catch (err) {
        resultsEl.innerHTML = `<p style="color:var(--danger);">${esc(err.message)}</p>`;
      }
    }, 220);
  });
}

async function render() {
  runCleanups();
  const appRoot = document.getElementById('app');
  const t = createTranslator(state.lang);

  if (!state.user) {
    stopNotifStream();
    await renderVisitorView(appRoot, {
      t,
      lang: state.lang,
      setLang,
      onLoginSuccess: async (user) => {
        state.user = user;
        state.route = 'dashboard';
        state.navHistory = ['dashboard'];
        state.navIndex = 0;
        await refreshNotifications(true);
        ensureNotifStream();
        render();
      }
    });
    return;
  }

  await refreshNotifications(true);
  ensureNotifStream();

  const isAdmin = state.user.role === 'admin';
  const navItems = [
    { id: 'dashboard', icon: '🏠', label: t('navDashboard') },
    { id: 'contributions', icon: '💰', label: t('navContributions') },
    { id: 'chat', icon: '💬', label: t('navChat') },
    { id: 'media', icon: '🎵', label: t('navMedia') },
    ...(isAdmin ? [{ id: 'members', icon: '👥', label: t('navMembers') }] : []),
    { id: 'profile', icon: '👤', label: t('navProfile') }
  ];

  if (!navItems.some((n) => n.id === state.route)) {
    state.route = 'dashboard';
  }

  const currentTitle = navItems.find((n) => n.id === state.route)?.label || t('appName');
  const todayEcLabel = formatEthiopianDate(new Date(), state.lang, false);
  const canBack = state.navIndex > 0;
  const canForward = state.navIndex < state.navHistory.length - 1;

  appRoot.innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="brand">
          <img class="brand-icon-img" src="/icons/app-icon.jpg" alt="${esc(t('appName'))}" />
          <div class="brand-text">
            <h1>${esc(t('appName'))}</h1>
            <span>${esc(t('appSubtitle'))}</span>
          </div>
        </div>

        <nav class="nav-list">
          ${navItems.map((item) => `
            <button class="nav-btn ${state.route === item.id ? 'active' : ''}" data-nav="${item.id}">
              <span>${item.icon}</span>
              <span>${esc(item.label)}</span>
            </button>
          `).join('')}
        </nav>

        <div style="border-top:1px solid var(--border);padding-top:0.85rem;display:flex;flex-direction:column;gap:0.55rem;">
          <div style="display:flex;align-items:center;gap:0.55rem;">
            ${renderAvatar(state.user, 36)}
            <div style="min-width:0;">
              <div style="font-weight:700;font-size:0.86rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(state.user.full_name)}</div>
              <div style="font-size:0.74rem;color:var(--text-muted);">${esc(isAdmin ? t('roleAdmin') : t('roleMember'))}</div>
            </div>
          </div>
          <button class="btn btn-secondary btn-sm" id="sidebar-logout-btn">${esc(t('logout'))}</button>
        </div>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-left">
            <div class="nav-controls" role="group" aria-label="Navigation">
              <button class="icon-btn" id="hdr-back-btn" title="${esc(t('back'))}" ${canBack ? '' : 'disabled'}>${ICONS.back}</button>
              <button class="icon-btn" id="hdr-prev-btn" title="${esc(t('previous'))}" ${canForward ? '' : 'disabled'}>${ICONS.forward}</button>
              <button class="icon-btn" id="hdr-refresh-btn" title="${esc(t('refresh'))}">${ICONS.refresh}</button>
            </div>
            <h2 class="topbar-title">${esc(currentTitle)}</h2>
          </div>

          <div class="topbar-actions">
            <span class="badge badge-hymn" title="Ethiopian Calendar">📅 ${esc(todayEcLabel)}</span>
            ${state.deferredPrompt ? `<button class="btn btn-teal btn-sm" id="pwa-install-btn">📲 ${esc(t('installApp'))}</button>` : ''}
            <button class="icon-btn" id="hdr-search-btn" title="${esc(t('search'))} (Ctrl+K)">${ICONS.search}</button>
            <div class="appearance-wrap">
              <button class="icon-btn" id="hdr-appearance-btn" title="${esc(t('appearance'))}">${ICONS.appearance}</button>
              <div class="appearance-popover hidden" id="appearance-popover">
                <div style="font-weight:700;font-size:0.84rem;margin-bottom:0.5rem;">${esc(t('appearance'))}</div>
                <div style="display:flex;gap:0.4rem;margin-bottom:0.7rem;">
                  <button class="btn btn-sm ${state.theme === 'light' ? 'btn-primary' : 'btn-secondary'}" style="flex:1;" id="app-light-btn">☀️ ${esc(t('lightTheme'))}</button>
                  <button class="btn btn-sm ${state.theme === 'dark' ? 'btn-primary' : 'btn-secondary'}" style="flex:1;" id="app-dark-btn">🌙 ${esc(t('darkTheme'))}</button>
                </div>
                <div style="font-weight:700;font-size:0.82rem;margin-bottom:0.4rem;">${esc(t('textSize'))}</div>
                <div style="display:flex;gap:0.4rem;margin-bottom:0.7rem;">
                  <button class="btn btn-sm ${state.fontSize === 'normal' ? 'btn-primary' : 'btn-secondary'}" style="flex:1;" id="app-font-normal">A ${esc(t('normalSize'))}</button>
                  <button class="btn btn-sm ${state.fontSize === 'large' ? 'btn-primary' : 'btn-secondary'}" style="flex:1;" id="app-font-large">A+ ${esc(t('largeSize'))}</button>
                </div>
                <div style="border-top:1px solid var(--border);padding-top:0.55rem;display:flex;flex-direction:column;gap:0.4rem;">
                  <button class="btn btn-sm btn-secondary" id="check-update-btn">🔄 ${esc(t('checkForUpdates'))}</button>
                  <div style="font-size:0.72rem;color:var(--text-muted);text-align:center;">v${esc(CLIENT_VERSION)}</div>
                </div>
              </div>
            </div>
            <button class="icon-btn bell-btn" id="notif-bell-btn" title="${esc(t('notificationsTitle'))}">
              ${ICONS.bell}
              <span id="bell-unread-badge" class="bell-count ${state.unreadCount > 0 ? '' : 'hidden'}">${state.unreadCount}</span>
            </button>
            <button class="btn btn-secondary btn-sm" id="lang-toggle-btn" title="Language" style="gap:0.35rem;">
              <span style="width:16px;height:16px;display:inline-flex;">${ICONS.lang}</span>
              <span>${esc(t('languageLabel'))}</span>
            </button>
            <button class="icon-btn" id="topbar-logout-btn" title="${esc(t('logout'))}">${ICONS.logout}</button>
          </div>
        </header>

        <main class="content" id="view-root">
          <div class="spinner"></div>
        </main>
      </div>

      <nav class="mobile-nav">
        ${navItems.slice(0, 5).map((item) => `
          <button class="mobile-nav-btn ${state.route === item.id ? 'active' : ''}" data-nav="${item.id}">
            <span style="font-size:1.15rem;">${item.icon}</span>
            <span>${esc(item.label)}</span>
          </button>
        `).join('')}
      </nav>
    </div>
  `;

  appRoot.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  // Topbar Back, Previous/Forward, Refresh
  appRoot.querySelector('#hdr-back-btn').addEventListener('click', goBack);
  appRoot.querySelector('#hdr-prev-btn').addEventListener('click', goForward);
  appRoot.querySelector('#hdr-refresh-btn').addEventListener('click', async () => {
    await refreshNotifications(false);
    await render();
    showToast(state.lang === 'am' ? 'ገጹ ታድሷል' : 'Refreshed', 'info');
  });

  // Search icon
  appRoot.querySelector('#hdr-search-btn').addEventListener('click', () => openSearchModal(t));

  // Appearance popover
  const appPop = appRoot.querySelector('#appearance-popover');
  const appBtn = appRoot.querySelector('#hdr-appearance-btn');
  appBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    appPop.classList.toggle('hidden');
  });
  const closePop = (e) => {
    if (!appPop.contains(e.target) && !appBtn.contains(e.target)) {
      appPop.classList.add('hidden');
    }
  };
  document.addEventListener('click', closePop);
  registerCleanup(() => document.removeEventListener('click', closePop));

  appRoot.querySelector('#app-light-btn').addEventListener('click', () => {
    setTheme('light');
    render();
  });
  appRoot.querySelector('#app-dark-btn').addEventListener('click', () => {
    setTheme('dark');
    render();
  });
  appRoot.querySelector('#app-font-normal').addEventListener('click', () => {
    setFontSize('normal');
    render();
  });
  appRoot.querySelector('#app-font-large').addEventListener('click', () => {
    setFontSize('large');
    render();
  });
  appRoot.querySelector('#check-update-btn').addEventListener('click', async () => {
    appPop.classList.add('hidden');
    const found = await checkForAppUpdates(true);
    if (!found) {
      showToast(`${t('upToDate')} (v${CLIENT_VERSION})`, 'success');
    }
  });

  appRoot.querySelector('#notif-bell-btn').addEventListener('click', () => {
    openNotificationsModal({
      notifications: state.notifications,
      countdown: state.countdown,
      lang: state.lang,
      t,
      navigate,
      onUpdated: async () => {
        await refreshNotifications(false);
        render();
      }
    });
  });

  appRoot.querySelector('#lang-toggle-btn').addEventListener('click', () => {
    setLang(state.lang === 'en' ? 'am' : 'en');
  });

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST', body: {} });
    } catch {
      // ignore
    }
    stopNotifStream();
    state.user = null;
    state.notifications = [];
    state.unreadCount = 0;
    state.ringedIds.clear();
    state.route = 'dashboard';
    state.navHistory = ['dashboard'];
    state.navIndex = 0;
    render();
  };
  appRoot.querySelector('#sidebar-logout-btn').addEventListener('click', handleLogout);
  appRoot.querySelector('#topbar-logout-btn').addEventListener('click', handleLogout);

  appRoot.querySelector('#pwa-install-btn')?.addEventListener('click', async () => {
    if (!state.deferredPrompt) return;
    state.deferredPrompt.prompt();
    await state.deferredPrompt.userChoice;
    state.deferredPrompt = null;
    render();
  });

  const viewRoot = appRoot.querySelector('#view-root');
  const ctx = {
    user: state.user,
    t,
    lang: state.lang,
    navigate,
    registerCleanup,
    refreshUser: (updatedUser) => {
      state.user = updatedUser;
      render();
    }
  };

  try {
    if (state.route === 'dashboard') await renderDashboardView(viewRoot, ctx);
    else if (state.route === 'contributions') await renderContributionsView(viewRoot, ctx);
    else if (state.route === 'chat') await renderChatView(viewRoot, ctx);
    else if (state.route === 'media') await renderMediaView(viewRoot, ctx);
    else if (state.route === 'members' && isAdmin) await renderMembersView(viewRoot, ctx);
    else if (state.route === 'profile') await renderProfileView(viewRoot, ctx);
    else await renderDashboardView(viewRoot, ctx);

    const activeReminder = state.notifications.find((n) => !n.is_read && n.type === 'payment_reminder');
    if (activeReminder) {
      const banner = document.createElement('div');
      banner.className = 'alarm-banner no-print';
      const msg = state.lang === 'am' ? activeReminder.body_am : activeReminder.body_en;
      banner.innerHTML = `
        <div style="display:flex;align-items:center;gap:0.65rem;">
          <span style="font-size:1.35rem;">🔔</span>
          <strong>${esc(msg)}</strong>
        </div>
        <div style="display:flex;gap:0.45rem;">
          <button class="btn btn-secondary btn-sm" id="banner-pay-btn">${esc(t('payNow'))}</button>
          <button class="btn btn-ghost btn-sm" id="banner-dismiss-btn" style="color:#fff;border-color:rgba(255,255,255,0.45);">✓</button>
        </div>
      `;
      viewRoot.prepend(banner);
      banner.querySelector('#banner-pay-btn').addEventListener('click', () => navigate('contributions'));
      banner.querySelector('#banner-dismiss-btn').addEventListener('click', async () => {
        await apiRequest(`/api/notifications/${activeReminder.id}/read`, { method: 'PATCH', body: {} });
        await refreshNotifications(false);
        banner.remove();
        updateBellBadgeDom();
      });
    }
  } catch (err) {
    viewRoot.innerHTML = `<div class="card"><p style="color:var(--danger);">${esc(err.message)}</p></div>`;
    showToast(err.message, 'error');
  }
}

function showUpdateBanner(versionLabel = null) {
  const banner = document.getElementById('update-banner');
  const textEl = document.getElementById('update-banner-text');
  const btn = document.getElementById('update-now-btn');
  if (!banner || !textEl || !btn) return;
  const t = createTranslator(state.lang);
  const vSuffix = versionLabel ? ` (v${versionLabel})` : '';
  textEl.textContent = `🆕 ${t('updateAvailable')}${vSuffix}!`;
  btn.textContent = t('updateNow');
  banner.classList.remove('hidden');
}

async function applyAppUpdate() {
  const reg = state.swRegistration;
  if (reg && reg.waiting) {
    reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    return;
  }
  if ('caches' in window) {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {
      // ignore
    }
  }
  if (reg) {
    try { await reg.update(); } catch { /* ignore */ }
  }
  window.location.reload();
}

async function checkForAppUpdates(forceSwCheck = false) {
  let hasUpdate = false;
  try {
    const reg = state.swRegistration;
    if (reg) {
      if (forceSwCheck) {
        await reg.update();
      }
      if (reg.waiting) {
        hasUpdate = true;
        showUpdateBanner(state.pendingUpdateVersion);
      }
    }
  } catch {
    // ignore offline errors
  }

  try {
    const resp = await fetch('/api/version', { cache: 'no-store' });
    if (resp.ok) {
      const data = await resp.json();
      if (data.version && data.version !== CLIENT_VERSION) {
        state.pendingUpdateVersion = data.version;
        hasUpdate = true;
        showUpdateBanner(data.version);
      }
    }
  } catch {
    // ignore offline errors
  }
  return hasUpdate;
}

async function init() {
  applyAppearance();

  document.getElementById('update-now-btn')?.addEventListener('click', applyAppUpdate);

  // Ctrl+K shortcut for Global Search
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && state.user) {
      e.preventDefault();
      openSearchModal(createTranslator(state.lang));
    }
  });

  // Offline status indicator
  const offlineBanner = document.getElementById('offline-banner');
  const updateOnline = () => {
    if (navigator.onLine) offlineBanner.classList.add('hidden');
    else offlineBanner.classList.remove('hidden');
  };
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);
  updateOnline();

  // PWA Install prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredPrompt = e;
    render();
  });

  // Register Service Worker & listen for future updates on every installed device
  if ('serviceWorker' in navigator) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    navigator.serviceWorker.register('/sw.js').then((reg) => {
      state.swRegistration = reg;
      if (reg.waiting && navigator.serviceWorker.controller) {
        showUpdateBanner(state.pendingUpdateVersion);
      }
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdateBanner(state.pendingUpdateVersion);
          }
        });
      });
    }).catch(() => {});
  }

  // Check for updates on launch, when phone wakes / returns to app, when reconnecting, and periodically
  await checkForAppUpdates(true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkForAppUpdates(true);
    }
  });
  window.addEventListener('online', () => checkForAppUpdates(true));
  setInterval(() => checkForAppUpdates(true), 15 * 60 * 1000);

  // Initial route from hash
  const hashRoute = window.location.hash.replace(/^#\/?/, '');
  if (hashRoute) {
    state.route = hashRoute;
    state.navHistory = [hashRoute];
    state.navIndex = 0;
  }

  // Check current session
  try {
    const res = await apiRequest('/api/auth/me');
    state.user = res.user || null;
  } catch {
    state.user = null;
  }

  await render();
}

init();
