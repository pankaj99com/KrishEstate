'use strict';
// Project brochures for the staff app: makes a cover image of the brochure's first page in the browser
// (PDF via the bundled pdf.js; Word / OpenDocument / PowerPoint by reading the file's XML; images; text)
// and uploads the file in chunks. Uses api() from app.js.

const BROCHURE_ACCEPT = '.pdf,.doc,.docx,.odt,.rtf,.txt,.ppt,.pptx,.jpg,.jpeg,.png,.webp';
const COVER_W = 800;
const fmtBytes = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const fileExt = (name) => (String(name).toLowerCase().match(/\.([a-z0-9]{2,5})$/) || [])[1] || '';

function newCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.round(w); c.height = Math.round(h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  return [c, ctx];
}
// JPEG data URL, shrunk until it fits the server's cover limit.
function canvasToCover(c) {
  for (let q = 0.86; q >= 0.4; q -= 0.12) {
    const url = c.toDataURL('image/jpeg', q);
    if (url.length * 0.75 < 850 * 1024) return url;
  }
  const [s, sctx] = newCanvas(c.width / 2, c.height / 2);
  sctx.drawImage(c, 0, 0, s.width, s.height);
  return s.toDataURL('image/jpeg', 0.7);
}

// ---------- minimal ZIP reader (docx / pptx / odt are ZIP files) ----------
async function readZip(buf) {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a valid Office file');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const entries = new Map();
  const dec = new TextDecoder();
  for (let n = 0; n < count && v.getUint32(p, true) === 0x02014b50; n++) {
    const method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true);
    const nlen = v.getUint16(p + 28, true); const elen = v.getUint16(p + 30, true); const clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nlen));
    entries.set(name, { method, csize, local });
    p += 46 + nlen + elen + clen;
  }
  const raw = async (name) => {
    const e = entries.get(name);
    if (!e) return null;
    const start = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
    const data = new Uint8Array(buf, start, e.csize);
    if (e.method === 0) return data.slice().buffer;
    if (e.method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('Unsupported compression');
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
  };
  return {
    has: (name) => entries.has(name),
    names: () => [...entries.keys()],
    blob: async (name, type) => { const b = await raw(name); return b ? new Blob([b], type ? { type } : {}) : null; },
    xml: async (name) => { const b = await raw(name); return b ? new DOMParser().parseFromString(new TextDecoder().decode(b), 'application/xml') : null; },
  };
}
const kids = (el, local) => [...(el?.children || [])].filter((c) => c.localName === local);
const kid = (el, local) => kids(el, local)[0] || null;
const desc = (el, local) => (el ? [...el.getElementsByTagNameNS('*', local)] : []);
const attr = (el, local) => { if (!el) return null; for (const a of el.attributes) if (a.localName === local) return a.value; return null; };
const ancestor = (el, locals) => { for (let n = el?.parentElement; n; n = n.parentElement) if (locals.includes(n.localName)) return n; return null; };
// Relationship ids live in the "r:" namespace (r:id, r:embed); a plain id attribute on the same element must not be picked.
const relAttr = (el, local) => { if (!el) return null; for (const a of el.attributes) if (a.localName === local && /relationships/.test(a.namespaceURI || '')) return a.value; return attr(el, local); };
async function relMap(zip, relsPath, baseDir) {
  const doc = await zip.xml(relsPath);
  const map = {};
  for (const r of desc(doc, 'Relationship')) {
    const t = r.getAttribute('Target') || '';
    const parts = (t.startsWith('/') ? t.slice(1) : `${baseDir}${t}`).split('/');
    const out = [];
    for (const s of parts) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); }
    map[r.getAttribute('Id')] = out.join('/');
  }
  return map;
}
async function loadBitmap(blob) {
  try { return await createImageBitmap(blob); } catch { return null; }
}

