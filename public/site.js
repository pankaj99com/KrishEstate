'use strict';
// Krish Real Estate – public website & customer portal (separate from the staff app at /staff/).
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inrShort = (n) => { n = Number(n); if (!n) return '—'; if (n >= 1e7) return `₹${+(n / 1e7).toFixed(2)} Cr`; if (n >= 1e5) return `₹${+(n / 1e5).toFixed(1)} L`; return '₹' + n.toLocaleString('en-IN'); };
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const PALETTE = [['#14b8a6', '#065f46'], ['#3b82f6', '#1e3a8a'], ['#06b6d4', '#155e75'], ['#8b5cf6', '#4c1d95'], ['#f43f5e', '#881337'], ['#f59e0b', '#b45309'],
  ['#22c55e', '#14532d'], ['#ec4899', '#831843'], ['#64748b', '#0f172a'], ['#f97316', '#7c2d12'], ['#6366f1', '#312e81'], ['#eab308', '#713f12']];
const KIND = {
  property: ['I’m interested', 'Tell us what you’d like to know – floor plans, best units, pricing.'], site_visit: ['Book a site visit', 'Pick a day – your advisor will confirm the time and meet you at the site.'],
  interior: ['Interior design consultation', 'Just a few simple questions – no measurements or technical details needed. Our designer will call you to plan it together.'], home_loan: ['Home loan assistance', 'We’ll check eligibility and help you compare offers.'],
  legal: ['Legal & registration help', 'Agreement review, title checks and registration support.'], nri: ['NRI desk', 'Video walkthroughs and digital paperwork across time zones.'],
  management: ['Property management', 'Tenant search, rent collection and maintenance.'], callback: ['Request a call back', 'Leave a note – your advisor will call you shortly.'],
  plot: ['Land / plot purchase', 'Tell us the area, size and budget – we shortlist plots and check the title and approvals with you before you buy.'],
  aftercare: ['Owner care request', 'Already own a Krish home? Tell us what you need – repairs, rental, resale or renovation.'],
  listing: ['Enquire about this property', 'Your advisor will call you with the details, answer your questions and arrange a visit.'],
};
const CONFIGS = ['1 BHK', '2 BHK', '2.5 BHK', '3 BHK', '3.5 BHK', '4 BHK', 'Penthouse', 'Villa / Row House'];
const BUDGETS = ['Under ₹75 L', '₹75 L – 1 Cr', '₹1 – 1.5 Cr', '₹1.5 – 2.5 Cr', 'Above ₹2.5 Cr'];
const LOOKING_FOR = [['flat', '🏢 Buy a flat / apartment'], ['villa', '🏡 Buy a villa / independent house'], ['plot', '🌳 Buy land / plot'], ['interior', '🛋️ Interior design'],
  ['loan', '🏦 Home loan help'], ['rent', '🔑 Rent out / manage my property'], ['exploring', '👀 Just exploring']];
const PLOT_SIZES = ['30×40 (1,200 sq ft)', '30×50 (1,500 sq ft)', '40×60 (2,400 sq ft)', '50×80 (4,000 sq ft)', 'Larger / farm land', 'Not sure yet'];
const PLOT_BUDGETS = ['Under ₹30 L', '₹30 – 60 L', '₹60 L – 1 Cr', '₹1 – 2 Cr', 'Above ₹2 Cr'];
const INTERIOR_BUDGETS = ['Under ₹3 L', '₹3 – 6 L', '₹6 – 12 L', '₹12 – 25 L', 'Above ₹25 L', 'Not sure yet'];
const HOME_TYPES = [...CONFIGS, 'Plot / land'];
const S = { projects: [], me: null, cfg: '', pending: null, saved: new Set(JSON.parse(localStorage.getItem('krish_saved') || '[]')) };

async function api(method, url, body) {
  const r = await fetch(url, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  let d = null; try { d = await r.json(); } catch { /* empty */ }
  if (!r.ok) { const e = new Error(d?.error || 'Something went wrong. Please try again.'); e.status = r.status; throw e; }
  return d;
}
function toast(msg, bad = false) {
  const t = $('#toast'); t.textContent = msg; t.className = `toast${bad ? ' bad' : ''}`;
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 3800);
}

// ---------------- art ----------------
let uid = 0;
function skyline(c1, c2, { w = 520, h = 420, towers = 5, seed = 1, dark = true } = {}) {
  let s = seed * 9301 + 49297; const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const id = `g${++uid}`; let out = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${dark ? '#f6efe0' : c1}" stop-opacity="${dark ? '.95' : '1'}"/><stop offset="1" stop-color="${dark ? '#e8dcc2' : c2}"/></linearGradient></defs>`;
  const gap = 14; const bw = (w - gap * (towers + 1)) / towers; let windows = 0;
  for (let i = 0; i < towers; i++) {
    const bh = h * (0.45 + rnd() * 0.45); const x = gap + i * (bw + gap); const y = h - bh;
    out += `<g class="bld" style="animation-delay:${0.15 * i}s"><rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="6" fill="url(#${id})"/>`;
    out += `<rect x="${x + bw / 2 - 1}" y="${y - 18}" width="2" height="18" fill="${dark ? '#e9cd7e' : '#fff'}" opacity=".8"/>`;
    const cols = 3; const cw = (bw - 20) / cols;
    for (let r = y + 16; r < h - 22; r += 22) for (let c = 0; c < cols; c++) {
      const lit = rnd() < 0.42; const tw = lit && windows < 48 && rnd() < 0.5;
      if (tw) windows++;
      out += `<rect ${tw ? 'class="win" ' : ''}x="${x + 10 + c * cw + 2}" y="${r}" width="${cw - 6}" height="11" rx="2" fill="${lit ? '#f4d58d' : (dark ? '#0b4a3d' : 'rgba(255,255,255,.25)')}"${tw ? ` style="animation-delay:${(rnd() * 3).toFixed(2)}s"` : ''}/>`;
    }
    out += '</g>';
  }
  return out;
}
// Inline style attributes are blocked by the CSP, so generated styles are applied through the DOM instead.
function setSvg(el, markup) { el.innerHTML = markup.replace(/ style="([^"]*)"/g, ' data-st="$1"'); $$('[data-st]', el).forEach((n) => { n.dataset.st.split(';').forEach((d) => { const [k, v] = d.split(':'); if (k && v) n.style.setProperty(k.trim(), v.trim()); }); n.removeAttribute('data-st'); }); }
const projColors = (p) => PALETTE[(p.logo_color || 0) % PALETTE.length];

