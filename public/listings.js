'use strict';
// Property listings (admin): post land / flats / villas / commercial for sale, rent or lease with a photo gallery.
// Photos are resized in the browser (max 1600 px, JPEG) before upload, one photo per request. Uses helpers from app.js.

const PHOTO_SIDE = 1600;
const THUMB_SIDE = 480;
const PHOTO_LIMIT_BYTES = 1150 * 1024;

// Decodes a photo; falls back to an <img> (data: URL, allowed by the CSP) on browsers without createImageBitmap (older iPhones).
async function loadImageBitmap(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* try without options */ }
    try { return await createImageBitmap(file); } catch { /* fall back to <img> */ }
  }
  const url = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(file); });
  const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('Unreadable image')); i.src = url; });
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, close() {} };
}
function drawScaled(bmp, maxSide) {
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp.source || bmp, 0, 0, c.width, c.height);
  return c;
}
function canvasJpeg(c, maxBytes) {
  for (let q = 0.85; q >= 0.45; q -= 0.1) {
    const url = c.toDataURL('image/jpeg', q);
    if (url.length * 0.75 <= maxBytes) return url;
  }
  return c.toDataURL('image/jpeg', 0.4);
}
// Bitmaps are closed right away: phones run out of memory when 10+ full-size camera photos stay decoded.
async function makeThumb(file) {
  const bmp = await loadImageBitmap(file);
  try { return canvasJpeg(drawScaled(bmp, THUMB_SIDE), 190 * 1024); } finally { bmp.close?.(); }
}
async function resizePhoto(file) {
  const bmp = await loadImageBitmap(file);
  try {
    let side = PHOTO_SIDE;
    let full = drawScaled(bmp, side);
    let image = canvasJpeg(full, PHOTO_LIMIT_BYTES);
    while (image.length * 0.75 > PHOTO_LIMIT_BYTES && side > 800) { side -= 300; full = drawScaled(bmp, side); image = canvasJpeg(full, PHOTO_LIMIT_BYTES); }
    return { image, thumb: canvasJpeg(drawScaled(bmp, THUMB_SIDE), 190 * 1024), width: full.width, height: full.height };
  } finally { bmp.close?.(); }
}

let listingMeta = null;
const dealPriceLabel = (deal) => ({ sale: 'Sale price (₹)', rent: 'Monthly rent (₹)', lease: 'Lease amount (₹)' }[deal] || 'Price (₹)');
const fmtArea = (l) => (l.area ? `${Number(l.area).toLocaleString('en-IN')} ${l.area_unit}` : '');

async function viewListings(view) {
  const r = await api('GET', '/api/listings');
  listingMeta = r.meta;
  const qp = queryParams();
  const deal = listingMeta.deals[qp.get('deal')] ? qp.get('deal') : '';
  const list = r.listings.filter((l) => !deal || l.deal === deal);
  const count = (d) => r.listings.filter((l) => !d || l.deal === d).length;
  view.innerHTML = `
    <div class="page-head"><h1>🏷️ Property listings</h1><button class="primary" id="add-listing">➕ Post a property</button></div>
    <p class="small muted">Land, flats, villas and commercial spaces for sale, rent or lease. Published listings appear on the website with their photo gallery; enquiries arrive as leads.</p>
    <div class="tabs">${[['', 'All'], ...Object.entries(listingMeta.deals)].map(([k, v]) => `<a class="btn${deal === k ? ' active' : ''}" href="#/listings${k ? `?deal=${k}` : ''}">${esc(v)} · ${count(k)}</a>`).join('')}</div>
    ${list.length ? `<div class="listing-grid">${list.map(listingCard).join('')}</div>` : '<div class="card empty">No properties posted yet. Click “➕ Post a property” to add land, a flat, a rental or a lease with photos.</div>'}`;
  $('#add-listing').addEventListener('click', () => openListingModal(null));
  $$('[data-edit-listing]', view).forEach((b) => b.addEventListener('click', () => openListingModal(r.listings.find((l) => l.id === Number(b.dataset.editListing)))));
  $$('[data-del-listing]', view).forEach((b) => b.addEventListener('click', async () => {
    const l = r.listings.find((x) => x.id === Number(b.dataset.delListing));
    if (!(await confirmModal('Delete property?', `Delete ${l.ref} “${l.title}” and its ${l.photos.length} photo(s)? It disappears from the website. This cannot be undone.`, 'Delete'))) return;
    try { await api('DELETE', `/api/listings/${l.id}`); toast('Property deleted'); router(); } catch (e) { toast(e.message, true); }
  }));
}

