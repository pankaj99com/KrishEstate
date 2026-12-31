'use strict';

// ================= Utilities =================
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $('#app');
const modal = $('#modal');

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = { me: null, meta: null, users: null, projects: [], projectMeta: null };

async function api(method, url, body) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  // The server only accepts JSON for state-changing calls (CSRF guard), so DELETE etc. always send a JSON body.
  if (body === undefined && method !== 'GET') body = {};
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch(url, opts);
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (res.status === 401 && !url.startsWith('/api/login') && !url.startsWith('/api/me/password')) {
    state.me = null;
    if (!location.hash.startsWith('#/login')) location.hash = '#/login';
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status; err.data = data;
    throw err;
  }
  return data;
}

function toast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = isErr ? 'err' : '';
  // restart the entrance animation
  void t.offsetWidth;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), isErr ? 5000 : 2800);
}

// DB timestamps are UTC "YYYY-MM-DD HH:MM:SS"
const parseDb = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z') : null);
const fmtDateTime = (s) => (s ? parseDb(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
const fmtDate = (s) => (s ? parseDb(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const fmtMonth = (ym) => (ym ? new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) : '—');
function timeAgo(s) {
  if (!s) return 'never';
  const diff = (Date.now() - parseDb(s).getTime()) / 1000;
  const fut = diff < 0;
  const a = Math.abs(diff);
  if (a < 60) return 'just now';
  let out;
  if (a < 3600) out = `${Math.round(a / 60)} min`;
  else if (a < 86400) out = `${Math.round(a / 3600)} hr`;
  else out = `${Math.round(a / 86400)} day${Math.round(a / 86400) === 1 ? '' : 's'}`;
  return fut ? `in ${out}` : `${out} ago`;
}
function inr(n) {
  if (n === null || n === undefined || n === '') return '—';
  return '₹' + Number(n).toLocaleString('en-IN');
}
function inrShort(n) {
  if (n === null || n === undefined || n === '') return '—';
  n = Number(n);
  if (n >= 1e7) return `₹${+(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `₹${+(n / 1e5).toFixed(2)} L`;
  return '₹' + n.toLocaleString('en-IN');
}
const pct = (x) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`);
const stageLabel = (k) => state.meta.stages.find((s) => s.key === k)?.label || k || '';
const stageIdx = (k) => state.meta.stages.findIndex((s) => s.key === k);
const ACTIVITY_LABELS = {
  call: '📞 Call', whatsapp: '💬 WhatsApp/SMS', meeting: '🤝 Meeting', site_visit: '🏗️ Site visit', email: '✉️ Email', note: '📝 Note',
  created: '🆕 Registered', stage_change: '➡️ Stage moved', follow_up: '⏰ Follow-up set', updated: '✏️ Details edited',
  won: '🎉 Booked', lost: '❌ Lost', reassigned: '🔁 Reassigned', reopened: '↩️ Reopened', unit_hold: '🏢 Flat on hold', unit_release: '🔓 Hold released',
  quote: '🏷️ Price negotiated',
  enquiry: '🔁 Enquired again', payment: '💳 Payment', missed_call: '📵 Missed call',
};
const activityLabel = (t) => ACTIVITY_LABELS[t] || t;
const toLocalInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const initials = (name) => String(name || '?').split(/[\s-]+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

function statusChip(lead) {
  if (lead.status === 'won') return '<span class="chip won">🎉 Booked</span>';
  if (lead.status === 'lost') return '<span class="chip lost">Lost</span>';
  return `<span class="chip open">${esc(stageLabel(lead.stage))}</span>`;
}
function followChip(lead) {
  if (lead.status !== 'open') return '';
  if (!lead.next_follow_up) return '<span class="chip warn">No follow-up</span>';
  const t = parseDb(lead.next_follow_up);
  if (t < new Date()) return `<span class="chip danger pulse">Overdue ${esc(timeAgo(lead.next_follow_up).replace(' ago', ''))}</span>`;
  if (t.toDateString() === new Date().toDateString()) return `<span class="chip ok pulse">Today ${t.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</span>`;
  return `<span class="chip grey">Follow-up ${esc(fmtDate(lead.next_follow_up))}</span>`;
}
function formData(form) {
  const o = {};
  for (const [k, v] of new FormData(form).entries()) o[k] = typeof v === 'string' ? v.trim() : v;
  return o;
}
function setBusy(btn, busy) { if (btn) btn.disabled = busy; }

// ================= Project logos =================
const LOGO_PALETTE = [
  ['#14b8a6', '#065f46'], ['#3b82f6', '#1e3a8a'], ['#06b6d4', '#155e75'], ['#8b5cf6', '#4c1d95'],
  ['#f43f5e', '#881337'], ['#f59e0b', '#b45309'], ['#22c55e', '#14532d'], ['#ec4899', '#831843'],
  ['#64748b', '#0f172a'], ['#f97316', '#7c2d12'], ['#6366f1', '#312e81'], ['#eab308', '#713f12'],
];
const MOTIF_LABELS = { towers: 'Towers', leaf: 'Leaf', waves: 'Lake', peaks: 'Peaks', sun: 'Sunrise', diamond: 'Gem', arch: 'Arch', palm: 'Palm' };
const SHADE = 'fill="#000" fill-opacity=".22"';
const MOTIFS = {
  towers: `<rect x="13" y="27" width="11" height="25" rx="2"/><rect x="26.5" y="13" width="11" height="39" rx="2"/><rect x="40" y="21" width="11" height="31" rx="2"/>
    <g ${SHADE}><rect x="16" y="31" width="5" height="3"/><rect x="16" y="38" width="5" height="3"/><rect x="29.5" y="18" width="5" height="3"/><rect x="29.5" y="25" width="5" height="3"/><rect x="29.5" y="32" width="5" height="3"/><rect x="43" y="26" width="5" height="3"/><rect x="43" y="33" width="5" height="3"/></g>`,
  leaf: `<path d="M32 10c13 7 19 18 16 30-2 9-9 13-16 13s-14-4-16-13c-3-12 3-23 16-30z"/><path d="M32 17v36M32 30l-7-6M32 38l8-7" stroke="#000" stroke-opacity=".22" stroke-width="2.5" stroke-linecap="round" fill="none"/>`,
  waves: `<circle cx="42" cy="20" r="7"/><path d="M8 36c5-4 9-4 14 0s9 4 14 0 9-4 14 0 6 3 6 3v5s-1-1-6-4-9 4-14 0-9-4-14 0-9 4-14 0z"/><path d="M8 47c5-4 9-4 14 0s9 4 14 0 9-4 14 0 6 3 6 3v5s-1-1-6-4-9 4-14 0-9-4-14 0-9 4-14 0z" opacity=".65"/>`,
  peaks: `<path d="M6 52 25 18l10 17 7-10 16 27z"/><path d="M25 18l5 9-5-2-5 2z" ${SHADE}/><path d="M42 25l4 7-4-1.5-4 1.5z" ${SHADE}/>`,
  sun: `<path d="M18 44a14 14 0 0 1 28 0z"/><path d="M32 16v7M16.5 23l5 5M47.5 23l-5 5M9 38h6M49 38h6" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/><rect x="8" y="47" width="48" height="4" rx="2"/>`,
  diamond: `<path d="M20 15h24l11 13-23 25L9 28z"/><path d="M9 28h46M24 15l-4 13 12 25 12-25-4-13" stroke="#000" stroke-opacity=".22" stroke-width="2" fill="none" stroke-linejoin="round"/>`,
  arch: `<path d="M13 53V31a19 19 0 0 1 38 0v22h-9V32a10 10 0 0 0-20 0v21z"/><rect x="29" y="9" width="6" height="7" rx="1.5"/><rect x="10" y="51" width="44" height="4" rx="2"/>`,
  palm: `<path d="M30.5 53c1.5-10 2.5-19 .5-27h3.5c2 8 1.5 17 0 27z"/><path d="M33 25c-6-9-17-9-23-2 8-2 15 0 23 4zM33 25c6-9 17-9 23-2-8-2-15 0-23 4zM33 25c-2-9 2-15 9-17-5 4-7 11-7 17zM33 25c2-9-2-15-9-17 5 4 7 11 7 17z"/><rect x="18" y="51" width="28" height="4" rx="2"/>`,
};
let logoSeq = 0;
function logoSvg(color, motif, label = '') {
  const [c1, c2] = LOGO_PALETTE[color % LOGO_PALETTE.length];
  const id = `lg${++logoSeq}`;
  const ring = (color * 37) % 360;
  return `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(label)}">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>
    <rect width="64" height="64" fill="url(#${id})"/>
    <circle cx="${32 + 26 * Math.cos((ring * Math.PI) / 180)}" cy="${32 + 26 * Math.sin((ring * Math.PI) / 180)}" r="20" fill="#fff" fill-opacity=".1"/>
    ${motif === null ? '' : `<g fill="#fff">${MOTIFS[motif] || MOTIFS.towers}</g>`}</svg>`;
}
const projectByName = (name) => state.projects.find((p) => p.name === name);
function projectLogo(p, size = 44) {
  if (!p) return '';
  return `<span class="p-logo s${size}" title="${esc(p.name)}">${logoSvg(p.logo_color, p.logo_motif, p.name)}</span>`;
}
const projectGradient = (p) => { const [a, b] = LOGO_PALETTE[(p?.logo_color || 0) % LOGO_PALETTE.length]; return `linear-gradient(135deg, ${a}, ${b})`; };
async function loadProjects() {
  const r = await api('GET', '/api/projects');
  state.projects = r.projects;
  state.projectMeta = r;
  return r.projects;
}

// ================= Motion helpers =================
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function animateIn(root) {
  const groups = new Map();
  for (const el of $$('.kpi, .card, .lead-item, .project-card, .user-card, .insights li', root)) {
    const parent = el.parentElement;
    const i = groups.get(parent) || 0;
    groups.set(parent, i + 1);
    el.classList.add('rise');
    el.style.setProperty('--i', Math.min(i, 14));
  }
  $$('.stepper span', root).forEach((el, i) => el.style.setProperty('--i', i));
  $$('.chart .col', root).forEach((el, i) => el.style.setProperty('--i', i));
  $$('.chart .line', root).forEach((el) => el.style.setProperty('--len', Math.ceil(el.getTotalLength())));
  $$('.tint[data-grad]', root).forEach((el) => { el.style.background = el.dataset.grad; });
  // CSP forbids inline style attributes, so animated widths/offsets are applied via the DOM.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    $$('[data-w]', root).forEach((el) => { el.style.width = `${Math.max(0, Math.min(100, +el.dataset.w))}%`; });
    $$('.ring .prog[data-offset]', root).forEach((el) => { el.style.strokeDashoffset = el.dataset.offset; });
  }));
  countUp(root);
  setupScrollers(root);
}
function countUp(root) {
  for (const el of $$('[data-count]', root)) {
    const target = Number(el.dataset.count);
    const fmt = el.dataset.fmt || 'int';
    const render = (v) => (fmt === 'inr' ? inrShort(v) : fmt === 'pct' ? `${Math.round(v)}%` : Math.round(v).toLocaleString('en-IN'));
    if (reduceMotion || !Number.isFinite(target)) { el.textContent = render(target || 0); continue; }
    const start = performance.now();
    const dur = 1100;
    const step = (now) => {
      const t = Math.min((now - start) / dur, 1);
      const eased = 1 - Math.pow(1 - t, 4);
      el.textContent = render(target * eased);
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}
const counter = (value, fmt = 'int') => `<span data-count="${Number(value) || 0}" data-fmt="${fmt}">0</span>`;

// Button ripple
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('button, .btn');
  if (!b || b.disabled || reduceMotion) return;
  const r = b.getBoundingClientRect();
  const s = document.createElement('span');
  const size = Math.max(r.width, r.height);
  s.className = 'ripple';
  s.style.width = s.style.height = `${size}px`;
  s.style.left = `${e.clientX - r.left - size / 2}px`;
  s.style.top = `${e.clientY - r.top - size / 2}px`;
  b.appendChild(s);
  setTimeout(() => s.remove(), 650);
});

// Scroll progress bar + back-to-top button
const progress = document.createElement('div');
progress.id = 'scroll-progress';
const toTop = document.createElement('button');
toTop.id = 'to-top'; toTop.type = 'button'; toTop.setAttribute('aria-label', 'Back to top'); toTop.textContent = '↑';
document.body.append(progress, toTop);
toTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
let scrollTick = false;
window.addEventListener('scroll', () => {
  if (scrollTick) return;
  scrollTick = true;
  requestAnimationFrame(() => {
    const max = document.documentElement.scrollHeight - innerHeight;
    progress.style.transform = `scaleX(${max > 0 ? scrollY / max : 0})`;
    toTop.classList.toggle('show', scrollY > 500);
    scrollTick = false;
  });
}, { passive: true });

// Floating page scrollbar: appears while scrolling / near the right edge, fades when idle, draggable.
const fs = document.createElement('div');
fs.id = 'fscroll';
fs.innerHTML = '<div class="thumb"></div>';
document.body.appendChild(fs);
const fsThumb = fs.firstElementChild;
let fsHide;
function fsUpdate(show) {
  const de = document.documentElement;
  const vh = innerHeight;
  const sh = de.scrollHeight;
  if (sh <= vh + 1) { fs.classList.add('none'); return; }
  fs.classList.remove('none');
  const topGap = 64;
  const track = vh - topGap - 8;
  const h = Math.max(track * (vh / sh), 44);
  const y = topGap + (scrollY / (sh - vh)) * (track - h);
  fsThumb.style.height = `${h}px`;
  fsThumb.style.transform = `translateY(${y}px)`;
  if (show) {
    fs.classList.add('show');
    clearTimeout(fsHide);
    fsHide = setTimeout(() => fs.classList.remove('show'), 1200);
  }
}
window.addEventListener('scroll', () => requestAnimationFrame(() => fsUpdate(true)), { passive: true });
window.addEventListener('resize', () => fsUpdate(false));
new ResizeObserver(() => fsUpdate(false)).observe(document.body);
document.addEventListener('mousemove', (e) => {
  const near = innerWidth - e.clientX < 22;
  if (near !== fs.classList.contains('hover')) fs.classList.toggle('hover', near);
}, { passive: true });
fsThumb.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const startY = e.clientY;
  const startScroll = scrollY;
  const de = document.documentElement;
  const ratio = (de.scrollHeight - innerHeight) / (innerHeight - 72 - fsThumb.offsetHeight);
  fs.classList.add('drag'); document.body.classList.add('fscroll-dragging');
  const move = (ev) => window.scrollTo({ top: startScroll + (ev.clientY - startY) * ratio, behavior: 'instant' });
  const up = () => {
    fs.classList.remove('drag'); document.body.classList.remove('fscroll-dragging');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    window.removeEventListener('blur', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  window.addEventListener('blur', up);
});
fsUpdate(false);

// Theme
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  $('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#0b1220' : '#0d6b58');
  const b = $('#theme-btn');
  if (b) b.textContent = t === 'dark' ? '☀️' : '🌙';
}
applyTheme(localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

// Shows a fade + "scroll for more" hint wherever a box has hidden content to the side.
function setupScrollers(root) {
  for (const el of $$('.table-wrap, .scroll-x', root)) {
    if (!el.parentElement.classList.contains('scroll-shell')) {
      const shell = document.createElement('div');
      shell.className = 'scroll-shell';
      el.replaceWith(shell);
      shell.appendChild(el);
      const hint = document.createElement('p');
      hint.className = 'scroll-hint';
      hint.textContent = '↔ Scroll sideways (or Shift + mouse wheel) to see more';
      shell.after(hint);
      el.addEventListener('scroll', () => updateScroller(el), { passive: true });
    }
    updateScroller(el);
  }
}
function updateScroller(el) {
  const shell = el.parentElement;
  const max = el.scrollWidth - el.clientWidth;
  shell.classList.toggle('more-left', max > 2 && el.scrollLeft > 2);
  shell.classList.toggle('more-right', max > 2 && el.scrollLeft < max - 2);
  if (el.id) $$(`[data-scroll="${el.id}"]`).forEach((b) => b.classList.toggle('hidden', max <= 2));
}
window.addEventListener('resize', () => $$('.scroll-shell > .table-wrap, .scroll-shell > .scroll-x').forEach(updateScroller));
async function logout() {
  await api('POST', '/api/logout', {}).catch(() => {});
  state.me = null; state.users = null;
  location.hash = '#/login';
}

// ================= Modal =================
function openModal({ title, body, submitLabel = 'Save', submitClass = 'primary', onSubmit, onOpen }) {
  modal.innerHTML = `
    <form method="dialog" class="m-form" novalidate>
      <div class="m-head"><h2>${esc(title)}</h2><button type="button" class="ghost sm round" data-close aria-label="Close">✕</button></div>
      <div class="m-body"><div class="error-box hidden"></div>${body}</div>
      <div class="m-foot"><button type="button" data-close>Cancel</button>${onSubmit ? `<button type="submit" class="${submitClass}">${esc(submitLabel)}</button>` : ''}</div>
    </form>`;
  const form = $('form', modal);
  $$('[data-close]', modal).forEach((b) => b.addEventListener('click', () => modal.close()));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!onSubmit) return modal.close();
    const btn = $('button[type=submit]', form);
    const errBox = $('.error-box', form);
    errBox.classList.add('hidden');
    setBusy(btn, true);
    try {
      const keepOpen = await onSubmit(formData(form), form);
      if (!keepOpen) modal.close();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
      $('.m-body', form).scrollTo({ top: 0, behavior: 'smooth' });
    } finally { setBusy(btn, false); }
  });
  modal.showModal();
  if (onOpen) onOpen(form);
  const first = $('input:not([type=hidden]):not([type=radio]), select, textarea', form);
  if (first && window.matchMedia('(min-width: 700px)').matches) first.focus();
  return form;
}
function confirmModal(title, message, label = 'Confirm', cls = 'danger') {
  return new Promise((resolve) => {
    openModal({ title, body: `<p>${esc(message)}</p>`, submitLabel: label, submitClass: cls, onSubmit: () => resolve(true) });
    modal.addEventListener('close', () => resolve(false), { once: true });
  });
}

// ================= Form helpers =================
function field(name, label, { type = 'text', required = false, value = '', hint = '', options = null, list = null, attrs = '', full = false } = {}) {
  const req = required ? ' <span class="req">*</span>' : '';
  const reqAttr = required ? ' required' : '';
  let input;
  if (options) {
    input = `<select name="${name}" id="f-${name}"${reqAttr} ${attrs}><option value="">Select…</option>${options.map((o) => {
      const [v, l] = Array.isArray(o) ? o : [o, o];
      return `<option value="${esc(v)}"${String(v) === String(value ?? '') ? ' selected' : ''}>${esc(l)}</option>`;
    }).join('')}</select>`;
  } else if (type === 'textarea') {
    input = `<textarea name="${name}" id="f-${name}"${reqAttr} ${attrs}>${esc(value)}</textarea>`;
  } else {
    input = `<input type="${type}" name="${name}" id="f-${name}" value="${esc(value ?? '')}"${reqAttr}${list ? ` list="dl-${name}"` : ''} ${attrs}>`;
    if (list) input += `<datalist id="dl-${name}">${list.map((o) => `<option value="${esc(o)}">`).join('')}</datalist>`;
  }
  return `<div class="field${full ? ' full' : ''}"><label for="f-${name}">${esc(label)}${req}</label>${input}${hint ? `<div class="hint" id="h-${name}">${hint}</div>` : ''}</div>`;
}
function moneyHint(form, name) {
  const input = $(`[name=${name}]`, form);
  const hint = $(`#h-${name}`, form);
  if (!input || !hint) return;
  const base = hint.textContent;
  const upd = () => { hint.textContent = input.value ? `= ${inrShort(input.value)} (${inr(input.value)})` : base; };
  input.addEventListener('input', upd); upd();
}

async function loadUsers(force = false) {
  if (state.me?.role !== 'admin') return [];
  if (!state.users || force) state.users = await api('GET', '/api/users');
  return state.users;
}
const activeUsers = () => (state.users || []).filter((u) => u.active);

function kpi({ cls = 'k-brand', ico, label, value, fmt = 'int', sub = '', href }) {
  const tag = href ? 'a' : 'div';
  return `<${tag} class="kpi ${cls}"${href ? ` href="${href}"` : ''}><div class="k-ico">${ico}</div><div class="label">${esc(label)}</div>
    <div class="value">${counter(value, fmt)}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</${tag}>`;
}
const skeleton = () => `<div class="sk-grid">${'<div class="skeleton sk-kpi"></div>'.repeat(4)}</div><div class="skeleton sk-card"></div><div class="skeleton sk-card"></div>`;

// ================= Layout =================
const NAV = {
  sales: [['#/home', '🏠', 'Home'], ['#/leads', '👥', 'My Leads'], ['#/flats', '🏢', 'Flats'], ['#/calls', '📞', 'Calls'], ['#/leads/new', '➕', 'Register']],
  admin: [['#/dashboard', '📊', 'Dashboard'], ['#/leads', '👥', 'Leads'], ['#/flats', '🏢', 'Flats'], ['#/calls', '📞', 'Calls'], ['#/more', '☰', 'More']],
};
const EXTRA_NAV = {
  admin: [['#/projects', '🏗️', 'Projects'], ['#/listings', '🏷️', 'Listings'], ['#/team', '🧑‍💼', 'Team'], ['#/payments', '💳', 'Payments'], ['#/integrations', '🔌', 'Integrations'], ['#/activity', '🕒', 'Activity'], ['#/testimonials', '⭐', 'Testimonials'], ['#/settings', '⚙️', 'Settings'], ['#/profile', '👤', 'Profile'], ['/', '🌐', 'Website']],
  sales: [['#/payments', '💳', 'Payments'], ['#/profile', '👤', 'Profile'], ['/', '🌐', 'Website']],
};

function renderShell() {
  const role = state.me.role;
  const links = (items) => items.map(([h, i, l]) => `<a href="${h}" data-nav="${h}" title="${l}"><span class="ico">${i}</span><span>${l}</span></a>`).join('');
  app.innerHTML = `
    <header class="topbar">
      <a class="brand" href="#/"><img src="/icon.svg" alt=""><span>Krish Real Estate</span></a>
      <span class="spacer"></span>
      <div class="who"><b>${esc(state.me.name)}</b>${role === 'admin' ? 'Admin' : 'Sales'}</div>
      <a class="avatar" href="#/profile" title="My profile">${esc(initials(state.me.name))}</a>
      <button class="icon-btn" id="theme-btn" type="button" aria-label="Toggle dark mode">🌙</button>
      ${role === 'admin' ? '<a class="icon-btn btn" href="#/settings" aria-label="Settings">⚙️</a>' : ''}
      <button class="icon-btn logout-btn" id="logout-btn" type="button" title="Log out"><span>⏻</span><span class="lbl">Logout</span></button>
    </header>
    <div class="shell">
      <nav class="sidenav">${links(NAV[role].filter(([h]) => h !== '#/more'))}<div class="sep"></div>${links(EXTRA_NAV[role])}<button type="button" class="logout-link" data-logout title="Logout"><span class="ico">⏻</span><span>Logout</span></button></nav>
      <main id="view"></main>
    </div>
    <nav class="bottomnav">${links(NAV[role])}</nav>`;
  applyTheme(document.documentElement.dataset.theme);
  $('#theme-btn').addEventListener('click', () => {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('theme', t);
    applyTheme(t);
  });
  $$('#logout-btn, [data-logout]').forEach((b) => b.addEventListener('click', logout));
}
function highlightNav(hash) {
  const best = $$('[data-nav]').map((a) => a.dataset.nav).filter((h) => hash === h || hash.startsWith(h + '/')).sort((a, b) => b.length - a.length)[0];
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === best));
}

