import { apiRequest, esc, formatDate, renderAvatar, showToast } from '../api.js';

export async function renderChatView(container, ctx) {
  const { user, t, lang, registerCleanup } = ctx;
  const channelsRes = await apiRequest('/api/chat/channels');
  const channels = channelsRes.channels || [];
  let activeChannelId = channels[0]?.id || null;
  let messages = [];

  async function loadMessages() {
    if (!activeChannelId) return;
    const res = await apiRequest(`/api/chat/channels/${activeChannelId}/messages`);
    messages = res.messages || [];
    paintMessages();
  }

  function paintShell() {
    const activeChannel = channels.find((c) => c.id === activeChannelId);
    container.innerHTML = `
      <div class="chat-layout">
        <aside class="card" style="padding:0.9rem;">
          <h3 class="card-title" style="margin-bottom:0.75rem;">💬 ${esc(t('channels'))}</h3>
          <div class="chat-channels">
            ${channels.map((ch) => `
              <button class="channel-item ${ch.id === activeChannelId ? 'active' : ''}" data-channel-id="${ch.id}">
                <div style="font-weight:700;font-size:0.92rem;"># ${esc(lang === 'am' ? ch.name_am : ch.name_en)}</div>
                <div style="font-size:0.76rem;color:var(--text-muted);">${esc(lang === 'am' ? ch.description_am : ch.description_en)}</div>
              </button>
            `).join('')}
          </div>
        </aside>

        <section class="chat-window">
          <div style="padding:0.85rem 1rem;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;">
            <div>
              <strong># ${esc(activeChannel ? (lang === 'am' ? activeChannel.name_am : activeChannel.name_en) : '')}</strong>
              <div style="font-size:0.78rem;color:var(--text-muted);">${esc(activeChannel ? (lang === 'am' ? activeChannel.description_am : activeChannel.description_en) : '')}</div>
            </div>
            <span class="badge badge-active">Live</span>
          </div>

          <div class="chat-messages" id="chat-messages-box"></div>

          <form class="chat-composer" id="chat-send-form">
            <input class="input" id="chat-input" name="content" autocomplete="off" placeholder="${esc(t('typeMessage'))}" required />
            <button class="btn btn-primary" type="submit">${esc(t('sendMessage'))}</button>
          </form>
        </section>
      </div>
    `;

    container.querySelectorAll('[data-channel-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeChannelId = parseInt(btn.dataset.channelId, 10);
        paintShell();
        loadMessages();
      });
    });

    container.querySelector('#chat-send-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = container.querySelector('#chat-input');
      const content = input.value.trim();
      if (!content || !activeChannelId) return;
      input.value = '';
      try {
        const res = await apiRequest(`/api/chat/channels/${activeChannelId}/messages`, {
          method: 'POST',
          body: { content }
        });
        if (!messages.some((m) => m.id === res.message.id)) {
          messages.push(res.message);
          paintMessages();
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  function paintMessages() {
    const box = container.querySelector('#chat-messages-box');
    if (!box) return;
    if (!messages.length) {
      box.innerHTML = `<p style="color:var(--text-muted);margin:auto;">No messages yet. Say hello!</p>`;
      return;
    }

    box.innerHTML = messages.map((m) => {
      const mine = m.sender_id === user.id;
      const canDelete = user.role === 'admin' || mine;
      return `
        <div class="chat-bubble ${mine ? 'mine' : ''}">
          <div style="display:flex;align-items:center;gap:0.45rem;margin-bottom:0.25rem;flex-wrap:wrap;">
            ${renderAvatar(m, 24)}
            <strong style="font-size:0.84rem;">${esc(m.sender_name)}</strong>
            ${m.sender_role === 'admin' ? `<span class="badge badge-admin">${esc(t('roleAdmin'))}</span>` : ''}
            ${m.is_pinned ? `<span class="badge badge-hymn">📌 ${esc(t('pinned'))}</span>` : ''}
            <span style="font-size:0.72rem;color:var(--text-muted);">${esc(formatDate(m.created_at))}</span>
          </div>
          <div style="white-space:pre-wrap;font-size:0.93rem;">${esc(m.content)}</div>
          ${(user.role === 'admin' || canDelete) ? `
            <div style="display:flex;gap:0.4rem;margin-top:0.35rem;justify-content:flex-end;">
              ${user.role === 'admin' ? `<button class="btn btn-ghost btn-sm" data-pin-msg="${m.id}" data-pinned="${m.is_pinned ? 1 : 0}">${m.is_pinned ? esc(t('unpinMessage')) : esc(t('pinMessage'))}</button>` : ''}
              ${canDelete ? `<button class="btn btn-ghost btn-sm" data-del-msg="${m.id}">${esc(t('deleteMessage'))}</button>` : ''}
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    box.scrollTop = box.scrollHeight;

    box.querySelectorAll('[data-pin-msg]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextPinned = btn.dataset.pinned !== '1';
        try {
          await apiRequest(`/api/chat/messages/${btn.dataset.pinMsg}`, {
            method: 'PATCH',
            body: { is_pinned: nextPinned }
          });
          await loadMessages();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    box.querySelectorAll('[data-del-msg]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/chat/messages/${btn.dataset.delMsg}`, { method: 'DELETE' });
          messages = messages.filter((m) => String(m.id) !== btn.dataset.delMsg);
          paintMessages();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  paintShell();
  await loadMessages();

  // Live SSE updates
  const evtSource = new EventSource('/api/chat/stream');
  evtSource.addEventListener('message', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data.channel_id === activeChannelId && !messages.some((m) => m.id === data.message.id)) {
        messages.push(data.message);
        paintMessages();
      }
    } catch {
      // ignore
    }
  });
  evtSource.addEventListener('delete', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data.channel_id === activeChannelId) {
        messages = messages.filter((m) => m.id !== data.id);
        paintMessages();
      }
    } catch {
      // ignore
    }
  });
  evtSource.addEventListener('pin', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data.channel_id === activeChannelId) {
        const target = messages.find((m) => m.id === data.id);
        if (target) {
          target.is_pinned = data.is_pinned;
          paintMessages();
        }
      }
    } catch {
      // ignore
    }
  });

  registerCleanup(() => evtSource.close());
}