function listingCard(l) {
  const cover = l.photos[0];
  const live = l.published && l.status !== 'closed';
  return `<div class="card listing-card">
    <div class="lc-photo">${cover ? `<img src="${cover.thumb_url}" alt="" loading="lazy">` : '<span>🏞️</span>'}
      <span class="lc-count">📷 ${l.photos.length}</span><span class="chip lc-deal ${l.deal}">${esc(l.deal_label)}</span></div>
    <div class="lc-body">
      <div class="small muted">${esc(l.ref)} · ${esc(l.category_label)}</div>
      <h3 class="lc-title">${esc(l.title)}</h3>
      <div class="lc-price">${esc(l.price_label)}${l.negotiable ? ' <span class="small muted">· negotiable</span>' : ''}</div>
      <div class="small">📍 ${esc(l.locality)}${l.city ? `, ${esc(l.city)}` : ''}${fmtArea(l) ? ` · ${esc(fmtArea(l))}` : ''}${l.configuration ? ` · ${esc(l.configuration)}` : ''}</div>
      <div class="btn-row">
        <span class="chip ${l.status === 'available' ? 'ok' : l.status === 'closed' ? 'grey' : 'warn'}">${esc(l.status_label)}</span>
        ${l.published ? '' : '<span class="chip grey">Hidden from website</span>'}
        ${l.owner_name || l.owner_phone ? `<span class="small muted">Owner: ${esc(l.owner_name)} ${esc(l.owner_phone)}</span>` : ''}
      </div>
      <div class="btn-row mt">
        <button class="sm primary" data-edit-listing="${l.id}">✏️ Edit / photos</button>
        ${live ? `<a class="btn sm" href="/#/listing/${l.id}" target="_blank" rel="noopener">🌐 View on website</a>` : ''}
        <button class="sm danger" data-del-listing="${l.id}">🗑️ Delete</button>
      </div>
    </div></div>`;
}

function listingForm(l = {}) {
  const m = listingMeta;
  const check = (name, label, on) => `<label class="check-line"><input type="checkbox" name="${name}"${on ? ' checked' : ''}> ${esc(label)}</label>`;
  return `<div class="form-grid">
    ${field('title', 'Title', { required: true, value: l.title, full: true, attrs: 'maxlength="120" placeholder="e.g. 30×40 east-facing plot near Devanahalli / 2 BHK for rent in HSR Layout"' })}
    ${field('deal', 'Listing for', { required: true, value: l.deal || 'sale', options: Object.entries(m.deals) })}
    ${field('category', 'Property type', { required: true, value: l.category || '', options: Object.entries(m.categories) })}
    ${field('price', dealPriceLabel(l.deal || 'sale'), { type: 'number', value: l.price ?? '', hint: ' ', attrs: 'min="0" inputmode="numeric"' })}
    ${field('deposit', 'Security deposit (₹)', { type: 'number', value: l.deposit ?? '', hint: ' ', attrs: 'min="0" inputmode="numeric"' })}
    <div class="field">${check('negotiable', 'Price negotiable', l.negotiable)}</div>
    <div class="field area-field"><label for="f-area">Area</label><div class="inline">
      <input type="number" name="area" id="f-area" value="${esc(l.area ?? '')}" min="0" inputmode="numeric">
      <select name="area_unit">${m.area_units.map((u) => `<option${u === (l.area_unit || 'sq ft') ? ' selected' : ''}>${esc(u)}</option>`).join('')}</select></div></div>
    ${field('configuration', 'Configuration', { value: l.configuration, list: ['1 RK', '1 BHK', '2 BHK', '2.5 BHK', '3 BHK', '3.5 BHK', '4 BHK', '4+ BHK'], attrs: 'maxlength="30"' })}
    ${field('furnishing', 'Furnishing', { value: l.furnishing, options: m.furnishing })}
    ${field('facing', 'Facing', { value: l.facing, options: ['East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'] })}
    ${field('locality', 'Locality / area', { required: true, value: l.locality, attrs: 'maxlength="120" placeholder="e.g. Whitefield"' })}
    ${field('city', 'City', { value: l.city || 'Bangalore', attrs: 'maxlength="60"' })}
    ${field('available_from', 'Available from', { type: 'date', value: l.available_from })}
    ${field('status', 'Status', { value: l.status || 'available', options: Object.entries(m.statuses) })}
    ${field('description', 'Description', { type: 'textarea', value: l.description, full: true, attrs: 'maxlength="3000" rows="4" placeholder="Highlights, approvals (BDA/BMRDA/DC conversion), road width, water, nearby schools…"' })}
    ${field('features', 'Features (comma separated)', { value: l.features, full: true, attrs: 'maxlength="1000" placeholder="Corner plot, Gated layout, 30 ft road, Covered parking, Lift"' })}
    <div class="field full">${check('published', 'Show on the website', l.published ?? true)}</div>
    <div class="field full listing-photos-field"><label>Photos <span class="muted small">(up to ${m.max_photos} · first photo is the cover · resized automatically)</span></label>
      <div class="photo-grid" id="photo-grid"></div>
      <label class="btn sm" for="photo-input">📷 Add photos</label>
      <input type="file" id="photo-input" accept="image/*" multiple class="visually-hidden">
      <div class="hint">You can pick several photos at once — on a phone tap each photo in the gallery (Android: long-press the first one), on a computer hold <b>Ctrl</b> (⌘ on Mac) or drag photos here. Add more any time.</div>
      <div class="hint" id="photo-status"></div></div>
    <div class="field full private-box"><b>🔒 Private — never shown on the website</b></div>
    ${field('owner_name', 'Owner / landlord name', { value: l.owner_name, attrs: 'maxlength="120"' })}
    ${field('owner_phone', 'Owner phone', { type: 'tel', value: l.owner_phone, attrs: 'maxlength="20"' })}
    ${field('address', 'Full address', { value: l.address, full: true, attrs: 'maxlength="300"' })}
    ${field('internal_notes', 'Internal notes', { type: 'textarea', value: l.internal_notes, full: true, attrs: 'maxlength="1000" rows="2" placeholder="Commission, key with security, best time to visit…"' })}
  </div>`;
}