// ================= Router =================
async function router() {
  const hash = location.hash || '#/';
  const parts = hash.slice(2).split('?')[0].split('/').filter(Boolean);
  if (modal.open) modal.close();

  if (!state.meta) state.meta = await api('GET', '/api/meta');
  if (parts[0] === 'setup') return renderSetup();
  if (!state.me) {
    try { state.me = await api('GET', '/api/me'); } catch {
      const { needsSetup } = await api('GET', '/api/setup-status');
      return needsSetup ? renderSetup() : renderLogin();
    }
  }
  if (parts[0] === 'login') { location.hash = '#/'; return; }
  if (!$('#view')) { renderShell(); await loadProjects().catch(() => {}); }
  const isAdmin = state.me.role === 'admin';
  if (!parts.length) { location.hash = isAdmin ? '#/dashboard' : '#/home'; return; }
  highlightNav(hash.split('?')[0]);
  const view = $('#view');
  view.innerHTML = skeleton();
  view.classList.remove('enter'); void view.offsetWidth; view.classList.add('enter');
  window.scrollTo({ top: 0, behavior: 'instant' });
  try {
    const [p0, p1, p2] = parts;
    if (p0 === 'home' && !isAdmin) await viewHome(view);
    else if (p0 === 'dashboard' && isAdmin) await viewDashboard(view);
    else if (p0 === 'leads' && p1 === 'new') await viewLeadForm(view);
    else if (p0 === 'leads' && p1 && p2 === 'edit') await viewLeadForm(view, p1);
    else if (p0 === 'leads' && p1) await viewLead(view, p1);
    else if (p0 === 'leads') await viewLeads(view);
    else if (p0 === 'flats') await viewFlats(view);
    else if (p0 === 'calls') await viewCalls(view);
    else if (p0 === 'payments') await viewPayments(view);
    else if (p0 === 'integrations' && isAdmin) await viewIntegrations(view);
    else if (p0 === 'more') viewMore(view);
    else if (p0 === 'projects' && p1 && isAdmin) await viewProject(view, p1);
    else if (p0 === 'projects' && isAdmin) await viewProjects(view);
    else if (p0 === 'listings' && isAdmin) await viewListings(view);
    else if (p0 === 'team' && isAdmin) await viewTeam(view);
    else if (p0 === 'activity' && isAdmin) await viewActivity(view);
    else if (p0 === 'testimonials' && isAdmin) await viewTestimonials(view);
    else if (p0 === 'settings' && isAdmin) await viewSettings(view);
    else if (p0 === 'profile') viewProfile(view);
    else view.innerHTML = '<div class="empty">Page not found.</div>';
    animateIn(view);
  } catch (err) {
    if (err.status === 401) return;
    if (!err.status) reportClientError(err);
    view.innerHTML = `<div class="error-box">${esc(err.status ? err.message : `This page hit a problem (${err.message}). It has been reported — please try again or refresh.`)}</div>`;
  }
}
function reportClientError(err) {
  if (!state.me) return;
  fetch('/api/client-error', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ page: location.hash, message: String(err?.message || err), stack: String(err?.stack || '') }) }).catch(() => {});
}
window.addEventListener('error', (e) => reportClientError(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => { if (!e.reason?.status) reportClientError(e.reason); });
const queryParams = () => new URLSearchParams((location.hash.split('?')[1]) || '');

// ================= Auth views =================
function authCard(title, subtitle, inner) {
  app.innerHTML = `<div class="auth-wrap"><div class="auth-card">
    <div class="logo"><img src="/icon.svg" alt=""><div><strong>Krish Real Estate</strong><div class="small muted">Sales Tracker · Bangalore</div></div></div>
    <h1>${esc(title)}</h1><p class="muted small">${esc(subtitle)}</p>
    <div class="error-box hidden" id="auth-err"></div>${inner}</div></div>`;
}
function showAuthError(msg) {
  const box = $('#auth-err');
  box.textContent = msg;
  box.classList.remove('hidden');
  box.style.animation = 'none'; void box.offsetWidth; box.style.animation = '';
}
function renderLogin() {
  authCard('Welcome back 👋', 'Sales team and admin sign in with their registered mobile number.', `
    <form id="login-form" novalidate>
      ${field('phone', 'Mobile number', { type: 'tel', required: true, attrs: 'inputmode="numeric" autocomplete="username" placeholder="10-digit mobile"' })}
      ${field('password', 'Password', { type: 'password', required: true, attrs: 'autocomplete="current-password"' })}
      <button class="primary" type="submit">Sign in →</button>
    </form>
    <p class="small muted back-site"><a href="/">← Krish Real Estate website</a></p>`);
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button', e.target);
    setBusy(btn, true);
    try {
      await api('POST', '/api/login', formData(e.target));
      state.me = await api('GET', '/api/me');
      app.innerHTML = '';
      if (location.hash === '#/') router(); else location.hash = '#/';
    } catch (err) { showAuthError(err.message); } finally { setBusy(btn, false); }
  });
}
function renderSetup() {
  authCard('Create admin account', 'First-time setup. This account manages the sales team and sees all leads.', `
    <form id="setup-form" novalidate>
      ${field('first_name', 'First name', { required: true })}
      ${field('last_name', 'Last name')}
      ${field('phone', 'Mobile number (used to log in)', { type: 'tel', required: true, attrs: 'inputmode="numeric"' })}
      ${field('email', 'Email', { type: 'email' })}
      ${field('password', 'Password', { type: 'password', required: true, hint: 'At least 8 characters', attrs: 'autocomplete="new-password"' })}
      <button class="primary" type="submit">Create admin</button>
    </form>`);
  $('#setup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('POST', '/api/setup', formData(e.target));
      state.me = await api('GET', '/api/me');
      app.innerHTML = '';
      if (location.hash === '#/dashboard') router(); else location.hash = '#/dashboard';
    } catch (err) { showAuthError(err.message); }
  });
}

// ================= Sales home =================
async function viewHome(view) {
  const [s, cl] = await Promise.all([api('GET', '/api/my-summary'), api('GET', '/api/calls?days=7')]);
  const n = (v) => v || 0;
  view.innerHTML = `
    <div class="page-head"><h1>Hi <span class="grad-text">${esc(state.me.first_name)}</span> 👋</h1><a class="btn primary" href="#/leads/new">➕ Register customer</a></div>
    <div class="kpis">
      ${kpi({ cls: n(s.overdue) ? 'k-danger' : 'k-ok', ico: '⏰', label: 'Overdue follow-ups', value: n(s.overdue), sub: 'Call these first', href: '#/leads?followup=overdue' })}
      ${kpi({ cls: 'k-info', ico: '📅', label: 'Due today', value: n(s.today), href: '#/leads?followup=today' })}
      ${kpi({ cls: n(s.stale) ? 'k-warn' : 'k-ok', ico: '💤', label: `Untouched ${state.meta.staleDays}+ days`, value: n(s.stale), href: '#/leads?stale=1' })}
      ${kpi({ cls: 'k-teal', ico: '👥', label: 'Open leads', value: n(s.open), href: '#/leads?status=open' })}
      ${kpi({ cls: 'k-gold', ico: '🏆', label: 'Bookings', value: n(s.won), sub: inrShort(s.won_value) })}
      ${kpi({ cls: 'k-violet', ico: '✨', label: 'New (30 days)', value: n(s.new_30d) })}
      ${kpi({ cls: 'k-brand', ico: '📞', label: 'Interactions (7 days)', value: n(s.activities_7d) })}
      ${kpi({ cls: 'k-warn', ico: '📉', label: 'Lost', value: n(s.lost) })}
    </div>
    ${callAlerts(cl)}
    <div class="card"><div class="card-title"><h2>⏰ Today's follow-ups</h2><span class="chip">${s.due.length}</span></div>
      ${s.due.length ? `<ul class="lead-list scroll-y">${s.due.map(leadItem).join('')}</ul>` : '<div class="empty">Nothing due today. 🎉</div>'}
    </div>
    <div class="btn-row"><a class="btn" href="#/leads?incomplete=1">⚠ Leads with incomplete registration</a><a class="btn" href="#/payments">💳 My payments</a><a class="btn" href="#/calls">📞 My calls</a></div>`;
  wireCallAlerts(view, () => router());
}

function leadItem(l) {
  const admin = state.me.role === 'admin';
  const proj = projectByName(l.project);
  const icon = proj ? projectLogo(proj, 44) : `<span class="avatar">${esc(initials(l.full_name))}</span>`;
  return `<li><a class="lead-item" href="#/leads/${l.id}">${icon}<div class="body">
    <div class="row1"><span class="name">${esc(l.full_name)}</span>${statusChip(l)}</div>
    <div class="meta"><span>📱 ${esc(l.phone)}</span>${l.configuration ? `<span>🏠 ${esc(l.configuration)}</span>` : ''}${l.budget ? `<span>💰 ${inrShort(l.budget)}</span>` : ''}
      ${admin ? `<span>🧑‍💼 ${esc(l.assigned_name || 'Unassigned')}</span>` : ''}<span>🕒 ${esc(timeAgo(l.last_activity_at))}</span></div>
    <div class="meta">${followChip(l)}${l.project ? `<span class="chip grey">${esc(l.project)}</span>` : ''}${l.integration_key ? platBadge(l.integration_platform, l.integration_name) : l.lead_source ? `<span class="chip grey">${esc(l.lead_source)}</span>` : ''}${isIncomplete(l) ? '<span class="chip warn">⚠ Registration incomplete</span>' : ''}</div>
  </div></a></li>`;
}

// ================= Leads list =================
async function viewLeads(view) {
  const qp = queryParams();
  const admin = state.me.role === 'admin';
  if (admin) await loadUsers();
  const o = state.meta.options;
  const sel = (name, v) => (qp.get(name) === String(v) ? ' selected' : '');
  view.innerHTML = `
    <div class="page-head"><h1>${admin ? 'All leads' : 'My leads'}</h1>
      ${admin ? '<a class="btn" href="/api/leads.csv">⬇️ Export CSV</a>' : ''}<a class="btn primary" href="#/leads/new">➕ Register</a></div>
    <form class="toolbar" id="lead-filters">
      <input type="search" name="q" placeholder="🔍 Search name, phone, email, project" value="${esc(qp.get('q') || '')}">
      <select name="status"><option value="">All statuses</option>${[['open', 'Open'], ['won', 'Booked'], ['lost', 'Lost']].map(([v, l]) => `<option value="${v}"${sel('status', v)}>${l}</option>`).join('')}</select>
      <select name="stage"><option value="">All stages</option>${state.meta.stages.map((s) => `<option value="${s.key}"${sel('stage', s.key)}>${esc(s.label)}</option>`).join('')}</select>
      <select name="project"><option value="">All projects</option>${state.projects.map((p) => `<option${sel('project', p.name)}>${esc(p.name)}</option>`).join('')}</select>
      <select name="followup"><option value="">Any follow-up</option>${[['overdue', 'Overdue'], ['today', 'Due today'], ['none', 'Not planned']].map(([v, l]) => `<option value="${v}"${sel('followup', v)}>${l}</option>`).join('')}</select>
      ${admin ? `<select name="agent"><option value="">All sales people</option>${state.users.map((u) => `<option value="${u.id}"${sel('agent', u.id)}>${esc(u.name)}</option>`).join('')}</select>` : ''}
      <select name="source"><option value="">All sources</option>${o.sources.map((s) => `<option${sel('source', s)}>${esc(s)}</option>`).join('')}</select>
      <select name="stale"><option value="">Any activity</option><option value="1"${sel('stale', 1)}>Untouched ${state.meta.staleDays}+ days</option></select>
    </form>
    <div id="lead-results"></div>`;
  const form = $('#lead-filters');
  const load = async () => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(formData(form))) if (v) params.set(k, v);
    if (qp.get('days')) params.set('days', qp.get('days'));
    history.replaceState(null, '', `#/leads${params.toString() ? '?' + params : ''}`);
    const rows = await api('GET', `/api/leads?${params}`);
    const box = $('#lead-results');
    box.innerHTML = rows.length
      ? `<p class="small muted">${rows.length} lead${rows.length === 1 ? '' : 's'}</p><ul class="lead-list">${rows.map(leadItem).join('')}</ul>`
      : '<div class="card empty">No leads match these filters.</div>';
    animateIn(box);
  };
  let t;
  form.addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(load, e.target.type === 'search' ? 300 : 0); });
  form.addEventListener('submit', (e) => { e.preventDefault(); load(); });
  await load();
}

// ================= Lead form =================
async function viewLeadForm(view, id) {
  const admin = state.me.role === 'admin';
  let lead = {};
  if (id) lead = (await api('GET', `/api/leads/${id}`)).lead;
  if (admin) await loadUsers();
  const o = state.meta.options;
  const projects = state.projects.filter((p) => p.active).map((p) => p.name);
  if (lead.project && !projects.includes(lead.project)) projects.push(lead.project);
  const defaultFollow = new Date(Date.now() + 86400e3); defaultFollow.setHours(11, 0, 0, 0);
  view.innerHTML = `
    <div class="page-head"><h1>${id ? 'Edit customer' : 'Register new customer'}</h1></div>
    <form id="lead-form" class="card" novalidate>
      <div class="error-box hidden"></div>
      ${!id ? `<p class="small muted">${admin ? 'Choose which sales person will own this customer.' : 'This customer will be assigned to you. Every step you take is recorded for the admin.'}</p>` : ''}
      <fieldset><legend>Personal details</legend><div class="form-grid">
        ${field('full_name', 'Full name', { required: true, value: lead.full_name, attrs: 'autocomplete="off"' })}
        ${field('phone', 'Mobile number', { type: 'tel', required: true, value: lead.phone, hint: '10-digit Indian mobile, or +country code for NRIs', attrs: 'inputmode="tel"' })}
        ${field('alt_phone', 'Alternate number', { type: 'tel', value: lead.alt_phone })}
        ${field('email', 'Email', { type: 'email', value: lead.email })}
        ${field('gender', 'Gender', { required: true, options: o.genders, value: lead.gender })}
        ${field('date_of_birth', 'Date of birth', { type: 'date', value: lead.date_of_birth })}
        ${field('nationality', 'Nationality', { required: true, list: o.nationalities, value: lead.nationality || (id ? '' : 'Indian') })}
      </div></fieldset>
      <fieldset><legend>Occupation & income</legend><div class="form-grid">
        ${field('occupation', 'Occupation', { required: true, list: o.occupations, value: lead.occupation })}
        ${field('employer', 'Company / business name', { value: lead.employer })}
        ${field('annual_income', 'Annual income (₹)', { type: 'number', required: true, value: lead.annual_income ?? '', hint: 'Enter full amount, e.g. 1800000', attrs: 'inputmode="numeric" min="0" step="1"' })}
      </div></fieldset>
      <fieldset><legend>Address</legend><div class="form-grid">
        ${field('address', 'Current address', { type: 'textarea', required: true, value: lead.address, full: true })}
        ${field('city', 'City', { value: lead.city || (id ? '' : 'Bangalore') })}
        ${field('pincode', 'PIN code', { value: lead.pincode, attrs: 'inputmode="numeric" maxlength="6"' })}
      </div></fieldset>
      <fieldset><legend>Requirement</legend><div class="form-grid">
        ${field('lead_source', 'Lead source', { required: true, options: o.sources, value: lead.lead_source })}
        <div class="field"><label for="f-project">Project interested in</label><div class="logo-preview"><span id="proj-logo"></span>
          <select name="project" id="f-project"><option value="">Select…</option>${projects.map((p) => `<option${p === lead.project ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></div></div>
        ${field('configuration', 'Flat configuration', { options: o.configurations, value: lead.configuration })}
        ${field('budget', 'Budget (₹)', { type: 'number', value: lead.budget ?? '', hint: 'e.g. 9500000', attrs: 'inputmode="numeric" min="0" step="1"' })}
        ${field('purchase_purpose', 'Purpose', { options: o.purposes, value: lead.purchase_purpose })}
        ${field('purchase_timeline', 'Planning to buy in', { options: o.timelines, value: lead.purchase_timeline })}
        ${field('home_loan', 'Home loan', { options: o.homeLoan, value: lead.home_loan })}
        ${field('notes', 'Notes', { type: 'textarea', value: lead.notes, full: true })}
      </div></fieldset>
      ${!id ? `<fieldset><legend>Next step</legend><div class="form-grid">
        ${field('next_follow_up', 'First follow-up', { type: 'datetime-local', value: toLocalInput(defaultFollow) })}
        ${admin ? field('assigned_to', 'Assign to sales person', { required: true, options: activeUsers().filter((u) => u.role === 'sales').map((u) => [u.id, `${u.name} (${u.phone})`]) }) : ''}
      </div></fieldset>` : ''}
      <div class="btn-row"><button type="submit" class="primary">${id ? 'Save changes' : 'Register customer'}</button><a class="btn" href="${id ? `#/leads/${id}` : '#/leads'}">Cancel</a></div>
    </form>`;
  const form = $('#lead-form');
  moneyHint(form, 'annual_income'); moneyHint(form, 'budget');
  const projSel = $('#f-project', form);
  const showLogo = () => { $('#proj-logo').innerHTML = projectLogo(projectByName(projSel.value), 44); };
  projSel.addEventListener('change', showLogo); showLogo();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = $('.error-box', form);
    errBox.classList.add('hidden');
    const data = formData(form);
    if (data.next_follow_up) data.next_follow_up = new Date(data.next_follow_up).toISOString();
    const btn = $('button[type=submit]', form);
    setBusy(btn, true);
    try {
      const saved = id ? await api('PUT', `/api/leads/${id}`, data) : await api('POST', '/api/leads', data);
      toast(id ? 'Customer updated' : 'Customer registered ✅');
      location.hash = `#/leads/${saved.id}`;
    } catch (err) {
      errBox.innerHTML = esc(err.message) + (err.data?.duplicateId ? ` <a href="#/leads/${err.data.duplicateId}">Open existing lead →</a>` : '');
      errBox.classList.remove('hidden');
      errBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } finally { setBusy(btn, false); }
  });
}

// ================= Lead detail =================
async function viewLead(view, id) {
  const [{ lead: l, activities, units: leadUnits = [] }, leadCalls, leadPays] = await Promise.all([
    api('GET', `/api/leads/${id}`), api('GET', `/api/calls?lead=${id}&days=3650`), api('GET', `/api/payments?lead=${id}`)]);
  const admin = state.me.role === 'admin';
  if (admin) await loadUsers();
  const idx = stageIdx(l.stage);
  const open = l.status === 'open';
  const proj = projectByName(l.project);
  const waPhone = l.phone.startsWith('+') ? l.phone.slice(1) : `91${l.phone}`;
  const d = (k, v) => `<div><span class="k">${esc(k)}</span><span class="v">${v || '—'}</span></div>`;
  view.innerHTML = `
    <div class="page-head">${proj ? projectLogo(proj, 56) : `<span class="avatar">${esc(initials(l.full_name))}</span>`}<h1>${esc(l.full_name)}</h1>${statusChip(l)}</div>
    <div class="card">
      <div class="btn-row">
        <button class="primary" data-act="tcall">📞 Tracked call</button>
        <a class="btn" href="tel:${esc(l.phone)}">📱 Dial</a>
        <a class="btn" href="https://wa.me/${esc(waPhone)}" target="_blank" rel="noopener">💬 WhatsApp</a>
        ${l.email ? `<a class="btn" href="mailto:${esc(l.email)}">✉️ Email</a>` : ''}
      </div>
      <div class="stepper ${l.status}">${state.meta.stages.map((s, i) => `<span class="${i <= idx ? 'done' : ''}${i === idx && open ? ' current' : ''}" title="${esc(s.label)}"></span>`).join('')}</div>
      <div class="small muted">Stage ${idx + 1} of ${state.meta.stages.length}: <strong>${esc(stageLabel(l.stage))}</strong>
        ${l.status === 'lost' ? ` · Lost: ${esc(l.lost_reason)}` : ''}${l.status === 'won' ? ` · Booked for ${inr(l.deal_value)}` : ''}</div>
      ${l.integration_key ? `<p class="small src-line">${platBadge(l.integration_platform, l.integration_name)} <span class="muted">ID ${esc(l.integration_key)}${l.campaign ? ` · campaign “${esc(l.campaign)}”` : ''}${l.external_ref ? ` · ref ${esc(l.external_ref)}` : ''}${l.first_call_at ? ` · first call ${esc(responseTime(l))}` : ' · <b class="neg">not called yet</b>'}</span></p>` : ''}
      ${isIncomplete(l) && open ? `<div class="warn-box">⚠ Registration incomplete — capture ${esc(missingFields(l).join(', '))} before moving the deal forward. <a href="#/leads/${l.id}/edit">Complete now →</a></div>` : ''}
      <p class="small">Assigned to <strong>${esc(l.assigned_name || 'nobody')}</strong> · Registered by ${esc(l.created_by_name || '—')} on ${fmtDate(l.created_at)} · Last activity ${esc(timeAgo(l.last_activity_at))} ${followChip(l)}</p>
      <div class="btn-row">
        <button class="primary" data-act="log">📝 Log interaction</button>
        ${open && idx < state.meta.stages.length - 2 ? '<button data-act="stage">➡️ Move stage</button>' : ''}
        ${open ? '<button data-act="follow">⏰ Follow-up</button>' : ''}
        ${open ? '<button class="ok" data-act="won">🎉 Mark booked</button>' : ''}
        ${open ? '<button data-act="lost">❌ Mark lost</button>' : ''}
        <a class="btn" href="#/leads/${l.id}/edit">✏️ Edit</a>
        ${admin ? '<button data-act="reassign">🔁 Reassign</button>' : ''}
        ${admin && !open ? '<button data-act="reopen">↩️ Reopen</button>' : ''}
        ${admin ? '<button class="danger" data-act="delete">🗑️ Delete</button>' : ''}
      </div>
    </div>
    <div class="grid two">
      <div class="card"><div class="card-title"><h2>👤 Customer details</h2></div><div class="details">
        ${d('Mobile', esc(l.phone))}${d('Alternate', esc(l.alt_phone))}${d('Email', esc(l.email))}${d('Gender', esc(l.gender))}
        ${d('Date of birth', esc(l.date_of_birth))}${d('Nationality', esc(l.nationality))}${d('Occupation', esc(l.occupation))}
        ${d('Company', esc(l.employer))}${d('Annual income', l.annual_income != null ? inrShort(l.annual_income) : '')}
        ${d('Address', esc([l.address, l.city, l.pincode].filter(Boolean).join(', ')))}
        ${d('Lead source', esc(l.lead_source))}${d('Project', proj && admin ? `<a href="#/projects/${proj.id}">${esc(l.project)}</a>` : esc(l.project))}${d('Configuration', esc(l.configuration))}
        ${d('Budget', l.budget != null ? inrShort(l.budget) : '')}${d('Purpose', esc(l.purchase_purpose))}
        ${d('Timeline', esc(l.purchase_timeline))}${d('Home loan', esc(l.home_loan))}
      </div>${l.notes ? `<p class="small"><strong>Notes:</strong> ${esc(l.notes)}</p>` : ''}</div>
      ${flatCard(l, leadUnits, proj)}
      ${leadCallsCard(leadCalls, l.id)}
      ${leadPaymentsCard(l, leadPays)}
      <div class="card"><div class="card-title"><h2>🧭 Journey</h2><span class="chip">${activities.length} events</span></div>
        <ul class="timeline scroll-y tall">${activities.map((a) => `<li class="t-${esc(a.type)}">
          <div class="t-head"><strong>${esc(activityLabel(a.type))}</strong>
            ${a.to_stage && a.type === 'stage_change' ? `<span class="chip">${esc(stageLabel(a.from_stage))} → ${esc(stageLabel(a.to_stage))}</span>` : ''}
            <span class="small muted">${esc(fmtDateTime(a.created_at))} · ${esc(a.user_name || 'System')}${a.user_role === 'admin' ? ' (admin)' : ''}</span></div>
          ${a.note ? `<div class="t-note">${esc(a.note)}</div>` : ''}</li>`).join('')}</ul>
      </div>
    </div>`;

  const reload = async () => { await viewLead(view, id); animateIn(view); };
  const followField = (label = 'Next follow-up', required = false) => {
    const d0 = new Date(Date.now() + 2 * 86400e3); d0.setHours(11, 0, 0, 0);
    return field('next_follow_up', label, { type: 'datetime-local', value: toLocalInput(d0), required });
  };
  const iso = (v) => (v ? new Date(v).toISOString() : undefined);
  const actions = {
    log: () => openModal({
      title: 'Log interaction',
      body: field('type', 'What did you do?', { required: true, options: state.meta.options.activityTypes.map((a) => [a.key, a.label]) })
        + field('note', 'What happened / customer feedback', { type: 'textarea', required: true })
        + (open ? followField('Next follow-up (optional)') : ''),
      onSubmit: async (f) => { await api('POST', `/api/leads/${id}/activities`, { ...f, next_follow_up: iso(f.next_follow_up) }); toast('Interaction logged'); reload(); },
    }),
    stage: () => openModal({
      title: 'Move to next stage',
      body: field('stage', 'New stage', { required: true, options: state.meta.stages.filter((s, i) => i > idx && s.key !== 'booked').map((s) => [s.key, s.label]), value: state.meta.stages[idx + 1]?.key })
        + field('note', 'What was discussed? (proof of work)', { type: 'textarea', required: true, hint: 'E.g. explained amenities & payment plan, shared 3BHK east-facing floor plan, quoted ₹1.2 Cr all-inclusive' }),
      onSubmit: async (f) => { await api('POST', `/api/leads/${id}/stage`, f); toast('Stage updated'); reload(); },
    }),
    follow: () => openModal({
      title: 'Schedule follow-up',
      body: followField('Follow-up date & time', true) + field('note', 'Purpose', { attrs: 'placeholder="e.g. Share revised quote"' }),
      onSubmit: async (f) => { await api('POST', `/api/leads/${id}/follow-up`, { ...f, next_follow_up: iso(f.next_follow_up) }); toast('Follow-up scheduled'); reload(); },
    }),
    won: (unitId) => openBookingModal(l, proj, unitId, reload),
    tcall: () => trackedCall(l, reload),
    payreq: () => openPaymentRequest(l, leadUnits, reload),
    release: async (unitId) => { await api('POST', `/api/units/${unitId}/release`, {}); toast('Hold released'); reload(); },
    quote: (unitId) => openQuoteModal(leadUnits.find((u) => u.id === unitId), reload),
    lost: () => openModal({
      title: 'Mark as lost', submitLabel: 'Mark lost', submitClass: 'danger',
      body: field('lost_reason', 'Reason', { required: true, options: state.meta.options.lostReasons }) + field('note', 'Explain', { type: 'textarea', required: true }),
      onSubmit: async (f) => { await api('POST', `/api/leads/${id}/close`, { ...f, result: 'lost' }); toast('Lead marked lost'); reload(); },
    }),
    reassign: () => openModal({
      title: 'Reassign lead',
      body: field('user_id', 'New owner', { required: true, options: activeUsers().filter((u) => u.id !== l.assigned_to).map((u) => [u.id, `${u.name}${u.role === 'admin' ? ' (admin)' : ''}`]) })
        + field('note', 'Reason', { type: 'textarea' }),
      onSubmit: async (f) => { await api('POST', `/api/leads/${id}/reassign`, f); toast('Lead reassigned'); reload(); },
    }),
    reopen: () => openModal({
      title: 'Reopen lead', body: field('note', 'Reason', { type: 'textarea' }),
      onSubmit: async (f) => { await api('POST', `/api/leads/${id}/reopen`, f); toast('Lead reopened'); reload(); },
    }),
    delete: async () => {
      if (!(await confirmModal('Delete lead?', `Permanently delete ${l.full_name} and the full journey history? This cannot be undone.`, 'Delete'))) return;
      await api('DELETE', `/api/leads/${id}`); toast('Lead deleted'); location.hash = '#/leads';
    },
  };
  $$('[data-act]', view).forEach((b) => b.addEventListener('click', () => Promise.resolve(actions[b.dataset.act](b.dataset.unit ? Number(b.dataset.unit) : undefined)).catch((e) => toast(e.message, true))));
  wirePaymentRows(view, reload);
  $$('[data-outcome]', view).forEach((b) => b.addEventListener('click', () => openCallOutcome(Number(b.dataset.outcome), l, reload)));
  const bookId = queryParams().get('book');
  if (bookId && open) {
    history.replaceState(null, '', `#/leads/${id}`);
    actions.won(Number(bookId)).catch?.((e) => toast(e.message, true));
  }
}

