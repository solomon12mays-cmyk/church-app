import { apiRequest, esc, formatDate, openModal, closeModal, showToast } from '../api.js';

export async function renderMediaView(container, ctx) {
  const { user, t } = ctx;
  const isAdmin = user.role === 'admin';
  let typeFilter = '';
  let search = '';

  async function loadAndPaint() {
    const params = new URLSearchParams();
    if (typeFilter) params.set('type', typeFilter);
    if (search) params.set('q', search);

    const res = await apiRequest(`/api/media?${params.toString()}`);
    const items = res.media || [];

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">🎵 ${esc(t('mediaLibrary'))}</h2>
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
            <button class="btn btn-primary btn-sm" id="upload-media-btn">+ ${esc(t('uploadMedia'))}</button>
            ${isAdmin ? `<button class="btn btn-teal btn-sm" id="upload-hymn-btn">+ ${esc(t('uploadHymn'))}</button>` : ''}
          </div>
        </div>

        <div style="display:flex;gap:0.65rem;flex-wrap:wrap;align-items:center;margin-bottom:1rem;">
          <div class="tabs" style="border-bottom:none;padding-bottom:0;margin-bottom:0;">
            ${[
              ['', t('allTypes')],
              ['hymn', t('hymns')],
              ['audio', t('audio')],
              ['video', t('video')],
              ['image', t('images')],
              ['document', t('documents')]
            ].map(([val, label]) => `
              <button class="tab-btn ${typeFilter === val ? 'active' : ''}" data-mtype="${val}">${esc(label)}</button>
            `).join('')}
          </div>
          <input class="input" id="media-search" style="max-width:280px;margin-left:auto;" placeholder="${esc(t('searchMedia'))}" value="${esc(search)}" />
        </div>

        ${items.length === 0 ? `<p style="color:var(--text-muted);">No media or hymns matched your filter.</p>` : `
          <div class="media-grid">
            ${items.map((item) => `
              <article class="media-card">
                <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;">
                  <span class="badge badge-${item.media_type === 'hymn' ? 'hymn' : 'member'}">${esc(item.media_type.toUpperCase())}</span>
                  ${item.hymn_number ? `<span class="badge badge-normal">#${esc(item.hymn_number)}</span>` : ''}
                  ${item.is_featured ? `<span class="badge badge-approved">★ ${esc(t('featured'))}</span>` : ''}
                </div>
                ${item.file_path && item.media_type === 'image' ? `<img class="media-thumb" src="${esc(item.file_path)}" alt="${esc(item.title)}" />` : ''}
                ${item.file_path && item.media_type === 'video' ? `<video class="media-thumb" controls preload="metadata" src="${esc(item.file_path)}"></video>` : ''}
                ${item.file_path && (item.media_type === 'audio' || item.media_type === 'hymn') ? `<audio controls preload="metadata" style="width:100%;" src="${esc(item.file_path)}"></audio>` : ''}
                <h3 style="margin:0;font-size:1rem;">${esc(item.title)}</h3>
                <p style="margin:0;font-size:0.84rem;color:var(--text-muted);flex:1;">${esc(item.description || item.category)}</p>
                <div style="font-size:0.75rem;color:var(--text-muted);">
                  By ${esc(item.uploader_name)} · ${item.play_count} plays · ${esc(formatDate(item.created_at))}
                </div>
                <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
                  <button class="btn btn-primary btn-sm" data-open-media="${item.id}">${esc(t('playOrRead'))}</button>
                  ${isAdmin ? `
                    <button class="btn btn-secondary btn-sm" data-edit-media="${item.id}">${esc(t('editMedia'))}</button>
                    <button class="btn btn-danger btn-sm" data-del-media="${item.id}">${esc(t('deleteMedia'))}</button>
                  ` : ''}
                </div>
              </article>
            `).join('')}
          </div>
        `}
      </div>
    `;

    container.querySelectorAll('[data-mtype]').forEach((btn) => {
      btn.addEventListener('click', () => {
        typeFilter = btn.dataset.mtype;
        loadAndPaint();
      });
    });

    container.querySelector('#media-search').addEventListener('input', (e) => {
      search = e.target.value;
      clearTimeout(window.__mediaSearchTimer);
      window.__mediaSearchTimer = setTimeout(loadAndPaint, 250);
    });

    container.querySelector('#upload-media-btn').addEventListener('click', () => {
      openMediaUploadModal('audio', t, loadAndPaint);
    });

    container.querySelector('#upload-hymn-btn')?.addEventListener('click', () => {
      openMediaUploadModal('hymn', t, loadAndPaint);
    });

    container.querySelectorAll('[data-open-media]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const item = items.find((x) => String(x.id) === btn.dataset.openMedia);
        if (!item) return;
        try {
          await apiRequest(`/api/media/${item.id}/play`, { method: 'POST', body: {} });
        } catch {
          // non-blocking
        }
        openMediaPlayerModal(item, t);
      });
    });

    container.querySelectorAll('[data-edit-media]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = items.find((x) => String(x.id) === btn.dataset.editMedia);
        if (item) openEditMediaModal(item, t, loadAndPaint);
      });
    });

    container.querySelectorAll('[data-del-media]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/media/${btn.dataset.delMedia}`, { method: 'DELETE' });
          showToast('Media deleted', 'success');
          loadAndPaint();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  await loadAndPaint();
}