// ---------- page layout used for Word / OpenDocument / text ----------
// blocks: { text, size(px), bold, align, color } | { img: ImageBitmap, w, h }
function drawPage(ctx, blocks, { W, H, margin }) {
  let y = margin;
  const maxW = W - margin * 2;
  for (const b of blocks) {
    if (y > H - margin) break;
    if (b.img) {
      let w = Math.min(b.w || b.img.width, maxW);
      let h = w * (b.img.height / b.img.width);
      if (h > H - margin - y) { if (H - margin - y < 60) break; h = H - margin - y; w = h * (b.img.width / b.img.height); }
      const x = b.align === 'center' || w < maxW * 0.95 ? margin + (maxW - w) / 2 : margin;
      ctx.drawImage(b.img, x, y, w, h);
      y += h + 10;
      continue;
    }
    const size = b.size || 15;
    ctx.font = `${b.bold ? '700 ' : ''}${size}px ${b.serif ? 'Georgia, serif' : 'Segoe UI, Roboto, Arial, sans-serif'}`;
    ctx.fillStyle = b.color || '#1f2937';
    ctx.textBaseline = 'top';
    const words = String(b.text || '').replace(/\s+/g, ' ').trim().split(' ');
    if (!words[0]) { y += size * 0.7; continue; }
    let line = '';
    const lines = [];
    for (const w of words) {
      const t = line ? `${line} ${w}` : w;
      if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
    }
    lines.push(line);
    for (const l of lines) {
      if (y + size > H - margin) break;
      const lw = ctx.measureText(l).width;
      const x = b.align === 'center' ? margin + (maxW - lw) / 2 : b.align === 'right' ? margin + maxW - lw : margin;
      ctx.fillText(l, x, y);
      y += size * 1.35;
    }
    y += size * 0.45;
  }
}

async function docxCover(zip) {
  const doc = await zip.xml('word/document.xml');
  if (!doc) throw new Error('No document');
  const rels = await relMap(zip, 'word/_rels/document.xml.rels', 'word/');
  const body = desc(doc, 'body')[0];
  const sect = desc(body, 'sectPr').pop();
  const pg = kid(sect, 'pgSz');
  const pgW = Number(attr(pg, 'w')) || 11906; const pgH = Number(attr(pg, 'h')) || 16838;
  const scale = COVER_W / pgW; // px per twip
  const margin = Math.max(24, Math.min(110, (Number(attr(kid(sect, 'pgMar'), 'left')) || 1440) * scale));
  const W = COVER_W; const H = pgH * scale;
  const blocks = [];
  let background = null;
  let pageBreak = false;
  let content = 0;
  for (const p of desc(body, 'p')) {
    if (pageBreak) break;
    const pPr = kid(p, 'pPr');
    const style = (attr(kid(pPr, 'pStyle'), 'val') || '').toLowerCase();
    const jc = attr(kid(pPr, 'jc'), 'val');
    let text = '';
    let sz = 0; let bold = /title|heading/.test(style); let color = null;
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const ln = n.localName;
      if (ln === 'lastRenderedPageBreak' && content > 2) { pageBreak = true; break; }
      if (ln === 'br' && attr(n, 'type') === 'page') { if (content) { pageBreak = true; break; } continue; }
      if (ln === 't') text += n.textContent;
      else if (ln === 'tab') text += ' ';
      else if (ln === 'rPr') {
        if (!sz) sz = Number(attr(kid(n, 'sz'), 'val')) || 0;
        if (kid(n, 'b') && attr(kid(n, 'b'), 'val') !== '0') bold = true;
        const c = attr(kid(n, 'color'), 'val'); if (c && /^[0-9a-f]{6}$/i.test(c) && !color) color = `#${c}`;
      } else if (ln === 'blip' || ln === 'imagedata') {
        const id = relAttr(n, 'embed') || relAttr(n, 'id');
        const target = rels[id];
        if (!target) continue;
        const holder = ancestor(n, ['anchor', 'inline']);
        const ext = holder ? kid(holder, 'extent') : null;
        const cx = Number(attr(ext, 'cx')) || 0; const cy = Number(attr(ext, 'cy')) || 0;
        const bmp = await loadBitmap(await zip.blob(target));
        if (!bmp) continue;
        const w = cx ? (cx / 635) * scale : bmp.width; const h = cy ? (cy / 635) * scale : bmp.height;
        // A floating picture covering most of the page is the brochure's cover artwork.
        if (holder?.localName === 'anchor' && w * h > W * H * 0.45) { if (!background) background = bmp; }
        else blocks.push({ img: bmp, w, h, align: jc });
        content++;
      }
    }
    if (text.trim()) {
      const pt = sz ? sz / 2 : style.includes('title') ? 26 : style.includes('heading1') ? 18 : style.includes('heading') ? 14 : 11;
      blocks.push({ text, size: Math.max(9, pt * 20 * scale), bold, align: jc === 'both' ? 'left' : jc, color });
      content++;
    }
  }
  const [c, ctx] = newCanvas(W, H);
  if (background) ctx.drawImage(background, 0, 0, W, H);
  drawPage(ctx, blocks, { W, H, margin });
  return c;
}

