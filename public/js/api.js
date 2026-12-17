import { formatEthiopianDate } from './ethiopianCalendar.js';

export async function apiRequest(url, options = {}) {
  const opts = {
    credentials: 'same-origin',
    ...options
  };
  if (opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object') {
    opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const msg = (data && data.error) ? data.error : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data;
}

export function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderAvatar(user, sizePx = 36) {
  const name = user?.full_name || user?.sender_name || '?';
  const initials = name.slice(0, 2).toUpperCase();
  const color = user?.avatar_color || '#7B1E3B';
  if (user?.avatar_path) {
    return `<img class="avatar-img" src="${esc(user.avatar_path)}" alt="${esc(name)}" style="width:${sizePx}px;height:${sizePx}px;" />`;
  }
  return `<span class="avatar" style="width:${sizePx}px;height:${sizePx}px;background:${esc(color)}">${esc(initials)}</span>`;
}

export function formatEtb(amount) {
  const num = Number(amount || 0);
  return `${num.toLocaleString('en-US', { maximumFractionDigits: 2 })} ETB`;
}

export function formatDate(iso, lang = null) {
  if (!iso) return '';
  const activeLang = lang || localStorage.getItem('church_lang') || 'en';
  return formatEthiopianDate(iso, activeLang, true);
}

export function showToast(message, type = 'info') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3600);
}

export function openModal(htmlContent) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-card">${htmlContent}</div>`;
  root.classList.remove('hidden');
  root.onclick = (e) => {
    if (e.target === root) closeModal();
  };
  return root;
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  root.classList.add('hidden');
  root.innerHTML = '';
}