function openMediaPlayerModal(item, t) {
  let bodyHtml = '';
  if (item.file_path) {
    if (item.media_type === 'audio' || item.media_type === 'hymn') {
      bodyHtml += `<audio controls autoplay style="width:100%;margin-bottom:0.85rem;" src="${esc(item.file_path)}"></audio>`;
    } else if (item.media_type === 'video') {
      bodyHtml += `<video controls autoplay style="width:100%;max-height:360px;border-radius:10px;margin-bottom:0.85rem;" src="${esc(item.file_path)}"></video>`;
    } else if (item.media_type === 'image') {
      bodyHtml += `<img src="${esc(item.file_path)}" alt="${esc(item.title)}" style="width:100%;max-height:420px;object-fit:contain;border-radius:10px;margin-bottom:0.85rem;" />`;
    } else {
      bodyHtml += `<p><a class="btn btn-teal btn-sm" href="${esc(item.file_path)}" target="_blank">Open Attached File</a></p>`;
    }
  }

  const modal = openModal(`
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;">
      <div>
        <h3 style="margin:0 0 0.25rem;">${esc(item.title)}</h3>
        <div style="font-size:0.82rem;color:var(--text-muted);">
          ${item.hymn_number ? `Hymn #${esc(item.hymn_number)} · ` : ''}
          ${item.hymn_key ? `Key: ${esc(item.hymn_key)} · ` : ''}
          ${esc(item.category)}
        </div>
      </div>
      <button class="btn btn-secondary btn-sm" id="player-close">${esc(t('close'))}</button>
    </div>
    <p style="color:var(--text-muted);font-size:0.9rem;">${esc(item.description || '')}</p>
    ${bodyHtml}
    ${item.lyrics ? `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.4rem;">
        <strong>${esc(t('lyricsLabel'))}</strong>
        <div style="display:flex;gap:0.35rem;">
          <button type="button" class="btn btn-secondary btn-sm" id="lyrics-smaller">A-</button>
          <button type="button" class="btn btn-secondary btn-sm" id="lyrics-larger">A+</button>
        </div>
      </div>
      <div class="lyrics-box" id="lyrics-display">${esc(item.lyrics)}</div>
    ` : ''}
  `);

  modal.querySelector('#player-close').addEventListener('click', closeModal);
  let fontSize = 1.05;
  const lyricsBox = modal.querySelector('#lyrics-display');
  modal.querySelector('#lyrics-smaller')?.addEventListener('click', () => {
    fontSize = Math.max(0.85, fontSize - 0.12);
    if (lyricsBox) lyricsBox.style.fontSize = `${fontSize}rem`;
  });
  modal.querySelector('#lyrics-larger')?.addEventListener('click', () => {
    fontSize = Math.min(1.75, fontSize + 0.12);
    if (lyricsBox) lyricsBox.style.fontSize = `${fontSize}rem`;
  });
}

function openMediaUploadModal(initialType, t, onDone) {
  const isHymn = initialType === 'hymn';
  const modal = openModal(`
    <h3 style="margin-top:0;">${isHymn ? `🎼 ${esc(t('uploadHymn'))}` : `📤 ${esc(t('uploadMedia'))}`}</h3>
    <form id="media-upload-form">
      <div class="form-group">
        <label>Title</label>
        <input class="input" name="title" required placeholder="${isHymn ? 'e.g. ምስጋና ለእግዚአብሔር' : 'Sermon / Choir recording'}" />
      </div>
      ${isHymn ? `
        <input type="hidden" name="media_type" value="hymn" />
        <div class="grid grid-2">
          <div class="form-group">
            <label>${esc(t('hymnNumber'))}</label>
            <input class="input" name="hymn_number" placeholder="105" />
          </div>
          <div class="form-group">
            <label>${esc(t('hymnKey'))}</label>
            <input class="input" name="hymn_key" placeholder="G Major" />
          </div>
        </div>
      ` : `
        <div class="grid grid-2">
          <div class="form-group">
            <label>Media Type</label>
            <select name="media_type">
              <option value="audio">${esc(t('audio'))}</option>
              <option value="video">${esc(t('video'))}</option>
              <option value="image">${esc(t('images'))}</option>
              <option value="document">${esc(t('documents'))}</option>
            </select>
          </div>
          <div class="form-group">
            <label>Category</label>
            <input class="input" name="category" value="General" />
          </div>
        </div>
      `}
      <div class="form-group">
        <label>Description</label>
        <input class="input" name="description" />
      </div>
      <div class="form-group">
        <label>${esc(t('mediaFile'))}${isHymn ? ' (Optional audio)' : ''}</label>
        <input class="input" type="file" name="file" accept=".mp3,.wav,.ogg,.m4a,.mp4,.webm,.jpg,.jpeg,.png,.gif,.webp,.pdf,.txt" />
      </div>
      <div class="form-group">
        <label>${esc(t('lyricsLabel'))}${isHymn ? ' *' : ' (Optional text / sermon notes)'}</label>
        <textarea class="input" name="lyrics" rows="5" ${isHymn ? 'required' : ''} placeholder="[Verse 1]..."></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
        <button type="button" class="btn btn-secondary" id="up-cancel">${esc(t('cancel'))}</button>
        <button type="submit" class="btn btn-primary">${esc(t('save'))}</button>
      </div>
    </form>
  `);

  modal.querySelector('#up-cancel').addEventListener('click', closeModal);
  modal.querySelector('#media-upload-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiRequest('/api/media', { method: 'POST', body: fd });
      closeModal();
      showToast('Uploaded successfully', 'success');
      onDone();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function openEditMediaModal(item, t, onDone) {
  const modal = openModal(`
    <h3 style="margin-top:0;">${esc(t('editMedia'))}: ${esc(item.title)}</h3>
    <form id="media-edit-form">
      <div class="form-group">
        <label>Title</label>
        <input class="input" name="title" required value="${esc(item.title)}" />
      </div>
      <div class="grid grid-2">
        <div class="form-group">
          <label>Category</label>
          <input class="input" name="category" value="${esc(item.category)}" />
        </div>
        <div class="form-group">
          <label>${esc(t('hymnNumber'))}</label>
          <input class="input" name="hymn_number" value="${esc(item.hymn_number || '')}" />
        </div>
      </div>
      <div class="form-group">
        <label>Description</label>
        <input class="input" name="description" value="${esc(item.description || '')}" />
      </div>
      <div class="form-group">
        <label>${esc(t('lyricsLabel'))}</label>
        <textarea class="input" name="lyrics" rows="5">${esc(item.lyrics || '')}</textarea>
      </div>
      <div class="form-group">
        <label style="display:flex;align-items:center;gap:0.5rem;">
          <input type="checkbox" name="is_featured" ${item.is_featured ? 'checked' : ''} /> ${esc(t('featured'))}
        </label>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
        <button type="button" class="btn btn-secondary" id="ed-cancel">${esc(t('cancel'))}</button>
        <button type="submit" class="btn btn-primary">${esc(t('save'))}</button>
      </div>
    </form>
  `);

  modal.querySelector('#ed-cancel').addEventListener('click', closeModal);
  modal.querySelector('#media-edit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiRequest(`/api/media/${item.id}`, {
        method: 'PUT',
        body: {
          title: fd.get('title'),
          category: fd.get('category'),
          hymn_number: fd.get('hymn_number'),
          description: fd.get('description'),
          lyrics: fd.get('lyrics'),
          is_featured: fd.get('is_featured') === 'on'
        }
      });
      closeModal();
      showToast('Media updated', 'success');
      onDone();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}