async function odtCover(zip) {
  const doc = await zip.xml('content.xml');
  const text = desc(doc, 'text')[0];
  if (!text) throw new Error('No document');
  const W = COVER_W; const H = W * 1.414; const blocks = [];
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_ELEMENT);
  let content = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.localName === 'soft-page-break' && content) break;
    if (n.localName === 'h' || (n.localName === 'p' && !ancestor(n, ['frame']))) {
      const t = n.textContent.trim();
      const head = n.localName === 'h' || /title|heading/i.test(attr(n, 'style-name') || '');
      if (t) { blocks.push({ text: t, size: head ? 26 : 15, bold: head }); content++; }
    } else if (n.localName === 'image') {
      const bmp = await loadBitmap(await zip.blob(attr(n, 'href') || ''));
      if (bmp) { blocks.push({ img: bmp, align: 'center' }); content++; }
    }
  }
  const [c, ctx] = newCanvas(W, H);
  drawPage(ctx, blocks, { W, H, margin: 60 });
  return c;
}

async function pptxCover(zip) {
  const pres = await zip.xml('ppt/presentation.xml');
  const sz = desc(pres, 'sldSz')[0];
  const sw = Number(attr(sz, 'cx')) || 12192000; const sh = Number(attr(sz, 'cy')) || 6858000;
  const presRels = await relMap(zip, 'ppt/_rels/presentation.xml.rels', 'ppt/');
  const firstId = relAttr(desc(pres, 'sldId')[0], 'id');
  const slidePath = (firstId && presRels[firstId]) || 'ppt/slides/slide1.xml';
  const W = 1000; const k = W / sw; const H = sh * k;
  // Slide -> layout -> master: placeholders inherit their position from the layout/master, pictures there are part of the design.
  const parts = [];
  for (let path = slidePath, i = 0; path && i < 3; i++) {
    const xml = await zip.xml(path);
    if (!xml) break;
    const dir = path.replace(/[^/]+$/, '');
    const relsPath = `${dir}_rels/${path.split('/').pop()}.rels`;
    const rels = await relMap(zip, relsPath, dir);
    parts.push({ xml, rels });
    const relDoc = await zip.xml(relsPath);
    const next = desc(relDoc, 'Relationship').find((r) => /slide(Layout|Master)$/.test(r.getAttribute('Type') || ''));
    path = next ? rels[next.getAttribute('Id')] : null;
  }
  if (!parts.length) throw new Error('No slides');
  const xfrmBox = (el) => {
    const x = kid(el, 'spPr') || kid(el, 'grpSpPr');
    const xf = x && kid(x, 'xfrm');
    if (!xf) return null;
    const off = kid(xf, 'off'); const ext = kid(xf, 'ext');
    const b = { x: Number(attr(off, 'x') || 0) * k, y: Number(attr(off, 'y') || 0) * k, w: Number(attr(ext, 'cx') || 0) * k, h: Number(attr(ext, 'cy') || 0) * k };
    return b.w && b.h ? b : null;
  };
  const phOf = (el) => desc(kid(el, 'nvSpPr') || kid(el, 'nvPicPr'), 'ph')[0] || null;
  const phKey = (ph) => attr(ph, 'type') || 'body';
  const shapes = (xml) => desc(desc(xml, 'spTree')[0], '*').filter((e) => e.localName === 'pic' || e.localName === 'sp');
  const inherited = (ph) => {
    for (const part of parts.slice(1)) {
      const m = shapes(part.xml).find((s) => { const p = phOf(s); return p && (phKey(p) === phKey(ph) || (attr(ph, 'idx') && attr(p, 'idx') === attr(ph, 'idx'))); });
      const b = m && xfrmBox(m);
      if (b) return b;
    }
    const t = phKey(ph);
    return /title/i.test(t) ? { x: W * 0.08, y: H * (t === 'ctrTitle' ? 0.3 : 0.06), w: W * 0.84, h: H * 0.22 } : { x: W * 0.1, y: H * 0.55, w: W * 0.8, h: H * 0.3 };
  };
  const [c, ctx] = newCanvas(W, H);
  const drawPic = async (el, rels, b) => {
    const blip = desc(el, 'blip')[0];
    const bmp = blip && await loadBitmap(await zip.blob(rels[relAttr(blip, 'embed')]));
    if (bmp && b) ctx.drawImage(bmp, b.x, b.y, b.w, b.h);
  };
  // Background image: the first of slide / layout / master that has one.
  for (const part of parts) {
    const bg = desc(kid(part.xml.documentElement, 'cSld'), 'bg')[0];
    const blip = bg && desc(bg, 'blip')[0];
    if (blip) { const bmp = await loadBitmap(await zip.blob(part.rels[relAttr(blip, 'embed')])); if (bmp) { ctx.drawImage(bmp, 0, 0, W, H); break; } }
  }
  for (const part of parts.slice(1).reverse()) {
    for (const el of shapes(part.xml)) if (el.localName === 'pic' && !phOf(el)) await drawPic(el, part.rels, xfrmBox(el));
  }
  const { xml, rels } = parts[0];
  for (const el of shapes(xml)) {
    const ph = phOf(el);
    const b = xfrmBox(el) || (ph ? inherited(ph) : null);
    if (!b) continue;
    if (el.localName === 'pic') { await drawPic(el, rels, b); continue; }
    const paras = desc(kid(el, 'txBody'), 'p');
    const isTitle = ph && /title/i.test(phKey(ph));
    const blocks = [];
    for (const p of paras) {
      const t = desc(p, 't').map((x) => x.textContent).join('');
      if (!t.trim()) continue;
      const rPr = desc(p, 'rPr')[0] || desc(p, 'defRPr')[0];
      const pt = (Number(attr(rPr, 'sz')) || (isTitle ? 4400 : 2400)) / 100;
      const fill = desc(rPr, 'srgbClr')[0];
      const algn = attr(kid(p, 'pPr'), 'algn');
      blocks.push({ text: t, size: Math.max(10, pt * 12700 * k), bold: attr(rPr, 'b') === '1', color: fill ? `#${attr(fill, 'val')}` : '#111827',
        align: algn === 'ctr' || (ph && /ctrTitle|subTitle/.test(phKey(ph))) ? 'center' : algn === 'r' ? 'right' : 'left' });
    }
    if (!blocks.length) continue;
    ctx.save(); ctx.translate(b.x, b.y);
    drawPage(ctx, blocks, { W: b.w, H: b.h + 4, margin: 4 });
    ctx.restore();
  }
  return c;
}