// ---------------- motion ----------------
const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); if (e.target.dataset.count !== undefined) countUp(e.target); } }), { threshold: 0.16, rootMargin: '0px 0px -40px 0px' });
function observe(root = document) {
  const groups = new Map();
  $$('.reveal:not(.in), .int-art:not(.in), .steps li:not(.in)', root).forEach((el) => {
    const k = el.parentElement; const i = groups.get(k) || 0; groups.set(k, i + 1);
    el.style.setProperty('--d', `${Math.min(i, 6) * 0.09}s`);
    io.observe(el);
  });
}
function countUp(el) {
  const target = Number(el.dataset.count); if (!target) return;
  if (reduce) { el.textContent = target.toLocaleString('en-IN'); return; }
  const t0 = performance.now();
  const step = (now) => { const k = Math.min((now - t0) / 1600, 1); el.textContent = Math.round(target * (1 - Math.pow(1 - k, 4))).toLocaleString('en-IN'); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function setCount(id, n) { const el = $(id); if (!el) return; el.dataset.count = n; el.textContent = '0'; if (el.classList.contains('in') || el.closest('.in')) countUp(el); else io.observe(el); }
function tilt(card) {
  if (reduce || !matchMedia('(pointer: fine)').matches) return;
  card.addEventListener('pointermove', (e) => { const r = card.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width - 0.5; const y = (e.clientY - r.top) / r.height - 0.5;
    card.style.transform = `perspective(900px) rotateX(${(-y * 5).toFixed(2)}deg) rotateY(${(x * 6).toFixed(2)}deg) translateY(-6px)`; });
  card.addEventListener('pointerleave', () => { card.style.transform = ''; });
}
let ticking = false;
addEventListener('scroll', () => {
  if (ticking) return; ticking = true;
  requestAnimationFrame(() => {
    const max = document.documentElement.scrollHeight - innerHeight;
    $('#progress').style.transform = `scaleX(${max > 0 ? scrollY / max : 0})`;
    $('#nav').classList.toggle('solid', scrollY > 40 || !$('#account').classList.contains('hidden'));
    ticking = false;
  });
}, { passive: true });

// ---------------- projects ----------------
function projectCard(p) {
  const [c1, c2] = projColors(p);
  const saved = S.saved.has(p.id);
  const cfgs = p.by_config.length ? p.by_config.map((c) => `<span class="${c.available ? '' : 'none'}">${esc(c.configuration)} · ${c.available} free</span>`).join('') : `<span>${esc(p.configurations || 'Details on request')}</span>`;
  const from = p.by_config.length && p.basic_rate ? Math.min(...p.by_config.map((c) => c.min_price || Infinity)) : p.price_from;
  const bro = p.brochure;
  return `<article class="pcard reveal" data-id="${p.id}" data-c1="${c1}" data-c2="${c2}">
    <div class="art${bro?.cover_url ? ' has-cover' : ''}"><div class="badges"><span class="chip ${p.available ? 'live' : ''}">${p.available ? `● ${p.available} available` : esc(p.status)}</span>
      <button class="heart${saved ? ' on' : ''}" type="button" data-save="${p.id}" aria-label="${saved ? 'Remove from saved' : 'Save this home'}">${saved ? '❤️' : '🤍'}</button></div>
      ${bro?.cover_url ? `<img class="cover" src="${esc(bro.cover_url)}" alt="${esc(p.name)} brochure cover" loading="lazy">` : ''}
      ${bro ? `<a class="bro-dl" href="${esc(bro.download_url)}" data-brochure="${p.id}">📄 Brochure ⬇</a>` : ''}
      <svg viewBox="0 0 520 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true"></svg></div>
    <div class="body"><div><h3>${esc(p.name)}</h3><div class="loc">📍 ${esc(p.location || 'Bangalore')} · ${esc(p.status)}</div></div>
      <div class="price">${from && isFinite(from) ? `from ${inrShort(from)}` : 'Price on request'} ${p.basic_rate ? `<small>· ${inr(p.basic_rate)}/sq ft</small>` : ''}</div>
      <div class="cfgs">${cfgs}</div>
      ${p.units ? `<div class="avail" title="${p.available} of ${p.units} homes available"><i data-w="${Math.round((p.available / p.units) * 100)}"></i></div>` : ''}
      <div class="actions"><button class="btn dark" type="button" data-open="${p.id}">Explore</button><button class="btn soft" type="button" data-need="site_visit" data-project="${p.id}">Visit</button></div></div></article>`;
}
function renderProjects() {
  const grid = $('#projGrid');
  const list = S.projects.filter((p) => !S.cfg || p.by_config.some((c) => c.configuration === S.cfg && c.available));
  grid.innerHTML = list.length ? list.map(projectCard).join('') : '<p class="empty">No homes match this size right now — <a href="#" data-need="callback">ask your advisor</a> about upcoming launches.</p>';
  $$('.pcard', grid).forEach((card, i) => {
    card.style.setProperty('--c1', card.dataset.c1); card.style.setProperty('--c2', card.dataset.c2);
    setSvg($('svg', card), skyline('#fff', '#fff', { w: 520, h: 300, towers: 4 + (i % 2), seed: Number(card.dataset.id) * 7, dark: false }));
    tilt(card);
  });
  observe(grid);
  setTimeout(() => $$('.avail i', grid).forEach((b) => { b.style.width = `${b.dataset.w}%`; }), 300);
}
function renderFilter() {
  const cfgs = [...new Set(S.projects.flatMap((p) => p.by_config.map((c) => c.configuration)))];
  $('#cfgFilter').innerHTML = ['', ...cfgs].map((c) => `<button type="button" role="tab" class="${S.cfg === c ? 'on' : ''}" data-cfg="${esc(c)}">${c ? esc(c) : 'All homes'}</button>`).join('');
}
async function loadProjects() {
  try { S.projects = await api('GET', '/c/api/projects'); } catch { S.projects = []; }
  renderFilter(); renderProjects();
  const homes = S.projects.reduce((t, p) => t + p.units, 0); const avail = S.projects.reduce((t, p) => t + p.available, 0);
  const locs = new Set(S.projects.map((p) => p.location).filter(Boolean));
  setCount('#factHomes', avail); setCount('#factProjects', S.projects.length); setCount('#statHomes', homes); setCount('#statLocal', locs.size);
  $('#liveCount').textContent = avail ? `${avail.toLocaleString('en-IN')} homes` : 'New launches';
  const words = [...locs, 'Honest per-sq-ft pricing', 'Interiors by Krish', 'Home loans made simple', 'One advisor, start to finish', 'Live flat availability', 'Book online securely'];
  $('#marquee').innerHTML = [...words, ...words].map((w) => `<span>${esc(w)}</span>`).join('');
}
function openProject(id) {
  const p = S.projects.find((x) => x.id === Number(id)); if (!p) return;
  const [c1, c2] = projColors(p);
  const rows = p.by_config.map((c) => `<tr><td><b>${esc(c.configuration)}</b></td><td>${c.min_area === c.max_area ? c.min_area : `${c.min_area}–${c.max_area}`} sq ft</td>
    <td>${c.min_price ? `${inrShort(c.min_price)}${c.max_price !== c.min_price ? ` – ${inrShort(c.max_price)}` : ''}` : 'On request'}</td><td>${c.available ? `<span class="chip live">${c.available} free</span>` : '<span class="chip">Sold out</span>'}</td></tr>`).join('');
  const poss = p.possession ? new Date(`${p.possession}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) : '';
  const bro = p.brochure;
  const broSize = bro ? (bro.size >= 1048576 ? `${(bro.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bro.size / 1024))} KB`) : '';
  const broHtml = bro ? `<div class="pd-bro">${bro.cover_url ? `<a class="pd-bro-cover" href="${esc(bro.download_url)}" data-brochure="${p.id}" title="Download the brochure"><img src="${esc(bro.cover_url)}" alt="${esc(p.name)} brochure – first page"></a>` : ''}
      <div><h3>Project brochure</h3><p class="small muted">Floor plans, specifications and everything about ${esc(p.name)} in one document.<br>${esc(bro.ext.toUpperCase())} · ${broSize}${S.me || S.staff ? '' : ' · free account needed to download'}</p>
        <a class="btn gold" href="${esc(bro.download_url)}" data-brochure="${p.id}">⬇ Download brochure</a></div></div>` : '';
  const sheet = openModal(`<div class="pd-art"><svg viewBox="0 0 860 260" preserveAspectRatio="xMidYMax slice" aria-hidden="true"></svg><div class="ttl"><span class="chip ${p.available ? 'live' : ''}">${p.available ? `● ${p.available} homes available` : esc(p.status)}</span><h2 id="modalTitle">${esc(p.name)}</h2><div>📍 ${esc(p.location)}</div></div></div>
    <div class="pd-body">${p.description ? `<p class="muted">${esc(p.description)}</p>` : ''}
      <div class="facts"><div><span>Status</span><b>${esc(p.status)}</b></div>${poss ? `<div><span>Possession</span><b>${esc(poss)}</b></div>` : ''}${p.basic_rate ? `<div><span>Rate</span><b>${inr(p.basic_rate)}/sq ft</b></div>` : ''}<div><span>Homes</span><b>${p.units || '—'}</b></div>${p.rera ? `<div><span>RERA</span><b class="small">${esc(p.rera)}</b></div>` : ''}</div>
      ${rows ? `<div><h3>Choose your home</h3><table class="units"><thead><tr><th>Type</th><th>Size</th><th>Price*</th><th>Availability</th></tr></thead><tbody>${rows}</tbody></table><p class="small muted">*Indicative list price = size × rate per sq ft. Your advisor shares the exact cost sheet.</p></div>` : ''}
      ${broHtml}
      ${p.amenities ? `<div><h3>Amenities</h3><div class="amen">${p.amenities.split(',').map((a) => `<span>${esc(a.trim())}</span>`).join('')}</div></div>` : ''}
      <div class="pd-actions"><button class="btn gold" type="button" data-need="site_visit" data-project="${p.id}">Book a site visit</button><button class="btn dark" type="button" data-need="property" data-project="${p.id}">I’m interested</button>
        <button class="btn soft" type="button" data-save="${p.id}">${S.saved.has(p.id) ? '❤️ Saved' : '🤍 Save'}</button></div></div>`, { wide: true });
  const art = $('.pd-art', sheet); art.style.setProperty('--c1', c1); art.style.setProperty('--c2', c2);
  setSvg($('svg', art), skyline('#fff', '#fff', { w: 860, h: 260, towers: 7, seed: p.id * 3, dark: false }));
}
function toggleSave(id) {
  id = Number(id);
  if (S.saved.has(id)) S.saved.delete(id); else S.saved.add(id);
  localStorage.setItem('krish_saved', JSON.stringify([...S.saved]));
  $$(`[data-save="${id}"]`).forEach((b) => { const on = S.saved.has(id); b.classList.toggle('on', on); b.textContent = b.classList.contains('heart') ? (on ? '❤️' : '🤍') : (on ? '❤️ Saved' : '🤍 Save'); });
  toast(S.saved.has(id) ? 'Saved to your shortlist ❤️' : 'Removed from your shortlist');
  if (!$('#account').classList.contains('hidden')) renderAccount();
}

// ---------------- property listings (sale / rent / lease) ----------------
const PL_DEALS = { sale: 'Buy', rent: 'Rent', lease: 'Lease' };
const plArea = (l) => (l.area ? `${Number(l.area).toLocaleString('en-IN')} ${l.area_unit}` : '');
const plShort = (n) => (n >= 1e7 ? `₹${+(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${+(n / 1e5).toFixed(2)} L` : `₹${Number(n).toLocaleString('en-IN')}`);
async function loadListings() {
  try { S.listings = await api('GET', '/c/api/listings'); } catch { S.listings = []; }
  S.lf = S.lf || { deal: '', cat: '' };
  const has = S.listings.length > 0;
  $('#listings').classList.toggle('hidden', !has);
  $('#navListings')?.classList.toggle('hidden', !has);
  renderListings();
}
function renderListings() {
  const grid = $('#listGrid'); if (!grid) return;
  const deals = Object.keys(PL_DEALS).filter((d) => S.listings.some((l) => l.deal === d));
  const cats = [...new Map(S.listings.filter((l) => !S.lf.deal || l.deal === S.lf.deal).map((l) => [l.category, l.category_label])).entries()];
  if (S.lf.cat && !cats.some(([c]) => c === S.lf.cat)) S.lf.cat = '';
  $('#listFilter').innerHTML = [['', 'All'], ...deals.map((d) => [d, PL_DEALS[d]])].map(([d, t]) => `<button type="button" class="${S.lf.deal === d ? 'on' : ''}" data-ldeal="${d}">${esc(t)}</button>`).join('')
    + (cats.length > 1 ? `<span class="pl-sep"></span>${[['', 'Any type'], ...cats].map(([c, t]) => `<button type="button" class="${S.lf.cat === c ? 'on' : ''}" data-lcat="${esc(c)}">${esc(t)}</button>`).join('')}` : '');
  const list = S.listings.filter((l) => (!S.lf.deal || l.deal === S.lf.deal) && (!S.lf.cat || l.category === S.lf.cat));
  grid.innerHTML = list.length ? list.map((l) => {
    const cover = l.photos[0];
    return `<article class="pl-card reveal" data-listing="${l.id}" tabindex="0" role="button" aria-label="${esc(l.title)} – see photos and details">
      <div class="pl-photo">${cover ? `<img src="${esc(cover.thumb_url)}" alt="${esc(l.title)}" loading="lazy">` : '<span aria-hidden="true">🏡</span>'}
        <span class="pl-deal ${l.deal}">${esc(l.deal_label)}</span>${l.photos.length ? `<span class="pl-count">📷 ${l.photos.length}</span>` : ''}
        ${l.status === 'under_offer' ? '<span class="pl-offer">Under offer</span>' : ''}</div>
      <div class="pl-body"><div class="pl-price">${esc(l.price_label)}${l.negotiable ? ' <small>· negotiable</small>' : ''}</div>
        <h3>${esc(l.title)}</h3>
        <div class="loc">📍 ${esc(l.locality)}${l.city ? `, ${esc(l.city)}` : ''}</div>
        <div class="cfgs">${[l.category_label, plArea(l), l.configuration, l.furnishing].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}</div></div></article>`;
  }).join('') : '<p class="empty">No properties match this filter right now — <a href="#" data-need="callback">ask your advisor</a>.</p>';
  observe(grid);
}
function openListing(id) {
  const l = S.listings.find((x) => x.id === Number(id));
  if (!l) { toast('This property is no longer available.', true); return; }
  const facts = [['Price', `${l.price_label}${l.negotiable ? ' (negotiable)' : ''}`], l.deposit ? ['Deposit', plShort(l.deposit)] : null, ['Type', l.category_label], plArea(l) ? ['Area', plArea(l)] : null,
    l.configuration ? ['Configuration', l.configuration] : null, l.furnishing ? ['Furnishing', l.furnishing] : null, l.facing ? ['Facing', l.facing] : null,
    l.available_from ? ['Available from', new Date(`${l.available_from}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })] : null, ['Reference', l.ref]].filter(Boolean);
  const many = l.photos.length > 1;
  const sheet = openModal(`<div class="pl-gal${l.photos.length ? '' : ' empty'}">
      ${l.photos.length ? `<div class="pl-main"><img id="plMain" alt="${esc(l.title)} – photo 1">
        ${many ? '<button type="button" class="pl-nav prev" aria-label="Previous photo">‹</button><button type="button" class="pl-nav next" aria-label="Next photo">›</button>' : ''}
        <span class="pl-counter" id="plCounter"></span></div>
      ${many ? `<div class="pl-strip">${l.photos.map((p, i) => `<button type="button" data-ph="${i}" aria-label="Photo ${i + 1}"><img src="${esc(p.thumb_url)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}` : '<div class="pl-nophoto">📷 Photos coming soon</div>'}</div>
    <div class="pd-body"><div><span class="chip ${l.status === 'available' ? 'live' : ''}">${esc(l.deal_label)} · ${esc(l.status_label)}</span>
        <h2 id="modalTitle">${esc(l.title)}</h2><div class="muted">📍 ${esc(l.locality)}${l.city ? `, ${esc(l.city)}` : ''}</div></div>
      <div class="facts">${facts.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
      ${l.description ? `<p class="pl-desc">${esc(l.description)}</p>` : ''}
      ${l.features ? `<div><h3>Features</h3><div class="amen">${l.features.split(',').map((a) => a.trim()).filter(Boolean).map((a) => `<span>${esc(a)}</span>`).join('')}</div></div>` : ''}
      <div class="pd-actions"><button class="btn gold" type="button" data-need="listing" data-project="${l.id}">${l.deal === 'sale' ? 'I’m interested – call me' : 'Enquire / book a visit'}</button>
        <button class="btn soft" type="button" id="plShare">🔗 Share</button></div></div>`, { wide: true });
  history.replaceState(null, '', `#/listing/${l.id}`);
  const clearHash = () => { if (location.hash.startsWith('#/listing/')) history.replaceState(null, '', '#/'); };
  $('#modal').addEventListener('click', function onClose(e) { if (e.target.closest('[data-close]') || e.target === this) { clearHash(); this.removeEventListener('click', onClose); } });
  $('#plShare', sheet).addEventListener('click', async () => {
    const url = `${location.origin}/#/listing/${l.id}`;
    try { if (navigator.share) await navigator.share({ title: l.title, text: `${l.title} – ${l.price_label}`, url }); else { await navigator.clipboard.writeText(url); toast('Link copied 🔗'); } } catch { /* cancelled */ }
  });
  if (!l.photos.length) return;
  let idx = 0;
  const main = $('#plMain', sheet);
  const show = (i) => {
    idx = (i + l.photos.length) % l.photos.length;
    main.src = l.photos[idx].url; main.alt = `${l.title} – photo ${idx + 1}`;
    $('#plCounter', sheet).textContent = `${idx + 1} / ${l.photos.length}`;
    $$('.pl-strip button', sheet).forEach((b, k) => b.classList.toggle('on', k === idx));
    $('.pl-strip button.on', sheet)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: reduce ? 'auto' : 'smooth' });
    const next = l.photos[(idx + 1) % l.photos.length]; if (next) new Image().src = next.url;
  };
  $('.pl-nav.prev', sheet)?.addEventListener('click', () => show(idx - 1));
  $('.pl-nav.next', sheet)?.addEventListener('click', () => show(idx + 1));
  $$('.pl-strip button', sheet).forEach((b) => b.addEventListener('click', () => show(Number(b.dataset.ph))));
  const onKey = (e) => {
    if ($('#modal').classList.contains('hidden') || !document.body.contains(main)) { removeEventListener('keydown', onKey); return; }
    if (e.key === 'ArrowLeft') show(idx - 1); if (e.key === 'ArrowRight') show(idx + 1);
  };
  addEventListener('keydown', onKey);
  let x0 = null;
  main.parentElement.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  main.parentElement.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) show(idx + (dx < 0 ? 1 : -1)); x0 = null; });
  show(0);
}