// ================= Charts =================
function bars(rows, { valueKey = 'count', label = (r) => r.label, icon = () => '', extra = () => '', cls = '' } = {}) {
  if (!rows.length) return '<div class="empty small">No data yet</div>';
  const max = Math.max(...rows.map((r) => r[valueKey] || 0), 1);
  return `<div class="bars">${rows.map((r) => `<div class="bar-row"><span class="lbl" title="${esc(label(r))}">${icon(r)}${esc(label(r))}</span>
    <div class="bar ${cls}"><span data-w="${((r[valueKey] || 0) / max) * 100}"></span></div>
    <span class="val"><b>${r[valueKey] || 0}</b>${extra(r)}</span></div>`).join('')}</div>`;
}
function trendChart(trend) {
  const W = 600; const H = 190; const pad = 20;
  const max = Math.max(...trend.map((t) => Math.max(t.leads, t.activities)), 1);
  const bw = (W - pad) / trend.length;
  const x = (i) => pad + i * bw + bw / 2;
  const y = (v) => H - pad - (v / max) * (H - pad * 2);
  const rects = trend.map((t, i) => `<rect class="col" x="${pad + i * bw + bw * 0.18}" y="${y(t.leads)}" width="${Math.max(bw * 0.64, 1)}" height="${H - pad - y(t.leads)}" fill="url(#tg-col)" rx="2"><title>${t.date}: ${t.leads} new leads</title></rect>`).join('');
  // smooth line through interactions
  const pts = trend.map((t, i) => [x(i), y(t.activities)]);
  let line = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]; const [x1, y1] = pts[i]; const cx = (x0 + x1) / 2;
    line += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
  }
  const area = `${line} L${pts[pts.length - 1][0]},${H - pad} L${pts[0][0]},${H - pad} Z`;
  const wins = trend.map((t, i) => (t.won ? `<circle class="dot" cx="${x(i)}" cy="${y(t.won) - 3}" r="4.5" fill="#7c3aed" stroke="#fff" stroke-width="1.5"><title>${t.date}: ${t.won} booked</title></circle>` : '')).join('');
  const labels = [0, Math.floor(trend.length / 2), trend.length - 1].map((i) => `<text x="${x(i)}" y="${H - 4}" font-size="10" fill="currentColor" opacity=".6" text-anchor="middle">${trend[i].date.slice(5)}</text>`).join('');
  const grid = [0.25, 0.5, 0.75, 1].map((f) => `<line x1="${pad}" x2="${W}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="currentColor" stroke-opacity=".08" stroke-dasharray="3 4"/>`).join('');
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Daily trend">
    <defs>
      <linearGradient id="tg-col" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#14a085"/><stop offset="1" stop-color="#0e7490" stop-opacity=".55"/></linearGradient>
      <linearGradient id="tg-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0b429" stop-opacity=".35"/><stop offset="1" stop-color="#f0b429" stop-opacity="0"/></linearGradient>
    </defs>
    <text x="0" y="12" font-size="10" fill="currentColor" opacity=".6">${max}</text>${grid}
    <line x1="${pad}" y1="${H - pad}" x2="${W}" y2="${H - pad}" stroke="currentColor" stroke-opacity=".15"/>
    ${rects}<path d="${area}" fill="url(#tg-area)" class="col"/><path class="line" d="${line}" fill="none" stroke="#f0b429" stroke-width="2.5" stroke-linecap="round"/>${wins}${labels}</svg>
    <div class="legend"><span><i class="lg-leads"></i>New leads</span><span><i class="lg-acts"></i>Interactions</span><span><i class="lg-won"></i>Bookings</span></div></div>`;
}
function ring(value, total, { label = 'sold', color = '#14a085', color2 = '#0e7490' } = {}) {
  const C = 2 * Math.PI * 40;
  const frac = total ? Math.min(value / total, 1) : 0;
  const id = `rg${++logoSeq}`;
  return `<div class="ring"><svg viewBox="0 0 100 100"><defs><linearGradient id="${id}"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${color2}"/></linearGradient></defs>
    <circle class="track" cx="50" cy="50" r="40" fill="none" stroke-width="10"/>
    <circle class="prog" cx="50" cy="50" r="40" fill="none" stroke="url(#${id})" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-offset="${C * (1 - frac)}"/></svg>
    <div class="center"><b>${total ? `${Math.round(frac * 100)}%` : '—'}</b><span>${esc(label)}</span></div></div>`;
}
const scoreCls = (v) => (v === null ? '' : v >= 0.7 ? 'good' : v >= 0.4 ? 'mid' : 'bad');
const scrollBtns = (target, cls = '') => `<div class="scroll-btns ${cls}"><button type="button" class="sm round" data-scroll="${target}" data-dir="-1" aria-label="Scroll left">‹</button><button type="button" class="sm round" data-scroll="${target}" data-dir="1" aria-label="Scroll right">›</button></div>`;
function wireScrollButtons(root) {
  $$('[data-scroll]', root).forEach((b) => b.addEventListener('click', () => {
    const el = $(`#${b.dataset.scroll}`, root);
    el.scrollBy({ left: Number(b.dataset.dir) * el.clientWidth * 0.85, behavior: 'smooth' });
  }));
}

function buildInsights(d, { project } = {}) {
  const out = [];
  const k = d.kpis;
  const src = d.breakdowns.source.filter((s) => s.count >= 3);
  if (src.length) {
    const best = [...src].sort((a, b) => b.won / b.count - a.won / a.count)[0];
    if (best.won) out.push(['🎯', `<b>${esc(best.label)}</b> is your best-converting source (${pct(best.won / best.count)} of ${best.count} leads booked). Consider shifting ad spend here.`]);
    const worst = [...src].filter((s) => s.count >= 5 && !s.won).sort((a, b) => b.count - a.count)[0];
    if (worst) out.push(['🧐', `<b>${esc(worst.label)}</b> brought ${worst.count} leads but no bookings yet — check lead quality or follow-up speed.`]);
  }
  const f = d.funnel;
  let worstDrop = null;
  for (let i = 1; i < f.length - 1; i++) {
    if (f[i - 1].count >= 3) {
      const drop = 1 - f[i].count / f[i - 1].count;
      if (!worstDrop || drop > worstDrop.drop) worstDrop = { drop, from: f[i - 1].label, to: f[i].label };
    }
  }
  if (worstDrop && worstDrop.drop > 0.3) out.push(['🕳️', `Biggest funnel leak: ${pct(worstDrop.drop)} of customers stop between <b>${esc(worstDrop.from)}</b> and <b>${esc(worstDrop.to)}</b>.`]);
  const ag = d.agents.filter((a) => a.open_leads);
  const lazy = [...ag].sort((a, b) => (a.discipline ?? 1) - (b.discipline ?? 1))[0];
  if (lazy && lazy.discipline !== null && lazy.discipline < 0.5) out.push(['⚠️', `<b>${esc(lazy.name)}</b> keeps only ${pct(lazy.discipline)} of open leads on track (${lazy.overdue} overdue, ${lazy.stale} untouched). Review with them.`]);
  const silent = d.agents.filter((a) => a.active && a.open_leads && (!a.last_activity_at || (Date.now() - parseDb(a.last_activity_at)) / 86400e3 > 2));
  if (silent.length) out.push(['🔕', `No activity logged in 2+ days by: ${silent.map((a) => `<b>${esc(a.name)}</b>`).join(', ')}.`]);
  const top = [...d.agents].sort((a, b) => b.won_value - a.won_value)[0];
  if (top && top.won) out.push(['🏆', `Top performer: <b>${esc(top.name)}</b> with ${top.won} booking${top.won > 1 ? 's' : ''} worth ${inrShort(top.won_value)}.`]);
  if (!project && d.projects?.length) {
    const withUnits = d.projects.filter((p) => p.total_units);
    const hottest = [...d.projects].sort((a, b) => b.hot_leads - a.hot_leads)[0];
    if (hottest?.hot_leads) out.push(['🔥', `<b>${esc(hottest.name)}</b> has the most hot buyers (${hottest.hot_leads} at site visit / negotiation) — prioritise closings here.`]);
    const nearlySold = withUnits.filter((p) => p.units_booked / p.total_units >= 0.75).sort((a, b) => a.units_left - b.units_left)[0];
    if (nearlySold) out.push(['🏁', `<b>${esc(nearlySold.name)}</b> is ${pct(nearlySold.units_booked / nearlySold.total_units)} sold — only ${nearlySold.units_left} units left. Consider a price revision.`]);
    const slowP = withUnits.filter((p) => p.new_leads >= 5).sort((a, b) => (a.win_rate ?? 0) - (b.win_rate ?? 0))[0];
    if (slowP && (slowP.win_rate ?? 0) < 0.15) out.push(['🐢', `<b>${esc(slowP.name)}</b> attracts ${slowP.new_leads} new leads but converts few (${pct(slowP.win_rate ?? 0)} win rate). Review pricing or pitch.`]);
  }
  const lr = d.breakdowns.lost_reason[0];
  const disc = [...(d.earnings?.agents || [])].filter((a) => a.flats >= 1 && a.discount > 0.03).sort((a, b) => b.discount - a.discount)[0];
  if (disc) out.push(['🏷️', `<b>${esc(disc.name)}</b> gives the biggest discounts: ${pct(disc.discount)} below list price on ${disc.flats} flat${disc.flats > 1 ? 's' : ''} (≈ ${inrShort(disc.list - disc.actual)} less than list).`]);
  if (d.speed?.total >= 3 && d.speed.fast / d.speed.total < 0.6) out.push(['⏱️', `Only <b>${pct(d.speed.fast / d.speed.total)}</b> of ${d.speed.total} portal / social-media leads were called within 15 minutes; <b>${d.speed.never}</b> were never called. Fast calls convert far better — see 📞 Calls.`]);
  if (lr && lr.count >= 2) out.push(['📉', `Most common reason for losing customers: <b>${esc(lr.label)}</b> (${lr.count}).`]);
  if (k.duplicate_attempts && !project) out.push(['🚫', `${k.duplicate_attempts} attempt(s) to register a customer who already belongs to another sales person — see Activity → Audit log.`]);
  const slow = d.velocity.filter((v) => v.samples >= 2).sort((a, b) => b.avg_days - a.avg_days)[0];
  if (slow && slow.avg_days > 3) out.push(['⏳', `Customers wait longest at <b>${esc(slow.label)}</b> (avg ${slow.avg_days.toFixed(1)} days before moving on).`]);
  if (!out.length) out.push(['💡', 'Insights will appear here as your team logs more customers and interactions.']);
  return out;
}

function projectCard(p) {
  const status = { 'Pre-launch': 'gold', 'Under construction': 'open', 'Ready to move': 'ok', 'Sold out': 'grey' }[p.status] || 'grey';
  const [c1, c2] = LOGO_PALETTE[p.logo_color % LOGO_PALETTE.length];
  return `<a class="card project-card" href="#/projects/${p.id}"><div class="tint" data-grad="${projectGradient(p)}"></div>
    <div class="p-head">${projectLogo(p, 56)}<div><div class="p-name">${esc(p.name)}</div><div class="p-loc">📍 ${esc(p.location || 'Location not set')}</div></div></div>
    <div class="p-body">${ring(p.units_booked, p.total_units, { label: p.total_units ? `${p.units_booked}/${p.total_units} sold` : 'units n/a', color: c1, color2: c2 })}
      <div class="p-stats">
        <div><span>New leads</span><b>${counter(p.new_leads)}</b></div><div><span>Open</span><b>${counter(p.open_leads)}</b></div>
        <div><span>Site visits</span><b>${counter(p.site_visits)}</b></div><div><span>Booked</span><b>${counter(p.won_in_period)}</b></div>
        <div><span>Value</span><b>${counter(p.won_value_in_period, 'inr')}</b></div><div><span>Win rate</span><b>${pct(p.win_rate)}</b></div>
      </div></div>
    ${p.by_config?.length ? `<div class="p-foot">${p.by_config.map((c) => `<span class="chip ${c.available ? 'ok' : 'grey'}" title="${esc(c.configuration)}: ${c.available} of ${c.total} available">${esc(cfgShort(c.configuration))} · ${c.available} free</span>`).join('')}</div>` : ''}
    <div class="p-foot"><span class="chip ${status}">${esc(p.status)}</span>${p.hot_leads ? `<span class="chip danger pulse">${p.hot_leads} hot</span>` : ''}
      ${p.price_from ? `<span class="chip grey">${inrShort(p.price_from)}${p.price_to ? ` – ${inrShort(p.price_to)}` : '+'}</span>` : ''}${p.top_source ? `<span class="chip grey">Top: ${esc(p.top_source)}</span>` : ''}
      ${p.active ? '' : '<span class="chip grey">Archived</span>'}</div></a>`;
}