// Reads the visible text of an RTF file: skips font/colour/style tables, pictures and other hidden groups.
const RTF_SKIP = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'themedata', 'colorschememapping', 'latentstyles', 'datastore',
  'xmlnstbl', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'mmathPr', 'object', 'shppict', 'nonshppict', 'header', 'footer',
  'headerl', 'headerr', 'headerf', 'footerl', 'footerr', 'footerf', 'fldinst', 'filetbl', 'revtbl', 'pgdsctbl', 'wgrffmtfilter', 'defchp', 'defpap', 'sp']);
function rtfToText(s) {
  let out = ''; let skip = false; let uc = 1; let pendingSkip = 0;
  const stack = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '{') { stack.push({ skip, uc }); continue; }
    if (ch === '}') { const st = stack.pop(); if (st) ({ skip, uc } = st); continue; }
    if (ch === '\\') {
      const nx = s[i + 1];
      if (nx === '\\' || nx === '{' || nx === '}') { if (!skip) out += nx; i++; continue; }
      if (nx === '*') { skip = true; i++; continue; }
      if (nx === "'") { const code = parseInt(s.substr(i + 2, 2), 16); i += 3; if (pendingSkip) { pendingSkip--; continue; } if (!skip && code) out += String.fromCharCode(code); continue; }
      if (nx === '~') { if (!skip) out += ' '; i++; continue; }
      const m = /^([a-zA-Z]+)(-?\d+)? ?/.exec(s.slice(i + 1, i + 40));
      if (!m) { i++; continue; }
      i += m[0].length;
      const word = m[1]; const num = m[2] !== undefined ? Number(m[2]) : null;
      if (RTF_SKIP.has(word)) skip = true;
      else if (word === 'uc') uc = num ?? 1;
      else if (word === 'u' && num !== null) { if (!skip) out += String.fromCharCode(num < 0 ? num + 65536 : num); pendingSkip = uc; }
      else if (!skip && (word === 'par' || word === 'line' || word === 'sect' || word === 'page')) out += '\n';
      else if (!skip && (word === 'tab' || word === 'cell')) out += ' ';
      else if (!skip && word === 'row') out += '\n';
      continue;
    }
    if (ch === '\r' || ch === '\n') continue;
    if (pendingSkip) { pendingSkip--; continue; }
    if (!skip) out += ch;
  }
  return out;
}
function textCover(text) {
  const W = COVER_W; const H = W * 1.414;
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim());
  const first = lines.findIndex(Boolean);
  const blocks = lines.slice(Math.max(first, 0), first + 60).map((l, i) => (i === 0 ? { text: l, size: 30, bold: true, serif: true, color: '#062e27' } : { text: l, size: 16 }));
  const [c, ctx] = newCanvas(W, H);
  ctx.fillStyle = '#c9a54a'; ctx.fillRect(0, 0, W, 10);
  drawPage(ctx, blocks, { W, H, margin: 64 });
  return c;
}