function openListingModal(listing) {
  let saved = listing;
  const existing = listing ? [...listing.photos] : [];
  const pending = [];
  let armedDelete = null;
  openModal({
    title: listing ? `Edit ${listing.ref}` : 'Post a property', submitLabel: listing ? 'Save property' : 'Post property',
    body: listingForm(listing || {}),
    onOpen: (form) => {
      const show = (name, on) => { const el = $(`[name=${name}]`, form)?.closest('.field'); if (el) el.classList.toggle('hidden', !on); };
      const sync = () => {
        const deal = $('[name=deal]', form).value; const cat = $('[name=category]', form).value;
        $('label[for=f-price]', form).textContent = dealPriceLabel(deal);
        show('deposit', deal === 'rent' || deal === 'lease');
        show('configuration', ['flat', 'villa'].includes(cat));
        show('furnishing', ['flat', 'villa', 'commercial'].includes(cat));
      };
      $('[name=deal]', form).addEventListener('change', sync);
      $('[name=category]', form).addEventListener('change', sync);
      sync();
      moneyHint(form, 'price'); moneyHint(form, 'deposit');
      const grid = $('#photo-grid', form);
      const status = $('#photo-status', form);
      const total = () => existing.length + pending.length;
      const saveOrder = async () => { await api('PUT', `/api/listings/${saved.id}/photos/order`, { ids: existing.map((p) => p.id) }); };
      const render = () => {
        grid.innerHTML = [...existing.map((p, i) => `<div class="ph${i === 0 ? ' cover' : ''}"><img src="${p.thumb_url}" alt="">
            ${i === 0 ? '<span class="ph-badge">Cover</span>' : ''}
            <div class="ph-act">${i > 0 ? `<button type="button" data-ph="left" data-i="${i}" title="Move left">◀</button><button type="button" data-ph="cover" data-i="${i}" title="Make cover">★</button>` : ''}
              ${i < existing.length - 1 ? `<button type="button" data-ph="right" data-i="${i}" title="Move right">▶</button>` : ''}
              <button type="button" data-ph="del" data-i="${i}" class="${armedDelete === p.id ? 'armed' : ''}" title="Delete photo">${armedDelete === p.id ? 'Sure?' : '🗑'}</button></div></div>`),
          ...pending.map((p, i) => `<div class="ph new${!existing.length && i === 0 ? ' cover' : ''}">${p.thumb ? `<img src="${p.thumb}" alt="">` : '<span class="ph-wait">…</span>'}
            <span class="ph-badge">${!existing.length && i === 0 ? 'Cover · new' : 'New'}</span>
            <div class="ph-act"><button type="button" data-ph="unqueue" data-i="${i}" title="Remove">✕</button></div></div>`)].join('')
          || '<div class="empty small">No photos yet.</div>';
        status.textContent = `${total()} of ${listingMeta.max_photos} photos${pending.length ? ` · ${pending.length} new will upload when you save` : ''}`;
      };
      grid.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-ph]'); if (!b) return;
        const i = Number(b.dataset.i); const act = b.dataset.ph;
        try {
          if (act === 'unqueue') { pending.splice(i, 1); render(); return; }
          if (act === 'del') {
            const p = existing[i];
            if (armedDelete !== p.id) { armedDelete = p.id; render(); return; }
            await api('DELETE', `/api/listings/${saved.id}/photos/${p.id}`);
            existing.splice(i, 1); armedDelete = null; render(); toast('Photo deleted'); return;
          }
          const before = [...existing];
          if (act === 'left') [existing[i - 1], existing[i]] = [existing[i], existing[i - 1]];
          if (act === 'right') [existing[i + 1], existing[i]] = [existing[i], existing[i + 1]];
          if (act === 'cover') existing.unshift(...existing.splice(i, 1));
          render();
          try { await saveOrder(); } catch (err) { existing.splice(0, existing.length, ...before); render(); throw err; }
        } catch (err) { toast(err.message, true); }
      });
      const addFiles = async (list) => {
        const all = [...list];
        const files = all.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(f.name));
        if (files.length < all.length) toast(`${all.length - files.length} file(s) skipped — only photos can be added.`, true);
        const room = listingMeta.max_photos - total();
        if (files.length > room) toast(`Only ${listingMeta.max_photos} photos allowed — ${room > 0 ? `added the first ${room}` : 'remove some first'}.`, true);
        const add = files.slice(0, Math.max(0, room)).map((file) => ({ file, thumb: null }));
        pending.push(...add); render();
        const failed = [];
        for (const p of add) {
          try { p.thumb = await makeThumb(p.file); } catch { pending.splice(pending.indexOf(p), 1); failed.push(p.file.name); }
          render();
        }
        if (failed.length) {
          toast(`Could not read ${failed.join(', ')}. ${failed.some((n) => /\.hei[cf]$/i.test(n)) ? 'HEIC (iPhone) photos: share them as JPEG, or set iPhone Camera → Formats → “Most Compatible”.' : 'Please use JPEG or PNG photos.'}`, true);
        }
      };
      $('#photo-input', form).addEventListener('change', (e) => { const files = [...e.target.files]; e.target.value = ''; addFiles(files); });
      const drop = $('.listing-photos-field', form);
      drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
      drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('drag'); addFiles(e.dataTransfer.files); });
      render();
      form.uploadPending = async () => {
        const n = pending.length;
        for (let k = 0; pending.length; k++) {
          status.textContent = `Uploading photo ${k + 1} of ${n}…`;
          const p = pending[0];
          const img = await resizePhoto(p.file);
          let r;
          for (let attempt = 1; ; attempt++) {
            try { r = await api('POST', `/api/listings/${saved.id}/photos`, img); break; } catch (e) {
              if (attempt >= 3 || (e.status && e.status < 500 && e.status !== 404 && e.status !== 408 && e.status !== 429)) throw e;
              status.textContent = `Retrying photo ${k + 1} of ${n}…`;
              await new Promise((res) => setTimeout(res, 700 * attempt));
            }
          }
          existing.push({ id: r.id, thumb_url: `/api/listings/photos/${r.id}?size=thumb` });
          pending.shift();
          render();
        }
      };
    },
    onSubmit: async (f, form) => {
      const body = { ...f, negotiable: !!f.negotiable, published: !!f.published };
      // A retry after a failed photo upload updates the already-created listing instead of posting it twice.
      saved = saved ? await api('PUT', `/api/listings/${saved.id}`, body) : await api('POST', '/api/listings', body);
      try { await form.uploadPending(); } catch (e) {
        throw new Error(`Property saved, but a photo failed to upload: ${e.message}. Press Save to retry the remaining photos.`);
      }
      toast(listing ? 'Property updated' : 'Property posted 🏷️');
      router();
    },
  });
}