// Shared by the main dashboard and the per-project page.
function dashboardBody(d, { project = null, agent = '' } = {}) {
  const k = d.kpis;
  const qs = `${agent ? `&agent=${agent}` : ''}${project ? `&project=${encodeURIComponent(project)}` : ''}`;
  const alertList = (rows, kind) => (rows.length ? `<ul class="lead-list scroll-y">${rows.map((l) => {
    const p = projectByName(l.project);
    return `<li><a class="lead-item" href="#/leads/${l.id}">${p ? projectLogo(p, 28) : `<span class="avatar">${esc(initials(l.full_name))}</span>`}<div class="body">
    <div class="row1"><span class="name">${esc(l.full_name)}</span><span class="chip">${esc(stageLabel(l.stage))}</span></div>
    <div class="meta"><span>🧑‍💼 ${esc(l.assigned_name)}</span>${kind === 'overdue' ? `<span class="chip danger">Due ${esc(timeAgo(l.next_follow_up))}</span>` : `<span>Last touch ${esc(timeAgo(l.last_activity_at))}</span>`}</div></div></a></li>`;
  }).join('')}</ul>` : '<div class="empty small">All clear ✅</div>');
  const funnelTop = d.funnel[0].count || 1;
  const showProjects = !project && d.projects?.length;
  return `
    <div class="kpis">
      ${kpi({ cls: 'k-brand', ico: '✨', label: 'New leads', value: k.new_leads, sub: `${k.won_from_new} booked · ${k.lost_from_new} lost`, href: `#/leads?days=${d.days}${qs}` })}
      ${kpi({ cls: 'k-gold', ico: '🏆', label: 'Bookings in period', value: k.won_in_period, sub: inrShort(k.won_value_in_period) })}
      ${kpi({ cls: 'k-ok', ico: '📈', label: 'Lead → booking', value: k.conversion * 100, fmt: 'pct', sub: k.avg_days_to_book != null ? `avg ${k.avg_days_to_book.toFixed(0)} days to book` : 'of new leads' })}
      ${kpi({ cls: 'k-teal', ico: '💼', label: 'Open pipeline', value: k.open_total, sub: `${inrShort(k.pipeline_value)} budget`, href: `#/leads?status=open${qs}` })}
      ${kpi({ cls: k.overdue ? 'k-danger' : 'k-ok', ico: '⏰', label: 'Overdue follow-ups', value: k.overdue, href: `#/leads?followup=overdue${qs}` })}
      ${kpi({ cls: k.stale ? 'k-warn' : 'k-ok', ico: '💤', label: `Untouched ${d.staleDays}+ days`, value: k.stale, href: `#/leads?stale=1${qs}` })}
      ${kpi({ cls: k.no_plan ? 'k-warn' : 'k-ok', ico: '🗓️', label: 'No next step planned', value: k.no_plan, href: `#/leads?followup=none${qs}` })}
      ${kpi({ cls: 'k-violet', ico: '📞', label: 'Interactions logged', value: k.activities, sub: 'calls, meetings, visits…' })}
    </div>

    <div class="card"><div class="card-title"><h2>💡 Insights</h2></div><ul class="insights">${buildInsights(d, { project }).map(([i, t]) => `<li><span class="i-ico">${i}</span><span>${t}</span></li>`).join('')}</ul></div>

    ${earningsCard(d.earnings, { project })}
    ${marginCard(d.earnings, { project })}

    ${showProjects ? `<div class="card"><div class="card-title"><h2>🏗️ Projects</h2><div class="btn-row"><a class="btn sm" href="#/projects">Manage</a>${scrollBtns('proj-strip', 'mobile-only')}</div></div>
      <div class="scroll-x" id="proj-strip">${d.projects.map(projectCard).join('')}</div></div>` : ''}

    <div class="card"><div class="card-title"><h2>🧑‍💼 Sales team scorecard</h2>${scrollBtns('scorecard')}</div>
      <p class="small muted">Discipline = share of open leads touched in the last ${d.staleDays} days <i>and</i> with a future follow-up planned. Win rate = booked ÷ closed in the period.</p>
      <div class="table-wrap sticky-first" id="scorecard"><table>
        <thead><tr><th>Sales person</th><th class="num">New / Open</th><th class="num">Interactions</th><th class="num">Site visits</th><th class="num">Stage moves</th><th class="num">Booked (value)</th><th class="num">Win rate</th><th class="num">Overdue / Untouched</th><th>Discipline</th><th>Last active</th></tr></thead>
        <tbody>${d.agents.map((a) => `<tr>
          <td><a href="#/leads?agent=${a.id}${project ? `&project=${encodeURIComponent(project)}` : ''}"><b>${esc(a.name)}</b></a>${a.active ? '' : ' <span class="chip grey">inactive</span>'}<div class="small muted">${esc(a.phone)}</div></td>
          <td class="num">${a.new_leads} / ${a.open_leads}</td><td class="num">${a.activities}</td><td class="num">${a.site_visits}</td><td class="num">${a.stage_moves}</td>
          <td class="num"><b>${a.won}</b><div class="small muted">${inrShort(a.won_value)}</div></td><td class="num">${pct(a.conversion)}</td>
          <td class="num">${a.overdue ? `<a class="chip danger" href="#/leads?agent=${a.id}&followup=overdue" title="Overdue follow-ups">${a.overdue}</a>` : '0'} / ${a.stale ? `<a class="chip warn" href="#/leads?agent=${a.id}&stale=1" title="Untouched leads">${a.stale}</a>` : '0'}</td>
          <td><span class="score ${scoreCls(a.discipline)}">${pct(a.discipline)}</span><div class="meter ${scoreCls(a.discipline)}"><span data-w="${(a.discipline ?? 0) * 100}"></span></div></td>
          <td class="nowrap small">${esc(timeAgo(a.last_activity_at))}<div class="muted">login ${esc(timeAgo(a.last_login_at))}</div></td></tr>`).join('') || '<tr><td colspan="10" class="empty">Add sales people in the Team page.</td></tr>'}</tbody>
      </table></div>
    </div>

    <div class="card"><div class="card-title"><h2>🚨 Needs attention</h2></div>
      <div class="tabs" id="alert-tabs"><button type="button" class="active" data-tab="overdue">Overdue (${d.alerts.overdue.length})</button><button type="button" data-tab="stale">Untouched (${d.alerts.stale.length})</button><button type="button" data-tab="hot">🔥 Hot (${d.alerts.hot.length})</button></div>
      <div class="tab-pane" data-pane="overdue">${alertList(d.alerts.overdue, 'overdue')}</div>
      <div class="tab-pane hidden" data-pane="stale">${alertList(d.alerts.stale, 'stale')}</div>
      <div class="tab-pane hidden" data-pane="hot">${alertList(d.alerts.hot, 'hot')}</div>
    </div>

    <div class="grid two">
      <div class="card"><div class="card-title"><h2>🔻 Sales funnel</h2></div><p class="small muted">Leads created in the period that reached each step.</p>
        ${bars(d.funnel, { extra: (r) => ` · ${pct(r.count / funnelTop)}` })}</div>
      <div class="card"><div class="card-title"><h2>📈 Daily trend</h2></div>${trendChart(d.trend)}</div>
      ${!project ? `<div class="card"><div class="card-title"><h2>🏗️ Leads by project</h2></div>${bars(d.breakdowns.project, { icon: (r) => projectLogo(projectByName(r.label), 20), extra: (r) => ` · ${r.won} 🎉` })}</div>` : ''}
      <div class="card"><div class="card-title"><h2>📣 Lead sources</h2></div><p class="small muted">Count · bookings</p>${bars(d.breakdowns.source, { extra: (r) => ` · ${r.won} 🎉` })}</div>
      <div class="card"><div class="card-title"><h2>⏳ Lead aging</h2></div><p class="small muted">Open leads by days since the last interaction.</p>${bars(d.aging, { cls: 'warn' })}
        <h2 class="small sub-h">Avg days spent at each stage</h2>${bars(d.velocity.filter((v) => v.samples).map((v) => ({ label: v.label, count: +v.avg_days.toFixed(1) })), { cls: 'gold' })}</div>
      <div class="card"><div class="card-title"><h2>💰 Customer income</h2></div>${bars(d.breakdowns.income, { cls: 'violet', extra: (r) => ` · ${r.won} 🎉` })}</div>
      <div class="card"><div class="card-title"><h2>🏠 Configuration demand</h2></div>${bars(d.breakdowns.configuration, { extra: (r) => ` · ${r.won} 🎉` })}</div>
      <div class="card"><div class="card-title"><h2>💼 Occupation</h2></div>${bars(d.breakdowns.occupation, { cls: 'violet' })}</div>
      <div class="card"><div class="card-title"><h2>🗓️ Buying timeline</h2></div>${bars(d.breakdowns.timeline)}</div>
      <div class="card"><div class="card-title"><h2>🌏 Nationality & gender</h2></div>${bars(d.breakdowns.nationality)}<div class="sub-h"></div>${bars(d.breakdowns.gender, { cls: 'gold' })}</div>
      <div class="card"><div class="card-title"><h2>❌ Why leads are lost</h2></div>${bars(d.breakdowns.lost_reason, { cls: 'grey' })}</div>
      <div class="card"><div class="card-title"><h2>🧩 Activity mix</h2></div>${bars(d.activityMix.map((a) => ({ label: activityLabel(a.type), count: a.count })), { cls: 'gold' })}</div>
    </div>`;
}
function wireDashboard(root) {
  $$('#alert-tabs button', root).forEach((b) => b.addEventListener('click', () => {
    $$('#alert-tabs button', root).forEach((x) => x.classList.toggle('active', x === b));
    $$('[data-pane]', root).forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== b.dataset.tab));
  }));
  wireScrollButtons(root);
}
const periodOptions = (days) => [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last 12 months'], ['3650', 'All time']]
  .map(([v, l]) => `<option value="${v}"${v === days ? ' selected' : ''}>${l}</option>`).join('');

async function viewDashboard(view) {
  await loadUsers();
  const qp = queryParams();
  const days = qp.get('days') || '30';
  const agent = qp.get('agent') || '';
  const project = qp.get('project') || '';
  const d = await api('GET', `/api/dashboard?days=${days}${agent ? `&agent=${agent}` : ''}${project ? `&project=${encodeURIComponent(project)}` : ''}`);
  view.innerHTML = `
    <div class="page-head"><h1>Dashboard</h1><span class="chip ok pulse">Live</span></div>
    <form class="toolbar" id="dash-filters">
      <select name="days">${periodOptions(days)}</select>
      <select name="agent"><option value="">👥 Whole team</option>${state.users.filter((u) => u.role === 'sales').map((u) => `<option value="${u.id}"${agent === String(u.id) ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
      <select name="project"><option value="">🏗️ All projects</option>${state.projects.map((p) => `<option${project === p.name ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    </form>${dashboardBody(d, { project, agent })}`;
  $('#dash-filters').addEventListener('change', (e) => {
    const f = formData(e.currentTarget);
    const p = new URLSearchParams({ days: f.days });
    if (f.agent) p.set('agent', f.agent);
    if (f.project) p.set('project', f.project);
    location.hash = `#/dashboard?${p}`;
  });
  wireDashboard(view);
}

// ================= Projects (admin) =================
function logoPicker(p = {}) {
  const meta = state.projectMeta;
  const color = p.logo_color ?? 0;
  const motif = p.logo_motif || 'towers';
  return `<div class="field full"><label>Project logo (unique colour + symbol)</label>
    <div class="logo-preview"><span id="logo-prev">${logoSvgWrap(color, motif, p.name)}</span><div class="small muted">Each project must have a different colour + symbol combination.<br>New projects get a unique logo automatically.</div></div>
    <div class="swatches">${[...Array(meta.colors).keys()].map((c) => `<label title="Colour ${c + 1}"><input type="radio" name="logo_color" value="${c}"${c === color ? ' checked' : ''}><span class="sw">${logoSvg(c, null)}</span></label>`).join('')}</div>
    <div class="motifs" id="motif-list"></div></div>`;
}
const logoSvgWrap = (c, m, name) => `<span class="p-logo s80">${logoSvg(c, m, name)}</span>`;
function wireLogoPicker(form, project) {
  const others = state.projects.filter((p) => p.id !== project?.id);
  const render = () => {
    const f = formData(form);
    const c = Number(f.logo_color ?? 0);
    const current = f.logo_motif || project?.logo_motif || 'towers';
    $('#motif-list', form).innerHTML = state.projectMeta.motifs.map((m) => {
      const taken = others.find((p) => p.logo_color === c && p.logo_motif === m);
      return `<label title="${esc(MOTIF_LABELS[m])}${taken ? ` – used by ${esc(taken.name)}` : ''}"><input type="radio" name="logo_motif" value="${m}"${m === current ? ' checked' : ''}${taken ? ' disabled' : ''}><span class="mt">${logoSvg(c, m)}</span></label>`;
    }).join('');
    const chosen = $('[name=logo_motif]:checked', form)?.value || current;
    $('#logo-prev', form).innerHTML = logoSvgWrap(c, chosen, f.name);
  };
  form.addEventListener('change', (e) => { if (e.target.name === 'logo_color' || e.target.name === 'logo_motif') render(); });
  render();
}
function projectForm(p = {}) {
  const meta = state.projectMeta;
  return `<div class="form-grid">
    ${field('name', 'Project name', { required: true, value: p.name, full: true })}
    ${field('location', 'Locality', { value: p.location, attrs: 'placeholder="e.g. Whitefield"' })}
    ${field('status', 'Status', { options: meta.statuses, value: p.status || 'Under construction' })}
    ${field('address', 'Site address', { value: p.address, full: true })}
    ${field('rera', 'RERA number', { value: p.rera })}
    ${field('possession', 'Possession (month)', { type: 'month', value: p.possession })}
    ${field('total_units', 'Total units / flats', { type: 'number', value: p.total_units ?? '', attrs: 'min="0" inputmode="numeric"' })}
    ${field('configurations', 'Configurations', { value: p.configurations, attrs: 'placeholder="e.g. 2 BHK, 3 BHK"' })}
    ${field('price_from', 'Price from (₹)', { type: 'number', value: p.price_from ?? '', hint: 'e.g. 8500000', attrs: 'min="0" inputmode="numeric"' })}
    ${field('price_to', 'Price to (₹)', { type: 'number', value: p.price_to ?? '', hint: 'e.g. 16500000', attrs: 'min="0" inputmode="numeric"' })}
    ${field('basic_rate', 'Basic rate (₹ per sq ft)', { type: 'number', value: p.basic_rate ?? '', hint: 'Flat list price = area (sq ft) × this rate. e.g. 7200', attrs: 'min="0" inputmode="numeric"' })}
    ${field('amenities', 'Amenities', { type: 'textarea', value: p.amenities, full: true })}
    ${field('description', 'Description', { type: 'textarea', value: p.description, full: true })}
    ${brochurePickerHtml(p)}
    ${logoPicker(p)}</div>`;
}
function openProjectModal(p, after) {
  let picker;
  let created = null;
  openModal({
    title: p ? `Edit ${p.name}` : 'Add project', submitLabel: p ? 'Save' : 'Create project',
    body: projectForm(p || {}),
    onOpen: (form) => { wireLogoPicker(form, p); moneyHint(form, 'price_from'); moneyHint(form, 'price_to'); picker = wireBrochurePicker(form, p || {}); },
    onSubmit: async (f) => {
      const target = p || created;
      // If the project was created but the brochure upload failed, a retry only re-sends the brochure.
      const saved = target ? await api('PUT', `/api/projects/${target.id}`, f) : await api('POST', '/api/projects', f);
      created = saved;
      if (picker?.changed) {
        try { await picker.save(saved.id); } catch (e) {
          await loadProjects();
          throw new Error(`Project saved, but the brochure upload failed: ${e.message}. Press Save to retry.`);
        }
      }
      await loadProjects();
      toast(p ? 'Project updated' : 'Project created 🏗️');
      after(saved);
    },
  });
}

async function viewProjects(view) {
  const qp = queryParams();
  const days = qp.get('days') || '30';
  await loadProjects();
  const d = await api('GET', `/api/dashboard?days=${days}`);
  const archived = state.projects.filter((p) => !p.active && !d.projects.some((x) => x.id === p.id));
  view.innerHTML = `
    <div class="page-head"><h1>Projects</h1><div class="btn-row"><button id="import-flats">📥 Import flats</button><button class="primary" id="add-project">➕ Add project</button></div></div>
    <form class="toolbar" id="proj-filters"><select name="days">${periodOptions(days)}</select></form>
    ${d.projects.length ? `<div class="grid two">${d.projects.map(projectCard).join('')}</div>` : '<div class="card empty">No projects yet. Add your first project to start tracking it.</div>'}
    ${archived.length ? `<div class="card"><h2>Archived</h2>${archived.map((p) => `<a class="btn sm" href="#/projects/${p.id}">${projectLogo(p, 20)} ${esc(p.name)}</a>`).join(' ')}</div>` : ''}`;
  $('#proj-filters').addEventListener('change', (e) => { location.hash = `#/projects?days=${formData(e.currentTarget).days}`; });
  $('#add-project').addEventListener('click', () => openProjectModal(null, (saved) => { location.hash = `#/projects/${saved.id}`; }));
  $('#import-flats').addEventListener('click', openImportFlats);
}

async function openImportFlats() {
  let presets = [];
  try { presets = (await api('GET', '/api/flat-presets')).presets; } catch (e) { return toast(e.message, true); }
  openModal({
    title: 'Import flats', submitLabel: 'Import flats',
    body: `<p class="small muted">Adds the project (if it doesn't exist yet) and all its flats as <b>available</b>. Flats already in the app are skipped.</p>
      ${field('preset', 'Flat list', { required: true, options: presets.map((p) => [p.key, `${p.name} – ${p.flats} flats`]), value: presets[0]?.key || '', hint: presets[0]?.source ? esc(presets[0].source) : '' })}
      ${field('existing', 'Existing flats', { required: true, options: [['keep', 'Keep all existing flats'], ['replace_all', 'Remove ALL existing flats in every project first']], value: 'keep',
        hint: 'Held, booked or paid flats are never removed — the import stops and lists them instead.' })}
      <div class="confirm-remove hidden">${field('confirm', 'Type REMOVE to confirm deleting every existing flat', { attrs: 'autocomplete="off"' })}</div>`,
    onOpen: (form) => {
      const sel = $('[name=existing]', form);
      sel.addEventListener('change', () => $('.confirm-remove', form).classList.toggle('hidden', sel.value !== 'replace_all'));
    },
    onSubmit: async (f) => {
      const replace = f.existing === 'replace_all';
      if (replace && f.confirm !== 'REMOVE') throw new Error('Type REMOVE to confirm deleting all existing flats');
      const r = await api('POST', '/api/projects/import-flats', { preset: f.preset, replace_all: replace });
      toast(`${r.project}: ${r.created} flats added${r.skipped ? `, ${r.skipped} already there` : ''}${r.removed ? ` · ${r.removed} old flats removed` : ''} ✅`);
      await loadProjects();
      location.hash = `#/projects/${r.project_id}`;
    },
  });
}

function brochureCard(p) {
  const b = p.brochure;
  return `<div class="card"><div class="card-title"><h2>📄 Brochure</h2>
      <div class="btn-row">${b ? `<a class="btn sm" href="${b.download_url}" download>⬇️ Download</a>` : ''}
        <button class="sm primary" id="bro-manage">${b ? '🔁 Replace / change cover' : '📤 Upload brochure'}</button>
        ${b ? '<button class="sm danger" id="bro-remove">🗑️ Remove</button>' : ''}</div></div>
    ${b ? `<div class="bro-row">${b.cover_url ? `<a class="bro-thumb" href="${b.download_url}" download><img src="${b.cover_url}" alt="Brochure first page"></a>` : ''}
      <div class="small"><b>${esc(b.name)}</b><br>${esc(b.ext.toUpperCase())} · ${fmtBytes(b.size)} · uploaded ${esc(timeAgo(b.uploaded_at))}<br>
        ${b.downloads} download${b.downloads === 1 ? '' : 's'} from the website${p.active ? '' : '<br><span class="chip grey">Hidden on the website while the project is archived</span>'}</div></div>`
    : '<div class="empty small">No brochure yet. Upload a PDF, Word, PowerPoint, text or image file — its first page appears on the website with a download button.</div>'}</div>`;
}

async function viewProject(view, id) {
  await Promise.all([loadProjects(), loadUsers()]);
  const p = state.projects.find((x) => x.id === Number(id));
  if (!p) { view.innerHTML = '<div class="empty">Project not found.</div>'; return; }
  const qp = queryParams();
  const days = qp.get('days') || '90';
  const d = await api('GET', `/api/dashboard?days=${days}&project=${encodeURIComponent(p.name)}`);
  const all = await api('GET', `/api/dashboard?days=3650&project=${encodeURIComponent(p.name)}`);
  const stats = all.projects.find((x) => x.id === p.id) || { units_booked: 0, booked_value: 0, avg_deal: null, open_leads: 0, hot_leads: 0 };
  const earn = all.earnings.projects.find((x) => x.id === p.id);
  const [c1, c2] = LOGO_PALETTE[p.logo_color % LOGO_PALETTE.length];
  const dd = (k, v) => `<div><span class="k">${esc(k)}</span><span class="v">${v || '—'}</span></div>`;
  view.innerHTML = `
    <div class="card project-hero"><div class="tint" data-grad="${projectGradient(p)}"></div>
      <div class="hero-top">${projectLogo(p, 80)}
        <div class="hero-title"><h1>${esc(p.name)}</h1><div class="muted">📍 ${esc(p.location || 'Location not set')}</div></div>
        ${ring(stats.units_booked, p.total_units, { label: p.total_units ? `${stats.units_booked}/${p.total_units} sold` : 'units n/a', color: c1, color2: c2 })}
      </div>
      <div class="details">
        ${dd('Status', `<span class="chip">${esc(p.status)}</span>${p.active ? '' : ' <span class="chip grey">Archived</span>'}`)}${dd('Locality', esc(p.location))}
        ${dd('Address', esc(p.address))}${dd('RERA', esc(p.rera))}
        ${dd('Possession', fmtMonth(p.possession))}${dd('Configurations', esc(p.configurations))}
        ${dd('Price range', p.price_from ? `${inrShort(p.price_from)}${p.price_to ? ` – ${inrShort(p.price_to)}` : '+'}` : '')}${stats.available == null ? dd('Units left', p.total_units ? String(Math.max(p.total_units - stats.units_booked, 0)) : '') : dd('On hold / booked', `${earn?.hold ?? 0} / ${earn?.booked ?? stats.units_booked}`)}
        ${dd('Basic rate', p.basic_rate ? `${inr(p.basic_rate)} / sq ft` : 'Not set')}${dd('Flats available', stats.available != null ? `${stats.available} of ${stats.total_units}` : '')}
        ${dd('Estimated earnings (all flats)', earn ? inrShort(earn.estimated) : '')}${dd('Actual earnings (bookings)', earn ? `${inrShort(earn.actual)}${earn.achieved != null ? ` · ${pct(earn.achieved)} achieved` : ''}` : inrShort(stats.booked_value))}
        ${dd('Avg booking value', stats.avg_deal ? inrShort(stats.avg_deal) : '')}${dd('Discount vs list price', earn?.discount != null ? pct(earn.discount) : '')}
        ${dd('💼 How you earn', earn?.margin ? esc(marginRule(earn.margin)) : '<a href="#" data-margin>Set up margin</a>')}${dd('💼 Margin earned / estimated', earn?.margin ? `${inrShort(earn.margin.earned)} / ${inrShort(earn.margin.estimated)}` : '')}
        ${dd('Amenities', esc(p.amenities))}${dd('Description', esc(p.description))}
      </div>
      <div class="btn-row mt">
        <a class="btn primary" href="#/flats?project=${p.id}">🏢 View flats</a>
        <a class="btn" href="#/leads?project=${encodeURIComponent(p.name)}">👥 View leads</a>
        <button id="edit-project">✏️ Edit project</button>
        <button id="margin-project">💼 Margin settings</button>
        <button id="toggle-project">${p.active ? '🗄️ Archive' : '♻️ Restore'}</button>
        <button class="danger" id="delete-project">🗑️ Delete</button>
      </div>
    </div>
    ${brochureCard(p)}
    <form class="toolbar" id="proj-dash-filters"><select name="days">${periodOptions(days)}</select></form>
    ${dashboardBody(d, { project: p.name })}`;
  $('#proj-dash-filters').addEventListener('change', (e) => { location.hash = `#/projects/${p.id}?days=${formData(e.currentTarget).days}`; });
  const openMargin = () => openMarginModal(p, () => { if (qp.get('margin')) location.hash = `#/projects/${p.id}?days=${days}`; else router(); });
  $('#margin-project').addEventListener('click', openMargin);
  $('[data-margin]', view)?.addEventListener('click', (e) => { e.preventDefault(); openMargin(); });
  if (qp.get('margin') === '1') openMargin();
  $('#bro-manage')?.addEventListener('click', () => openModal({
    title: p.brochure ? 'Replace brochure' : 'Upload brochure', submitLabel: 'Save brochure',
    body: brochurePickerHtml(p),
    onOpen: (form) => { form.picker = wireBrochurePicker(form, p); },
    onSubmit: async (_f, form) => {
      if (!form.picker.changed) throw new Error('Choose a brochure file or a cover image');
      await form.picker.save(p.id);
      await loadProjects(); toast('Brochure saved 📄'); router();
    },
  }));
  $('#bro-remove')?.addEventListener('click', async () => {
    if (!(await confirmModal('Remove brochure?', `Remove the brochure from ${p.name}? It will disappear from the website.`, 'Remove'))) return;
    try { await api('DELETE', `/api/projects/${p.id}/brochure`); await loadProjects(); toast('Brochure removed'); router(); } catch (e) { toast(e.message, true); }
  });
  $('#edit-project').addEventListener('click', () => openProjectModal(p, () => router()));
  $('#toggle-project').addEventListener('click', async () => {
    try { await api('PUT', `/api/projects/${p.id}`, { active: !p.active }); await loadProjects(); toast(p.active ? 'Project archived' : 'Project restored'); router(); } catch (e) { toast(e.message, true); }
  });
  $('#delete-project').addEventListener('click', async () => {
    if (!(await confirmModal('Delete project?', `Permanently delete ${p.name} and all its flats? This cannot be undone.`, 'Delete'))) return;
    try {
      let r;
      try {
        r = await api('DELETE', `/api/projects/${p.id}`);
      } catch (e) {
        if (!e.data?.needsForce) throw e;
        if (!(await confirmModal('Customers are linked to this project', `${e.data.leads} lead(s) belong to ${p.name}. Delete the project and its flats anyway? The leads are kept with their history (any held/booked flat in this project is removed). Use 🗄️ Archive instead if you only want to hide it.`, 'Delete permanently'))) return;
        r = await api('DELETE', `/api/projects/${p.id}?force=1`);
      }
      await loadProjects();
      toast(r.message || 'Project deleted');
      location.hash = '#/projects';
    } catch (e) { toast(e.message, true); }
  });
  wireDashboard(view);
}

// ================= Flats (seat map) =================
const cfgShort = (c) => ({ Penthouse: 'PH', 'Villa / Row House': 'Villa' }[c] || String(c || '').replace(' BHK', 'B'));
const UNIT_STATUS = { available: ['Available', 'ok'], hold: ['On hold', 'warn'], booked: ['Booked', 'grey'], blocked: ['Blocked', 'grey'] };
const unitLabel = (u) => `${u.tower}-${u.unit_no}`;
const floorLabel = (f) => (f === 0 ? 'G' : `F${f}`);

function quoteText(u) {
  if (u.quoted_price == null) return '';
  const off = u.price ? u.price - u.quoted_price : 0;
  return ` · Negotiated <b>${inrShort(u.quoted_price)}</b>${off > 0 ? ` <span class="chip ok">${pct(off / u.price)} off · ${inrShort(off)} less</span>` : off < 0 ? ` <span class="chip">${inrShort(-off)} above list</span>` : ''}`;
}

// Negotiated / discounted price for a held flat: enter the final price or a discount %, either updates the other.
function openQuoteModal(u, after) {
  if (!u) return;
  const list = u.price || 0;
  const cur = u.quoted_price ?? '';
  const curPct = list && u.quoted_price != null ? +((1 - u.quoted_price / list) * 100).toFixed(2) : '';
  openModal({
    title: `Negotiate price · ${u.project_name ? `${u.project_name} ` : ''}${unitLabel(u)}`,
    submitLabel: 'Save negotiated price', submitClass: 'primary',
    body: `<p class="small">List price <b>${list ? inr(list) : 'not set'}</b>${list ? ` (${u.area_sqft} sq ft)` : ''}</p>
      ${list ? field('discount_pct', 'Discount (%)', { type: 'number', value: curPct, attrs: 'min="0" max="99.99" step="0.01" inputmode="decimal"' }) : ''}
      ${field('price', 'Negotiated / final price (₹)', { type: 'number', required: true, value: cur, hint: ' ', attrs: 'min="1" inputmode="numeric"' })}
      ${field('note', 'Notes (what was offered, approvals, conditions)', { type: 'textarea', value: u.quote_note || '' })}
      ${u.quoted_price != null ? '<button type="button" class="sm danger" data-q="clear">Remove negotiated price</button>' : ''}`,
    onOpen: (form) => {
      const price = $('[name=price]', form);
      const disc = $('[name=discount_pct]', form);
      const hint = $('#h-price', form);
      const update = () => {
        const v = Number(price.value);
        hint.textContent = list && v ? (v < list ? `${pct(1 - v / list)} discount — ${inrShort(list - v)} below list` : v > list ? `${inrShort(v - list)} above list price` : 'Same as list price') : (v ? `= ${inrShort(v)}` : '');
      };
      disc?.addEventListener('input', () => { const d = Number(disc.value); if (d > 0 && d < 100) price.value = Math.round(list * (1 - d / 100)); update(); });
      price.addEventListener('input', () => { const v = Number(price.value); if (disc) disc.value = v && list ? +((1 - v / list) * 100).toFixed(2) : ''; update(); });
      update();
      $('[data-q=clear]', form)?.addEventListener('click', async () => {
        try { await api('POST', `/api/units/${u.id}/quote`, { price: null }); modal.close(); toast('Negotiated price removed'); after(); } catch (e) { toast(e.message, true); }
      });
    },
    onSubmit: async (f) => {
      await api('POST', `/api/units/${u.id}/quote`, { price: Number(f.price), note: f.note });
      toast('Negotiated price saved');
      after();
    },
  });
}

function flatCard(l, units, proj) {
  const open = l.status === 'open';
  const held = units.find((u) => u.status === 'hold');
  const rows = units.map((u) => `<div class="flat-line">
      <div><b>${esc(u.project_name)} · ${esc(unitLabel(u))}</b> <span class="chip ${UNIT_STATUS[u.status][1]}">${UNIT_STATUS[u.status][0]}</span>
        <div class="small muted">${esc(u.configuration)} · ${u.area_sqft} sq ft${u.dimensions ? ` · ${esc(u.dimensions)}` : ''}${u.facing ? ` · ${esc(u.facing)} facing` : ''}</div>
        <div class="small">List price <b>${inrShort(u.price)}</b>${u.status === 'hold' || !u.deal_value ? quoteText(u) : ''}${u.deal_value ? ` · Booked at <b>${inrShort(u.deal_value)}</b>` : ''}${u.status === 'hold' ? ` · hold ends ${esc(timeAgo(u.hold_until))}` : ''}</div>
        ${u.quote_note && u.status === 'hold' ? `<div class="small muted">💬 ${esc(u.quote_note)}</div>` : ''}</div>
      ${u.status === 'hold' && open ? `<div class="btn-row"><button class="sm ok" data-act="won" data-unit="${u.id}">🎉 Book this flat</button><button class="sm" data-act="quote" data-unit="${u.id}">🏷️ ${u.quoted_price != null ? 'Edit negotiated price' : 'Negotiate price'}</button><button class="sm" data-act="release" data-unit="${u.id}">🔓 Release</button></div>` : ''}
    </div>`).join('');
  const chooseLink = proj ? `#/flats?project=${proj.id}&lead=${l.id}${l.configuration ? `&config=${encodeURIComponent(l.configuration)}` : ''}` : '#/flats';
  return `<div class="card"><div class="card-title"><h2>🏢 Flat</h2>${open && !held ? `<a class="btn sm primary" href="${chooseLink}">Choose / hold a flat</a>` : ''}</div>
    ${rows || `<div class="empty small">${open ? 'No flat selected yet. Use “Choose / hold a flat” to reserve one for 48 hours.' : 'No flat linked.'}</div>`}</div>`;
}

async function openBookingModal(l, proj, unitId, after) {
  let units = [];
  if (proj) units = (await api('GET', `/api/projects/${proj.id}/units`)).units;
  const choices = units.filter((u) => u.status === 'available' || (u.status === 'hold' && u.lead_id === l.id))
    .sort((a, b) => (b.status === 'hold') - (a.status === 'hold') || (b.configuration === l.configuration) - (a.configuration === l.configuration) || a.tower.localeCompare(b.tower) || a.floor - b.floor);
  const pre = choices.find((u) => u.id === unitId) || choices.find((u) => u.status === 'hold');
  const offer = (u) => u?.quoted_price ?? u?.price;
  const body = choices.length
    ? field('unit_id', 'Flat being booked', { required: true, value: pre?.id ?? '', options: choices.map((u) => [u.id, `${unitLabel(u)} · ${u.configuration} · ${u.area_sqft} sq ft · ${inrShort(u.price)}${u.quoted_price != null ? ` → negotiated ${inrShort(u.quoted_price)}` : ''}${u.status === 'hold' ? ' (held for this customer)' : ''}`]) })
      + '<div class="hint small muted" id="list-price"></div>'
    : field('unit', 'Flat / unit number', { required: true, attrs: 'placeholder="e.g. Tower B – 1204"' });
  openModal({
    title: 'Mark as booked 🎉', submitLabel: 'Confirm booking', submitClass: 'ok',
    body: body + field('deal_value', 'Actual booking value (₹)', { type: 'number', required: true, value: offer(pre) ?? l.budget ?? '', hint: ' ', attrs: 'inputmode="numeric" min="1"' })
      + field('note', 'Notes (payment plan, token amount…)', { type: 'textarea' }),
    onOpen: (form) => {
      const sel = $('[name=unit_id]', form);
      const val = $('[name=deal_value]', form);
      const info = $('#list-price', form);
      const hint = $('#h-deal_value', form);
      const update = () => {
        const u = choices.find((x) => x.id === Number(sel?.value));
        if (info) info.textContent = u ? `List price ${inr(u.price)} (${u.area_sqft} sq ft × ${inr(u.rate)}/sq ft)${u.quoted_price != null ? ` · negotiated ${inr(u.quoted_price)}` : ''}` : '';
        const v = Number(val.value);
        hint.textContent = u && v ? (v < u.price ? `${pct(1 - v / u.price)} discount (${inrShort(u.price - v)} below list)` : v > u.price ? `${inrShort(v - u.price)} above list price` : 'At list price') : (v ? `= ${inrShort(v)}` : '');
      };
      sel?.addEventListener('change', () => { const u = choices.find((x) => x.id === Number(sel.value)); if (u) val.value = offer(u); update(); });
      val.addEventListener('input', update);
      update();
    },
    onSubmit: async (f) => {
      await api('POST', `/api/leads/${l.id}/close`, { ...f, unit_id: f.unit_id ? Number(f.unit_id) : undefined, result: 'won' });
      toast('Booking recorded 🎉');
      after();
    },
  });
}

async function viewFlats(view) {
  const qp = queryParams();
  const admin = state.me.role === 'admin';
  await loadProjects();
  const projects = state.projects.filter((p) => p.active || admin);
  if (!projects.length) {
    view.innerHTML = `<div class="page-head"><h1>🏢 Flats</h1></div><div class="card empty">No projects yet.${admin ? ' Add a project first under Projects.' : ''}</div>`;
    return;
  }
  const pid = projects.some((p) => p.id === Number(qp.get('project'))) ? Number(qp.get('project')) : projects[0].id;
  const leadId = qp.get('lead') ? Number(qp.get('lead')) : null;
  const [data, leadRes] = await Promise.all([
    api('GET', `/api/projects/${pid}/units`),
    leadId ? api('GET', `/api/leads/${leadId}`).catch(() => null) : null,
  ]);
  const lead = leadRes?.lead?.status === 'open' ? leadRes.lead : null;
  const p = data.project;
  const units = data.units;
  const towers = [...new Set(units.map((u) => u.tower))];
  const tower = towers.includes(qp.get('tower')) ? qp.get('tower') : towers[0];
  const cfgStats = new Map();
  for (const u of units) {
    const c = cfgStats.get(u.configuration) || { cfg: u.configuration, total: 0, available: 0, min: Infinity, max: 0 };
    c.total++; if (u.status === 'available') c.available++;
    c.min = Math.min(c.min, u.area_sqft); c.max = Math.max(c.max, u.area_sqft);
    cfgStats.set(u.configuration, c);
  }
  const configs = [...cfgStats.values()].sort((a, b) => a.min - b.min);
  const cfg = configs.some((c) => c.cfg === qp.get('config')) ? qp.get('config') : '';
  const onlyAvail = qp.get('avail') === '1';
  const link = (changes) => {
    const q = new URLSearchParams(qp);
    for (const [k, v] of Object.entries(changes)) { if (v === '' || v == null) q.delete(k); else q.set(k, v); }
    return `#/flats?${q}`;
  };
  const count = (st) => units.filter((u) => u.status === st).length;
  const tu = units.filter((u) => u.tower === tower);
  const floors = [...new Set(tu.map((u) => u.floor))].sort((a, b) => b - a);
  const seat = (u) => {
    const dim = (cfg && u.configuration !== cfg) || (onlyAvail && u.status !== 'available');
    return `<button type="button" class="seat st-${u.status}${u.mine ? ' mine' : ''}${dim ? ' dim' : ''}" data-unit="${u.id}"
      title="${esc(unitLabel(u))} · ${esc(u.configuration)} · ${u.area_sqft} sq ft · ${esc(UNIT_STATUS[u.status][0])}"><b>${esc(cfgShort(u.configuration))}</b><span>${esc(u.unit_no)}</span><i>${u.area_sqft} ft²</i></button>`;
  };
  const rowHtml = (f) => {
    const row = tu.filter((u) => u.floor === f).sort((a, b) => a.unit_no.localeCompare(b.unit_no, undefined, { numeric: true }));
    const half = Math.ceil(row.length / 2);
    return `<div class="seat-row"><div class="floor-lbl">${floorLabel(f)}</div><div class="seats">${row.slice(0, half).map(seat).join('')}${row.length > 1 ? '<span class="aisle" title="Lift lobby / corridor"></span>' : ''}${row.slice(half).map(seat).join('')}</div></div>`;
  };
  view.innerHTML = `
    <div class="page-head"><h1>🏢 Flats</h1>${admin ? '<button class="primary" id="gen-flats">➕ Add flats</button>' : ''}</div>
    ${lead ? `<div class="card select-banner">🎯 Choosing a flat for <b>${esc(lead.full_name)}</b>${lead.configuration ? ` (wants ${esc(lead.configuration)})` : ''} — tap a green flat to hold it for 48 hours. <a href="#/leads/${lead.id}">Cancel</a></div>` : ''}
    <div class="proj-tabs">${projects.map((pr) => `<a class="proj-tab${pr.id === pid ? ' active' : ''}" href="${link({ project: pr.id, tower: '', config: '' })}">${projectLogo(pr, 28)}<span>${esc(pr.name)}</span></a>`).join('')}</div>
    <div class="card">
      <div class="card-title"><h2>${projectLogo(p, 28)} ${esc(p.name)}</h2><div class="btn-row">${projects.find((x) => x.id === pid)?.brochure ? `<a class="btn sm" href="${projects.find((x) => x.id === pid).brochure.download_url}" download>📄 Brochure</a>` : ''}<span class="chip gold">${p.basic_rate ? `${inr(p.basic_rate)} / sq ft` : 'Rate not set'}</span></div></div>
      ${units.length ? `
      <div class="flat-stats">
        <div><span>Total flats</span><b>${units.length}</b></div><div class="ok"><span>Available</span><b>${count('available')}</b></div>
        <div class="warn"><span>On hold</span><b>${count('hold')}</b></div><div class="grey"><span>Booked</span><b>${count('booked')}</b></div>
        <div><span>Blocked</span><b>${count('blocked')}</b></div>
      </div>
      <div class="cfg-chips">
        <a class="btn sm cfg-chip${cfg ? '' : ' active'}" href="${link({ config: '' })}">All types</a>
        ${configs.map((c) => `<a class="btn sm cfg-chip${cfg === c.cfg ? ' active' : ''}" href="${link({ config: c.cfg })}"><b>${esc(c.cfg)}</b> · ${c.available}/${c.total} free · ${c.min === c.max ? c.min : `${c.min}–${c.max}`} sq ft</a>`).join('')}
        <a class="btn sm cfg-chip${onlyAvail ? ' active' : ''}" href="${link({ avail: onlyAvail ? '' : '1' })}">${onlyAvail ? '✓ ' : ''}Only available</a>
      </div>
      <div class="legend-row"><span><i class="lg st-available"></i>Available</span><span><i class="lg st-hold"></i>On hold</span><span><i class="lg st-booked"></i>Booked</span><span><i class="lg st-blocked"></i>Blocked</span><span><i class="lg mine-lg"></i>Your customer</span></div>
      ${towers.length > 1 ? `<div class="tabs mt">${towers.map((t) => `<a class="btn${t === tower ? ' active' : ''}" href="${link({ tower: t })}">Tower ${esc(t)} · ${units.filter((u) => u.tower === t && u.status === 'available').length} free</a>`).join('')}</div>` : ''}
      <div class="seatmap-wrap"><div class="seatmap"><div class="seat-row head"><div class="floor-lbl"></div><div class="building-top">🏢 Tower ${esc(tower)} · top floor ↑</div></div>${floors.map(rowHtml).join('')}<div class="seat-row"><div class="floor-lbl"></div><div class="entrance">🚪 Entrance / lobby</div></div></div></div>
      ` : `<div class="empty">No flats added for this project yet.${admin ? ' Click “➕ Add flats” to create the floor plan.' : ''}</div>`}
    </div>`;

  const byId = (uid) => units.find((u) => u.id === uid);
  $$('.seat', view).forEach((b) => b.addEventListener('click', () => openUnitModal(byId(Number(b.dataset.unit)), p, lead, data.facings, units)));
  $('#gen-flats')?.addEventListener('click', () => openGenerateModal(p, towers, data.facings));
  // keep the selected tower/filters while scrolling the map into view
  if (qp.get('unit')) { const u = byId(Number(qp.get('unit'))); if (u) openUnitModal(u, p, lead, data.facings, units); }
}

async function openUnitModal(u, p, lead, facings, allUnits = []) {
  const admin = state.me.role === 'admin';
  const dd = (k, v) => `<div><span class="k">${esc(k)}</span><span class="v">${v || '—'}</span></div>`;
  const canRelease = u.status === 'hold' && (admin || u.mine);
  let leadOptions = [];
  if (u.status === 'available' && !lead) {
    const open = await api('GET', '/api/leads?status=open');
    const holding = Object.fromEntries(allUnits.filter((x) => x.status === 'hold' && x.lead_id).map((x) => [x.lead_id, unitLabel(x)]));
    leadOptions = open.sort((a, b) => !!holding[a.id] - !!holding[b.id] || (b.project === p.name) - (a.project === p.name) || (b.configuration === u.configuration) - (a.configuration === u.configuration))
      .map((l) => [l.id, `${l.full_name} · ${l.phone}${l.configuration ? ` · wants ${l.configuration}` : ''}${admin ? ` · ${l.assigned_name}` : ''}${holding[l.id] ? ` · already holding ${holding[l.id]}` : ''}`]);
  }
  const body = `
    <div class="unit-head"><span class="seat big st-${u.status}"><b>${esc(cfgShort(u.configuration))}</b><span>${esc(u.unit_no)}</span></span>
      <div><div class="unit-price">${inrShort(u.price)}</div><div class="small muted">List price · ${u.area_sqft} sq ft × ${inr(u.rate)}/sq ft${u.rate_override ? ' (custom rate)' : ''}</div></div></div>
    <div class="details">
      ${dd('Flat', `${esc(p.name)} · Tower ${esc(u.tower)} · ${esc(u.unit_no)}`)}${dd('Floor', u.floor === 0 ? 'Ground' : String(u.floor))}
      ${dd('Configuration', esc(u.configuration))}${dd('Super built-up area', `${u.area_sqft} sq ft`)}
      ${dd('Dimensions', esc(u.dimensions))}${dd('Facing', esc(u.facing))}
      ${dd('Status', `<span class="chip ${UNIT_STATUS[u.status][1]}">${UNIT_STATUS[u.status][0]}</span>`)}
      ${u.status === 'hold' ? dd('Held by', `${esc(u.held_by_name || '—')} · ends ${esc(timeAgo(u.hold_until))}`) : ''}
      ${u.lead_name ? dd('Customer', `<a href="#/leads/${u.lead_id}">${esc(u.lead_name)}</a>`) : ''}
      ${u.status === 'hold' && u.quoted_price != null ? dd('Negotiated price', `${inrShort(u.quoted_price)}${u.price && u.quoted_price < u.price ? ` (${pct(1 - u.quoted_price / u.price)} off)` : ''}${u.quote_note ? ` · ${esc(u.quote_note)}` : ''}`) : ''}
      ${u.status === 'booked' && u.deal_value ? dd('Booked at', `${inrShort(u.deal_value)}${u.price ? ` (${u.deal_value < u.price ? `${pct(1 - u.deal_value / u.price)} below list` : 'at/above list'})` : ''}`) : ''}
      ${admin && u.margin != null ? dd('💼 Your margin', `<b>${inrShort(u.margin)}</b> <span class="small muted">at ${esc(u.margin_basis)}</span>`) : ''}
    </div>
    ${u.status === 'available' ? (lead
      ? `<p class="small mt">Hold this flat for <b>${esc(lead.full_name)}</b> for 48 hours?</p>`
      : `<div class="mt">${field('lead_id', 'Hold for customer (48 hours)', { options: leadOptions, hint: leadOptions.length ? 'Only your open customers are listed.' : 'No open customers.' })}</div>`) : ''}
    <div class="btn-row mt">
      ${canRelease ? '<button type="button" data-u="release">🔓 Release hold</button>' : ''}
      ${u.status === 'hold' && u.lead_id && (admin || u.mine) ? `<button type="button" data-u="quote">🏷️ ${u.quoted_price != null ? 'Edit negotiated price' : 'Negotiate price'}</button>` : ''}
      ${u.status === 'hold' && u.lead_id && (admin || u.mine) ? `<a class="btn ok" href="#/leads/${u.lead_id}?book=${u.id}">🎉 Book now</a>` : ''}
      ${admin ? '<button type="button" data-u="edit">✏️ Edit flat</button>' : ''}
      ${admin && u.status === 'available' ? '<button type="button" data-u="block">⛔ Block</button>' : ''}
      ${admin && u.status === 'blocked' ? '<button type="button" data-u="unblock">✅ Unblock</button>' : ''}
      ${admin && ['available', 'blocked'].includes(u.status) ? '<button type="button" class="danger" data-u="delete">🗑️ Delete</button>' : ''}
    </div>`;
  const refresh = () => { modal.close(); router(); };
  openModal({
    title: `Flat ${unitLabel(u)}`,
    body,
    submitLabel: lead ? `Hold for ${lead.full_name.split(' ')[0]}` : 'Hold flat',
    submitClass: 'primary',
    onSubmit: u.status === 'available' ? async (f) => {
      const leadId = lead?.id || Number(f.lead_id);
      if (!leadId) throw new Error('Choose the customer to hold this flat for');
      await api('POST', `/api/units/${u.id}/hold`, { lead_id: leadId });
      toast(`Flat ${unitLabel(u)} is on hold for 48 hours`);
      if (lead) { location.hash = `#/leads/${lead.id}`; return; }
      router();
    } : null,
    onOpen: (form) => {
      $$('[data-u]', form).forEach((b) => b.addEventListener('click', async () => {
        try {
          const act = b.dataset.u;
          if (act === 'release') { await api('POST', `/api/units/${u.id}/release`, {}); toast('Hold released'); refresh(); }
          if (act === 'block' || act === 'unblock') { await api('PUT', `/api/units/${u.id}`, { status: act === 'block' ? 'blocked' : 'available' }); toast(act === 'block' ? 'Flat blocked' : 'Flat available again'); refresh(); }
          if (act === 'delete') { await api('DELETE', `/api/units/${u.id}`); toast('Flat deleted'); refresh(); }
          if (act === 'edit') openUnitEditModal(u, facings);
          if (act === 'quote') openQuoteModal({ ...u, project_name: p.name }, () => router());
        } catch (e) { toast(e.message, true); }
      }));
    },
  });
}

function unitFields(prefix, v = {}, facings = []) {
  const cfgs = [...state.meta.options.configurations, 'Penthouse'];
  return `${field(`${prefix}configuration`, 'Configuration', { required: true, options: cfgs, value: v.configuration || '' })}
    ${field(`${prefix}area_sqft`, 'Area (sq ft)', { type: 'number', required: true, value: v.area_sqft ?? '', attrs: 'min="100" inputmode="numeric"' })}
    ${field(`${prefix}dimensions`, 'Dimensions', { value: v.dimensions || '', attrs: `placeholder="e.g. 45' x 36'"` })}
    ${field(`${prefix}facing`, 'Facing', { options: facings, value: v.facing || '' })}`;
}

function openUnitEditModal(u, facings) {
  openModal({
    title: `Edit flat ${unitLabel(u)}`,
    body: `<div class="form-grid">${unitFields('', u, facings)}
      ${field('rate_override', 'Custom rate (₹/sq ft)', { type: 'number', value: u.rate_override ?? '', hint: 'Leave empty to use the project basic rate (e.g. add floor-rise or corner premium here)', attrs: 'min="0" inputmode="numeric"', full: true })}</div>`,
    onSubmit: async (f) => {
      await api('PUT', `/api/units/${u.id}`, { ...f, rate_override: f.rate_override === '' ? null : f.rate_override });
      toast('Flat updated');
      router();
    },
  });
}

function openGenerateModal(p, towers, facings) {
  const next = String.fromCharCode(Math.max(64, ...towers.map((t) => t.charCodeAt(0))) + 1);
  const layoutRows = (n, prev = []) => [...Array(n).keys()].map((i) => `<fieldset class="layout-row"><legend>Flat ${String(i + 1).padStart(2, '0')} on every floor</legend>
    <div class="form-grid">${unitFields(`l${i}_`, prev[i] || { configuration: i % 2 ? '3 BHK' : '2 BHK', area_sqft: i % 2 ? 1600 : 1180 }, facings)}</div></fieldset>`).join('');
  openModal({
    title: `Add flats – ${p.name}`, submitLabel: 'Create flats',
    body: `<p class="small muted">Creates the same layout on every floor in the range. Flat numbers are floor + position, e.g. floor 12 → 1201, 1202… (ground floor = G01). Existing flats are skipped.</p>
      <div class="form-grid">
        ${field('tower', 'Tower / block name', { required: true, value: towers.length ? next : 'A' })}
        ${field('per_floor', 'Flats per floor', { type: 'number', required: true, value: 4, attrs: 'min="1" max="20"' })}
        ${field('floor_from', 'From floor (0 = ground)', { type: 'number', required: true, value: 1, attrs: 'min="0" max="150"' })}
        ${field('floor_to', 'To floor', { type: 'number', required: true, value: 10, attrs: 'min="0" max="150"' })}
      </div><div id="layout-rows">${layoutRows(4)}</div>`,
    onOpen: (form) => {
      const n = $('[name=per_floor]', form);
      n.addEventListener('change', () => {
        const count = Math.min(Math.max(Number(n.value) || 1, 1), 20);
        const f = formData(form);
        const prev = [...Array(count).keys()].map((i) => ({ configuration: f[`l${i}_configuration`], area_sqft: f[`l${i}_area_sqft`], dimensions: f[`l${i}_dimensions`], facing: f[`l${i}_facing`] }));
        $('#layout-rows', form).innerHTML = layoutRows(count, prev);
      });
    },
    onSubmit: async (f) => {
      const count = Math.min(Math.max(Number(f.per_floor) || 1, 1), 20);
      const layout = [...Array(count).keys()].map((i) => ({ configuration: f[`l${i}_configuration`], area_sqft: f[`l${i}_area_sqft`], dimensions: f[`l${i}_dimensions`], facing: f[`l${i}_facing`] }));
      const r = await api('POST', `/api/projects/${p.id}/units/generate`, { tower: f.tower, floor_from: Number(f.floor_from), floor_to: Number(f.floor_to), layout });
      toast(`${r.created} flats created${r.skipped ? ` (${r.skipped} already existed)` : ''}`);
      location.hash = `#/flats?project=${p.id}&tower=${encodeURIComponent(f.tower)}`;
      if (location.hash === `#/flats?project=${p.id}&tower=${encodeURIComponent(f.tower)}`) router();
    },
  });
}

// ================= Earnings =================
function monthChart(monthly) {
  const W = 600; const H = 190; const pad = 22;
  const max = Math.max(...monthly.map((m) => m.value), 1);
  const bw = (W - pad) / monthly.length;
  const y = (v) => H - pad - (v / max) * (H - pad * 2);
  const cols = monthly.map((m, i) => `<rect class="col" x="${pad + i * bw + bw * 0.2}" y="${y(m.value)}" width="${bw * 0.6}" height="${H - pad - y(m.value)}" rx="4" fill="url(#mg)"><title>${m.month}: ${inrShort(m.value)} (${m.count} booking${m.count === 1 ? '' : 's'})</title></rect>
    ${m.value ? `<text x="${pad + i * bw + bw / 2}" y="${y(m.value) - 5}" font-size="9.5" fill="currentColor" opacity=".75" text-anchor="middle">${inrShort(m.value).replace('₹', '')}</text>` : ''}
    <text x="${pad + i * bw + bw / 2}" y="${H - 5}" font-size="10" fill="currentColor" opacity=".6" text-anchor="middle">${new Date(`${m.month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short' })}</text>`).join('');
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Monthly earnings">
    <defs><linearGradient id="mg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0b429"/><stop offset="1" stop-color="#f97316" stop-opacity=".7"/></linearGradient></defs>
    <line x1="${pad}" y1="${H - pad}" x2="${W}" y2="${H - pad}" stroke="currentColor" stroke-opacity=".15"/>${cols}</svg></div>`;
}

function earningsCard(e, { project } = {}) {
  if (!e || !e.projects.length) return '';
  const t = e.totals;
  const rows = e.projects.map((r) => `<div class="earn-row">
      ${projectLogo(projectByName(r.name) || r, 44)}
      <div class="earn-main">
        <div class="earn-title"><b>${esc(r.name)}</b><span class="small muted">${r.basic_rate ? `${inr(r.basic_rate)}/sq ft · ` : ''}${r.booked}/${r.units} flats booked · ${r.available} available</span></div>
        <div class="earn-line"><span class="small">Earned vs estimated</span><div class="earn-bar"><span class="act" data-w="${r.estimated ? (r.actual / r.estimated) * 100 : 0}"></span></div>
          <span class="small"><b>${inrShort(r.actual)}</b> of ${inrShort(r.estimated)} · ${pct(r.achieved)}</span></div>
        <div class="earn-line"><span class="small">Sold flats: actual vs list</span><div class="earn-bar"><span class="list" data-w="100"></span><span class="act" data-w="${r.booked_list ? (r.booked_actual / r.booked_list) * 100 : 0}"></span></div>
          <span class="small">${inrShort(r.booked_actual)} vs ${inrShort(r.booked_list)}${r.discount != null ? ` · <b class="${r.discount > 0.05 ? 'neg' : ''}">${pct(r.discount)} discount</b>` : ''}</span></div>
      </div></div>`).join('');
  const agents = e.agents.filter((a) => a.list).map((a) => ({ label: a.name, count: +(a.discount * 100).toFixed(1), flats: a.flats, lost: a.list - a.actual }));
  return `<div class="card earn-card"><div class="card-title"><h2>💰 Earnings — actual vs estimated</h2>${!project ? '<a class="btn sm" href="#/flats">🏢 Flats</a>' : ''}</div>
    <p class="small muted">Estimated = every flat at its list price (area × rate per sq ft). Actual = real booking amounts. Discount = how far below list price the sold flats were booked.</p>
    <div class="earn-summary">
      ${ring(t.actual, t.estimated, { label: 'achieved', color: '#f0b429', color2: '#f97316' })}
      <div class="earn-stats">
        <div><span>Estimated earnings</span><b>${counter(t.estimated, 'inr')}</b></div>
        <div class="gold"><span>Actual earnings</span><b>${counter(t.actual, 'inr')}</b></div>
        <div><span>Earned in period</span><b>${counter(t.actual_period, 'inr')}</b></div>
        <div><span>Unsold stock value</span><b>${counter(t.remaining, 'inr')}</b></div>
        <div class="${t.discount > 0.05 ? 'neg' : ''}"><span>Discount vs list</span><b>${pct(t.discount)}</b><em>${t.booked_list ? `${inrShort(t.booked_list - t.booked_actual)} below list` : ''}</em></div>
        <div><span>Flats booked</span><b>${t.booked} / ${t.units}</b><em>${t.hold} on hold · ${t.available} free</em></div>
      </div>
    </div>
    <div class="earn-rows">${rows}</div>
    <div class="grid two mt">
      <div><h3>Monthly actual earnings</h3>${monthChart(e.monthly)}</div>
      <div><h3>Discount given by sales person</h3>${agents.length ? bars(agents, { cls: 'warn', extra: (r) => `% · ${r.flats} flat${r.flats > 1 ? 's' : ''} · ${inrShort(r.lost)}` }) : '<div class="empty small">No flats booked yet</div>'}</div>
    </div></div>`;
}

// ================= Margin (what Krish keeps) =================
function marginRule(m) {
  if (!m) return '';
  const main = m.mode === 'commission' ? `${m.value}% commission` : m.mode === 'fixed' ? `${inrShort(m.value)} per flat` : `bought at ${inr(m.value)}/sq ft`;
  return [main, m.incentive_pct ? `${m.incentive_pct}% sales incentive` : '', m.other_cost ? `${inrShort(m.other_cost)}/flat other costs` : ''].filter(Boolean).join(' · ');
}
function marginCard(e, { project } = {}) {
  const t = e?.margin;
  if (!t || !e.projects.length) return '';
  const setup = (p) => `<a class="btn sm" href="#/projects/${p.id}?margin=1">💼 Set up</a>`;
  if (!t.projects_set) {
    return `<div class="card earn-card"><div class="card-title"><h2>💼 Your margin</h2></div>
      <p class="small">Tell the app how you earn on each project — commission %, a fixed amount per flat, or your buying cost — and it will show your estimated and earned margin. Only you (admin) can see this.</p>
      <div class="btn-row">${t.projects_missing.map((p) => `<a class="btn sm" href="#/projects/${p.id}?margin=1">💼 ${esc(p.name)}</a>`).join('')}</div></div>`;
  }
  const rows = e.projects.filter((r) => r.margin).map((r) => { const m = r.margin; return `<div class="earn-row">
      ${projectLogo(projectByName(r.name) || r, 44)}
      <div class="earn-main">
        <div class="earn-title"><b>${esc(r.name)}</b><span class="small muted">${esc(marginRule(m))} · <a href="#/projects/${r.id}?margin=1">edit</a></span></div>
        <div class="earn-line"><span class="small">Margin earned vs estimated</span><div class="earn-bar"><span class="act" data-w="${m.estimated > 0 ? Math.min(100, (m.earned / m.estimated) * 100) : 0}"></span></div>
          <span class="small"><b>${inrShort(m.earned)}</b> of ${inrShort(m.estimated)} · ${inrShort(m.to_earn)} still to earn${m.lost ? ` · <b class="neg">${inrShort(m.lost)} lost to discounts</b>` : ''}</span></div>
        ${m.per_config.length ? `<div class="small muted">Per flat: ${m.per_config.map((c) => `<span class="chip">${esc(cfgShort(c.configuration))} ≈ ${c.min === c.max ? inrShort(c.min) : `${inrShort(c.min)}–${inrShort(c.max)}`}</span>`).join(' ')}</div>` : (r.basic_rate ? '' : '<div class="small muted">Set the project\'s basic rate (₹/sq ft) to see margin per flat.</div>')}
      </div></div>`; }).join('');
  return `<div class="card earn-card"><div class="card-title"><h2>💼 Your margin</h2><span class="chip grey">Only you can see this</span></div>
    <p class="small muted">Margin = what Krish Real Estate keeps after the rules you set per project (commission, fixed per flat or resale), minus sales incentives and other costs. Estimated = every flat sold at list price; earned = flats actually booked at their real amount.</p>
    <div class="earn-summary">
      ${ring(t.earned, t.estimated, { label: 'earned', color: '#10b981', color2: '#047857' })}
      <div class="earn-stats">
        <div><span>Estimated margin</span><b>${counter(t.estimated, 'inr')}</b><em>if every flat sells at list</em></div>
        <div class="gold"><span>Margin earned</span><b>${counter(t.earned, 'inr')}</b><em>${t.margin_pct != null ? `${pct(t.margin_pct)} of booked value` : 'no bookings yet'}</em></div>
        <div><span>Still to earn</span><b>${counter(t.to_earn, 'inr')}</b><em>unsold &amp; held flats</em></div>
        <div class="${t.lost ? 'neg' : ''}"><span>Lost to discounts</span><b>${counter(t.lost, 'inr')}</b></div>
      </div>
    </div>
    <div class="earn-rows">${rows}</div>
    ${t.projects_missing.length ? `<p class="small mt">Margin not set up yet: ${t.projects_missing.map((p) => `${esc(p.name)} ${setup(p)}`).join(' ')}</p>` : ''}
    ${!project ? `<div class="mt"><h3>Monthly margin earned</h3>${monthChart(t.monthly)}</div>` : ''}</div>`;
}
function openMarginModal(p, after) {
  api('GET', `/api/projects/${p.id}/margin`).then((m) => openModal({
    title: `💼 How you earn – ${p.name}`, submitLabel: 'Save margin',
    body: `<p class="small muted">Only you (admin) see margin. Change it any time — all figures update instantly.</p>
      ${field('mode', 'How do you earn on this project?', { required: true, options: Object.entries(m.modes), value: m.mode || 'commission' })}
      ${field('value', 'Value', { type: 'number', value: m.value ?? '', attrs: 'min="0" step="any" inputmode="decimal"', hint: ' ' })}
      <div class="form-grid">${field('incentive_pct', 'Sales-person incentive (% of your margin, optional)', { type: 'number', value: m.incentive_pct ?? '', attrs: 'min="0" max="100" step="any" inputmode="decimal"' })}
      ${field('other_cost', 'Other costs per flat ₹ (optional)', { type: 'number', value: m.other_cost ?? '', attrs: 'min="0" step="1" inputmode="numeric"', hint: 'Marketing, registration help, gifts…' })}</div>
      ${m.basic_rate ? '' : '<p class="warn-box small">This project has no basic rate (₹/sq ft) yet, so flat prices are ₹0. Set it in ✏️ Edit project to see real margin figures.</p>'}`,
    onOpen: (form) => {
      const sel = $('[name=mode]', form);
      const hint = $('#h-value', form);
      const sync = () => { hint.textContent = { commission: 'Commission % of each flat\'s selling price, e.g. 2', fixed: '₹ you earn per flat sold, e.g. 150000', resale: 'Your buying cost in ₹ per sq ft, e.g. 4200 (margin = selling price − cost)' }[sel.value] || ''; };
      sel.addEventListener('change', sync); sync();
    },
    onSubmit: async (f) => { await api('PUT', `/api/projects/${p.id}/margin`, f); toast('Margin saved ✅'); after?.(); },
  })).catch((e) => toast(e.message, true));
}

// ================= Integrations, calls & payments =================
const PLAT_SHORT = { '99acres': '99', magicbricks: 'MB', housing: 'H', nobroker: 'NB', facebook: 'f', instagram: 'IG', google_ads: 'G', website: '🌐', other: '•' };
const platBadge = (pf, name) => `<span class="plat-chip"><i class="plat plat-${esc(pf || 'other')}">${esc(PLAT_SHORT[pf] || '•')}</i>${esc(name || '')}</span>`;
const missingFields = (l) => [['gender', 'gender'], ['nationality', 'nationality'], ['occupation', 'occupation'], ['address', 'address']].filter(([k]) => !l[k]).map(([, n]) => n).concat(l.annual_income == null ? ['income'] : []);
const isIncomplete = (l) => l.status === 'open' && missingFields(l).length > 0;
const fmtDur = (sec) => (sec ? `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s` : '—');
const fmtTalk = (sec) => (sec >= 3600 ? `${Math.floor(sec / 3600)}h ${Math.round((sec % 3600) / 60)}m` : `${Math.round(sec / 60)}m`);
function responseTime(l) {
  const m = (parseDb(l.first_call_at) - parseDb(l.created_at)) / 60000;
  return m < 1 ? 'within a minute' : m < 60 ? `after ${Math.round(m)} min` : m < 1440 ? `after ${(m / 60).toFixed(1)} h` : `after ${Math.round(m / 1440)} days`;
}
const CALL_STATUS = { answered: ['Answered', 'ok'], missed: ['Missed', 'danger'], no_answer: ['No answer', 'warn'], busy: ['Busy', 'warn'], failed: ['Failed', 'grey'], initiated: ['Outcome pending', 'gold'] };
const callChip = (c) => `<span class="chip ${CALL_STATUS[c.status]?.[1] || 'grey'}">${CALL_STATUS[c.status]?.[0] || c.status}</span>`;
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast('Copied ✅'); } catch { prompt('Copy this:', t); }
}

async function trackedCall(lead, after) {
  const r = await api('POST', `/api/leads/${lead.id}/call`, {});
  if (r.mode === 'exotel') { toast('📞 Connecting… your phone rings first, then the customer. The call is recorded.'); return; }
  openCallOutcome(r.call_id, lead, after, r.tel);
}
function openCallOutcome(callId, lead, after, tel) {
  const d0 = new Date(Date.now() + 2 * 86400e3); d0.setHours(11, 0, 0, 0);
  openModal({
    title: `How did the call with ${lead?.full_name || 'the customer'} go?`, submitLabel: 'Save call',
    body: (tel ? `<a class="btn ok dial-btn" href="tel:${esc(tel)}">📱 Dial ${esc(tel)}</a><p class="small muted">Tap to call from your phone, then record the result below.</p>` : '')
      + field('status', 'Result', { required: true, options: [['answered', 'Spoke to the customer'], ['no_answer', 'No answer'], ['busy', 'Busy / cut the call'], ['failed', 'Wrong / switched-off number']], value: 'answered' })
      + `<div class="form-grid">${field('mins', 'Minutes', { type: 'number', value: 0, attrs: 'min="0" max="240" inputmode="numeric"' })}${field('secs', 'Seconds', { type: 'number', value: 0, attrs: 'min="0" max="59" inputmode="numeric"' })}</div>`
      + field('notes', 'What was discussed?', { type: 'textarea' })
      + field('next_follow_up', 'Next follow-up (optional)', { type: 'datetime-local', value: toLocalInput(d0) }),
    onSubmit: async (f) => {
      await api('PUT', `/api/calls/${callId}`, { status: f.status, duration_sec: Number(f.mins || 0) * 60 + Number(f.secs || 0), notes: f.notes, next_follow_up: f.next_follow_up ? new Date(f.next_follow_up).toISOString() : undefined });
      toast('Call logged ✅');
      after?.();
    },
  });
}
function callRow(c, { showLead = true, showAgent = true } = {}) {
  return `<li class="call-row">
    <span class="call-ico ${c.direction}">${c.direction === 'inbound' ? '↙' : '↗'}</span>
    <div class="call-main">
      <div class="call-top">${showLead ? (c.lead_id ? `<a href="#/leads/${c.lead_id}"><b>${esc(c.lead_name || c.customer_number)}</b></a>` : `<b>${esc(c.customer_number)}</b>`) : `<b>${c.direction === 'inbound' ? 'Inbound' : 'Outbound'} call</b>`}
        ${callChip(c)}<span class="small muted">${esc(fmtDateTime(c.started_at))}</span></div>
      <div class="small muted">${c.direction === 'inbound' ? 'Customer called' : 'Called'} ${esc(c.customer_number)}${showAgent ? ` · ${esc(c.user_name || (c.direction === 'inbound' ? 'nobody answered' : '—'))}` : ''} · ⏱ ${fmtDur(c.duration_sec)}${c.integration_name ? ` · via ${esc(c.integration_name)}` : ''}${c.provider === 'exotel' ? ' · 🎙 tracked line' : ''}</div>
      ${c.notes ? `<div class="small t-note">${esc(c.notes)}</div>` : ''}
      ${c.recording_url ? `<audio controls preload="none" src="${esc(c.recording_url)}"></audio>` : ''}
    </div></li>`;
}
function callAlerts(cl) {
  const pend = cl.pending || [];
  const un = cl.unreturned || [];
  if (!pend.length && !un.length) return '';
  return `<div class="card alert-card"><div class="card-title"><h2>📵 Calls needing action</h2><span class="chip danger">${pend.length + un.length}</span></div><div class="scroll-y">
    ${pend.map((c) => `<div class="flat-line"><div><b>${esc(c.lead_name)}</b> <span class="chip gold">Outcome not logged</span><div class="small muted">Called ${esc(timeAgo(c.started_at))}</div></div><button class="sm primary" data-pending="${c.id}" data-lead="${esc(c.lead_name)}">Log result</button></div>`).join('')}
    ${un.map((c) => `<div class="flat-line"><div><b>${esc(c.lead_name || c.customer_number)}</b> <span class="chip danger pulse">Missed ${esc(timeAgo(c.started_at))}</span><div class="small muted">${esc(c.customer_number)}${c.integration_name ? ` · ${esc(c.integration_name)}` : ''}</div></div>${c.lead_id ? `<a class="btn sm ok" href="#/leads/${c.lead_id}">📞 Call back</a>` : ''}</div>`).join('')}
  </div></div>`;
}
function wireCallAlerts(root, after) {
  $$('[data-pending]', root).forEach((b) => b.addEventListener('click', () => openCallOutcome(Number(b.dataset.pending), { full_name: b.dataset.lead }, after)));
}
function leadCallsCard(cl, leadId) {
  const calls = [...(cl.pending || []).filter((c) => c.lead_id === leadId), ...cl.calls];
  const talk = cl.calls.reduce((t, c) => t + (c.status === 'answered' ? c.duration_sec : 0), 0);
  return `<div class="card"><div class="card-title"><h2>📞 Calls</h2><span class="chip">${cl.calls.length} · ${fmtTalk(talk)} talk</span></div>
    ${calls.length ? `<ul class="call-list scroll-y">${calls.map((c) => (c.status === 'initiated' ? `<li class="call-row"><span class="call-ico outbound">↗</span><div class="call-main"><div class="call-top"><b>Outbound call</b>${callChip(c)}<button class="sm" data-outcome="${c.id}">Log result</button></div><div class="small muted">${esc(fmtDateTime(c.started_at))}</div></div></li>` : callRow(c, { showLead: false }))).join('')}</ul>`
    : '<div class="empty small">No calls yet. Use 📞 Tracked call so every call is recorded.</div>'}</div>`;
}
const PAY_STATUS = { paid: ['Paid', 'ok'], created: ['Awaiting payment', 'gold'], cancelled: ['Cancelled', 'grey'], refunded: ['Refunded', 'grey'], failed: ['Failed', 'danger'] };
function payRow(p, { showLead = true } = {}) {
  const admin = state.me.role === 'admin';
  return `<div class="flat-line"><div>
      <b>${inr(p.amount)}</b> · ${esc(p.purpose)} <span class="chip ${PAY_STATUS[p.status][1]}">${PAY_STATUS[p.status][0]}</span>${p.status === 'created' && p.utr ? ' <span class="chip warn">UTR reported – verify</span>' : ''}
      <div class="small muted">${showLead && p.lead_id ? `<a href="#/leads/${p.lead_id}">${esc(p.lead_name)}</a> · ` : ''}${p.tower ? `Flat ${esc(p.tower)}-${esc(p.unit_no)} · ` : ''}${esc(p.source)}${p.requested_by_name ? ` · by ${esc(p.requested_by_name)}` : ''}</div>
      <div class="small muted">${p.status === 'paid' ? `Paid ${esc(fmtDateTime(p.paid_at))} · ${esc(p.provider)}${p.method ? ` / ${esc(p.method)}` : ''} · ref ${esc(p.provider_payment_id)}` : `Created ${esc(fmtDateTime(p.created_at))}`}${p.status === 'created' && p.utr ? ` · customer UTR <b>${esc(p.utr)}</b> (${esc(fmtDateTime(p.utr_at))})` : ''}${p.note ? ` · ${esc(p.note)}` : ''}</div></div>
    ${p.status === 'created' ? `<div class="btn-row">${admin && p.provider === 'upi' ? `<button class="sm ok" data-confirm-pay="${p.id}" data-utr="${esc(p.utr || '')}" data-amount="${p.amount}">✅ Confirm paid</button>` : ''}<button class="sm" data-copy="${esc(p.link)}">🔗 Copy link</button><button class="sm" data-cancel-pay="${p.id}">Cancel</button></div>` : ''}</div>`;
}
function wirePaymentRows(root, after) {
  $$('[data-copy]', root).forEach((b) => b.addEventListener('click', () => copyText(b.dataset.copy)));
  $$('[data-confirm-pay]', root).forEach((b) => b.addEventListener('click', () => openModal({
    title: `Confirm payment of ${inr(Number(b.dataset.amount))}`, submitLabel: 'Mark as paid', submitClass: 'ok',
    body: `<p class="small">Open your bank or UPI business app (GPay / PhonePe Business) and check that ${inr(Number(b.dataset.amount))} was received with this reference.</p>
      ${field('utr', 'UTR / UPI transaction ID', { required: true, value: b.dataset.utr, attrs: 'autocomplete="off" inputmode="numeric"' })}`,
    onSubmit: async (f) => { await api('POST', `/api/payments/${b.dataset.confirmPay}/confirm`, f); toast('Payment confirmed ✅'); after(); },
  })));
  $$('[data-cancel-pay]', root).forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmModal('Cancel payment link?', 'The customer will no longer be able to pay with this link.', 'Cancel link'))) return;
    try { await api('POST', `/api/payments/${b.dataset.cancelPay}/cancel`, {}); toast('Link cancelled'); after(); } catch (e) { toast(e.message, true); }
  }));
}
function leadPaymentsCard(l, pr) {
  const paid = pr.payments.filter((p) => p.status === 'paid').reduce((t, p) => t + p.amount, 0);
  return `<div class="card"><div class="card-title"><h2>💳 Payments</h2>${l.status !== 'lost' ? '<button class="sm primary" data-act="payreq">Request payment</button>' : ''}</div>
    ${pr.payments.length ? `<p class="small">Received <b>${inr(paid)}</b>${pr.gateway_mode === 'test' ? ' <span class="chip warn">gateway in test mode</span>' : ''}</p>${pr.payments.map((p) => payRow(p, { showLead: false })).join('')}` : '<div class="empty small">No payments yet. Send a secure payment link for a token / booking amount.</div>'}</div>`;
}
function openPaymentRequest(l, units, after) {
  const flats = units.filter((u) => ['hold', 'available'].includes(u.status));
  openModal({
    title: `Request payment – ${l.full_name}`, submitLabel: 'Create payment link',
    body: field('purpose', 'Purpose', { required: true, options: ['Booking token', 'Site visit token', 'Booking amount (10%)', 'Agreement amount', 'Other'], value: 'Booking token' })
      + field('amount', 'Amount (₹)', { type: 'number', required: true, value: 25000, hint: ' ', attrs: 'min="1" inputmode="numeric"' })
      + (flats.length ? field('unit_id', 'For flat (optional)', { options: flats.map((u) => [u.id, `${u.tower}-${u.unit_no} · ${u.configuration}`]), value: flats[0].id }) : '')
      + field('note', 'Note (optional)'),
    onOpen: (form) => moneyHint(form, 'amount'),
    onSubmit: async (f) => {
      const r = await api('POST', `/api/leads/${l.id}/payment-request`, f);
      // Opens WhatsApp with the customer's chat and the message typed; if the browser blocks it, the button below does the same.
      const wa = window.open(r.whatsapp, '_blank');
      if (wa) wa.opener = null;
      const mail = r.emailed ? `<p class="ok-box">📧 Emailed automatically to <b>${esc(r.email)}</b>.</p>`
        : r.email_error ? `<p class="error-box">📧 Email to ${esc(r.email)} failed: ${esc(r.email_error)}</p>`
        : !r.email ? '<p class="small muted">📧 No email on this customer, so no email was sent.</p>'
        : !r.email_configured ? '<p class="small muted">📧 Email is not set up yet (Integrations → Email) so no email was sent.</p>' : '';
      openModal({
        title: 'Payment link sent ✅',
        body: `<p>${wa ? 'WhatsApp has opened with the message ready — just press <b>Send</b>.' : `Send this link to ${esc(l.full_name)} on WhatsApp.`} The customer taps the link and pays with Google Pay / PhonePe / any UPI app; the payment is recorded against this customer.</p>
          ${mail}
          <div class="copy-box"><code>${esc(r.link)}</code></div>
          <div class="btn-row mt"><a class="btn ok" href="${esc(r.whatsapp)}" target="_blank" rel="noopener">💬 ${wa ? 'Open WhatsApp again' : 'Send on WhatsApp'}</a><button type="button" data-copy="${esc(r.link)}">🔗 Copy link</button></div>`,
        onOpen: (form2) => $$('[data-copy]', form2).forEach((b) => b.addEventListener('click', () => copyText(b.dataset.copy))),
      });
      modal.addEventListener('close', () => after(), { once: true });
      return true;
    },
  });
}

async function viewCalls(view) {
  const admin = state.me.role === 'admin';
  if (admin) await loadUsers();
  const qp = queryParams();
  const days = qp.get('days') || '30';
  const params = new URLSearchParams({ days });
  for (const k of ['agent', 'direction', 'status']) if (qp.get(k)) params.set(k, qp.get(k));
  const d = await api('GET', `/api/calls?${params}`);
  const t = d.totals;
  const sel = (k, v) => (qp.get(k) === String(v) ? ' selected' : '');
  const maxTrend = Math.max(1, ...d.trend.map((x) => x.answered + x.missed));
  const execRows = d.executives.map((e) => {
    const rate = e.total ? e.answered / e.total : null;
    return `<tr><td><a href="#/calls?agent=${e.id}&days=${days}"><b>${esc(e.name)}</b></a><div class="small muted">${esc(e.phone)}</div></td>
      <td class="num">${e.total}</td><td class="num">${e.outbound || 0} / ${e.inbound || 0}</td>
      <td><span class="score ${scoreCls(rate)}">${pct(rate)}</span><div class="meter ${scoreCls(rate)}"><span data-w="${(rate ?? 0) * 100}"></span></div></td>
      <td class="num"><b>${fmtTalk(e.talk_sec)}</b><div class="small muted">avg ${fmtDur(e.answered ? Math.round(e.talk_sec / e.answered) : 0)}</div></td>
      <td class="num">${e.leads_called}</td>
      <td class="num">${e.avg_first_call_min == null ? '—' : `<span class="score ${e.avg_first_call_min <= 15 ? 'good' : e.avg_first_call_min <= 60 ? 'mid' : 'bad'}">${e.avg_first_call_min < 60 ? `${Math.round(e.avg_first_call_min)} min` : `${(e.avg_first_call_min / 60).toFixed(1)} h`}</span>`}</td>
      <td class="num">${e.never_called ? `<span class="chip danger">${e.never_called}</span>` : '0'}</td>
      <td class="nowrap small">${esc(timeAgo(e.last_call_at))}</td></tr>`;
  }).join('');
  view.innerHTML = `
    <div class="page-head"><h1>📞 Calls</h1><span class="chip ${d.provider === 'exotel' ? 'ok' : 'gold'}">${d.provider === 'exotel' ? '🎙 Tracked line (Exotel)' : 'Manual call logging'}</span></div>
    <form class="toolbar" id="call-filters">
      <select name="days">${periodOptions(days)}</select>
      ${admin ? `<select name="agent"><option value="">All executives</option>${state.users.filter((u) => u.role === 'sales').map((u) => `<option value="${u.id}"${sel('agent', u.id)}>${esc(u.name)}</option>`).join('')}</select>` : ''}
      <select name="direction"><option value="">In + out</option><option value="outbound"${sel('direction', 'outbound')}>Outbound</option><option value="inbound"${sel('direction', 'inbound')}>Inbound</option></select>
      <select name="status"><option value="">Any result</option><option value="answered"${sel('status', 'answered')}>Answered</option><option value="missed"${sel('status', 'missed')}>Missed / not connected</option></select>
    </form>
    <div class="kpis">
      ${kpi({ cls: 'k-brand', ico: '📞', label: 'Calls', value: t.total })}
      ${kpi({ cls: 'k-ok', ico: '✅', label: 'Connected', value: t.total ? (t.answered / t.total) * 100 : 0, fmt: 'pct', sub: `${t.answered} answered` })}
      ${kpi({ cls: 'k-violet', ico: '⏱', label: 'Talk time', value: Math.round(t.talk / 60), sub: 'minutes' })}
      ${kpi({ cls: t.unreturned ? 'k-danger' : 'k-ok', ico: '📵', label: 'Missed, not called back', value: t.unreturned })}
    </div>
    ${callAlerts(d)}
    ${admin || d.executives.length ? `<div class="card"><div class="card-title"><h2>🧑‍💼 ${admin ? 'Executive call tracking' : 'My call stats'}</h2></div>
      <p class="small muted">First response = average time from a portal / social lead arriving to the executive's first call. Never called = open portal leads with no call yet.</p>
      <div class="table-wrap sticky-first"><table><thead><tr><th>Executive</th><th class="num">Calls</th><th class="num">Out / In</th><th>Connect rate</th><th class="num">Talk time</th><th class="num">Customers called</th><th class="num">First response</th><th class="num">Never called</th><th>Last call</th></tr></thead>
      <tbody>${execRows || '<tr><td colspan="9" class="empty">No sales executives yet</td></tr>'}</tbody></table></div></div>` : ''}
    <div class="grid two">
      <div class="card"><div class="card-title"><h2>📈 Daily calls</h2></div>
        <div class="call-trend">${d.trend.map((x) => `<div class="ct-col" title="${x.date}: ${x.answered} answered, ${x.missed} not connected"><span class="ct-m" data-h="${(x.missed / maxTrend) * 100}"></span><span class="ct-a" data-h="${(x.answered / maxTrend) * 100}"></span></div>`).join('')}</div>
        <div class="legend-row mt"><span><i class="lg ct-a-lg"></i>Answered</span><span><i class="lg ct-m-lg"></i>Not connected</span></div></div>
      <div class="card"><div class="card-title"><h2>📲 Inbound calls by source</h2></div><p class="small muted">Which tracking number (platform) the customer called.</p>${bars(d.by_source, { extra: (r) => ` · ${r.won} answered` })}</div>
    </div>
    <div class="card"><div class="card-title"><h2>🗂 Call log</h2><span class="chip">${d.calls.length}</span></div>
      ${d.calls.length ? `<ul class="call-list scroll-y tall">${d.calls.map((c) => callRow(c, { showAgent: admin })).join('')}</ul>` : '<div class="empty">No calls in this period.</div>'}</div>`;
  $('#call-filters').addEventListener('change', (e) => {
    const f = formData(e.currentTarget);
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
    location.hash = `#/calls?${q}`;
  });
  requestAnimationFrame(() => requestAnimationFrame(() => $$('[data-h]', view).forEach((el) => { el.style.height = `${el.dataset.h}%`; })));
  wireCallAlerts(view, () => router());
}

async function viewPayments(view) {
  const qp = queryParams();
  const d = await api('GET', `/api/payments${qp.get('status') ? `?status=${qp.get('status')}` : ''}`);
  const t = d.totals;
  view.innerHTML = `
    <div class="page-head"><h1>💳 Payments</h1>${{ live: '<span class="chip ok">Live · Razorpay</span>', upi: '<span class="chip ok">Direct UPI · no fees</span>' }[d.gateway_mode] || '<span class="chip warn">Test mode – no real money</span>'}</div>
    <div class="kpis">
      ${kpi({ cls: 'k-gold', ico: '💰', label: 'Received', value: t.paid, fmt: 'inr', sub: `${t.paid_count} payments` })}
      ${kpi({ cls: 'k-warn', ico: '⏳', label: 'Awaiting payment', value: t.pending, sub: inrShort(t.pending_amount), href: '#/payments?status=created' })}
    </div>
    <div class="grid two">
      <div class="card"><div class="card-title"><h2>📣 Received by lead source</h2></div>${bars(d.by_source.map((x) => ({ label: x.label, count: x.count, amount: x.amount })), { cls: 'gold', extra: (r) => ` · ${inrShort(r.amount)}` })}</div>
      <div class="card"><div class="card-title"><h2>ℹ️ How it works</h2></div><p class="small">Open a customer → <b>💳 Request payment</b> → share the secure link on WhatsApp. Customers who enquire on your <b>property page</b> can also pay a booking token directly. Every payment is matched to the customer, their sales person and the platform they came from.</p></div>
    </div>
    <div class="card"><div class="card-title"><h2>All payments</h2><div class="btn-row"><a class="btn sm${qp.get('status') ? '' : ' primary'}" href="#/payments">All</a><a class="btn sm${qp.get('status') === 'paid' ? ' primary' : ''}" href="#/payments?status=paid">Paid</a><a class="btn sm${qp.get('status') === 'created' ? ' primary' : ''}" href="#/payments?status=created">Pending</a></div></div>
      <div class="scroll-y tall">${d.payments.map((p) => payRow(p)).join('') || '<div class="empty">No payments yet.</div>'}</div></div>`;
  wirePaymentRows(view, () => router());
}

function viewMore(view) {
  const items = (EXTRA_NAV[state.me.role] || []);
  view.innerHTML = `<div class="page-head"><h1>More</h1></div><div class="more-grid">${items.map(([h, i, l]) => `<a class="card more-tile" href="${h}"><span>${i}</span><b>${l}</b></a>`).join('')}
    <button type="button" class="card more-tile" data-logout><span>⏻</span><b>Logout</b></button></div>`;
  $('[data-logout]', view).addEventListener('click', logout);
}

async function viewIntegrations(view) {
  await Promise.all([loadUsers(), loadProjects()]);
  const d = await api('GET', '/api/integrations');
  const base = d.base_url;
  const local = /localhost|127\.0\.0\.1|192\.168\.|10\.\d+\./.test(base);
  const groups = [['portal', '🏘 Property portals'], ['social', '📣 Social media & ads'], ['web', '🌐 Website & others']];
  const card = (i) => {
    const conv = i.leads_total ? i.won / i.leads_total : null;
    return `<div class="card integ-card${i.active ? '' : ' paused'}">
      <div class="integ-head"><i class="plat big plat-${esc(i.platform)}">${esc(PLAT_SHORT[i.platform] || '•')}</i>
        <div><b>${esc(i.name)}</b><div class="small muted">${esc(i.platform_label)}</div></div>
        <span class="chip ${i.active ? 'ok' : 'grey'}">${i.active ? (i.last_event_at ? 'Connected' : 'Waiting for first lead') : 'Paused'}</span></div>
      <div class="integ-id"><span class="small muted">Unique ID</span><code>${esc(i.public_id)}</code><button type="button" class="sm" data-copy="${esc(i.public_id)}">Copy</button></div>
      <div class="p-stats integ-stats">
        <div><span>Leads (30 days)</span><b>${i.leads_30d}</b></div><div><span>Total leads</span><b>${i.leads_total}</b></div>
        <div><span>Booked</span><b>${i.won} <small>${pct(conv)}</small></b></div><div><span>Tracked calls</span><b>${i.calls}</b></div>
        <div><span>Payments</span><b>${inrShort(i.paid)}</b></div><div><span>Last activity</span><b class="small">${esc(timeAgo(i.last_event_at))}</b></div>
      </div>
      <div class="small muted">${i.tracking_number ? `☎ Tracking number <b>${esc(i.tracking_number)}</b> · ` : ''}Leads go to the admin${i.project ? ` · default ${esc(i.project)}` : ''}</div>
      <div class="btn-row">
        <button class="sm primary" data-setup="${i.id}">⚙ Connect</button>
        <a class="btn sm" href="#/leads?integration=${i.id}">👥 Leads</a>
        <button class="sm" data-test="${i.id}">🧪 Test lead</button>
        <button class="sm" data-events="${i.id}">📜 Log</button>
        <button class="sm" data-edit-int="${i.id}">✏️</button>
        <button class="sm" data-toggle-int="${i.id}">${i.active ? '⏸' : '▶'}</button>
      </div></div>`;
  };
  const g = d.gateway; const tel = d.telephony;
  view.innerHTML = `
    <div class="page-head"><h1>🔌 Integrations</h1><button class="primary" id="add-int">➕ Add integration</button></div>
    <p class="muted small">Each platform gets its own <b>unique ID</b>, lead link, tracking link and tracking phone number, so you can see exactly which platform every lead, call and payment came from.</p>
    ${local ? `<div class="warn-box">⚠ This app is running at <b>${esc(base)}</b>, which 99acres, MagicBricks, Facebook and Razorpay cannot reach. Host it online with https (e.g. Azure) and enter that address below — all links on this page update automatically.</div>` : ''}
    ${groups.map(([k, label]) => { const list = d.integrations.filter((i) => i.group === k); return list.length ? `<h2 class="sec-h">${label}</h2><div class="integ-grid">${list.map(card).join('')}</div>` : ''; }).join('')}
    <h2 class="sec-h">💳 Payments & ☎ call tracking</h2>
    <div class="grid two">
      <form class="card" id="gw-form"><div class="card-title"><h2>💳 Payments</h2><span class="chip ${g.mode === 'test' ? 'warn' : 'ok'}">${{ live: 'Live – Razorpay', upi: 'Direct UPI – no fees' }[g.mode] || 'Test mode'}</span></div>
        <div class="error-box hidden"></div>
        ${field('mode', 'How customers pay', { options: [['upi', 'Direct UPI – GPay / PhonePe / Paytm straight to your account (no fees)'], ['live', 'Razorpay – cards, net banking, UPI (≈2% fee, auto-confirmed)'], ['test', 'Test mode (no real money)']], value: g.mode })}
        <div class="upi-only form-grid">${field('upi_id', 'Your UPI ID', { value: g.upi_id, attrs: 'placeholder="krishrealestate@okhdfcbank" autocomplete="off"', hint: 'Use a business / merchant UPI ID (free from GPay for Business, PhonePe Business or your bank) — personal UPI IDs may be blocked for larger amounts.' })}
        ${field('upi_name', 'Name shown to the customer', { value: g.upi_name })}</div>
        <p class="upi-only small muted">The customer taps the link, picks their UPI app and pays with the amount filled in. They then enter the UTR, and you confirm it with <b>✅ Confirm paid</b> in Payments after checking your bank/UPI app.</p>
        <div class="rzp-only form-grid">${field('key_id', 'Key ID', { value: g.key_id, attrs: 'placeholder="rzp_live_…" autocomplete="off"' })}${field('key_secret', 'Key secret', { type: 'password', value: g.key_secret, attrs: 'autocomplete="new-password"' })}
        ${field('webhook_secret', 'Webhook secret', { type: 'password', value: g.webhook_secret, attrs: 'autocomplete="new-password"' })}</div>
        ${field('token_amount', 'Booking token on property page (₹)', { type: 'number', value: g.token_amount })}
        <div class="copy-row rzp-only"><span class="small muted">Razorpay webhook URL (events: payment.captured, payment.failed, refund.processed)</span><code>${esc(base)}/hooks/razorpay</code><button type="button" class="sm" data-copy="${esc(base)}/hooks/razorpay">Copy</button></div>
        <button class="primary mt" type="submit">Save payment settings</button></form>
      <form class="card" id="mail-form"><div class="card-title"><h2>📧 Email (payment links)</h2><span class="chip ${d.email.smtp_user ? 'ok' : 'grey'}">${d.email.smtp_user ? 'Connected' : 'Not set up'}</span></div>
        <div class="error-box hidden"></div>
        <p class="small muted">Payment links are emailed automatically to customers who have an email address — free, using a Gmail account. In that Google account turn on 2-Step Verification, then create an <b>App password</b> (myaccount.google.com/apppasswords) and paste it here.</p>
        <div class="form-grid">${field('smtp_user', 'Gmail address', { type: 'email', value: d.email.smtp_user, attrs: 'placeholder="krishrealestate@gmail.com" autocomplete="off"' })}
        ${field('smtp_pass', 'Gmail app password', { type: 'password', value: d.email.smtp_pass, attrs: 'autocomplete="new-password" placeholder="16 letters"' })}
        ${field('from_name', 'Sender name', { value: d.email.from_name })}</div>
        <button class="primary mt" type="submit">Save email settings</button></form>
    </div>
    <div class="grid two">
      <form class="card" id="tel-form"><div class="card-title"><h2>☎ Call tracking</h2><span class="chip ${tel.provider === 'exotel' ? 'ok' : 'gold'}">${tel.provider === 'exotel' ? 'Exotel connected' : 'Manual logging'}</span></div>
        <div class="error-box hidden"></div>
        ${field('provider', 'Provider', { options: [['manual', 'Manual – executives log each call outcome'], ['exotel', 'Exotel cloud telephony (recorded, automatic)']], value: tel.provider })}
        <div class="form-grid">${field('sid', 'Exotel account SID', { value: tel.sid })}${field('caller_id', 'ExoPhone / caller ID', { value: tel.caller_id, attrs: 'placeholder="080…"' })}
        ${field('api_key', 'API key', { type: 'password', value: tel.api_key, attrs: 'autocomplete="new-password"' })}${field('api_token', 'API token', { type: 'password', value: tel.api_token, attrs: 'autocomplete="new-password"' })}
        ${field('subdomain', 'API host', { value: tel.subdomain })}</div>
        <div class="copy-row"><span class="small muted">Call status webhook (Exotel / Knowlarity / MyOperator — set on every tracking number)</span><code>${esc(base)}/hooks/call?token=${esc(tel.webhook_token)}</code><button type="button" class="sm" data-copy="${esc(base)}/hooks/call?token=${esc(tel.webhook_token)}">Copy</button></div>
        <p class="small muted">Give each platform its own tracking number (✏️ on its card). Calls to that number are tagged with the platform; unknown callers become new leads automatically; missed calls alert the executive.</p>
        <button class="primary mt" type="submit">Save call settings</button></form>
    </div>
    <form class="card" id="base-form"><div class="card-title"><h2>🌍 Public address of this app</h2></div>
      ${field('public_base_url', 'Public https address', { value: base.startsWith('http://localhost') ? '' : base, attrs: 'placeholder="https://crm.krishrealestate.in"', hint: 'Used in payment links, webhook URLs and tracking links.' })}
      <button class="primary" type="submit">Save</button></form>`;

  const byId = (id) => d.integrations.find((i) => i.id === Number(id));
  $$('[data-copy]', view).forEach((b) => b.addEventListener('click', () => copyText(b.dataset.copy)));
  $('#add-int').addEventListener('click', () => openIntegrationModal(null, d));
  $$('[data-edit-int]', view).forEach((b) => b.addEventListener('click', () => openIntegrationModal(byId(b.dataset.editInt), d)));
  $$('[data-setup]', view).forEach((b) => b.addEventListener('click', () => openSetupModal(byId(b.dataset.setup), base)));
  $$('[data-events]', view).forEach((b) => b.addEventListener('click', () => openEventsModal(byId(b.dataset.events))));
  $$('[data-test]', view).forEach((b) => b.addEventListener('click', async () => {
    try { const r = await api('POST', `/api/integrations/${b.dataset.test}/test`, {}); toast(`Test lead ${r.status === 'created' ? 'created' : 'matched'} ✅`); location.hash = `#/leads/${r.lead_id}`; } catch (e) { toast(e.message, true); }
  }));
  $$('[data-toggle-int]', view).forEach((b) => b.addEventListener('click', async () => {
    const i = byId(b.dataset.toggleInt);
    try { await api('PUT', `/api/integrations/${i.id}`, { active: !i.active }); toast(i.active ? 'Integration paused' : 'Integration active'); router(); } catch (e) { toast(e.message, true); }
  }));
  const saveForm = (id, build) => $(id).addEventListener('submit', async (e) => {
    e.preventDefault();
    const box = $('.error-box', e.target);
    try { await api('PUT', '/api/settings/gateways', build(formData(e.target))); toast('Saved ✅'); router(); } catch (err) { if (box) { box.textContent = err.message; box.classList.remove('hidden'); } else toast(err.message, true); }
  });
  saveForm('#gw-form', (f) => ({ gateway: f }));
  saveForm('#mail-form', (f) => ({ email: f }));
  const gwSync = () => { const m = $('#gw-form [name=mode]').value; $$('#gw-form .upi-only').forEach((x) => x.classList.toggle('hidden', m !== 'upi')); $$('#gw-form .rzp-only').forEach((x) => x.classList.toggle('hidden', m !== 'live')); };
  $('#gw-form [name=mode]').addEventListener('change', gwSync);
  gwSync();
  saveForm('#tel-form', (f) => ({ telephony: f }));
  saveForm('#base-form', (f) => ({ public_base_url: f.public_base_url }));
}

function openIntegrationModal(i, d) {
  const plats = Object.entries(d.platforms).map(([k, v]) => [k, v.label]);
  openModal({
    title: i ? `Edit ${i.name}` : 'Add integration', submitLabel: i ? 'Save' : 'Create',
    body: `${i ? `<p class="small muted">Unique ID <code>${esc(i.public_id)}</code></p>` : field('platform', 'Platform', { required: true, options: plats })}
      ${field('name', 'Name', { value: i?.name || '', hint: 'e.g. "Facebook – Diwali campaign". Create one per campaign/account to track them separately.' })}
      ${field('project', 'Default project (if the platform does not send one)', { options: state.projects.filter((p) => p.active).map((p) => p.name), value: i?.project || '' })}
      <p class="small muted">New leads from this platform are assigned to the admin, who can reassign them.</p>
      ${field('tracking_number', 'Tracking phone number for this platform', { value: i?.tracking_number || '', hint: 'Virtual number from Exotel/Knowlarity shown on this platform’s listings or ads.' })}
      <div class="fb-only">${field('page_access_token', 'Facebook Page access token (to fetch lead details)', { type: 'password', value: i?.config?.page_access_token || '', attrs: 'autocomplete="new-password"' })}
      ${field('app_secret', 'Meta app secret (verifies webhook signature)', { type: 'password', value: i?.config?.app_secret || '', attrs: 'autocomplete="new-password"' })}</div>`,
    onOpen: (form) => {
      const pf = $('[name=platform]', form);
      const sync = () => { $('.fb-only', form).classList.toggle('hidden', !['facebook', 'instagram'].includes(i?.platform || pf?.value)); };
      pf?.addEventListener('change', () => { const nm = $('[name=name]', form); if (!nm.value) nm.value = d.platforms[pf.value]?.label || ''; sync(); });
      sync();
    },
    onSubmit: async (f) => {
      const body = { name: f.name, project: f.project, tracking_number: f.tracking_number, config: { page_access_token: f.page_access_token || '', app_secret: f.app_secret || '' } };
      if (i) await api('PUT', `/api/integrations/${i.id}`, body);
      else { const r = await api('POST', '/api/integrations', { ...body, platform: f.platform }); toast(`Created ${r.public_id}`); }
      router();
    },
  });
}

function openSetupModal(i, base) {
  const hook = `${base}/hooks/lead/${i.public_id}?token=${i.token}`;
  const page = `${base}/p/${i.public_id}`;
  const fb = ['facebook', 'instagram'].includes(i.platform);
  const sample = JSON.stringify({ name: 'Rakesh Menon', phone: '9886123456', email: 'rakesh@example.com', project: 'Krish Greens', configuration: '3 BHK', budget: 9500000, message: 'Need east facing', campaign: 'Diwali offer', lead_id: 'Q-778812' }, null, 1);
  const row = (label, val) => `<div class="copy-row"><span class="small muted">${label}</span><code>${esc(val)}</code><button type="button" class="sm" data-copy="${esc(val)}">Copy</button></div>`;
  const steps = fb
    ? `<ol class="small steps"><li>In <b>Meta for Developers</b> → your app → <b>Webhooks</b> → Page → subscribe to <b>leadgen</b>.</li><li>Callback URL = <b>Lead link</b> below, Verify token = <b>Verify token</b> below.</li>
        <li>Connect your Page in <b>Lead Ads Testing / Page subscriptions</b> and paste a long-lived <b>Page access token</b> in ✏️ Edit so the app can read the form answers.</li>
        <li>Use a separate integration for ${i.platform === 'facebook' ? 'Instagram' : 'Facebook'} ads so each platform keeps its own ID and numbers. (Zapier / Make users: send the lead JSON to the lead link.)</li></ol>`
    : i.platform === 'website' || i.platform === 'other' || i.platform === 'google_ads'
      ? `<ol class="small steps"><li>Put the <b>Property page</b> link on your website, QR codes, Google Ads and hoardings — enquiries (and optional token payments) land here tagged with this ID.</li><li>Or POST your own form / Google Ads lead-form webhook to the <b>Lead link</b>.</li></ol>`
      : `<ol class="small steps"><li>Ask your <b>${esc(i.platform_label)}</b> account manager to enable <b>CRM / Lead API push</b> and give them the <b>Lead link</b> below (it accepts their standard fields such as SenderName / SenderMobile / QueryInfo).</li>
        <li>On every listing, show this platform's <b>tracking phone number</b> — calls are tracked and tagged with this ID.</li><li>Use the <b>Property page</b> link as the “website” on the listing to capture enquiries and token payments.</li></ol>`;
  openModal({
    title: `Connect ${i.name}`,
    body: `<p class="small">Unique ID <code>${esc(i.public_id)}</code> — every lead, call and payment from here is tagged with it.</p>${steps}
      ${row('Lead link (webhook)', hook)}
      ${fb ? row('Verify token', i.token) : ''}
      ${row('Property page / tracking link', page)}
      ${i.tracking_number ? row('Tracking phone number', i.tracking_number) : '<p class="small muted">No tracking number yet — add one with ✏️ Edit.</p>'}
      <details class="mt"><summary class="small">Developer: sample request</summary><pre class="code">POST ${esc(hook)}
Content-Type: application/json

${esc(sample)}</pre></details>
      <div class="btn-row mt"><button type="button" class="sm danger" data-rotate>🔄 Generate new token</button></div>`,
    onOpen: (form) => {
      $$('[data-copy]', form).forEach((b) => b.addEventListener('click', () => copyText(b.dataset.copy)));
      $('[data-rotate]', form).addEventListener('click', async () => {
        if (!(await confirmModal('Generate new token?', 'The old lead link stops working immediately. Update it on the platform afterwards.', 'Generate'))) return;
        await api('POST', `/api/integrations/${i.id}/rotate-token`, {}); toast('New token generated'); router();
      });
    },
  });
}

async function openEventsModal(i) {
  const ev = await api('GET', `/api/integrations/${i.id}/events`);
  const st = { created: 'ok', duplicate: 'gold', error: 'danger', answered: 'ok', missed: 'danger' };
  openModal({
    title: `Activity log – ${i.name}`,
    body: ev.length ? `<ul class="timeline">${ev.map((e) => `<li><div class="t-head"><span class="chip ${st[e.status] || 'grey'}">${esc(e.kind)} · ${esc(e.status)}</span><span class="small muted">${esc(fmtDateTime(e.created_at))}</span>
      ${e.lead_id ? `<a href="#/leads/${e.lead_id}">${esc(e.lead_name || `Lead #${e.lead_id}`)}</a>` : ''}</div><div class="small">${esc(e.message)}</div></li>`).join('')}</ul>` : '<div class="empty">Nothing received yet. Use 🧪 Test lead to try it.</div>',
  });
}

// ================= Team (admin) =================
async function viewTeam(view) {
  const users = await loadUsers(true);
  view.innerHTML = `
    <div class="page-head"><h1>Team</h1><button class="primary" id="add-user">➕ Add sales person</button></div>
    <p class="small muted">Each person signs in with their mobile number. Changing the number, deactivating or resetting a password signs them out immediately.</p>
    ${users.map((u) => `<div class="card user-card">
      <div class="info"><span class="avatar">${esc(initials(u.name))}</span><div><strong>${esc(u.name)}</strong> ${u.role === 'admin' ? '<span class="chip gold">Admin</span>' : '<span class="chip">Sales</span>'} ${u.active ? '<span class="chip ok">Active</span>' : '<span class="chip grey">Deactivated</span>'}
        <div class="small muted">📱 ${esc(u.phone)}${u.email ? ` · ✉️ ${esc(u.email)}` : ''}</div>
        <div class="small muted">${u.total_leads} leads (${u.open_leads} open) · last login ${esc(timeAgo(u.last_login_at))} · last activity ${esc(timeAgo(u.last_activity_at))}</div></div></div>
      <div class="btn-row">
        <button class="sm" data-edit="${u.id}">✏️ Edit</button>
        <button class="sm" data-pass="${u.id}">🔑 Reset password</button>
        ${u.id !== state.me.id ? `<button class="sm" data-toggle="${u.id}">${u.active ? '⏸️ Deactivate' : '▶️ Activate'}</button><button class="sm danger" data-del="${u.id}">🗑️ Delete</button>` : ''}
      </div></div>`).join('')}`;
  const byId = (id) => users.find((u) => u.id === Number(id));
  const refresh = async () => { await viewTeam(view); animateIn(view); };
  $('#add-user').addEventListener('click', () => openModal({
    title: 'Add sales person', submitLabel: 'Create',
    body: `<div class="form-grid">${field('first_name', 'First name', { required: true })}${field('last_name', 'Last name')}</div>
      ${field('phone', 'Mobile number (login ID)', { type: 'tel', required: true, attrs: 'inputmode="numeric"' })}
      ${field('email', 'Email', { type: 'email' })}
      ${field('password', 'Initial password', { type: 'text', required: true, hint: 'At least 8 characters. Share it with them privately; they can change it in Profile.', attrs: 'autocomplete="off"' })}
      ${field('role', 'Role', { options: [['sales', 'Sales person'], ['admin', 'Admin']], value: 'sales' })}`,
    onSubmit: async (f) => { await api('POST', '/api/users', f); toast('User created'); refresh(); },
  }));
  $$('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    const u = byId(b.dataset.edit);
    openModal({
      title: `Edit ${u.name}`,
      body: `<div class="form-grid">${field('first_name', 'First name', { required: true, value: u.first_name })}${field('last_name', 'Last name', { value: u.last_name })}</div>
        ${field('phone', 'Mobile number (login ID)', { type: 'tel', required: true, value: u.phone, attrs: 'inputmode="numeric"' })}
        ${field('email', 'Email', { type: 'email', value: u.email })}`,
      onSubmit: async (f) => { await api('PUT', `/api/users/${u.id}`, f); toast('User updated'); refresh(); },
    });
  }));
  $$('[data-pass]').forEach((b) => b.addEventListener('click', () => {
    const u = byId(b.dataset.pass);
    openModal({
      title: `Reset password – ${u.name}`, submitLabel: 'Reset',
      body: field('password', 'New password', { type: 'text', required: true, hint: 'At least 8 characters', attrs: 'autocomplete="off"' }),
      onSubmit: async (f) => { await api('POST', `/api/users/${u.id}/reset-password`, f); toast('Password reset'); },
    });
  }));
  $$('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
    const u = byId(b.dataset.toggle);
    try { await api('PUT', `/api/users/${u.id}`, { active: !u.active }); toast(u.active ? 'User deactivated' : 'User activated'); refresh(); } catch (e) { toast(e.message, true); }
  }));
  $$('[data-del]').forEach((b) => b.addEventListener('click', () => {
    const u = byId(b.dataset.del);
    const others = users.filter((x) => x.id !== u.id && x.active);
    openModal({
      title: `Delete ${u.name}?`, submitLabel: 'Delete user', submitClass: 'danger',
      body: `<p>They will no longer be able to log in. Their past activity stays in the history.</p>
        ${u.total_leads ? field('reassign_to', `Move their ${u.total_leads} lead(s) to`, { required: true, options: others.map((x) => [x.id, x.name]) }) : ''}`,
      onSubmit: async (f) => { await api('DELETE', `/api/users/${u.id}`, f); toast('User deleted'); refresh(); },
    });
  }));
}