async function pdfCover(file) {
  const pdfjs = await import('/vendor/pdfjs/pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, useSystemFonts: true }).promise;
  try {
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(COVER_W / base.width, 1300 / base.height) * 1.0;
    const vp = page.getViewport({ scale });
    const [c, ctx] = newCanvas(vp.width, vp.height);
    await page.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise;
    return c;
  } finally { pdf.destroy(); }
}

async function imageCover(blob) {
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, 1000 / Math.max(bmp.width, bmp.height));
  const [c, ctx] = newCanvas(bmp.width * s, bmp.height * s);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

// Branded placeholder for formats a browser cannot read (old .doc / .ppt) or files that fail to render.
function fallbackCover(project, ext) {
  const W = COVER_W; const H = W * 1.414;
  const [c, ctx] = newCanvas(W, H);
  const [c1, c2] = (typeof LOGO_PALETTE !== 'undefined' ? LOGO_PALETTE[(project?.logo_color || 0) % LOGO_PALETTE.length] : ['#0f6b57', '#062e27']);
  const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
  g.addColorStop(0, c1); g.addColorStop(1, c2);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,.12)';
  for (let i = 0; i < 6; i++) { const bw = 90 + (i % 3) * 20; const bh = 260 + ((i * 97) % 320); ctx.fillRect(40 + i * 125, H - bh, bw, bh); }
  ctx.fillStyle = '#e9cd7e'; ctx.font = '700 22px Segoe UI, Arial, sans-serif'; ctx.textBaseline = 'top';
  ctx.fillText('PROJECT BROCHURE', 64, 64);
  ctx.save(); ctx.translate(0, 70);
  drawPage(ctx, [{ text: project?.name || 'Krish Real Estate', size: 64, bold: true, serif: true, color: '#ffffff' },
    { text: project?.location ? `📍 ${project.location}` : '', size: 26, color: 'rgba(255,255,255,.9)' }], { W, H: H - 200, margin: 64 });
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.font = '700 20px Segoe UI, Arial, sans-serif';
  ctx.fillText(`${(ext || 'file').toUpperCase()} · Krish Real Estate`, 64, H - 70);
  return c;
}

// Returns { cover: dataURL, generated: 'page' | 'placeholder' }.
async function makeBrochureCover(file, project) {
  const ext = fileExt(file.name);
  try {
    let c = null;
    if (ext === 'pdf') c = await pdfCover(file);
    else if (['jpg', 'jpeg', 'png', 'webp'].includes(ext)) c = await imageCover(file);
    else if (ext === 'txt') c = textCover(await file.text());
    else if (ext === 'rtf') c = textCover(rtfToText(await file.text()));
    else if (['docx', 'pptx', 'odt'].includes(ext)) {
      const zip = await readZip(await file.arrayBuffer());
      c = ext === 'docx' ? await docxCover(zip) : ext === 'pptx' ? await pptxCover(zip) : await odtCover(zip);
    }
    if (c) return { cover: canvasToCover(c), generated: 'page' };
  } catch (e) { console.warn('Brochure preview failed', e); }
  return { cover: canvasToCover(fallbackCover(project, ext)), generated: 'placeholder' };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error || new Error('Could not read the file'));
    r.readAsDataURL(blob);
  });
}