// ---------------- modal ----------------
function openModal(html, { wide = false } = {}) {
  const m = $('#modal'); const sheet = $('#sheet');
  sheet.className = `sheet${wide ? ' wide' : ''}`;
  sheet.innerHTML = `<button class="x" type="button" data-close aria-label="Close">✕</button>${html}`;
  m.classList.remove('hidden'); document.body.style.overflow = 'hidden';
  const first = $('input, select, textarea', sheet); if (first && matchMedia('(pointer: fine)').matches) first.focus();
  return sheet;
}
function closeModal() { $('#modal').classList.add('hidden'); document.body.style.overflow = ''; }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
const field = (name, label, input) => `<label>${label}${input}</label>`;
const opts = (list, sel = '', ph = 'Select…') => `<option value="">${ph}</option>${list.map((o) => `<option${o === sel ? ' selected' : ''}>${esc(o)}</option>`).join('')}`;
function formError(form, msg) { let e = $('.err', form); if (!e) { e = document.createElement('div'); e.className = 'err'; form.prepend(e); } e.textContent = msg; }

// ---------------- auth ----------------
function openAuth(tab = 'signup', reason = '') {
  const pk = S.pending?.kind || S.pending?.draft?.kind;
  const broProject = S.pending?.brochure ? S.projects.find((x) => x.id === S.pending.brochure)?.name || '' : '';
  const lookingDefault = { interior: 'interior', plot: 'plot', property: 'flat', site_visit: 'flat', home_loan: 'loan', management: 'rent' }[pk] || (broProject ? 'flat' : '');
  const sheet = openModal(`<h2 id="modalTitle">${tab === 'signup' ? 'Create your free account' : 'Welcome back'}</h2>
    <p class="muted small">${esc(reason || 'Save homes, book site visits, plan interiors and track every step with your personal advisor.')}</p>
    <div class="tabs" role="tablist"><button type="button" class="${tab === 'signup' ? 'on' : ''}" data-tab="signup">Create account</button><button type="button" class="${tab === 'signin' ? 'on' : ''}" data-tab="signin">Sign in</button></div>
    ${tab === 'signup' ? `<form class="form" id="authForm" novalidate>
      ${field('name', 'Full name', '<input name="name" autocomplete="name" required maxlength="120">')}
      <div class="two">${field('phone', 'Mobile number', '<input name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="10-digit or +country code">')}${field('email', 'Email (optional)', '<input name="email" type="email" autocomplete="email">')}</div>
      ${field('looking_for', 'I’m looking for', `<select name="looking_for"><option value="">Select…</option>${LOOKING_FOR.map(([v, l]) => `<option value="${v}"${v === lookingDefault ? ' selected' : ''}>${l}</option>`).join('')}</select>`)}
      <div class="two lf" data-for="flat">${field('configuration', 'Home type', `<select name="configuration">${opts(HOME_TYPES)}</select>`)}${field('budget', 'Budget', `<select name="budget">${opts(BUDGETS)}</select>`)}</div>
      <div class="two lf" data-for="villa">${field('budget', 'Budget', `<select name="budget">${opts(['Under ₹1.5 Cr', '₹1.5 – 3 Cr', '₹3 – 5 Cr', 'Above ₹5 Cr'])}</select>`)}${field('location', 'Preferred area (optional)', '<input name="location" maxlength="120" placeholder="e.g. Sarjapur Road">')}</div>
      <div class="lf" data-for="plot"><div class="two">${field('plot_size', 'Plot size', `<select name="plot_size">${opts(PLOT_SIZES)}</select>`)}${field('budget', 'Budget', `<select name="budget">${opts(PLOT_BUDGETS)}</select>`)}</div>
        ${field('location', 'Preferred area', '<input name="location" maxlength="120" placeholder="e.g. Devanahalli, Hoskote, Kanakapura Road">')}</div>
      <div class="two lf" data-for="interior">${field('location', 'Where is the home?', '<input name="location" maxlength="120" placeholder="e.g. HSR Layout, Bangalore">')}${field('budget', 'Rough budget', `<select name="budget">${opts(INTERIOR_BUDGETS)}</select>`)}</div>
      <div class="lf" data-for="flat villa">${field('project', 'Preferred project', `<select name="project">${opts(S.projects.map((p) => p.name), broProject, 'Any')}</select>`)}</div>
      ${field('city', 'You live in', '<input name="city" placeholder="e.g. Bangalore, Dubai">')}
      ${field('password', 'Create a password', '<input name="password" type="password" autocomplete="new-password" minlength="8" required placeholder="At least 8 characters">')}
      <label class="check"><input type="checkbox" name="consent" required> I agree to be contacted by Krish Real Estate by phone, WhatsApp or email about my enquiry.</label>
      <button class="btn gold big" type="submit">Create my account</button></form>`
    : `<form class="form" id="authForm" novalidate>
      ${field('phone', 'Mobile number', '<input name="phone" type="tel" inputmode="tel" autocomplete="username" required>')}
      ${field('password', 'Password', '<input name="password" type="password" autocomplete="current-password" required>')}
      <button class="btn gold big" type="submit">Sign in</button>
      <p class="small muted">One sign-in for everyone – customers open <b>My account</b>; Krish admin &amp; sales team go straight to their dashboard.</p>
      <p class="small muted">Forgot your password? <a href="#" data-need-guest="callback">Ask us to call you</a> and your advisor will help.</p></form>`}`);
  $$('[data-tab]', sheet).forEach((b) => b.addEventListener('click', () => openAuth(b.dataset.tab, reason)));
  // Show only the questions that match "I'm looking for"; hidden ones are disabled so they are not submitted.
  const lfSel = $('select[name=looking_for]', sheet);
  const syncLf = () => $$('.lf', sheet).forEach((s) => { const on = s.dataset.for.split(' ').includes(lfSel.value); s.classList.toggle('hidden', !on); $$('input, select', s).forEach((i) => { i.disabled = !on; }); });
  if (lfSel) { lfSel.addEventListener('change', syncLf); syncLf(); }
  $('#authForm', sheet).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target)); const btn = $('button[type=submit]', e.target); btn.disabled = true;
    try {
      let res;
      if (tab === 'signup') res = await api('POST', '/c/api/signup', { ...f, consent: !!f.consent }); else res = await api('POST', '/c/api/login', f);
      if (res.staff) { toast('Welcome back! Opening your dashboard…'); location.href = res.redirect; return; }
      await loadMe(); closeModal();
      toast(tab === 'signup' ? `Welcome, ${S.me.customer.first_name}! Your advisor will call you shortly. 🎉` : `Welcome back, ${S.me.customer.first_name}!`);
      const next = S.pending; S.pending = null;
      if (next?.brochure) downloadBrochure(next.brochure);
      else if (next?.draft) {
        try { await api('POST', '/c/api/requests', next.draft); toast(`Welcome back, ${S.me.customer.first_name}! Your request has been sent ✅`); } catch (err2) { toast(err2.message, true); }
        await loadMe();
      } else if (next) need(next.kind, next.project, next.note); else location.hash = '#/account';
    } catch (err) {
      formError(e.target, err.message);
      if (err.status === 409) setTimeout(() => openAuth('signin', 'This number already has an account – please sign in.'), 1400);
    } finally { btn.disabled = false; }
  });
}
async function loadMe() {
  try { S.me = await api('GET', '/c/api/me'); S.staff = S.me.staff || null; if (!S.me.customer) S.me = null; } catch { S.me = null; S.staff = null; }
  $('#signinBtn').textContent = S.me || S.staff ? 'Sign out' : 'Sign in';
  $('#accountBtn').textContent = S.staff ? `Open dashboard` : S.me ? 'My account' : 'Create free account';
}