// ================= Testimonials (admin) – shown on the public website =================
const T_KINDS = [['happy', '😊 Happy home'], ['finance', '💰 Made it affordable (finance help)'], ['care', '🛠️ Long-term after-sales care']];
async function viewTestimonials(view) {
  const list = await api('GET', '/api/testimonials');
  const sample = list.filter((t) => !t.verified && t.published).length;
  view.innerHTML = `
    <div class="page-head"><h1>Testimonials</h1><button class="primary" id="add-t">➕ Add story</button></div>
    <p class="small muted">These appear in “Homeowner stories” on the public website. Only publish real customers’ words with their permission and mark them <b>Real customer</b>.
      Stories left as <b>Illustrative</b> are labelled “Illustrative story” on the website.</p>
    ${sample ? `<div class="card"><span class="chip warn">${sample} illustrative stor${sample === 1 ? 'y is' : 'ies are'} live</span> <span class="small muted">Replace them with real customer stories (edit the name, words and tick Real customer), or hide them.</span></div>` : ''}
    ${list.map((t) => `<div class="card">
      <div><strong>${esc(t.title || t.name)}</strong> ${t.verified ? '<span class="chip ok">Real customer</span>' : '<span class="chip warn">Illustrative</span>'} ${t.published ? '<span class="chip ok">On website</span>' : '<span class="chip grey">Hidden</span>'}
        <span class="chip">${esc((T_KINDS.find(([k]) => k === t.kind) || [, t.kind])[1])}</span></div>
      <p class="small">“${esc(t.quote)}”</p>
      <div class="small muted">— ${esc(t.name)}${t.place ? `, ${esc(t.place)}` : ''}${t.project ? ` · ${esc(t.project)}` : ''}${t.purchase_year ? ` · bought ${t.purchase_year}` : ''} · ${'★'.repeat(t.rating)}</div>
      <div class="btn-row"><button class="sm" data-edit="${t.id}">✏️ Edit</button><button class="sm" data-pub="${t.id}">${t.published ? '🙈 Hide' : '👁️ Show'}</button><button class="sm danger" data-del="${t.id}">🗑️ Delete</button></div>
    </div>`).join('') || '<div class="empty">No stories yet. Add your first happy customer!</div>'}`;
  const refresh = async () => { await viewTestimonials(view); animateIn(view); };
  const form = (t = {}) => `
    <div class="form-grid">${field('name', 'Customer name (as they agree to be shown)', { required: true, value: t.name })}${field('place', 'Area / city', { value: t.place })}
      ${field('project', 'Home (project / BHK)', { value: t.project })}${field('purchase_year', 'Year they bought', { type: 'number', value: t.purchase_year ?? '', attrs: 'min="1980" max="2100"' })}
      ${field('kind', 'Story type', { options: T_KINDS, value: t.kind || 'happy' })}${field('rating', 'Rating', { options: [5, 4, 3].map((n) => [n, '★'.repeat(n)]), value: t.rating || 5 })}</div>
    ${field('title', 'Headline', { value: t.title, hint: 'e.g. “We were ₹6 lakh short of the down payment”' })}
    ${field('quote', 'Customer’s words', { type: 'textarea', required: true, value: t.quote, attrs: 'rows="5" maxlength="900"' })}
    <div class="form-grid">${field('verified', 'Is this a real customer?', { options: [['0', 'Illustrative / sample story'], ['1', 'Real customer – permission to publish given']], value: String(t.verified ? 1 : 0) })}
      ${field('published', 'Show on website?', { options: [['1', 'Yes'], ['0', 'No (hidden)']], value: String(t.published === 0 ? 0 : 1) })}</div>`;
  const clean = (f) => ({ ...f, verified: f.verified === '1', published: f.published !== '0', rating: Number(f.rating) || 5 });
  $('#add-t').addEventListener('click', () => openModal({ title: 'Add homeowner story', submitLabel: 'Add', body: form({ verified: 1 }),
    onSubmit: async (f) => { await api('POST', '/api/testimonials', clean(f)); toast('Story added'); refresh(); } }));
  const byId = (id) => list.find((t) => t.id === Number(id));
  $$('[data-edit]', view).forEach((b) => b.addEventListener('click', () => { const t = byId(b.dataset.edit);
    openModal({ title: 'Edit story', body: form(t), onSubmit: async (f) => { await api('PUT', `/api/testimonials/${t.id}`, clean(f)); toast('Story updated'); refresh(); } }); }));
  $$('[data-pub]', view).forEach((b) => b.addEventListener('click', async () => { const t = byId(b.dataset.pub);
    try { await api('PUT', `/api/testimonials/${t.id}`, { published: !t.published }); toast(t.published ? 'Hidden from website' : 'Shown on website'); refresh(); } catch (e) { toast(e.message, true); } }));
  $$('[data-del]', view).forEach((b) => b.addEventListener('click', async () => { const t = byId(b.dataset.del);
    if (await confirmModal('Delete story?', `Remove ${t.name}’s story permanently?`, 'Delete')) { await api('DELETE', `/api/testimonials/${t.id}`); toast('Story deleted'); refresh(); } }));
}