async function uploadBrochure(projectId, file, cover, onProgress = () => {}) {
  const start = await api('POST', `/api/projects/${projectId}/brochure`, { name: file.name, size: file.size });
  for (let seq = 0; seq < start.chunks; seq++) {
    const data = await blobToBase64(file.slice(seq * start.chunk_size, (seq + 1) * start.chunk_size));
    for (let attempt = 1; ; attempt++) {
      try { await api('POST', `/api/brochures/${start.upload_id}/chunk`, { seq, data }); break; } catch (e) {
        if (attempt >= 3 || (e.status && e.status < 500 && e.status !== 408 && e.status !== 429)) throw e;
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
    onProgress((seq + 1) / start.chunks);
  }
  return api('POST', `/api/brochures/${start.upload_id}/finish`, { cover });
}

// ---------- shared picker UI (project form and the project page) ----------
function brochurePickerHtml(p = {}) {
  const b = p.brochure;
  return `<div class="field full brochure-field">
    <label>Project brochure <span class="muted small">(PDF, Word, PowerPoint, OpenDocument, RTF, text or image · max 20 MB)</span></label>
    <div class="bro-pick">
      <div class="bro-thumb" data-bro="thumb">${b?.cover_url ? `<img src="${b.cover_url}" alt="Brochure cover">` : '<span>📄</span>'}</div>
      <div class="bro-side">
        <input type="file" data-bro="file" accept="${BROCHURE_ACCEPT}">
        <div class="hint" data-bro="status">${b ? `Current: <b>${esc(b.name)}</b> · ${fmtBytes(b.size)}. Choose a file to replace it.` : 'Optional. The first page is shown on the website with a download button.'}</div>
        <label class="bro-cover-lbl">Custom cover image <span class="muted small">(optional – replaces the automatic first-page preview)</span>
          <input type="file" data-bro="cover" accept=".jpg,.jpeg,.png,.webp"></label>
        <div class="bro-progress hidden" data-bro="progress"><i></i></div>
      </div>
    </div></div>`;
}
function wireBrochurePicker(form, project) {
  const el = (k) => form.querySelector(`[data-bro="${k}"]`);
  const st = { file: null, cover: null, customCover: false, busy: null };
  const show = (url) => { el('thumb').innerHTML = ''; const img = new Image(); img.alt = 'Brochure cover preview'; img.src = url; el('thumb').appendChild(img); };
  el('file').addEventListener('change', () => {
    const f = el('file').files[0];
    st.file = null;
    if (!f) return;
    const ext = fileExt(f.name);
    if (!BROCHURE_ACCEPT.split(',').includes(`.${ext}`)) { el('status').textContent = 'This file type is not supported.'; el('file').value = ''; return; }
    if (f.size > 20 * 1024 * 1024) { el('status').textContent = 'File is larger than 20 MB. Please compress it first.'; el('file').value = ''; return; }
    st.file = f;
    el('status').textContent = `Preparing preview of ${f.name}…`;
    st.busy = makeBrochureCover(f, project).then((r) => {
      if (st.file !== f) return;
      if (!st.customCover) { st.cover = r.cover; show(r.cover); }
      el('status').textContent = `${f.name} · ${fmtBytes(f.size)} — ${r.generated === 'page' ? 'first page shown as the cover' : 'preview not possible for this format, a branded cover is used (you can upload your own)'}.`;
    }).finally(() => { st.busy = null; });
  });
  el('cover').addEventListener('change', async () => {
    const f = el('cover').files[0];
    if (!f) return;
    try { st.cover = canvasToCover(await imageCover(f)); st.customCover = true; show(st.cover); } catch { toast('Could not read that image', true); }
  });
  return {
    get changed() { return !!st.file || st.customCover; },
    // Uploads whatever was chosen for the given project; returns true if something was saved.
    async save(projectId) {
      if (st.busy) await st.busy;
      const bar = el('progress'); const fill = bar.querySelector('i');
      if (st.file) {
        bar.classList.remove('hidden');
        el('status').textContent = `Uploading ${st.file.name}…`;
        await uploadBrochure(projectId, st.file, st.cover, (k) => { fill.style.width = `${Math.round(k * 100)}%`; el('status').textContent = `Uploading ${st.file.name}… ${Math.round(k * 100)}%`; });
        st.file = null; st.customCover = false; el('file').value = '';
        return true;
      }
      if (st.customCover) { await api('PUT', `/api/projects/${projectId}/brochure/cover`, { cover: st.cover }); st.customCover = false; return true; }
      return false;
    },
  };
}