// ---------------- requests ----------------
// Interior consultation form: plain-language questions, no technical specs.
const ROOMS_PICK = [['Full home', '🏠'], ['Living & dining', '🛋️'], ['Kitchen', '🍳'], ['Bedrooms', '🛏️'], ['Wardrobes', '🚪'], ['Bathrooms', '🛁'], ['Pooja space', '🪔'], ['Kids’ room', '🧸'], ['Balcony', '🌿']];
const pick = (name, items, type = 'radio', sel = '') => `<div class="pick" role="group">${items.map(([v, ico]) => `<label><input type="${type}" name="${name}" value="${esc(v)}"${v === sel ? ' checked' : ''}><span>${ico ? `${ico} ` : ''}${esc(v)}</span></label>`).join('')}</div>`;
function interiorFields(projectId) {
  const pj = S.projects.map((p) => `<option value="${p.id}"${Number(projectId) === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  return `<div class="q"><b>1. Where is the home?</b>
      <div class="two">${field('location', 'Area / locality and city', '<input name="location" required maxlength="120" placeholder="e.g. HSR Layout, Bangalore" autocomplete="address-level2">')}
      ${field('project_id', 'Is it a Krish home?', `<select name="project_id"><option value="">No – another apartment / house</option>${pj}</select>`)}</div></div>
    <div class="q"><b>2. About the home</b>
      <div class="two">${field('home_type', 'Type of home', `<select name="home_type">${opts(['1 BHK', '2 BHK', '3 BHK', '4 BHK', 'Villa / independent house', 'Office / shop'], '', 'Select…')}</select>`)}
      ${field('home_status', 'Right now it is…', `<select name="home_status">${opts(['New – keys received, empty', 'Still under construction', 'We live there – need a makeover'], '', 'Select…')}</select>`)}</div></div>
    <div class="q"><b>3. Which spaces should we design?</b>${pick('rooms', ROOMS_PICK, 'checkbox')}</div>
    <div class="q"><b>4. What feel do you like?</b>${pick('style', [['Simple & modern', '✨'], ['Warm Indian', '🪔'], ['Premium luxury', '💎'], ['Not sure – help me', '🤔']], 'radio', 'Not sure – help me')}</div>
    <div class="q"><b>5. Budget &amp; timing</b>
      <div class="two">${field('budget', 'Rough budget', `<select name="budget">${opts(['Under ₹3 L', '₹3 – 6 L', '₹6 – 12 L', '₹12 – 25 L', 'Above ₹25 L', 'Not sure yet'], '', 'Select…')}</select>`)}
      ${field('timeline', 'When do you need it?', `<select name="timeline">${opts(['As soon as possible', 'In 1–3 months', 'In 3–6 months', 'Just exploring'], '', 'Select…')}</select>`)}</div></div>`;
}

function plotFields() {
  return `<div class="q"><b>Where &amp; how big?</b>
      ${field('location', 'Preferred area', '<input name="location" required maxlength="120" placeholder="e.g. Devanahalli, Hoskote, Kanakapura Road">')}
      <div class="two">${field('plot_size', 'Plot size', `<select name="plot_size">${opts(PLOT_SIZES)}</select>`)}${field('budget', 'Budget', `<select name="budget">${opts(PLOT_BUDGETS)}</select>`)}</div></div>
    <div class="q"><b>What is it for?</b>${pick('purpose', [['Build my own home', '🏡'], ['Investment', '📈'], ['Farm / weekend land', '🌾']], 'radio', 'Build my own home')}</div>`;
}

function need(kind, projectId, note = '') {
  if (S.staff && !S.me) { toast('You are signed in as a team member – record customer requests in your dashboard.'); return; }
  // Guests fill in the service form itself; a short "Your details" block creates their account on submit.
  const guest = !S.me;
  const [title, sub] = KIND[kind];
  const today = new Date(Date.now() + 86400e3).toISOString().slice(0, 10);
  const pj = S.projects.map((p) => `<option value="${p.id}"${Number(projectId) === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  // For listing enquiries the second argument is the listing id, not a project.
  const listing = kind === 'listing' ? S.listings?.find((x) => x.id === Number(projectId)) : null;
  if (kind === 'listing' && !listing) { toast('This property is no longer available.', true); return; }
  const sheet = openModal(`<h2 id="modalTitle">${esc(title)}</h2><p class="muted small">${esc(sub)}</p><form class="form" id="reqForm" novalidate>
    ${listing ? `<div class="pl-req">${listing.photos[0] ? `<img src="${esc(listing.photos[0].thumb_url)}" alt="">` : ''}<div><b>${esc(listing.title)}</b><br><span class="small muted">${esc(listing.ref)} · ${esc(listing.price_label)} · ${esc(listing.locality)}</span></div></div>
      ${field('visit_pref', 'What would you like?', `<select name="visit_pref">${opts(['Call me with details', 'Visit this week', 'Visit on the weekend', 'Send more photos on WhatsApp'], 'Call me with details', 'Select…')}</select>`)}` : ''}
    ${kind !== 'interior' && kind !== 'listing' && (['property', 'site_visit', 'aftercare'].includes(kind) || projectId) ? field('project_id', 'Project', `<select name="project_id"><option value="">Any project</option>${pj}</select>`) : ''}
    ${['property', 'site_visit', 'home_loan'].includes(kind) ? field('configuration', 'Home type', `<select name="configuration">${opts(HOME_TYPES)}</select>`) : ''}
    ${kind === 'site_visit' ? `<div class="two">${field('visit_date', 'Preferred date', `<input type="date" name="visit_date" min="${today}" value="${today}" required>`)}${field('visit_slot', 'Time', '<select name="visit_slot"><option>Morning</option><option>Afternoon</option><option>Evening</option></select>')}</div>` : ''}
    ${kind === 'interior' ? interiorFields(projectId) : ''}
    ${kind === 'plot' ? plotFields() : ''}
    ${kind === 'home_loan' ? field('budget', 'Loan needed', `<select name="budget">${opts(['Up to ₹50 L', '₹50 L – 1 Cr', '₹1 – 2 Cr', 'Above ₹2 Cr'])}</select>`) : ''}
    ${field('message', kind === 'interior' ? 'Anything else? (optional)' : 'Anything we should know? (optional)', `<textarea name="message" maxlength="600" placeholder="${kind === 'interior' ? 'Colours you love, things to keep, family needs…' : kind === 'plot' ? 'Corner plot, road width, approvals you need, questions…' : 'Preferred floor, facing, move-in date, questions…'}">${esc(note)}</textarea>`)}
    ${guest ? `<div class="q"><b>${kind === 'interior' ? '6. ' : ''}Your details</b>
      <div class="two">${field('name', 'Full name', '<input name="name" autocomplete="name" required maxlength="120">')}${field('phone', 'Mobile number', '<input name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="10-digit or +country code">')}</div>
      <div class="two">${field('email', 'Email (optional)', '<input name="email" type="email" autocomplete="email">')}${field('password', 'Create a password', '<input name="password" type="password" autocomplete="new-password" minlength="8" required placeholder="At least 8 characters">')}</div>
      <label class="check"><input type="checkbox" name="consent" required> I agree to be contacted by Krish Real Estate by phone, WhatsApp or email about my enquiry.</label>
      <p class="small muted">This creates your free account so you can track the request. Already registered? <a href="#" id="reqSignin">Sign in</a></p></div>` : ''}
    <button class="btn gold big" type="submit">${kind === 'interior' ? 'Request my free design call' : 'Send to my advisor'}</button></form>`);
  if (guest) $('#reqSignin', sheet).addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); S.pending = { kind, project: projectId, note }; openAuth('signin', 'Sign in and we’ll take you back to your request.'); });
  if (kind === 'plot') sheet.classList.add('roomy');
  if (kind === 'interior') {
    sheet.classList.add('roomy');
    const pSel = $('select[name=project_id]', sheet); const loc = $('input[name=location]', sheet);
    const fill = () => { const p = S.projects.find((x) => x.id === Number(pSel.value)); if (p && (!loc.value || loc.dataset.auto)) { loc.value = p.location ? `${p.name}, ${p.location}` : p.name; loc.dataset.auto = '1'; } };
    pSel.addEventListener('change', fill); loc.addEventListener('input', () => { delete loc.dataset.auto; }); fill();
    $$('input[name=rooms]', sheet).forEach((c) => c.addEventListener('change', () => {
      const all = $('input[name=rooms][value="Full home"]', sheet);
      if (c === all && c.checked) $$('input[name=rooms]', sheet).forEach((o) => { if (o !== all) o.checked = false; });
      else if (c !== all && c.checked) all.checked = false;
    }));
  }
  $('#reqForm', sheet).addEventListener('submit', async (e) => {
    e.preventDefault(); const fd = new FormData(e.target); const f = Object.fromEntries(fd); const btn = $('button[type=submit]', e.target); btn.disabled = true;
    if (kind === 'interior') {
      f.rooms = fd.getAll('rooms');
      if (!String(f.location || '').trim()) { formError(e.target, 'Please tell us where the property is.'); btn.disabled = false; $('input[name=location]', e.target).focus(); return; }
      if (!f.rooms.length) { formError(e.target, 'Pick at least one room (or “Full home”).'); btn.disabled = false; return; }
    }
    if (kind === 'plot' && !String(f.location || '').trim()) { formError(e.target, 'Tell us which area you would like the plot in.'); btn.disabled = false; $('input[name=location]', e.target).focus(); return; }
    const { name, phone, email, password, consent, ...rest } = f;
    const payload = listing ? { ...rest, kind, listing_id: listing.id } : { ...rest, kind, project_id: f.project_id || projectId || undefined };
    try {
      if (guest) {
        try {
          const lookingFor = listing ? (listing.deal !== 'sale' ? '' : ['land', 'farm'].includes(listing.category) ? 'plot' : listing.category === 'villa' ? 'villa' : listing.category === 'flat' ? 'flat' : 'exploring')
            : { interior: 'interior', plot: 'plot', property: 'flat', site_visit: 'flat', home_loan: 'loan', management: 'rent' }[kind] || '';
          await api('POST', '/c/api/signup', { name, phone, email, password, consent: !!consent, looking_for: lookingFor });
        } catch (err) {
          if (err.status === 409) { S.pending = { draft: payload }; formError(e.target, err.message); setTimeout(() => openAuth('signin', 'This number already has an account – sign in and we’ll send your request straight away.'), 1400); return; }
          throw err;
        }
      }
      await api('POST', '/c/api/requests', payload);
      if (guest) await loadMe();
      closeModal(); toast(guest ? `Welcome, ${S.me?.customer.first_name || ''}! Request sent ✅ Your advisor will call you soon.` : 'Request sent ✅ Your advisor will contact you soon.');
      await loadMe(); if (!$('#account').classList.contains('hidden')) renderAccount();
    } catch (err) { if (err.status === 401 && !guest) { S.me = null; need(kind, projectId, note); } else formError(e.target, err.message); } finally { btn.disabled = false; }
  });
}