// ================= Activity feed (admin) =================
async function viewActivity(view) {
  await loadUsers();
  const qp = queryParams();
  const tab = qp.get('tab') || 'feed';
  view.innerHTML = `
    <div class="page-head"><h1>Activity</h1></div>
    <div class="tabs"><button type="button" class="${tab === 'feed' ? 'active' : ''}" data-tab="feed">Team activity</button><button type="button" class="${tab === 'audit' ? 'active' : ''}" data-tab="audit">Audit log</button></div>
    <div id="act-body"></div>`;
  $$('.tabs button', view).forEach((b) => b.addEventListener('click', () => { location.hash = `#/activity?tab=${b.dataset.tab}`; }));
  const body = $('#act-body');
  if (tab === 'audit') {
    const rows = await api('GET', '/api/audit');
    if (!Array.isArray(rows)) throw new Error(`Audit log returned ${rows === null ? 'no data' : typeof rows}`);
    body.innerHTML = `<div class="card"><div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td class="nowrap">${esc(fmtDateTime(r.created_at))}</td><td>${esc(r.actor_name || '—')}</td><td>${esc(String(r.action ?? '').replace(/_/g, ' '))}</td><td>${esc(r.details)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nothing yet</td></tr>'}
      </tbody></table></div></div>`;
    return;
  }
  body.innerHTML = `<form class="toolbar" id="act-filters">
      <select name="agent"><option value="">Everyone</option>${state.users.map((u) => `<option value="${u.id}"${qp.get('agent') === String(u.id) ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
      <select name="type"><option value="">All types</option>${Object.keys(ACTIVITY_LABELS).map((t) => `<option value="${t}"${qp.get('type') === t ? ' selected' : ''}>${esc(activityLabel(t))}</option>`).join('')}</select>
    </form><div class="card"><ul class="timeline scroll-y tall" id="feed"></ul></div>`;
  const form = $('#act-filters');
  const load = async () => {
    const f = formData(form);
    const p = new URLSearchParams({ limit: 200 });
    if (f.agent) p.set('agent', f.agent);
    if (f.type) p.set('type', f.type);
    const rows = await api('GET', `/api/activity?${p}`);
    if (!Array.isArray(rows)) throw new Error(`Activity returned ${rows === null ? 'no data' : typeof rows}`);
    $('#feed').innerHTML = rows.map((a) => `<li class="t-${esc(a.type)}"><div class="t-head"><strong>${esc(a.user_name || 'System')}</strong> ${esc(activityLabel(a.type))}
      ${a.type === 'stage_change' ? `<span class="chip">${esc(stageLabel(a.from_stage))} → ${esc(stageLabel(a.to_stage))}</span>` : ''}
      · <a href="#/leads/${a.lead_id}">${esc(a.lead_name)}</a> <span class="small muted">${esc(fmtDateTime(a.created_at))}</span></div>
      ${a.note ? `<div class="t-note small">${esc(a.note)}</div>` : ''}</li>`).join('') || '<li class="empty">No activity yet</li>';
  };
  form.addEventListener('change', () => load().catch((e) => toast(e.message, true)));
  await load();
}

// ================= Settings (admin) =================
async function viewSettings(view) {
  state.meta = await api('GET', '/api/meta');
  view.innerHTML = `
    <div class="page-head"><h1>Settings</h1></div>
    <form class="card" id="settings-form">
      <div class="error-box hidden"></div>
      ${field('stale_days', 'Flag a lead as "untouched" after (days)', { type: 'number', value: state.meta.staleDays, attrs: 'min="1" max="60"' })}
      <button class="primary" type="submit">Save settings</button>
    </form>
    <div class="card"><div class="card-title"><h2>🏗️ Projects</h2><a class="btn sm" href="#/projects">Manage projects</a></div>
      <div class="btn-row">${state.projects.map((p) => `<a class="btn sm" href="#/projects/${p.id}">${projectLogo(p, 20)} ${esc(p.name)}</a>`).join('') || '<span class="muted small">No projects yet.</span>'}</div></div>
    <div class="card"><div class="card-title"><h2>🎨 Appearance</h2></div><p class="small">Use the 🌙 / ☀️ button in the top bar to switch between light and dark mode on each device.</p></div>
    <div class="card"><div class="card-title"><h2>📱 Install on your phone</h2></div>
      <p class="small">Open this site in <b>Chrome (Android)</b> → menu ⋮ → <b>Add to Home screen / Install app</b>. On <b>iPhone (Safari)</b> → Share → <b>Add to Home Screen</b>. It opens full-screen like an app.</p></div>
    <div class="card danger-zone"><div class="card-title"><h2>⚠️ Danger zone</h2></div>
      <p class="small">Start fresh: permanently delete all <b>sales team data</b> — leads and their journey, calls, payments, integration lead logs and flat holds / bookings.
        Projects, flats, brochures, your team, integrations, settings, website accounts and testimonials are kept. A CSV backup must be downloaded first.</p>
      <button type="button" class="danger" id="wipe-sales">🧹 Delete all sales data…</button></div>`;
  $('#wipe-sales').addEventListener('click', () => openWipeSalesModal().catch((e) => toast(e.message, true)));
  $('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    try {
      await api('PUT', '/api/settings', { stale_days: Number(f.stale_days) });
      state.meta = await api('GET', '/api/meta');
      toast('Settings saved');
    } catch (err) { const b = $('.error-box', e.target); b.textContent = err.message; b.classList.remove('hidden'); }
  });
}

// ================= Delete all sales data (admin) =================
async function openWipeSalesModal() {
  const { counts, valid_minutes: validMin } = await api('GET', '/api/admin/sales-data/summary');
  const rows = [['Leads (customers in the pipeline)', counts.leads], ['Journey entries (activities, follow-ups, stage moves)', counts.activities],
    ['Calls', counts.calls], ['Payments & payment links', counts.payments], ['Integration lead logs', counts.lead_logs], ['Flats on hold / booked (set back to available)', counts.flats_held_or_booked]];
  let token = null;
  openModal({
    title: '🧹 Delete all sales data', submitLabel: 'Delete everything permanently', submitClass: 'danger',
    body: `<p class="small">This permanently deletes:</p>
      <div class="details">${rows.map(([k, v]) => `<div><span class="k">${esc(k)}</span><span class="v">${v}</span></div>`).join('')}</div>
      <p class="small muted">Kept: projects, flats, brochures, team logins, integrations, settings, website customer accounts and testimonials.</p>
      <div class="wipe-step"><b>Step 1 — download the backup (required)</b>
        <p class="small">A ZIP with one CSV file per type of data (opens in Excel / Google Sheets). Keep it safe — it is the only copy after deleting.</p>
        <button type="button" class="primary" id="wipe-export">⬇️ Download CSV backup</button> <span class="small" id="wipe-export-status"></span></div>
      <fieldset class="wipe-step" id="wipe-confirm" disabled><b>Step 2 — confirm</b>
        ${field('confirm', 'Type DELETE to confirm', { required: true, attrs: 'autocomplete="off" placeholder="DELETE"' })}
        ${field('password', 'Your admin password', { type: 'password', required: true, attrs: 'autocomplete="current-password"' })}</fieldset>`,
    onOpen: (form) => {
      const submit = $('button[type=submit]', form);
      submit.disabled = true;
      const status = $('#wipe-export-status', form);
      $('#wipe-export', form).addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true; status.textContent = 'Preparing backup…';
        try {
          const res = await fetch('/api/admin/sales-data/export', { credentials: 'same-origin' });
          if (!res.ok) { let msg = `Backup failed (${res.status})`; try { msg = (await res.json()).error || msg; } catch { /* not JSON */ } throw new Error(msg); }
          const blob = await res.blob();
          const name = (/filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '') || [])[1] || 'krish-sales-data-backup.zip';
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60000);
          token = res.headers.get('X-Export-Token');
          status.textContent = `✅ Saved ${name} (${fmtBytes(blob.size)}). You have ${validMin} minutes to delete.`;
          $('#wipe-confirm', form).disabled = false;
          submit.disabled = false;
          $('[name=confirm]', form).focus();
        } catch (err) { status.textContent = `❌ ${err.message}`; } finally { btn.disabled = false; btn.textContent = token ? '⬇️ Download again' : '⬇️ Download CSV backup'; }
      });
    },
    onSubmit: async (f) => {
      if (!token) throw new Error('Download the CSV backup first');
      if (f.confirm !== 'DELETE') throw new Error('Type DELETE (in capital letters) to confirm');
      const r = await api('POST', '/api/admin/sales-data/wipe', { export_token: token, confirm: f.confirm, password: f.password });
      toast(`All sales data deleted (${r.deleted.leads} leads). The app is clean.`);
      location.hash = '#/dashboard';
    },
  });
}

// ================= Profile =================
function viewProfile(view) {
  const u = state.me;
  view.innerHTML = `
    <div class="page-head"><span class="avatar">${esc(initials(u.name))}</span><h1>My profile</h1></div>
    <div class="card"><div class="details">
      <div><span class="k">Name</span><span class="v">${esc(u.name)}</span></div>
      <div><span class="k">Mobile (login)</span><span class="v">${esc(u.phone)}</span></div>
      <div><span class="k">Role</span><span class="v">${u.role === 'admin' ? 'Admin' : 'Sales'}</span></div>
      <div><span class="k">Email</span><span class="v">${esc(u.email) || '—'}</span></div></div>
      ${u.role !== 'admin' ? '<p class="small muted">To change your name or number, ask the admin.</p>' : ''}
      <div class="btn-row mt"><button type="button" class="danger" id="profile-logout">⏻ Logout</button></div></div>
    <form class="card" id="pw-form"><h2>🔑 Change password</h2><div class="error-box hidden"></div>
      ${field('current_password', 'Current password', { type: 'password', required: true, attrs: 'autocomplete="current-password"' })}
      ${field('new_password', 'New password', { type: 'password', required: true, hint: 'At least 8 characters', attrs: 'autocomplete="new-password"' })}
      <button class="primary" type="submit">Update password</button></form>`;
  $('#profile-logout').addEventListener('click', logout);
  $('#pw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const box = $('.error-box', e.target);
    try { await api('POST', '/api/me/password', formData(e.target)); e.target.reset(); box.classList.add('hidden'); toast('Password updated'); } catch (err) { box.textContent = err.message; box.classList.remove('hidden'); }
  });
}

// ================= Boot =================
window.addEventListener('hashchange', router);
router();
if ('serviceWorker' in navigator) {
  // The staff app now lives under /staff/; remove the old site-wide worker from earlier versions.
  navigator.serviceWorker.getRegistrations().then((regs) => regs.filter((r) => new URL(r.scope).pathname === '/').forEach((r) => r.unregister())).catch(() => {});
  navigator.serviceWorker.register('/sw.js', { scope: '/staff/' }).catch(() => {});
}