// ---------------- account ----------------
const STEPS = ['Request received', 'Advisor assigned', 'Exploring homes', 'Site visit', 'Finalising', 'Home booked'];
function renderAccount() {
  const v = $('#account');
  if (!S.me) { v.innerHTML = ''; return; }
  const { customer: c, journey: j, advisor: a, requests, payments } = S.me;
  const saved = S.projects.filter((p) => S.saved.has(p.id));
  const waPhone = a?.phone ? (a.phone.startsWith('+') ? a.phone.slice(1) : `91${a.phone}`) : '';
  v.innerHTML = `<div class="wrap">
    <div class="acc-hero reveal"><div><p class="eyebrow">My home journey</p><h1>Hello, <span class="gold-text">${esc(c.first_name)}</span></h1></div>
      <div class="hero-actions"><a class="btn soft" href="#/">← Browse homes</a><button class="btn dark" type="button" data-need="site_visit">Book a site visit</button></div></div>
    <div class="acc-grid"><div>
      <div class="panel reveal"><h3>🧭 Where you are</h3>
        ${j ? `<p class="muted small">${esc(j.label)}${j.project ? ` · ${esc(j.project)}` : ''}${j.configuration ? ` · ${esc(j.configuration)}` : ''}</p>
        <div class="track-steps">${STEPS.map((s, i) => `<div class="${i <= j.step ? 'done' : ''}">${s}</div>`).join('')}</div>` : '<p class="muted">Your request is being set up – your advisor will be in touch shortly.</p>'}</div>
      <div class="panel reveal"><h3>✨ How can we help?</h3><div class="quick">
        <button type="button" data-need="site_visit"><span>🚗</span><b>Site visit</b><small class="muted">Pick a date</small></button>
        <button type="button" data-need="interior"><span>🛋️</span><b>Interiors</b><small class="muted">Design consultation</small></button>
        <button type="button" data-need="home_loan"><span>🏦</span><b>Home loan</b><small class="muted">Eligibility & offers</small></button>
        <button type="button" data-need="legal"><span>📜</span><b>Legal help</b><small class="muted">Agreement & registration</small></button>
        <button type="button" data-need="management"><span>🔑</span><b>Rent / manage</b><small class="muted">Property management</small></button>
        <button type="button" data-need="aftercare"><span>🛠️</span><b>Owner care</b><small class="muted">Repairs & renovation</small></button>
        <button type="button" data-need="plot"><span>🌳</span><b>Land / plot</b><small class="muted">Find a plot</small></button>
        <button type="button" data-need="callback"><span>📞</span><b>Call me back</b><small class="muted">Any question</small></button></div></div>
      <div class="panel reveal"><h3>❤️ Saved homes</h3>${saved.length ? `<div class="saved">${saved.map((p) => { const [c1, c2] = projColors(p); return `<button type="button" data-open="${p.id}" data-c1="${c1}" data-c2="${c2}"><b>${esc(p.name)}</b><small>${p.available} available · ${esc(p.location)}</small></button>`; }).join('')}</div>` : '<p class="muted">Tap 🤍 on any home to save it here.</p>'}</div>
    </div><div>
      <div class="panel reveal"><h3>🤝 Your advisor</h3>${a ? `<div class="advisor"><span class="avatar">${esc(a.name[0])}</span><div><b>${esc(a.name)}</b><div class="muted small">Krish Real Estate advisor</div></div></div>
        <div class="hero-actions mt">${a.phone ? `<a class="btn dark" href="tel:${esc(a.phone)}">📞 Call</a><a class="btn soft" href="https://wa.me/${esc(waPhone)}" target="_blank" rel="noopener">💬 WhatsApp</a>` : ''}</div>` : '<p class="muted">An advisor is being assigned to you.</p>'}</div>
      <div class="panel reveal"><h3>📋 My requests</h3><div class="list">${requests.length ? requests.map((r) => `<div class="row"><div><b>${esc(r.label)}</b><div class="small muted">${esc(r.details || '')}</div></div><span class="small muted">${new Date(r.created_at.replace(' ', 'T') + 'Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span></div>`).join('') : '<p class="muted">Your enquiries will appear here.</p>'}</div></div>
      <div class="panel reveal"><h3>💳 Payments</h3><div class="list">${payments.length ? payments.map((p) => `<div class="row"><div><b>${inr(p.amount)}</b> · ${esc(p.purpose)}<div class="small muted">${p.project ? `${esc(p.project)} ${esc(p.tower)}-${esc(p.unit_no)}` : ''}</div></div>${p.link ? `<a class="btn gold" href="${esc(p.link)}" target="_blank" rel="noopener">Pay now</a>` : `<span class="status ${p.status}">${p.status === 'paid' ? 'Paid ✓' : esc(p.status)}</span>`}</div>`).join('') : '<p class="muted">Payment links from your advisor appear here – pay securely with UPI, card or net banking.</p>'}</div></div>
      <div class="panel reveal"><h3>⚙️ Account</h3><p class="small muted">${esc(c.phone)}${c.email ? ` · ${esc(c.email)}` : ''}</p><div class="hero-actions"><button class="btn soft" type="button" id="pwBtn">Change password</button><button class="btn ghost" type="button" id="logoutBtn">Sign out</button></div></div>
    </div></div></div>`;
  $$('.saved button', v).forEach((b) => { b.style.setProperty('--c1', b.dataset.c1); b.style.setProperty('--c2', b.dataset.c2); });
  $('#logoutBtn').addEventListener('click', logout);
  $('#pwBtn').addEventListener('click', () => {
    const sheet = openModal(`<h2 id="modalTitle">Change password</h2><form class="form" id="pwForm">${field('current_password', 'Current password', '<input type="password" name="current_password" autocomplete="current-password" required>')}${field('new_password', 'New password', '<input type="password" name="new_password" autocomplete="new-password" minlength="8" required>')}<button class="btn gold" type="submit">Update</button></form>`);
    $('#pwForm', sheet).addEventListener('submit', async (e) => { e.preventDefault(); try { await api('POST', '/c/api/password', Object.fromEntries(new FormData(e.target))); closeModal(); toast('Password updated ✅'); } catch (err) { formError(e.target, err.message); } });
  });
  observe(v);
}
async function logout() {
  if (S.staff) await api('POST', '/api/logout', {}).catch(() => {});
  if (S.me) await api('POST', '/c/api/logout', {}).catch(() => {});
  S.me = null; S.staff = null; await loadMe(); location.hash = '#/'; toast('Signed out. See you soon!');
}

// ---------------- brochure downloads (account required) ----------------
function downloadBrochure(id) {
  const p = S.projects.find((x) => x.id === Number(id));
  if (!p?.brochure) { toast('This brochure is not available right now.', true); return; }
  if (!S.me && !S.staff) {
    S.pending = { brochure: p.id };
    closeModal();
    openAuth('signup', `Create your free account (or sign in) to download the ${p.name} brochure. It takes less than a minute.`);
    return;
  }
  const a = document.createElement('a');
  a.href = p.brochure.download_url; a.download = '';
  document.body.appendChild(a); a.click(); a.remove();
  toast('Your brochure download has started 📄');
}

// ---------------- routing & events ----------------
function route() {
  const bro = /^#\/brochure\/(\d+)$/.exec(location.hash);
  if (bro) { history.replaceState(null, '', '#/'); downloadBrochure(bro[1]); }
  const lst = /^#\/listing\/(\d+)$/.exec(location.hash);
  if (lst) openListing(lst[1]);
  const acc = location.hash === '#/account';
  if (acc && !S.me) { location.hash = '#/'; openAuth('signin', 'Sign in to see your home journey.'); return; }
  $('#landing').classList.toggle('hidden', acc);
  $('#account').classList.toggle('hidden', !acc);
  if (acc) { renderAccount(); scrollTo({ top: 0 }); }
  dispatchEvent(new Event('scroll'));
}
addEventListener('hashchange', route);
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-scroll],[data-need],[data-need-guest],[data-auth],[data-open],[data-save],[data-cfg],[data-brochure],[data-ldeal],[data-lcat],[data-listing]');
  if (!t) return;
  if (t.dataset.save) { e.preventDefault(); e.stopPropagation(); toggleSave(t.dataset.save); return; }
  if (t.dataset.brochure) { e.preventDefault(); e.stopPropagation(); downloadBrochure(t.dataset.brochure); return; }
  if (t.dataset.ldeal !== undefined) { S.lf.deal = t.dataset.ldeal; renderListings(); return; }
  if (t.dataset.lcat !== undefined) { S.lf.cat = t.dataset.lcat; renderListings(); return; }
  if (t.dataset.listing) { openListing(t.dataset.listing); return; }
  e.preventDefault();
  if (t.dataset.scroll !== undefined) {
    const id = t.getAttribute('href');
    $('#links').classList.remove('open'); $('#burger').setAttribute('aria-expanded', 'false');
    if (location.hash === '#/account') { location.hash = '#/'; setTimeout(() => $(id)?.scrollIntoView({ behavior: 'smooth' }), 60); } else $(id)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
  } else if (t.dataset.needGuest) { closeModal(); toast('Please create an account or call our office – we will help you reset your password.'); }
  else if (t.dataset.need) { const note = t.dataset.note || ''; closeModal(); need(t.dataset.need, t.dataset.project, note); }
  else if (t.dataset.auth) openAuth(t.dataset.auth);
  else if (t.dataset.open) openProject(t.dataset.open);
  else if (t.dataset.cfg !== undefined) { S.cfg = t.dataset.cfg; renderFilter(); renderProjects(); }
});
$$('.svc').forEach((s) => s.addEventListener('keydown', (e) => { if (e.key === 'Enter') need(s.dataset.need); }));
$('#signinBtn').addEventListener('click', () => (S.me || S.staff ? logout() : openAuth('signin')));
$('#accountBtn').addEventListener('click', () => { if (S.staff) location.href = '/staff/#/dashboard'; else if (S.me) location.hash = '#/account'; else openAuth('signup'); });
$('#burger').addEventListener('click', () => { const open = $('#links').classList.toggle('open'); $('#burger').setAttribute('aria-expanded', String(open)); });

// ---------------- interior gallery ----------------
function renderGallery() {
  const grid = $('#galleryGrid'); const rooms = window.KrishRooms || [];
  setSvg(grid, rooms.map((rm, i) => `<button type="button" class="gal-card reveal" data-room="${i}" aria-label="${esc(rm.name)} – view design">${rm.markup}
    <span class="cap"><span><b>${esc(rm.name)}</b><small>${esc(rm.room)}</small></span><span class="tier-chip">${esc(rm.tier)}</span></span></button>`).join(''));
  $$('.gal-card', grid).forEach((c) => { c.addEventListener('click', () => openRoom(Number(c.dataset.room))); tilt(c); });
  observe(grid);
}
function openRoom(i) {
  const rm = window.KrishRooms[i];
  const sheet = openModal(`<div class="room-lg"></div><div class="pd-body"><div><span class="chip live">${esc(rm.tier)} package</span><h2 id="modalTitle">${esc(rm.name)}</h2><p class="muted">${esc(rm.blurb)}</p></div>
    <div><h3>Palette</h3><div class="swatches">${rm.palette.map(([n, c]) => `<span><i data-c="${c}"></i>${esc(n)}</span>`).join('')}</div></div>
    <div><h3>What’s included</h3><ul class="ticks dark">${rm.materials.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>
    <p class="small muted">Design concept for inspiration – your designer adapts layout, materials and budget to your home.</p>
    <div class="pd-actions"><button class="btn gold" type="button" data-need="interior" data-note="I like the “${esc(rm.name)}” concept for my ${esc(rm.room.toLowerCase())}.">Get this look</button>
      <button class="btn soft" type="button" data-room-step="${(i + 1) % window.KrishRooms.length}">Next design →</button></div></div>`, { wide: true });
  setSvg($('.room-lg', sheet), rm.markup);
  $$('.swatches i', sheet).forEach((s) => { s.style.background = s.dataset.c; });
  $('[data-room-step]', sheet).addEventListener('click', (e) => openRoom(Number(e.currentTarget.dataset.roomStep)));
}

// ---------------- EMI calculator ----------------
function initEmi() {
  const f = $('#emiCalc'); if (!f) return;
  const calc = () => {
    const price = Number(f.price.value); const downPct = Number(f.down.value); const rate = Number(f.rate.value); const years = Number(f.years.value);
    const down = Math.round((price * downPct) / 100); const loan = price - down; const m = rate / 1200; const n = years * 12;
    const emi = Math.round((loan * m * (1 + m) ** n) / ((1 + m) ** n - 1));
    $('#emiPriceOut').textContent = inrShort(price); $('#emiDownOut').textContent = `${downPct}% · ${inrShort(down)}`;
    $('#emiRateOut').textContent = `${rate.toFixed(2)}%`; $('#emiYearsOut').textContent = `${years} years`;
    $('#emiValue').textContent = `${inr(emi)}/mo`; $('#emiLoan').textContent = inrShort(loan); $('#emiDown').textContent = inrShort(down);
    $('#emiInterest').textContent = inrShort(emi * n - loan);
    $('#emiIncome').textContent = `Rough guide: lenders usually like your EMIs to stay under about half of your take-home pay – around ${inrShort(emi * 2)} a month or more for this loan.`;
    $$('input[type=range]', f).forEach((el) => { el.setAttribute('aria-valuetext', el.previousElementSibling?.textContent || el.value); });
  };
  f.addEventListener('input', calc); f.addEventListener('submit', (e) => e.preventDefault()); calc();
}

// ---------------- stories ----------------
const STORY_KIND = { happy: '😊 Happy home', finance: '💰 Made it affordable', care: '🛠️ Years of care' };
S.stories = []; S.storyKind = '';
function renderStories() {
  const list = S.stories.filter((s) => !S.storyKind || s.kind === S.storyKind);
  const yearNow = new Date().getFullYear();
  setSvg($('#storyTrack'), list.map((s, i) => {
    const since = s.purchase_year ? (s.kind === 'care' ? `Owner for ${yearNow - s.purchase_year} years` : `Home since ${s.purchase_year}`) : '';
    return `<article class="story ${esc(s.kind)}" style="--i:${Math.min(i, 6)}"><span class="kind">${STORY_KIND[s.kind] || ''}</span>
      <div class="stars" aria-label="${s.rating} out of 5 stars">${'★'.repeat(s.rating)}${'☆'.repeat(5 - s.rating)}</div>
      ${s.title ? `<h3>${esc(s.title)}</h3>` : ''}<blockquote>“${esc(s.quote)}”</blockquote>
      <div class="who"><span class="av">${esc(s.name.replace(/^(the|col\.?|dr\.?|mr\.?|mrs\.?|ms\.?)\s+/i, '')[0] || '★')}</span><div><b>${esc(s.name)}${s.verified ? '<span class="verified-tag">✔ Verified homeowner</span>' : '<span class="illus-tag">Illustrative story</span>'}</b>
        <small>${[s.place, s.project, since].filter(Boolean).map(esc).join(' · ')}</small></div></div></article>`;
  }).join('') || '<p class="empty">Stories coming soon.</p>');
  $('#storyTrack').scrollTo({ left: 0 });
  const illus = list.some((s) => !s.verified);
  $('#storyNote').textContent = illus ? 'Stories marked “Illustrative” show the kind of help we offer; names and details are representative.' : '';
}
async function loadStories() {
  try { S.stories = await api('GET', '/c/api/testimonials'); } catch { S.stories = []; }
  if (!S.stories.length) { $('#stories').classList.add('hidden'); $$('a[href="#stories"]').forEach((a) => a.classList.add('hidden')); return; }
  renderStories();
}
function initStories() {
  const track = $('#storyTrack');
  const step = (dir) => { const card = $('.story', track); const w = card ? card.getBoundingClientRect().width + 20 : 400;
    const atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 8;
    track.scrollBy({ left: dir > 0 && atEnd ? -track.scrollWidth : dir * w, behavior: reduce ? 'auto' : 'smooth' }); };
  $('#stPrev').addEventListener('click', () => step(-1)); $('#stNext').addEventListener('click', () => step(1));
  $('#storyFilter').addEventListener('click', (e) => { const b = e.target.closest('[data-kind]'); if (!b) return;
    S.storyKind = b.dataset.kind; $$('#storyFilter button').forEach((x) => x.classList.toggle('on', x === b)); renderStories(); });
  let paused = false; let visible = false;
  ['pointerenter', 'focusin', 'touchstart'].forEach((ev) => track.addEventListener(ev, () => { paused = true; }, { passive: true }));
  ['pointerleave', 'focusout'].forEach((ev) => track.addEventListener(ev, () => { paused = false; }));
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(track);
  if (!reduce) setInterval(() => { if (visible && !paused && !document.hidden && $('#modal').classList.contains('hidden')) step(1); }, 5500);
}

// ---------------- boot ----------------
setSvg($('#heroSkyline'), skyline('#f6efe0', '#e8dcc2', { w: 520, h: 420, towers: 5, seed: 3, dark: true }));
renderGallery(); initEmi(); initStories();
observe();
// An old staff-app service worker (from before the staff portal moved to /staff/) must not control the public site.
if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistrations().then((rs) => rs.filter((r) => new URL(r.scope).pathname === '/').forEach((r) => r.unregister())).catch(() => {});
Promise.all([loadProjects(), loadListings(), loadMe(), loadStories()]).then(route);
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('.pl-card')) openListing(e.target.dataset.listing); });
