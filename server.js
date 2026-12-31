const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { db, getSecret, hashPassword, verifyPassword, transaction } = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const SECRET = getSecret();
const SESSION_HOURS = 12;
const COOKIE = 'krish_session';

// ---------- Reference data ----------
const STAGES = [
  { key: 'registered', label: 'Registered' },
  { key: 'onboarded', label: 'Onboarded' },
  { key: 'project_explained', label: 'Project Explained' },
  { key: 'floor_plan', label: 'Floor Plans Shown' },
  { key: 'pricing', label: 'Pricing Discussed' },
  { key: 'site_visit', label: 'Site Visit Done' },
  { key: 'negotiation', label: 'Negotiation' },
  { key: 'booked', label: 'Booked' },
];
const STAGE_INDEX = Object.fromEntries(STAGES.map((s, i) => [s.key, i]));
const STAGE_CASE = `CASE l.stage ${STAGES.map((s, i) => `WHEN '${s.key}' THEN ${i}`).join(' ')} ELSE 0 END`;

const OPTIONS = {
  genders: ['Male', 'Female', 'Other', 'Prefer not to say'],
  nationalities: ['Indian', 'NRI (Indian citizen abroad)', 'OCI / PIO', 'Foreign National'],
  occupations: ['Salaried - IT/ITES', 'Salaried - Non-IT', 'Business Owner', 'Self-employed Professional', 'Government Employee', 'Retired', 'Homemaker', 'Other'],
  sources: ['99acres', 'MagicBricks', 'Housing.com', 'NoBroker', 'Facebook Ads', 'Instagram Ads', 'Facebook / Instagram Ads', 'Google Ads', 'Company Website', 'Walk-in', 'Referral', 'Channel Partner / Broker', 'Hoarding / Print', 'Property Expo', 'Other'],
  configurations: ['1 BHK', '2 BHK', '2.5 BHK', '3 BHK', '3.5 BHK', '4 BHK', 'Penthouse', 'Villa / Row House', 'Plot / Land'],
  purposes: ['Self use', 'Investment', 'Both'],
  timelines: ['Immediate (0-1 month)', '1-3 months', '3-6 months', '6-12 months', 'Just exploring'],
  homeLoan: ['Yes - pre-approved', 'Yes - required', 'No'],
  activityTypes: [
    { key: 'call', label: 'Phone call' },
    { key: 'whatsapp', label: 'WhatsApp / SMS' },
    { key: 'meeting', label: 'Office meeting' },
    { key: 'site_visit', label: 'Site visit' },
    { key: 'email', label: 'Email' },
    { key: 'note', label: 'Note' },
  ],
  lostReasons: ['Budget mismatch', 'Location not suitable', 'Bought elsewhere', 'Not responding', 'Loan not approved', 'Possession timeline', 'Just exploring', 'Other'],
};
const ACTIVITY_KEYS = OPTIONS.activityTypes.map((a) => a.key);

function getSetting(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
}
const staleDays = () => Number(getSetting('stale_days', 7)) || 7;

// ---------- Helpers ----------
class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const bad = (msg, extra) => new HttpError(400, msg, extra);

function str(v, max = 500) {
  if (v === undefined || v === null) return '';
  return String(v).trim().slice(0, max);
}
function intOrNull(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Math.round(Number(String(v).replace(/[,\s]/g, '')));
  if (!Number.isFinite(n) || n < 0) throw bad('Amounts must be positive numbers');
  return n;
}
function normalizeIndianMobile(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}
// Customers may be NRIs, so international numbers (+country code) are allowed for leads.
function normalizeLeadPhone(v) {
  const raw = String(v || '').trim();
  const indian = normalizeIndianMobile(raw);
  if (indian) return indian;
  const d = raw.replace(/\D/g, '');
  if (raw.startsWith('+') && d.length >= 8 && d.length <= 15) return '+' + d;
  return null;
}
function toDbTime(v) {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw bad('Invalid date/time');
  return d.toISOString().replace('T', ' ').slice(0, 19);
}
function fmtIst(dbTime) {
  return new Date(dbTime.replace(' ', 'T') + 'Z').toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
}
function validatePassword(p) {
  if (typeof p !== 'string' || p.length < 8) throw bad('Password must be at least 8 characters');
}
const fullName = (u) => `${u.first_name} ${u.last_name || ''}`.trim();
function audit(actorId, action, details) {
  db.prepare('INSERT INTO audit_log (actor_id, action, details) VALUES (?, ?, ?)').run(actorId ?? null, action, details || '');
}
function logActivity(leadId, userId, type, note, fromStage = null, toStage = null) {
  db.prepare('INSERT INTO activities (lead_id, user_id, type, from_stage, to_stage, note) VALUES (?, ?, ?, ?, ?, ?)')
    .run(leadId, userId, type, fromStage, toStage, note || '');
  db.prepare("UPDATE leads SET last_activity_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(leadId);
}

// ---------- Sessions ----------
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function unsign(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}
function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
function setSessionCookie(req, res, user) {
  const token = sign({ uid: user.id, tv: user.token_version, exp: Date.now() + SESSION_HOURS * 3600e3 });
  const secure = process.env.COOKIE_SECURE === '1' || req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}${secure}`);
}

function auth(req, _res, next) {
  const p = unsign(readCookie(req, COOKIE));
  if (!p) return next(new HttpError(401, 'Please log in'));
  const user = db.prepare('SELECT * FROM users WHERE id = ? AND deleted = 0').get(p.uid);
  if (!user || !user.active || user.token_version !== p.tv) return next(new HttpError(401, 'Session expired, please log in again'));
  req.user = user;
  next();
}
const adminOnly = (req, _res, next) => (req.user.role === 'admin' ? next() : next(new HttpError(403, 'Admin access required')));

const loginFailures = new Map();
function checkRateLimit(key) {
  const now = Date.now();
  const rec = loginFailures.get(key);
  if (rec && rec.until > now) throw new HttpError(429, 'Too many failed attempts. Try again in 15 minutes.');
}
function recordFailure(key) {
  const now = Date.now();
  const rec = loginFailures.get(key) || { count: 0, until: 0 };
  rec.count += 1;
  if (rec.count >= 5) { rec.until = now + 15 * 60e3; rec.count = 0; }
  loginFailures.set(key, rec);
}

// ---------- App ----------
const app = express();
app.disable('x-powered-by');
// On Vercel every request arrives through Vercel's proxy; elsewhere only trust local reverse proxies.
app.set('trust proxy', process.env.VERCEL ? true : 'loopback, linklocal, uniquelocal');
// Saving requests always pull the latest data first: on Vercel consecutive requests (e.g. "create property" then its photo
// uploads) can reach different server instances whose local database replicas would otherwise lag by up to 300 ms.
app.use((req, _res, next) => { try { db.sync(req.method !== 'GET' && req.method !== 'HEAD'); } catch (e) { console.error('db sync failed', e.message); } next(); });
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; media-src 'self' https:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
  next();
});
// Brochure uploads arrive in ~512 KB pieces (base64 in JSON), so only those routes get a bigger body limit.
const BROCHURE_UPLOAD_PATH = /^\/api\/(brochures\/\d+\/(chunk|finish)|projects\/\d+\/brochure(\/cover)?|listings\/\d+\/photos)$/;
const brochureJson = express.json({ limit: '2mb' });
app.use((req, res, next) => (BROCHURE_UPLOAD_PATH.test(req.path) ? brochureJson(req, res, next) : next()));
// Raw body is kept so payment-gateway / Facebook webhook signatures can be verified.
app.use(express.json({ limit: '200kb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.use(['/hooks', '/p', '/pay'], express.urlencoded({ extended: false, limit: '100kb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
// State-changing API calls must be JSON; together with SameSite=Strict cookies this blocks CSRF.
app.use(['/api', '/c/api'], (req, _res, next) => {
  // A bodiless DELETE is allowed: cross-site pages cannot send DELETE without a CORS preflight.
  const emptyDelete = req.method === 'DELETE' && !Number(req.headers['content-length'] || 0) && !req.headers['transfer-encoding'];
  if (['POST', 'PUT', 'DELETE'].includes(req.method) && !emptyDelete && !req.is('application/json')) {
    return next(new HttpError(415, 'Requests must be JSON'));
  }
  next();
});

const wrap = (fn) => (req, res, next) => {
  try {
    const out = fn(req, res);
    if (out !== undefined) res.json(out);
  } catch (e) { next(e); }
};

// ----- Setup & auth -----
const adminExists = () => !!db.prepare("SELECT 1 FROM users WHERE role = 'admin' AND deleted = 0").get();

app.get('/api/setup-status', wrap(() => ({ needsSetup: !adminExists() })));

app.post('/api/setup', wrap((req, res) => {
  if (adminExists()) throw new HttpError(409, 'Admin already set up');
  const b = req.body || {};
  const phone = normalizeIndianMobile(b.phone);
  if (!str(b.first_name)) throw bad('First name is required');
  if (!phone) throw bad('Enter a valid 10-digit Indian mobile number');
  validatePassword(b.password);
  const info = db.prepare("INSERT INTO users (first_name, last_name, phone, email, password_hash, role) VALUES (?, ?, ?, ?, ?, 'admin')")
    .run(str(b.first_name, 60), str(b.last_name, 60), phone, str(b.email, 120), hashPassword(b.password));
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  audit(user.id, 'admin_setup', `Admin account created for ${phone}`);
  setSessionCookie(req, res, user);
  return { ok: true };
}));

app.post('/api/login', wrap((req, res) => {
  const b = req.body || {};
  const phone = normalizeIndianMobile(b.phone);
  const key = `${req.ip}|${phone || b.phone}`;
  checkRateLimit(key);
  const user = phone && db.prepare('SELECT * FROM users WHERE phone = ? AND deleted = 0').get(phone);
  if (!user || !verifyPassword(String(b.password || ''), user.password_hash)) {
    recordFailure(key);
    throw new HttpError(401, 'Incorrect phone number or password');
  }
  if (!user.active) throw new HttpError(403, 'Your account is deactivated. Contact the admin.');
  loginFailures.delete(key);
  db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(user.id);
  setSessionCookie(req, res, user);
  return { ok: true, role: user.role };
}));

app.post('/api/logout', (_req, res) => {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

app.get('/api/meta', wrap(() => ({ stages: STAGES, options: OPTIONS, staleDays: staleDays() })));

app.use('/api', auth);

const publicUser = (u) => ({
  id: u.id, first_name: u.first_name, last_name: u.last_name, name: fullName(u), phone: u.phone, email: u.email,
  role: u.role, active: !!u.active, created_at: u.created_at, last_login_at: u.last_login_at,
});

app.get('/api/me', wrap((req) => publicUser(req.user)));

// Browser-side crashes (e.g. on staff phones) are written to the server log so they can be diagnosed.
const clientErrorTimes = new Map();
app.post('/api/client-error', wrap((req) => {
  const now = Date.now();
  const recent = (clientErrorTimes.get(req.user.id) || []).filter((t) => now - t < 60e3);
  if (recent.length >= 10) return { ok: false };
  recent.push(now); clientErrorTimes.set(req.user.id, recent);
  const b = req.body || {};
  console.error('client error', JSON.stringify({ user: req.user.id, role: req.user.role, page: str(b.page, 200), message: str(b.message, 500), stack: str(b.stack, 2000), ua: str(req.get('user-agent'), 200) }));
  return { ok: true };
}));

app.post('/api/me/password', wrap((req, res) => {
  const b = req.body || {};
  if (!verifyPassword(String(b.current_password || ''), req.user.password_hash)) throw bad('Current password is incorrect');
  validatePassword(b.new_password);
  db.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(hashPassword(b.new_password), req.user.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  setSessionCookie(req, res, user);
  audit(req.user.id, 'password_changed', 'Changed own password');
  return { ok: true };
}));

// ----- Settings (admin) -----
app.put('/api/settings', adminOnly, wrap((req) => {
  const b = req.body || {};
  if (b.stale_days !== undefined) {
    const n = Number(b.stale_days);
    if (!Number.isInteger(n) || n < 1 || n > 60) throw bad('Stale threshold must be between 1 and 60 days');
    setSetting('stale_days', n);
  }
  audit(req.user.id, 'settings_updated', JSON.stringify(b).slice(0, 500));
  return { ok: true };
}));

// ----- Delete all sales data (admin) -----
// Removes the sales team's working data (leads + journey, calls, payments, lead logs, flat holds/bookings) but keeps
// projects, flats, brochures, users, integrations, settings, website accounts and testimonials.
// A CSV backup must be downloaded first: the wipe needs the token of a fresh, complete export taken of the same data.
const SALES_TABLES = ['leads', 'activities', 'calls', 'payments', 'integration_events'];
const EXPORT_VALID_MIN = 30;
function salesDataSignature() {
  const parts = SALES_TABLES.map((t) => { const r = db.prepare(`SELECT COUNT(*) AS c, COALESCE(MAX(id), 0) AS m FROM ${t}`).get(); return `${t}:${r.c}:${r.m}`; });
  const u = db.prepare("SELECT COUNT(*) AS c, COALESCE(SUM(id), 0) AS s FROM units WHERE status IN ('hold','booked') OR quoted_price IS NOT NULL").get();
  return [...parts, `units:${u.c}:${u.s}`].join('|');
}
function salesDataCounts() {
  const n = (sql) => db.prepare(sql).get().c;
  return {
    leads: n('SELECT COUNT(*) AS c FROM leads'), activities: n('SELECT COUNT(*) AS c FROM activities'), calls: n('SELECT COUNT(*) AS c FROM calls'),
    payments: n('SELECT COUNT(*) AS c FROM payments'), lead_logs: n('SELECT COUNT(*) AS c FROM integration_events'),
    flats_held_or_booked: n("SELECT COUNT(*) AS c FROM units WHERE status IN ('hold','booked')"),
  };
}
function toCsv(rows, fallbackCols = []) {
  const cols = rows.length ? Object.keys(rows[0]) : fallbackCols;
  return `\uFEFF${[cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n')}`;
}
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
// Streams a ZIP (one deflated CSV per entry) so large exports stay within hosting response limits.
function writeZip(res, files) {
  const zlib = require('zlib');
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const raw = Buffer.from(f.data, 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = crc32(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(dosTime, 10); head.writeUInt16LE(dosDate, 12); head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(comp.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(name.length, 26); head.writeUInt16LE(0, 28);
    res.write(Buffer.concat([head, name, comp]));
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(dosTime, 12); cd.writeUInt16LE(dosDate, 14); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([cd, name]));
    offset += 30 + name.length + comp.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  res.end(Buffer.concat([cdBuf, end]));
}

app.get('/api/admin/sales-data/summary', adminOnly, wrap(() => ({ counts: salesDataCounts(), valid_minutes: EXPORT_VALID_MIN })));

app.get('/api/admin/sales-data/export', adminOnly, (req, res, next) => {
  try {
    releaseExpiredHolds();
    const signature = salesDataSignature();
    const leadCols = db.prepare('PRAGMA table_info(leads)').all().map((c) => c.name);
    const files = [
      { name: 'leads.csv', data: toCsv(db.prepare(`${LEAD_SELECT} ORDER BY l.id`).all(), leadCols) },
      { name: 'lead_journey_activities.csv', data: toCsv(db.prepare(`SELECT a.id, a.lead_id, l.full_name AS lead_name, l.phone AS lead_phone, a.type, a.from_stage, a.to_stage, a.note,
          TRIM(u.first_name || ' ' || u.last_name) AS by_user, a.created_at FROM activities a LEFT JOIN leads l ON l.id = a.lead_id LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id`).all(),
        ['id', 'lead_id', 'lead_name', 'lead_phone', 'type', 'from_stage', 'to_stage', 'note', 'by_user', 'created_at']) },
      { name: 'calls.csv', data: toCsv(db.prepare(`SELECT c.id, c.lead_id, l.full_name AS lead_name, TRIM(u.first_name || ' ' || u.last_name) AS sales_person, c.direction, c.customer_number,
          c.agent_number, c.tracking_number, c.status, c.duration_sec, c.recording_url, c.provider, c.provider_call_id, c.notes, c.started_at, c.created_at
          FROM calls c LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN users u ON u.id = c.user_id ORDER BY c.id`).all(),
        ['id', 'lead_id', 'lead_name', 'sales_person', 'direction', 'customer_number', 'status', 'duration_sec', 'started_at']) },
      { name: 'payments.csv', data: toCsv(db.prepare(`SELECT pm.id, pm.lead_id, l.full_name AS lead_name, pr.name AS project, un.tower, un.unit_no, pm.purpose, pm.amount, pm.currency, pm.status,
          pm.provider, pm.provider_order_id, pm.provider_payment_id, pm.method, pm.payer_name, pm.payer_phone, pm.payer_email, pm.note,
          TRIM(u.first_name || ' ' || u.last_name) AS requested_by, pm.created_at, pm.paid_at
          FROM payments pm LEFT JOIN leads l ON l.id = pm.lead_id LEFT JOIN units un ON un.id = pm.unit_id LEFT JOIN projects pr ON pr.id = un.project_id
          LEFT JOIN users u ON u.id = pm.requested_by ORDER BY pm.id`).all(), ['id', 'lead_id', 'lead_name', 'amount', 'status', 'created_at']) },
      { name: 'flat_holds_and_bookings.csv', data: toCsv(db.prepare(`SELECT un.id AS flat_id, p.name AS project, un.tower, un.floor, un.unit_no, un.configuration, un.area_sqft, un.status,
          un.lead_id, l.full_name AS customer, l.phone AS customer_phone, un.area_sqft * COALESCE(un.rate_override, p.basic_rate, 0) AS list_price,
          un.quoted_price AS negotiated_price, un.quote_note, un.deal_value AS booked_value, un.hold_until, un.booked_at
          FROM units un JOIN projects p ON p.id = un.project_id LEFT JOIN leads l ON l.id = un.lead_id
          WHERE un.status IN ('hold','booked') OR un.quoted_price IS NOT NULL ORDER BY p.name, un.tower, un.unit_no`).all(),
        ['flat_id', 'project', 'tower', 'unit_no', 'status', 'customer', 'booked_value']) },
      { name: 'integration_lead_logs.csv', data: toCsv(db.prepare(`SELECT e.id, i.public_id AS integration_id, i.name AS integration, e.kind, e.status, e.lead_id, e.message, e.payload, e.created_at
          FROM integration_events e LEFT JOIN integrations i ON i.id = e.integration_id ORDER BY e.id`).all(), ['id', 'integration', 'kind', 'status', 'lead_id', 'message', 'created_at']) },
    ];
    const counts = salesDataCounts();
    files.push({ name: 'README.txt', data: `Krish Real Estate – sales data backup\r\nTaken ${fmtIst(new Date().toISOString().replace('T', ' ').slice(0, 19))} (IST) by ${fullName(req.user)}\r\n\r\n${Object.entries(counts).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join('\r\n')}\r\n\r\nOpen the .csv files in Excel or Google Sheets.\r\n` });
    const token = crypto.randomBytes(24).toString('hex');
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="krish-sales-data-backup-${stamp}.zip"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Export-Token', token);
    // The token only becomes usable once the whole file has been sent.
    res.on('finish', () => {
      try {
        setSetting('sales_data_export', { token_hash: crypto.createHash('sha256').update(token).digest('hex'), user_id: req.user.id, at: Date.now(), signature });
        audit(req.user.id, 'sales_data_exported', Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(', '));
      } catch (e) { console.error('export bookkeeping failed', e.message); }
    });
    writeZip(res, files);
  } catch (e) { next(e); }
});

app.post('/api/admin/sales-data/wipe', adminOnly, wrap((req) => {
  const b = req.body || {};
  if (String(b.confirm || '').trim() !== 'DELETE') throw bad('Type DELETE (in capital letters) to confirm');
  if (!verifyPassword(String(b.password || ''), req.user.password_hash)) throw bad('Your password is incorrect');
  db.sync(true);
  releaseExpiredHolds();
  const ex = getSetting('sales_data_export', null);
  const hash = crypto.createHash('sha256').update(String(b.export_token || '')).digest('hex');
  if (!ex || ex.token_hash !== hash || ex.user_id !== req.user.id) throw bad('Download the CSV backup first (in this window), then delete.');
  if (Date.now() - ex.at > EXPORT_VALID_MIN * 60e3) throw bad(`Your backup is older than ${EXPORT_VALID_MIN} minutes. Download a fresh backup, then delete.`);
  if (ex.signature !== salesDataSignature()) throw bad('New sales data arrived after your backup was taken. Download the backup again so nothing is lost, then delete.');
  const counts = salesDataCounts();
  transaction(() => {
    db.prepare(`UPDATE units SET status = 'available', lead_id = NULL, held_by = NULL, hold_until = NULL, deal_value = NULL, booked_at = NULL, ${CLEAR_QUOTE}
      WHERE status IN ('hold','booked') OR lead_id IS NOT NULL OR quoted_price IS NOT NULL`).run();
    db.prepare('UPDATE customers SET lead_id = NULL').run();
    db.prepare('UPDATE customer_requests SET lead_id = NULL').run();
    db.prepare('UPDATE integrations SET last_event_at = NULL').run();
    for (const t of ['activities', 'calls', 'payments', 'integration_events', 'leads']) db.prepare(`DELETE FROM ${t}`).run();
    // New leads, payments, calls start again from #1.
    db.prepare(`DELETE FROM sqlite_sequence WHERE name IN (${SALES_TABLES.map(() => '?').join(', ')})`).run(...SALES_TABLES);
    db.prepare("DELETE FROM settings WHERE key = 'sales_data_export'").run();
  });
  audit(req.user.id, 'sales_data_wiped', Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(', '));
  return { ok: true, deleted: counts };
}));

// ----- Users (admin) -----
app.get('/api/users', adminOnly, wrap(() => {
  const rows = db.prepare(`
    SELECT u.*,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id) AS total_leads,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status = 'open') AS open_leads,
      (SELECT MAX(created_at) FROM activities a WHERE a.user_id = u.id) AS last_activity_at
    FROM users u WHERE u.deleted = 0 ORDER BY u.role, u.first_name`).all();
  return rows.map((u) => ({ ...publicUser(u), total_leads: u.total_leads, open_leads: u.open_leads, last_activity_at: u.last_activity_at }));
}));

function phoneTaken(phone, exceptId = 0) {
  return !!db.prepare('SELECT 1 FROM users WHERE phone = ? AND deleted = 0 AND id != ?').get(phone, exceptId);
}

app.post('/api/users', adminOnly, wrap((req) => {
  const b = req.body || {};
  const phone = normalizeIndianMobile(b.phone);
  if (!str(b.first_name)) throw bad('First name is required');
  if (!phone) throw bad('Enter a valid 10-digit Indian mobile number');
  if (phoneTaken(phone)) throw bad('Another user already uses this phone number');
  validatePassword(b.password);
  const role = b.role === 'admin' ? 'admin' : 'sales';
  const info = db.prepare('INSERT INTO users (first_name, last_name, phone, email, password_hash, role) VALUES (?, ?, ?, ?, ?, ?)')
    .run(str(b.first_name, 60), str(b.last_name, 60), phone, str(b.email, 120), hashPassword(b.password), role);
  audit(req.user.id, 'user_created', `${role} user ${str(b.first_name)} (${phone})`);
  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid));
}));

function getUserOr404(id) {
  const u = db.prepare('SELECT * FROM users WHERE id = ? AND deleted = 0').get(Number(id));
  if (!u) throw new HttpError(404, 'User not found');
  return u;
}

app.put('/api/users/:id', adminOnly, wrap((req) => {
  const u = getUserOr404(req.params.id);
  const b = req.body || {};
  const first = b.first_name !== undefined ? str(b.first_name, 60) : u.first_name;
  const last = b.last_name !== undefined ? str(b.last_name, 60) : u.last_name;
  const email = b.email !== undefined ? str(b.email, 120) : u.email;
  let phone = u.phone;
  if (b.phone !== undefined) {
    phone = normalizeIndianMobile(b.phone);
    if (!phone) throw bad('Enter a valid 10-digit Indian mobile number');
    if (phoneTaken(phone, u.id)) throw bad('Another user already uses this phone number');
  }
  if (!first) throw bad('First name is required');
  const active = b.active !== undefined ? (b.active ? 1 : 0) : u.active;
  if (u.id === req.user.id && !active) throw bad('You cannot deactivate your own account');
  // Changing the login phone or deactivating signs the user out everywhere.
  const bump = phone !== u.phone || active !== u.active ? 1 : 0;
  db.prepare('UPDATE users SET first_name = ?, last_name = ?, email = ?, phone = ?, active = ?, token_version = token_version + ? WHERE id = ?')
    .run(first, last, email, phone, active, bump, u.id);
  const changes = [];
  if (first !== u.first_name || last !== u.last_name) changes.push(`name "${fullName(u)}" -> "${`${first} ${last}`.trim()}"`);
  if (phone !== u.phone) changes.push(`phone ${u.phone} -> ${phone}`);
  if (email !== u.email) changes.push('email');
  if (active !== u.active) changes.push(active ? 'activated' : 'deactivated');
  audit(req.user.id, 'user_updated', `User #${u.id}: ${changes.join(', ') || 'no changes'}`);
  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(u.id));
}));

app.post('/api/users/:id/reset-password', adminOnly, wrap((req) => {
  const u = getUserOr404(req.params.id);
  validatePassword(req.body?.password);
  db.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(hashPassword(req.body.password), u.id);
  audit(req.user.id, 'password_reset', `Reset password for ${fullName(u)} (${u.phone})`);
  return { ok: true };
}));

app.delete('/api/users/:id', adminOnly, wrap((req) => {
  const u = getUserOr404(req.params.id);
  if (u.id === req.user.id) throw bad('You cannot delete your own account');
  const leadCount = db.prepare('SELECT COUNT(*) AS c FROM leads WHERE assigned_to = ?').get(u.id).c;
  let target = null;
  if (leadCount > 0) {
    if (!req.body?.reassign_to) throw bad(`This user has ${leadCount} lead(s). Choose who should take them over.`, { leadCount });
    target = getUserOr404(req.body.reassign_to);
    if (target.id === u.id || !target.active) throw bad('Choose an active user to take over the leads');
  }
  transaction(() => {
    if (target) {
      const ids = db.prepare('SELECT id FROM leads WHERE assigned_to = ?').all(u.id);
      db.prepare("UPDATE leads SET assigned_to = ?, updated_at = datetime('now') WHERE assigned_to = ?").run(target.id, u.id);
      for (const { id } of ids) {
        logActivity(id, req.user.id, 'reassigned', `Reassigned from ${fullName(u)} to ${fullName(target)} (user deleted)`);
      }
    }
    // Soft delete keeps the history of who did what; the phone number becomes reusable.
    db.prepare('UPDATE users SET deleted = 1, active = 0, token_version = token_version + 1 WHERE id = ?').run(u.id);
  });
  audit(req.user.id, 'user_deleted', `Deleted ${fullName(u)} (${u.phone})${target ? `; ${leadCount} leads moved to ${fullName(target)}` : ''}`);
  return { ok: true };
}));

// ----- Leads -----
const LEAD_TEXT_FIELDS = {
  full_name: 120, alt_phone: 20, email: 120, gender: 30, date_of_birth: 10, nationality: 60, occupation: 80, employer: 120,
  address: 400, city: 60, pincode: 10, lead_source: 60, project: 80, configuration: 30, purchase_purpose: 30,
  purchase_timeline: 40, home_loan: 40, notes: 2000,
};
const REQUIRED = { full_name: 'Full name', gender: 'Gender', nationality: 'Nationality', occupation: 'Occupation', address: 'Address', lead_source: 'Lead source' };

function parseLeadBody(b, existing) {
  const out = {};
  for (const [f, max] of Object.entries(LEAD_TEXT_FIELDS)) {
    out[f] = b[f] !== undefined ? str(b[f], max) : existing ? existing[f] : '';
  }
  out.phone = b.phone !== undefined ? normalizeLeadPhone(b.phone) : existing?.phone;
  if (!out.phone) throw bad('Enter a valid mobile number (10 digits, or +country code for NRIs)');
  out.annual_income = b.annual_income !== undefined ? intOrNull(b.annual_income) : existing?.annual_income ?? null;
  out.budget = b.budget !== undefined ? intOrNull(b.budget) : existing?.budget ?? null;
  for (const [f, label] of Object.entries(REQUIRED)) if (!out[f]) throw bad(`${label} is required`);
  if (out.annual_income === null) throw bad('Annual income is required');
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw bad('Email address looks invalid');
  if (out.pincode && !/^\d{6}$/.test(out.pincode)) throw bad('PIN code must be 6 digits');
  if (out.date_of_birth && !/^\d{4}-\d{2}-\d{2}$/.test(out.date_of_birth)) throw bad('Invalid date of birth');
  return out;
}

const LEAD_SELECT = `
  SELECT l.*, TRIM(au.first_name || ' ' || au.last_name) AS assigned_name, au.phone AS assigned_phone,
         TRIM(cu.first_name || ' ' || cu.last_name) AS created_by_name,
         ig.public_id AS integration_key, ig.name AS integration_name, ig.platform AS integration_platform
  FROM leads l
  LEFT JOIN users au ON au.id = l.assigned_to
  LEFT JOIN users cu ON cu.id = l.created_by
  LEFT JOIN integrations ig ON ig.id = l.integration_id`;

function getLeadFor(req, id) {
  const lead = db.prepare(`${LEAD_SELECT} WHERE l.id = ?`).get(Number(id));
  if (!lead || (req.user.role !== 'admin' && lead.assigned_to !== req.user.id)) throw new HttpError(404, 'Lead not found');
  return lead;
}

app.get('/api/leads', wrap((req) => {
  const q = req.query;
  const where = [];
  const params = [];
  if (req.user.role !== 'admin') { where.push('l.assigned_to = ?'); params.push(req.user.id); }
  else if (q.agent) { where.push('l.assigned_to = ?'); params.push(Number(q.agent)); }
  if (q.status) { where.push('l.status = ?'); params.push(String(q.status)); }
  if (q.stage) { where.push('l.stage = ?'); params.push(String(q.stage)); }
  if (q.source) { where.push('l.lead_source = ?'); params.push(String(q.source)); }
  if (q.project) { where.push('l.project = ?'); params.push(String(q.project)); }
  if (q.integration) { where.push('l.integration_id = ?'); params.push(Number(q.integration)); }
  if (q.incomplete === '1') where.push("l.status = 'open' AND (l.gender = '' OR l.occupation = '' OR l.address = '' OR l.annual_income IS NULL)");
  if (q.followup === 'overdue') where.push("l.status = 'open' AND l.next_follow_up < datetime('now')");
  if (q.followup === 'today') where.push("l.status = 'open' AND date(l.next_follow_up, '+330 minutes') = date('now', '+330 minutes')");
  if (q.followup === 'none') where.push("l.status = 'open' AND (l.next_follow_up IS NULL OR l.next_follow_up < datetime('now'))");
  if (q.stale === '1') { where.push("l.status = 'open' AND l.last_activity_at < datetime('now', ?)"); params.push(`-${staleDays()} days`); }
  if (q.days) { where.push('l.created_at >= datetime(\'now\', ?)'); params.push(`-${Number(q.days)} days`); }
  if (q.q) {
    where.push('(l.full_name LIKE ? OR l.phone LIKE ? OR l.email LIKE ? OR l.project LIKE ?)');
    const like = `%${String(q.q).trim()}%`;
    params.push(like, like, like, like);
  }
  const sort = q.sort === 'followup' ? 'l.next_follow_up IS NULL, l.next_follow_up' : 'l.last_activity_at DESC';
  const rows = db.prepare(`${LEAD_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${sort} LIMIT 1000`).all(...params);
  return rows;
}));

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  // Prefix formula-like values so spreadsheets don't execute them.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

app.get('/api/leads.csv', adminOnly, (req, res, next) => {
  try {
    const rows = db.prepare(`${LEAD_SELECT} ORDER BY l.created_at DESC`).all();
    const cols = ['id', 'full_name', 'phone', 'alt_phone', 'email', 'gender', 'date_of_birth', 'nationality', 'occupation', 'employer',
      'annual_income', 'address', 'city', 'pincode', 'lead_source', 'project', 'configuration', 'budget', 'purchase_purpose',
      'purchase_timeline', 'home_loan', 'stage', 'status', 'deal_value', 'lost_reason', 'next_follow_up', 'assigned_name',
      'created_by_name', 'integration_name', 'campaign', 'created_at', 'last_activity_at', 'first_call_at', 'closed_at', 'notes'];
    const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n');
    audit(req.user.id, 'leads_exported', `${rows.length} leads`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="krish-leads-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send('\uFEFF' + csv);
  } catch (e) { next(e); }
});

app.post('/api/leads', wrap((req) => {
  const b = req.body || {};
  const data = parseLeadBody(b);
  let assignee = req.user;
  if (req.user.role === 'admin' && b.assigned_to) {
    assignee = getUserOr404(b.assigned_to);
    if (!assignee.active) throw bad('Cannot assign to a deactivated user');
  }
  const dup = db.prepare(`${LEAD_SELECT} WHERE l.phone = ? AND l.status = 'open'`).get(data.phone);
  if (dup) {
    audit(req.user.id, 'duplicate_lead_attempt', `Phone ${data.phone} already open with ${dup.assigned_name} (lead #${dup.id})`);
    const mine = dup.assigned_to === req.user.id || req.user.role === 'admin';
    throw new HttpError(409, mine
      ? `This customer is already registered (lead #${dup.id}).`
      : `This customer is already being handled by ${dup.assigned_name}. Contact the admin if this is wrong.`,
    { duplicateId: mine ? dup.id : null });
  }
  const followUp = toDbTime(b.next_follow_up);
  const cols = [...Object.keys(LEAD_TEXT_FIELDS), 'phone', 'annual_income', 'budget'];
  const id = transaction(() => {
    const info = db.prepare(`INSERT INTO leads (${cols.join(', ')}, next_follow_up, assigned_to, created_by) VALUES (${cols.map(() => '?').join(', ')}, ?, ?, ?)`)
      .run(...cols.map((c) => data[c]), followUp, assignee.id, req.user.id);
    const leadId = Number(info.lastInsertRowid);
    logActivity(leadId, req.user.id, 'created',
      `Customer registered${assignee.id !== req.user.id ? ` and assigned to ${fullName(assignee)}` : ''}`, null, 'registered');
    if (followUp) logActivity(leadId, req.user.id, 'follow_up', `Follow-up scheduled for ${fmtIst(followUp)}`);
    return leadId;
  });
  return getLeadFor({ user: { role: 'admin' } }, id);
}));

app.get('/api/leads/:id', wrap((req) => {
  const lead = getLeadFor(req, req.params.id);
  const activities = db.prepare(`
    SELECT a.*, TRIM(u.first_name || ' ' || u.last_name) AS user_name, u.role AS user_role
    FROM activities a LEFT JOIN users u ON u.id = a.user_id WHERE a.lead_id = ? ORDER BY a.created_at DESC, a.id DESC`).all(lead.id);
  releaseExpiredHolds();
  const units = db.prepare(`SELECT u.id, u.tower, u.floor, u.unit_no, u.configuration, u.area_sqft, u.dimensions, u.facing, u.status, u.hold_until, u.deal_value,
      u.quoted_price, u.quote_note, u.quoted_at,
      p.id AS project_id, p.name AS project_name, u.area_sqft * COALESCE(u.rate_override, p.basic_rate, 0) AS price
    FROM units u JOIN projects p ON p.id = u.project_id WHERE u.lead_id = ? ORDER BY u.status`).all(lead.id);
  return { lead, activities, units };
}));

app.put('/api/leads/:id', wrap((req) => {
  const lead = getLeadFor(req, req.params.id);
  const data = parseLeadBody(req.body || {}, lead);
  if (data.phone !== lead.phone) {
    const dup = db.prepare("SELECT id FROM leads WHERE phone = ? AND status = 'open' AND id != ?").get(data.phone, lead.id);
    if (dup) throw bad(`Another open lead (#${dup.id}) already has this phone number`);
  }
  const cols = [...Object.keys(LEAD_TEXT_FIELDS), 'phone', 'annual_income', 'budget'];
  const changed = cols.filter((c) => String(data[c] ?? '') !== String(lead[c] ?? ''));
  if (!changed.length) return getLeadFor(req, lead.id);
  db.prepare(`UPDATE leads SET ${changed.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...changed.map((c) => data[c]), lead.id);
  logActivity(lead.id, req.user.id, 'updated', `Updated: ${changed.join(', ').replace(/_/g, ' ')}`);
  return getLeadFor(req, lead.id);
}));

const profileMissing = (l) => [['gender', 'gender'], ['nationality', 'nationality'], ['occupation', 'occupation'], ['address', 'address']]
  .filter(([k]) => !l[k]).map(([, n]) => n).concat(l.annual_income == null ? ['annual income'] : []);
function requireProfile(lead) {
  const miss = profileMissing(lead);
  if (miss.length) throw bad(`Complete the customer's registration first (missing: ${miss.join(', ')}). Use ✏️ Edit.`);
}
function requireOpen(lead) {
  if (lead.status !== 'open') throw bad('This lead is closed. Ask the admin to reopen it.');
}

app.post('/api/leads/:id/stage', wrap((req) => {
  const lead = getLeadFor(req, req.params.id);
  requireOpen(lead);
  const { stage } = req.body || {};
  const note = str(req.body?.note, 2000);
  if (!(stage in STAGE_INDEX) || stage === 'booked') throw bad('Invalid stage (use "Mark as booked" to close a deal)');
  if (STAGE_INDEX[stage] <= STAGE_INDEX[lead.stage]) throw bad('Stages can only move forward');
  requireProfile(lead);
  if (note.length < 10) throw bad('Describe what was discussed (at least 10 characters) — this is the proof of work');
  transaction(() => {
    db.prepare('UPDATE leads SET stage = ? WHERE id = ?').run(stage, lead.id);
    logActivity(lead.id, req.user.id, 'stage_change', note, lead.stage, stage);
  });
  return getLeadFor(req, lead.id);
}));

app.post('/api/leads/:id/activities', wrap((req) => {
  const lead = getLeadFor(req, req.params.id);
  const b = req.body || {};
  if (!ACTIVITY_KEYS.includes(b.type)) throw bad('Choose an activity type');
  const note = str(b.note, 2000);
  if (note.length < 5) throw bad('Add a short note about the interaction');
  const followUp = b.next_follow_up ? toDbTime(b.next_follow_up) : null;
  transaction(() => {
    logActivity(lead.id, req.user.id, b.type, note);
    if (followUp && lead.status === 'open') {
      db.prepare('UPDATE leads SET next_follow_up = ? WHERE id = ?').run(followUp, lead.id);
      logActivity(lead.id, req.user.id, 'follow_up', `Next follow-up scheduled for ${fmtIst(followUp)}`);
    }
  });
  return getLeadFor(req, lead.id);
}));

app.post('/api/leads/:id/follow-up', wrap((req) => {
  const lead = getLeadFor(req, req.params.id);
  requireOpen(lead);
  const followUp = toDbTime(req.body?.next_follow_up);
  if (!followUp) throw bad('Choose a follow-up date and time');
  db.prepare('UPDATE leads SET next_follow_up = ? WHERE id = ?').run(followUp, lead.id);
  logActivity(lead.id, req.user.id, 'follow_up', `${str(req.body?.note, 500) || 'Follow-up scheduled'} (${fmtIst(followUp)})`);
  return getLeadFor(req, lead.id);
}));

app.post('/api/leads/:id/close', wrap((req) => {
  const lead = getLeadFor(req, req.params.id);
  requireOpen(lead);
  const b = req.body || {};
  const note = str(b.note, 2000);
  if (b.result === 'won') {
    requireProfile(lead);
    const value = intOrNull(b.deal_value);
    if (!value) throw bad('Enter the booking value');
    releaseExpiredHolds();
    let unit = null;
    let unitLabel = str(b.unit, 40);
    if (b.unit_id) {
      unit = getUnitOr404(b.unit_id);
      if (!(unit.status === 'available' || (unit.status === 'hold' && unit.lead_id === lead.id))) throw bad('This flat is no longer available. Pick another one.');
      unitLabel = `${unit.project_name} ${unit.tower}-${unit.unit_no} (${unit.configuration}, ${unit.area_sqft} sq ft)`;
    } else {
      const hasFlats = lead.project && db.prepare('SELECT 1 FROM units u JOIN projects p ON p.id = u.project_id WHERE p.name = ? LIMIT 1').get(lead.project);
      if (hasFlats) throw bad('Select the flat being booked');
      if (!unitLabel) throw bad('Enter the booked unit / flat number');
    }
    transaction(() => {
      db.prepare("UPDATE leads SET status = 'won', stage = 'booked', deal_value = ?, next_follow_up = NULL, closed_at = datetime('now') WHERE id = ?").run(value, lead.id);
      if (unit) {
        db.prepare(`UPDATE units SET status = 'available', lead_id = NULL, held_by = NULL, hold_until = NULL, ${CLEAR_QUOTE} WHERE lead_id = ? AND status = 'hold' AND id != ?`).run(lead.id, unit.id);
        db.prepare("UPDATE units SET status = 'booked', lead_id = ?, held_by = NULL, hold_until = NULL, deal_value = ?, booked_at = datetime('now') WHERE id = ?").run(lead.id, value, unit.id);
        if (lead.project !== unit.project_name) db.prepare('UPDATE leads SET project = ? WHERE id = ?').run(unit.project_name, lead.id);
      }
      logActivity(lead.id, req.user.id, 'won', `Booked ${unitLabel} for ₹${value.toLocaleString('en-IN')}. ${note}`.trim(), lead.stage, 'booked');
    });
  } else if (b.result === 'lost') {
    const reason = str(b.lost_reason, 60);
    if (!reason) throw bad('Choose why the lead was lost');
    if (note.length < 5) throw bad('Add a short explanation');
    transaction(() => {
      db.prepare("UPDATE leads SET status = 'lost', lost_reason = ?, next_follow_up = NULL, closed_at = datetime('now') WHERE id = ?").run(reason, lead.id);
      freeLeadUnits(lead.id);
      logActivity(lead.id, req.user.id, 'lost', `${reason}: ${note}`);
    });
  } else throw bad('Invalid result');
  return getLeadFor(req, lead.id);
}));

app.post('/api/leads/:id/reopen', adminOnly, wrap((req) => {
  const lead = getLeadFor(req, req.params.id);
  if (lead.status === 'open') throw bad('Lead is already open');
  const newStage = lead.stage === 'booked' ? 'negotiation' : lead.stage;
  transaction(() => {
    db.prepare("UPDATE leads SET status = 'open', stage = ?, closed_at = NULL, lost_reason = '', deal_value = NULL WHERE id = ?").run(newStage, lead.id);
    freeLeadUnits(lead.id);
    logActivity(lead.id, req.user.id, 'reopened', str(req.body?.note, 500) || 'Reopened by admin', lead.stage, newStage);
  });
  return getLeadFor(req, lead.id);
}));

app.post('/api/leads/:id/reassign', adminOnly, wrap((req) => {
  const lead = getLeadFor(req, req.params.id);
  const target = getUserOr404(req.body?.user_id);
  if (!target.active) throw bad('Cannot assign to a deactivated user');
  if (target.id === lead.assigned_to) throw bad('Lead is already assigned to this user');
  transaction(() => {
    db.prepare('UPDATE leads SET assigned_to = ? WHERE id = ?').run(target.id, lead.id);
    logActivity(lead.id, req.user.id, 'reassigned', `Reassigned from ${lead.assigned_name || 'nobody'} to ${fullName(target)}. ${str(req.body?.note, 500)}`.trim());
  });
  return getLeadFor(req, lead.id);
}));

app.delete('/api/leads/:id', adminOnly, wrap((req) => {
  const lead = getLeadFor(req, req.params.id);
  transaction(() => {
    freeLeadUnits(lead.id);
    db.prepare('DELETE FROM activities WHERE lead_id = ?').run(lead.id);
    db.prepare('UPDATE customers SET lead_id = NULL WHERE lead_id = ?').run(lead.id);
    db.prepare('UPDATE customer_requests SET lead_id = NULL WHERE lead_id = ?').run(lead.id);
    db.prepare('UPDATE calls SET lead_id = NULL WHERE lead_id = ?').run(lead.id);
    db.prepare('UPDATE payments SET lead_id = NULL WHERE lead_id = ?').run(lead.id);
    db.prepare('DELETE FROM leads WHERE id = ?').run(lead.id);
  });
  audit(req.user.id, 'lead_deleted', `Lead #${lead.id} ${lead.full_name} (${lead.phone}) owned by ${lead.assigned_name}`);
  return { ok: true };
}));

// ----- Sales person's own summary -----
app.get('/api/my-summary', wrap((req) => {
  const uid = req.user.id;
  const sd = `-${staleDays()} days`;
  const s = db.prepare(`
    SELECT COUNT(*) AS total,
      SUM(status = 'open') AS open,
      SUM(status = 'won') AS won,
      SUM(status = 'lost') AS lost,
      COALESCE(SUM(CASE WHEN status = 'won' THEN deal_value END), 0) AS won_value,
      SUM(status = 'open' AND next_follow_up < datetime('now')) AS overdue,
      SUM(status = 'open' AND date(next_follow_up, '+330 minutes') = date('now', '+330 minutes')) AS today,
      SUM(status = 'open' AND last_activity_at < datetime('now', ?)) AS stale,
      SUM(created_at >= datetime('now', '-30 days')) AS new_30d
    FROM leads WHERE assigned_to = ?`).get(sd, uid);
  const acts7 = db.prepare("SELECT COUNT(*) AS c FROM activities WHERE user_id = ? AND created_at >= datetime('now', '-7 days')").get(uid).c;
  const due = db.prepare(`${LEAD_SELECT} WHERE l.assigned_to = ? AND l.status = 'open' AND l.next_follow_up IS NOT NULL
    AND date(l.next_follow_up, '+330 minutes') <= date('now', '+330 minutes') ORDER BY l.next_follow_up LIMIT 20`).all(uid);
  return { ...s, activities_7d: acts7, due };
}));

// ----- Projects -----
const PROJECT_STATUSES = ['Pre-launch', 'Under construction', 'Ready to move', 'Sold out'];
const LOGO_COLORS = 12;
const LOGO_MOTIFS = ['towers', 'leaf', 'waves', 'peaks', 'sun', 'diamond', 'arch', 'palm'];
const MOTIF_KEYWORDS = [
  [/green|garden|park|forest|meadow|eco/i, 'leaf'], [/lake|river|bay|water|lagoon|view/i, 'waves'],
  [/height|tower|sky|summit|crest|elevate/i, 'peaks'], [/sun|sunrise|aurora|dawn|solar/i, 'sun'],
  [/palm|villa|resort|tropic/i, 'palm'], [/royal|crown|gem|diamond|elite|signature/i, 'diamond'],
  [/arch|gate|heritage|castle|court/i, 'arch'],
];

const projectColumns = 'id, name, location, basic_rate, address, rera, status, possession, total_units, price_from, price_to, configurations, amenities, description, logo_color, logo_motif, active, created_at';
const listProjects = (activeOnly) => db.prepare(`SELECT ${projectColumns} FROM projects ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY name`).all();
const activeProjectNames = () => listProjects(true).map((p) => p.name);

// Picks a (colour, motif) pair no other project uses, so every project gets a distinct logo.
function pickLogo(name, exceptId = 0) {
  const used = new Set(db.prepare('SELECT logo_color, logo_motif FROM projects WHERE id != ?').all(exceptId).map((r) => `${r.logo_color}|${r.logo_motif}`));
  const usedColors = new Set([...used].map((k) => Number(k.split('|')[0])));
  const preferred = MOTIF_KEYWORDS.find(([re]) => re.test(name))?.[1];
  const motifs = preferred ? [preferred, ...LOGO_MOTIFS.filter((m) => m !== preferred)] : LOGO_MOTIFS;
  const colors = [...Array(LOGO_COLORS).keys()].sort((a, b) => usedColors.has(a) - usedColors.has(b));
  for (const c of colors) for (const m of motifs) if (!used.has(`${c}|${m}`)) return { logo_color: c, logo_motif: m };
  return { logo_color: 0, logo_motif: motifs[0] };
}

// One-time migration from the old "projects" text list in settings.
(function migrateProjects() {
  if (db.prepare('SELECT COUNT(*) AS c FROM projects').get().c) return;
  const names = new Set([...getSetting('projects', []), ...db.prepare("SELECT DISTINCT project AS p FROM leads WHERE project != ''").all().map((r) => r.p)]);
  for (const name of names) {
    const logo = pickLogo(name);
    db.prepare('INSERT OR IGNORE INTO projects (name, logo_color, logo_motif) VALUES (?, ?, ?)').run(name, logo.logo_color, logo.logo_motif);
  }
}());

function parseProjectBody(b, existing) {
  const pick = (k, max) => (b[k] !== undefined ? str(b[k], max) : existing?.[k] ?? '');
  const num = (k) => (b[k] !== undefined ? intOrNull(b[k]) : existing?.[k] ?? null);
  const p = {
    name: pick('name', 80), location: pick('location', 120), address: pick('address', 300), rera: pick('rera', 60),
    status: pick('status', 30) || 'Under construction', possession: pick('possession', 7), configurations: pick('configurations', 120),
    amenities: pick('amenities', 500), description: pick('description', 1000),
    total_units: num('total_units'), price_from: num('price_from'), price_to: num('price_to'), basic_rate: num('basic_rate'),
  };
  if (!p.name) throw bad('Project name is required');
  if (!PROJECT_STATUSES.includes(p.status)) throw bad('Invalid project status');
  if (p.possession && !/^\d{4}-\d{2}$/.test(p.possession)) throw bad('Possession must be a month (YYYY-MM)');
  if (p.price_from && p.price_to && p.price_from > p.price_to) throw bad('"Price from" cannot be more than "Price to"');
  if (b.logo_color !== undefined) {
    const c = Number(b.logo_color);
    if (!Number.isInteger(c) || c < 0 || c >= LOGO_COLORS) throw bad('Invalid logo colour');
    p.logo_color = c;
  }
  if (b.logo_motif !== undefined) {
    if (!LOGO_MOTIFS.includes(b.logo_motif)) throw bad('Invalid logo symbol');
    p.logo_motif = b.logo_motif;
  }
  return p;
}
function assertUniqueLogo(p, exceptId) {
  const clash = db.prepare('SELECT name FROM projects WHERE logo_color = ? AND logo_motif = ? AND id != ?').get(p.logo_color, p.logo_motif, exceptId);
  if (clash) throw bad(`That colour + symbol is already used by "${clash.name}". Pick another so each project logo is unique.`);
}

app.get('/api/projects', wrap((req) => {
  const brochures = brochureMap('/api/projects');
  const projects = listProjects(req.user.role !== 'admin').map((p) => ({ ...p, brochure: brochures.get(p.id) || null }));
  return { projects, statuses: PROJECT_STATUSES, motifs: LOGO_MOTIFS, colors: LOGO_COLORS, brochure: { types: Object.keys(BROCHURE_TYPES), max: BROCHURE_MAX } };
}));

app.post('/api/projects', adminOnly, wrap((req) => {
  const p = parseProjectBody(req.body || {});
  if (db.prepare('SELECT 1 FROM projects WHERE name = ?').get(p.name)) throw bad('A project with this name already exists');
  Object.assign(p, { ...pickLogo(p.name), ...(p.logo_color !== undefined ? { logo_color: p.logo_color } : {}), ...(p.logo_motif ? { logo_motif: p.logo_motif } : {}) });
  assertUniqueLogo(p, 0);
  const cols = Object.keys(p);
  const info = db.prepare(`INSERT INTO projects (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => p[c]));
  audit(req.user.id, 'project_created', p.name);
  return db.prepare(`SELECT ${projectColumns} FROM projects WHERE id = ?`).get(info.lastInsertRowid);
}));

app.put('/api/projects/:id', adminOnly, wrap((req) => {
  const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(req.params.id));
  if (!existing) throw new HttpError(404, 'Project not found');
  const p = parseProjectBody(req.body || {}, existing);
  p.logo_color ??= existing.logo_color;
  p.logo_motif ??= existing.logo_motif;
  if (req.body?.active !== undefined) p.active = req.body.active ? 1 : 0;
  if (p.name !== existing.name && db.prepare('SELECT 1 FROM projects WHERE name = ? AND id != ?').get(p.name, existing.id)) throw bad('A project with this name already exists');
  assertUniqueLogo(p, existing.id);
  transaction(() => {
    const cols = Object.keys(p);
    db.prepare(`UPDATE projects SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => p[c]), existing.id);
    // Leads reference projects by name, so a rename is carried over to them.
    if (p.name !== existing.name) db.prepare('UPDATE leads SET project = ? WHERE project = ?').run(p.name, existing.name);
  });
  audit(req.user.id, 'project_updated', `${existing.name}${p.name !== existing.name ? ` -> ${p.name}` : ''}`);
  return db.prepare(`SELECT ${projectColumns} FROM projects WHERE id = ?`).get(existing.id);
}));

app.delete('/api/projects/:id', adminOnly, wrap((req) => {
  const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(req.params.id));
  if (!existing) throw new HttpError(404, 'Project not found');
  const used = db.prepare('SELECT COUNT(*) AS c FROM leads WHERE project = ?').get(existing.name).c;
  const force = req.query.force === '1' || req.body?.force === true;
  if (used && !force) {
    throw new HttpError(409, `${used} lead(s) belong to ${existing.name}. Archive it to keep it out of use, or delete it permanently.`, { leads: used, needsForce: true });
  }
  transaction(() => {
    const linked = db.prepare("SELECT lead_id, tower, unit_no, status FROM units WHERE project_id = ? AND lead_id IS NOT NULL AND status IN ('hold','booked')").all(existing.id);
    db.prepare('UPDATE payments SET unit_id = NULL WHERE unit_id IN (SELECT id FROM units WHERE project_id = ?)').run(existing.id);
    db.prepare('UPDATE customer_requests SET project_id = NULL WHERE project_id = ?').run(existing.id);
    db.prepare('DELETE FROM units WHERE project_id = ?').run(existing.id);
    db.prepare('DELETE FROM projects WHERE id = ?').run(existing.id);
    dropBrochures('project_id = ?', existing.id);
    // Leads keep the project name as text, so their history still shows which project they were about.
    for (const x of linked) logActivity(x.lead_id, req.user.id, 'note', `Project ${existing.name} was deleted by the admin; flat ${x.tower}-${x.unit_no} (${x.status === 'hold' ? 'on hold' : 'booked'}) was removed with it.`);
  });
  audit(req.user.id, 'project_deleted', `${existing.name}${used ? ` (${used} linked lead(s) kept)` : ''}`);
  return { ok: true, message: used ? `${existing.name} deleted. ${used} linked lead(s) were kept with their history.` : `${existing.name} deleted.` };
}));

// ----- Project brochures -----
// Upload: start (name, size) -> chunks (base64, in order) -> finish (cover image of page 1, made in the admin's browser).
const BROCHURE_TYPES = {
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text', rtf: 'application/rtf', txt: 'text/plain; charset=utf-8',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
};
const BROCHURE_MAX = 20 * 1024 * 1024;
const BROCHURE_CHUNK = 512 * 1024;
const COVER_MAX = 900 * 1024;
const COVER_MAGIC = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/webp': [0x52, 0x49, 0x46, 0x46] };
const brochureExt = (name) => (String(name).toLowerCase().match(/\.([a-z0-9]{2,5})$/) || [])[1] || '';
function dropBrochures(where, ...params) {
  const ids = db.prepare(`SELECT id FROM brochures WHERE ${where}`).all(...params).map((r) => r.id);
  for (const id of ids) {
    db.prepare('DELETE FROM brochure_chunks WHERE brochure_id = ?').run(id);
    db.prepare('DELETE FROM brochures WHERE id = ?').run(id);
  }
  return ids.length;
}
function parseCover(v) {
  if (v === null || v === undefined || v === '') return null;
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(v));
  if (!m) throw bad('Cover must be a JPEG, PNG or WebP image');
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > COVER_MAX) throw bad('Cover image is too large (max 900 KB)');
  if (!COVER_MAGIC[m[1]].every((b, i) => buf[i] === b)) throw bad('Cover image is not a valid picture');
  return { mime: m[1], data: m[2] };
}
const readyBrochure = (projectId) => db.prepare("SELECT id, project_id, name, ext, size, chunks, cover_mime, downloads, created_at FROM brochures WHERE project_id = ? AND status = 'ready' ORDER BY id DESC LIMIT 1").get(projectId);
function brochureInfo(b, base) {
  if (!b) return null;
  return { id: b.id, name: b.name, ext: b.ext, size: b.size, downloads: b.downloads, uploaded_at: b.created_at,
    cover_url: b.cover_mime ? `${base}/${b.project_id}/brochure/cover?v=${b.id}` : null, download_url: `${base}/${b.project_id}/brochure/download?v=${b.id}` };
}
function brochureMap(base) {
  const rows = db.prepare("SELECT b.id, b.project_id, b.name, b.ext, b.size, b.chunks, b.cover_mime, b.downloads, b.created_at FROM brochures b WHERE b.status = 'ready' AND b.id = (SELECT MAX(id) FROM brochures x WHERE x.project_id = b.project_id AND x.status = 'ready')").all();
  return new Map(rows.map((b) => [b.project_id, brochureInfo(b, base)]));
}
function sendBrochureCover(res, b) {
  const row = b && db.prepare('SELECT cover, cover_mime FROM brochures WHERE id = ?').get(b.id);
  if (!row?.cover) throw new HttpError(404, 'No brochure cover');
  res.setHeader('Content-Type', row.cover_mime);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.end(Buffer.from(row.cover, 'base64'));
}
// Streams the file chunk by chunk, so large brochures stay under hosting response limits and memory stays low.
async function sendBrochureFile(res, b, projectName) {
  const base = `${projectName} - Brochure`.replace(/[^\w .()-]+/g, '').trim() || 'Brochure';
  const file = `${base}.${b.ext}`;
  res.setHeader('Content-Type', BROCHURE_TYPES[b.ext] || 'application/octet-stream');
  res.setHeader('Content-Length', String(b.size));
  res.setHeader('Content-Disposition', `attachment; filename="${file}"; filename*=UTF-8''${encodeURIComponent(file)}`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  const get = db.prepare('SELECT data FROM brochure_chunks WHERE brochure_id = ? AND seq = ?');
  for (let seq = 0; seq < b.chunks; seq++) {
    let row = get.get(b.id, seq);
    if (!row) { db.sync(true); row = get.get(b.id, seq); }
    if (!row) { res.destroy(new Error(`Brochure ${b.id} is missing chunk ${seq}`)); return; }
    if (!res.write(Buffer.from(row.data, 'base64'))) await new Promise((r) => res.once('drain', r));
  }
  res.end();
}
const asyncRoute = (fn) => (req, res, next) => { Promise.resolve().then(() => fn(req, res)).catch(next); };

app.post('/api/projects/:id/brochure', adminOnly, wrap((req) => {
  const p = getProjectOr404(req.params.id);
  const b = req.body || {};
  const name = str(b.name, 150);
  const ext = brochureExt(name);
  const size = Number(b.size);
  if (!BROCHURE_TYPES[ext]) throw bad(`Unsupported file type. Use one of: ${[...new Set(Object.keys(BROCHURE_TYPES))].join(', ')}`);
  if (!Number.isInteger(size) || size < 1) throw bad('The file is empty');
  if (size > BROCHURE_MAX) throw bad('Brochure is too large (max 20 MB). Compress the PDF and try again.');
  // Abandoned uploads (closed tab, lost network) are cleaned up when a new one starts.
  dropBrochures("status = 'pending' AND (project_id = ? OR created_at < datetime('now', '-1 day'))", p.id);
  const info = db.prepare('INSERT INTO brochures (project_id, name, ext, size, chunks, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run(p.id, name, ext, size, Math.ceil(size / BROCHURE_CHUNK), req.user.id);
  return { upload_id: Number(info.lastInsertRowid), chunk_size: BROCHURE_CHUNK, chunks: Math.ceil(size / BROCHURE_CHUNK) };
}));

function pendingBrochure(id) {
  const find = () => db.prepare("SELECT * FROM brochures WHERE id = ? AND status = 'pending'").get(Number(id));
  // Upload pieces may reach different server instances (Vercel + Turso replicas), so fetch fresh data before giving up.
  let b = find();
  if (!b) { db.sync(true); b = find(); }
  if (!b) throw new HttpError(404, 'Upload not found or already finished. Please start the upload again.');
  return b;
}
app.post('/api/brochures/:bid/chunk', adminOnly, wrap((req) => {
  const b = pendingBrochure(req.params.bid);
  const seq = Number(req.body?.seq);
  if (!Number.isInteger(seq) || seq < 0 || seq >= b.chunks) throw bad('Invalid chunk number');
  const data = String(req.body?.data || '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw bad('Invalid file data');
  const len = Buffer.byteLength(data, 'base64');
  const expected = seq === b.chunks - 1 ? b.size - BROCHURE_CHUNK * (b.chunks - 1) : BROCHURE_CHUNK;
  if (len !== expected) throw bad('File piece has the wrong size. Please try the upload again.');
  db.prepare('INSERT OR REPLACE INTO brochure_chunks (brochure_id, seq, len, data) VALUES (?, ?, ?, ?)').run(b.id, seq, len, data);
  return { ok: true };
}));

app.post('/api/brochures/:bid/finish', adminOnly, wrap((req) => {
  const b = pendingBrochure(req.params.bid);
  const count = () => db.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(len), 0) AS total FROM brochure_chunks WHERE brochure_id = ?').get(b.id);
  let got = count();
  if (got.c !== b.chunks || got.total !== b.size) { db.sync(true); got = count(); }
  if (got.c !== b.chunks || got.total !== b.size) throw bad('Upload is incomplete. Please try again.');
  const cover = parseCover(req.body?.cover);
  const p = getProjectOr404(b.project_id);
  transaction(() => {
    dropBrochures("project_id = ? AND id != ?", b.project_id, b.id);
    db.prepare("UPDATE brochures SET status = 'ready', cover = ?, cover_mime = ? WHERE id = ?").run(cover?.data ?? null, cover?.mime ?? '', b.id);
  });
  audit(req.user.id, 'brochure_uploaded', `${p.name}: ${b.name} (${Math.round(b.size / 1024)} KB)`);
  return { ok: true, brochure: brochureInfo(readyBrochure(b.project_id), '/api/projects') };
}));

app.put('/api/projects/:id/brochure/cover', adminOnly, wrap((req) => {
  const p = getProjectOr404(req.params.id);
  const b = readyBrochure(p.id);
  if (!b) throw bad('Upload a brochure first');
  const cover = parseCover(req.body?.cover);
  if (!cover) throw bad('Choose a cover image');
  db.prepare('UPDATE brochures SET cover = ?, cover_mime = ? WHERE id = ?').run(cover.data, cover.mime, b.id);
  audit(req.user.id, 'brochure_cover_changed', p.name);
  return { ok: true, brochure: brochureInfo(readyBrochure(p.id), '/api/projects') };
}));

app.delete('/api/projects/:id/brochure', adminOnly, wrap((req) => {
  const p = getProjectOr404(req.params.id);
  if (!dropBrochures('project_id = ?', p.id)) throw new HttpError(404, 'This project has no brochure');
  audit(req.user.id, 'brochure_deleted', p.name);
  return { ok: true };
}));

app.get('/api/projects/:id/brochure/cover', (req, res, next) => { try { sendBrochureCover(res, readyBrochure(getProjectOr404(req.params.id).id)); } catch (e) { next(e); } });
app.get('/api/projects/:id/brochure/download', asyncRoute(async (req, res) => {
  const p = getProjectOr404(req.params.id);
  const b = readyBrochure(p.id);
  if (!b) throw new HttpError(404, 'This project has no brochure');
  await sendBrochureFile(res, b, p.name);
}));

// ----- Property listings (admin): land / flats / villas / commercial for sale, rent or lease, with photos -----
const LISTING_CATEGORIES = { land: 'Land / Plot', flat: 'Flat / Apartment', villa: 'Villa / Independent house', commercial: 'Commercial (office / shop)', farm: 'Farm land' };
const LISTING_DEALS = { sale: 'For sale', rent: 'For rent', lease: 'For lease' };
const LISTING_STATUSES = { available: 'Available', under_offer: 'Under offer', closed: 'Sold / Rented out' };
const AREA_UNITS = ['sq ft', 'sq yd', 'sq m', 'acre', 'guntha', 'cent'];
const FURNISHING = ['Unfurnished', 'Semi-furnished', 'Fully furnished'];
const LISTING_MAX_PHOTOS = 15;
const PHOTO_MAX = 1200 * 1024;
const THUMB_MAX = 200 * 1024;
const listingRef = (id) => `KRE-P${String(id).padStart(4, '0')}`;
function listingPriceLabel(l) {
  if (!l.price) return 'Price on request';
  const short = (n) => (n >= 1e7 ? `₹${+(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${+(n / 1e5).toFixed(2)} L` : `₹${n.toLocaleString('en-IN')}`);
  return l.deal === 'rent' ? `${short(l.price)} / month` : l.deal === 'lease' ? `${short(l.price)} lease amount` : short(l.price);
}
function parseImage(v, max, label) {
  const m = /^data:(image\/(?:jpeg|webp|png));base64,([A-Za-z0-9+/=]+)$/.exec(String(v || ''));
  if (!m) throw bad(`${label} must be a JPEG, WebP or PNG image`);
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > max) throw bad(`${label} is too large`);
  if (!COVER_MAGIC[m[1]].every((x, i) => buf[i] === x)) throw bad(`${label} is not a valid picture`);
  return { mime: m[1], data: m[2] };
}
function parseListingBody(b, existing = {}) {
  const pick = (k, max) => (b[k] !== undefined ? str(b[k], max) : existing[k] ?? '');
  const num = (k) => (b[k] !== undefined ? intOrNull(b[k]) : existing[k] ?? null);
  const l = {
    title: pick('title', 120), category: pick('category', 20), deal: pick('deal', 10), price: num('price'), deposit: num('deposit'),
    negotiable: b.negotiable !== undefined ? (b.negotiable === true || b.negotiable === 'on' || b.negotiable === '1' || b.negotiable === 1 ? 1 : 0) : existing.negotiable ?? 0,
    area: num('area'), area_unit: pick('area_unit', 10) || 'sq ft', configuration: pick('configuration', 30), furnishing: pick('furnishing', 30), facing: pick('facing', 20),
    locality: pick('locality', 120), city: pick('city', 60) || 'Bangalore', address: pick('address', 300), available_from: pick('available_from', 10),
    description: pick('description', 3000), features: pick('features', 1000), owner_name: pick('owner_name', 120), owner_phone: pick('owner_phone', 20),
    internal_notes: pick('internal_notes', 1000), status: pick('status', 20) || 'available',
    published: b.published !== undefined ? (b.published === true || b.published === 'on' || b.published === '1' || b.published === 1 ? 1 : 0) : existing.published ?? 1,
  };
  if (l.title.length < 3) throw bad('Give the property a title (e.g. "30×40 corner plot in Devanahalli")');
  if (!LISTING_CATEGORIES[l.category]) throw bad('Choose the property type');
  if (!LISTING_DEALS[l.deal]) throw bad('Choose sale, rent or lease');
  if (!LISTING_STATUSES[l.status]) throw bad('Invalid status');
  if (!AREA_UNITS.includes(l.area_unit)) throw bad('Invalid area unit');
  if (l.furnishing && !FURNISHING.includes(l.furnishing)) throw bad('Invalid furnishing');
  if (l.price !== null && l.price < 0) throw bad('Price cannot be negative');
  if (!l.locality) throw bad('Enter the locality (area) of the property');
  if (l.available_from && !/^\d{4}-\d{2}-\d{2}$/.test(l.available_from)) throw bad('Invalid "available from" date');
  if (l.owner_phone && !normalizeLeadPhone(l.owner_phone)) throw bad('Owner phone number looks invalid');
  return l;
}
function listingPhotos(id, base) {
  return db.prepare('SELECT id, width, height FROM listing_photos WHERE listing_id = ? ORDER BY sort, id').all(id)
    .map((ph) => ({ id: ph.id, width: ph.width, height: ph.height, url: `${base}/${ph.id}`, thumb_url: `${base}/${ph.id}?size=thumb` }));
}
// Website view of a listing never includes the owner's contact or internal notes.
function listingOut(l, { admin = false } = {}) {
  const photos = listingPhotos(l.id, admin ? '/api/listings/photos' : '/c/listings/photos');
  const out = {
    id: l.id, ref: listingRef(l.id), title: l.title, category: l.category, category_label: LISTING_CATEGORIES[l.category], deal: l.deal, deal_label: LISTING_DEALS[l.deal],
    price: l.price, price_label: listingPriceLabel(l), deposit: l.deposit, negotiable: !!l.negotiable, area: l.area, area_unit: l.area_unit,
    configuration: l.configuration, furnishing: l.furnishing, facing: l.facing, locality: l.locality, city: l.city, available_from: l.available_from,
    description: l.description, features: l.features, status: l.status, status_label: LISTING_STATUSES[l.status], photos, created_at: l.created_at, updated_at: l.updated_at,
  };
  if (admin) Object.assign(out, { address: l.address, owner_name: l.owner_name, owner_phone: l.owner_phone, internal_notes: l.internal_notes, published: !!l.published });
  return out;
}
function getListingOr404(id) {
  const find = () => db.prepare('SELECT * FROM listings WHERE id = ?').get(Number(id));
  let l = find();
  if (!l) { db.sync(true); l = find(); }
  if (!l) throw new HttpError(404, 'Property not found');
  return l;
}
function sendPhoto(res, row, thumb) {
  res.setHeader('Content-Type', thumb ? 'image/jpeg' : row.mime);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.end(Buffer.from(thumb ? row.thumb : row.data, 'base64'));
}

app.get('/api/listings', adminOnly, wrap(() => ({
  listings: db.prepare('SELECT * FROM listings ORDER BY (status = \'closed\'), updated_at DESC, id DESC').all().map((l) => listingOut(l, { admin: true })),
  meta: { categories: LISTING_CATEGORIES, deals: LISTING_DEALS, statuses: LISTING_STATUSES, area_units: AREA_UNITS, furnishing: FURNISHING, max_photos: LISTING_MAX_PHOTOS },
})));
app.post('/api/listings', adminOnly, wrap((req) => {
  const l = parseListingBody(req.body || {});
  const cols = Object.keys(l);
  const info = db.prepare(`INSERT INTO listings (${cols.join(', ')}, created_by) VALUES (${cols.map(() => '?').join(', ')}, ?)`).run(...cols.map((c) => l[c]), req.user.id);
  const id = Number(info.lastInsertRowid);
  audit(req.user.id, 'listing_created', `${listingRef(id)} ${l.title}`);
  return listingOut(getListingOr404(id), { admin: true });
}));
app.put('/api/listings/:id', adminOnly, wrap((req) => {
  const existing = getListingOr404(req.params.id);
  const l = parseListingBody(req.body || {}, existing);
  const cols = Object.keys(l);
  db.prepare(`UPDATE listings SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`).run(...cols.map((c) => l[c]), existing.id);
  audit(req.user.id, 'listing_updated', `${listingRef(existing.id)} ${l.title}`);
  return listingOut(getListingOr404(existing.id), { admin: true });
}));
app.delete('/api/listings/:id', adminOnly, wrap((req) => {
  const l = getListingOr404(req.params.id);
  transaction(() => {
    db.prepare('DELETE FROM listing_photos WHERE listing_id = ?').run(l.id);
    db.prepare('DELETE FROM listings WHERE id = ?').run(l.id);
  });
  audit(req.user.id, 'listing_deleted', `${listingRef(l.id)} ${l.title}`);
  return { ok: true };
}));
// One photo per request (resized in the browser): full image up to ~1.2 MB plus a small thumbnail.
app.post('/api/listings/:id/photos', adminOnly, wrap((req) => {
  const l = getListingOr404(req.params.id);
  const b = req.body || {};
  const count = db.prepare('SELECT COUNT(*) AS c FROM listing_photos WHERE listing_id = ?').get(l.id).c;
  if (count >= LISTING_MAX_PHOTOS) throw bad(`A property can have at most ${LISTING_MAX_PHOTOS} photos`);
  const img = parseImage(b.image, PHOTO_MAX, 'Photo');
  const thumb = parseImage(b.thumb, THUMB_MAX, 'Thumbnail');
  if (thumb.mime !== 'image/jpeg') throw bad('Thumbnail must be a JPEG');
  const w = intOrNull(b.width); const h = intOrNull(b.height);
  const sort = db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM listing_photos WHERE listing_id = ?').get(l.id).s;
  const info = db.prepare('INSERT INTO listing_photos (listing_id, sort, mime, data, thumb, width, height) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(l.id, sort, img.mime, img.data, thumb.data, w && w > 0 && w < 20000 ? w : null, h && h > 0 && h < 20000 ? h : null);
  db.prepare("UPDATE listings SET updated_at = datetime('now') WHERE id = ?").run(l.id);
  return { ok: true, id: Number(info.lastInsertRowid), count: count + 1 };
}));
app.put('/api/listings/:id/photos/order', adminOnly, wrap((req) => {
  const l = getListingOr404(req.params.id);
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number);
  const current = db.prepare('SELECT id FROM listing_photos WHERE listing_id = ?').all(l.id).map((r) => r.id);
  if (ids.length !== current.length || !current.every((id) => ids.includes(id))) throw bad('Photo list is out of date – reload and try again');
  transaction(() => ids.forEach((id, i) => db.prepare('UPDATE listing_photos SET sort = ? WHERE id = ? AND listing_id = ?').run(i, id, l.id)));
  return { ok: true };
}));
app.delete('/api/listings/:id/photos/:pid', adminOnly, wrap((req) => {
  const l = getListingOr404(req.params.id);
  if (!db.prepare('DELETE FROM listing_photos WHERE id = ? AND listing_id = ?').run(Number(req.params.pid), l.id).changes) throw new HttpError(404, 'Photo not found');
  return { ok: true };
}));
app.get('/api/listings/photos/:pid', (req, res, next) => {
  try {
    const row = db.prepare('SELECT mime, data, thumb FROM listing_photos WHERE id = ?').get(Number(req.params.pid));
    if (!row) throw new HttpError(404, 'Photo not found');
    sendPhoto(res, row, req.query.size === 'thumb');
  } catch (e) { next(e); }
});

// ----- Flats inventory -----
const HOLD_HOURS = 48;
const FACINGS = ['East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'];
// A negotiated price belongs to the customer holding the flat, so it is cleared whenever the flat is freed.
const CLEAR_QUOTE = "quoted_price = NULL, quote_note = '', quoted_by = NULL, quoted_at = NULL";
function releaseExpiredHolds() {
  db.prepare(`UPDATE units SET status = 'available', lead_id = NULL, held_by = NULL, hold_until = NULL, ${CLEAR_QUOTE} WHERE status = 'hold' AND hold_until < datetime('now')`).run();
}
function freeLeadUnits(leadId) {
  db.prepare(`UPDATE units SET status = 'available', lead_id = NULL, held_by = NULL, hold_until = NULL, deal_value = NULL, booked_at = NULL, ${CLEAR_QUOTE} WHERE lead_id = ? AND status IN ('hold','booked')`).run(leadId);
}
function getProjectOr404(id) {
  const p = db.prepare(`SELECT ${projectColumns} FROM projects WHERE id = ?`).get(Number(id));
  if (!p) throw new HttpError(404, 'Project not found');
  return p;
}
function getUnitOr404(id) {
  const u = db.prepare('SELECT u.*, p.name AS project_name, p.basic_rate FROM units u JOIN projects p ON p.id = u.project_id WHERE u.id = ?').get(Number(id));
  if (!u) throw new HttpError(404, 'Flat not found');
  return u;
}
const syncTotalUnits = (projectId) => db.prepare('UPDATE projects SET total_units = (SELECT COUNT(*) FROM units WHERE project_id = ?) WHERE id = ?').run(projectId, projectId);
function parseUnitFields(b, existing) {
  const out = {};
  if (b.configuration !== undefined || !existing) {
    out.configuration = str(b.configuration, 30);
    if (!out.configuration) throw bad('Configuration is required (e.g. 2 BHK)');
  }
  if (b.area_sqft !== undefined || !existing) {
    out.area_sqft = intOrNull(b.area_sqft);
    if (!out.area_sqft || out.area_sqft < 100 || out.area_sqft > 20000) throw bad('Area must be between 100 and 20,000 sq ft');
  }
  if (b.dimensions !== undefined) out.dimensions = str(b.dimensions, 60);
  if (b.facing !== undefined) out.facing = str(b.facing, 20);
  if (b.rate_override !== undefined) out.rate_override = intOrNull(b.rate_override);
  return out;
}

app.get('/api/projects/:id/units', wrap((req) => {
  releaseExpiredHolds();
  const p = getProjectOr404(req.params.id);
  if (!p.active && req.user.role !== 'admin') throw new HttpError(404, 'Project not found');
  const admin = req.user.role === 'admin';
  const ms = admin ? marginSettings(p.id) : null;
  const rows = db.prepare(`SELECT u.*, l.full_name AS lead_name, l.assigned_to AS lead_owner, TRIM(h.first_name || ' ' || h.last_name) AS held_by_name
    FROM units u LEFT JOIN leads l ON l.id = u.lead_id LEFT JOIN users h ON h.id = u.held_by
    WHERE u.project_id = ? ORDER BY u.tower, u.floor DESC, u.unit_no`).all(p.id);
  // Sales people only see customer names on their own holds/bookings.
  const units = rows.map((u) => {
    const mine = u.lead_owner === req.user.id;
    const rate = u.rate_override ?? p.basic_rate ?? 0;
    const price = u.area_sqft * rate;
    // Admin only: margin at the booked amount, else the negotiated price, else list price.
    const basis = u.status === 'booked' && u.deal_value ? ['booked amount', u.deal_value] : u.status === 'hold' && u.quoted_price != null ? ['negotiated price', u.quoted_price] : ['list price', price];
    const m = ms ? marginOf(ms, basis[1], u.area_sqft, 1) : null;
    return {
      id: u.id, tower: u.tower, floor: u.floor, unit_no: u.unit_no, configuration: u.configuration, area_sqft: u.area_sqft,
      dimensions: u.dimensions, facing: u.facing, rate, rate_override: u.rate_override, price, status: u.status,
      hold_until: u.hold_until, held_by_name: u.status === 'hold' ? u.held_by_name : null, mine,
      lead_id: admin || mine ? u.lead_id : null, lead_name: admin || mine ? u.lead_name : null,
      deal_value: admin || mine ? u.deal_value : null, booked_at: u.booked_at,
      quoted_price: admin || mine ? u.quoted_price : null, quote_note: admin || mine ? u.quote_note : '',
      ...(m ? { margin: m.net, margin_basis: basis[0] } : {}),
    };
  });
  return { project: p, units, facings: FACINGS, holdHours: HOLD_HOURS };
}));

// ---- Margin: what Krish keeps on a project (admin only) ----
const MARGIN_MODES = { commission: 'Commission % of sale price', fixed: 'Fixed amount per flat', resale: 'Buy & resell (cost per sq ft)' };
const marginSettings = (projectId) => {
  const m = db.prepare('SELECT margin_mode AS mode, margin_value AS value, incentive_pct, other_cost FROM projects WHERE id = ?').get(projectId);
  return m && MARGIN_MODES[m.mode] && m.value != null ? m : null;
};
// price = total selling price of `count` flats with total `area` sq ft. Returns gross (before deductions) and net margin.
function marginOf(m, price, area, count) {
  const v = Number(m.value);
  const gross = m.mode === 'commission' ? (price * v) / 100 : m.mode === 'fixed' ? count * v : price - area * v;
  const incentive = gross > 0 ? (gross * (Number(m.incentive_pct) || 0)) / 100 : 0;
  return { gross: Math.round(gross), net: Math.round(gross - incentive - count * (Number(m.other_cost) || 0)) };
}

app.get('/api/projects/:id/margin', adminOnly, wrap((req) => {
  const p = getProjectOr404(req.params.id);
  const m = db.prepare('SELECT margin_mode AS mode, margin_value AS value, incentive_pct, other_cost FROM projects WHERE id = ?').get(p.id);
  return { ...m, modes: MARGIN_MODES, basic_rate: p.basic_rate };
}));

app.put('/api/projects/:id/margin', adminOnly, wrap((req) => {
  const p = getProjectOr404(req.params.id);
  const b = req.body || {};
  const mode = MARGIN_MODES[b.mode] ? b.mode : '';
  const num = (v) => (v === '' || v === null || v === undefined ? null : Number(String(v).replace(/[,₹\s%]/g, '')));
  const value = num(b.value);
  const incentive = num(b.incentive_pct);
  const other = num(b.other_cost);
  for (const [n, label] of [[value, 'Margin value'], [incentive, 'Incentive'], [other, 'Other costs']]) if (n !== null && (!Number.isFinite(n) || n < 0)) throw bad(`${label} must be a positive number`);
  if (mode === 'commission' && value !== null && value > 100) throw bad('Commission must be between 0 and 100%');
  if (mode === 'fixed' && value !== null && value > 1e8) throw bad('Fixed amount per flat looks too large');
  if (mode === 'resale' && value !== null && value > 1e6) throw bad('Cost per sq ft looks too large');
  if (incentive !== null && incentive > 100) throw bad('Incentive must be between 0 and 100%');
  if (other !== null && other > 1e8) throw bad('Other costs per flat look too large');
  db.prepare('UPDATE projects SET margin_mode = ?, margin_value = ?, incentive_pct = ?, other_cost = ? WHERE id = ?')
    .run(mode, mode ? value : null, incentive, other === null ? null : Math.round(other), p.id);
  audit(req.user.id, 'margin_updated', `${p.name}: ${mode ? `${MARGIN_MODES[mode]} = ${value ?? 'not set'}` : 'margin cleared'}${incentive ? ` · incentive ${incentive}%` : ''}${other ? ` · other costs ₹${Math.round(other)}/flat` : ''}`);
  return { ok: true };
}));

// Ready-made flat lists (seed/flats/*.json) that the admin can import in one click.
const FLAT_PRESETS = {
  'mahendra-aarya': () => require('./seed/flats/mahendra-aarya.json'),
};
function parseFlatImport(data) {
  const p = data?.project || {};
  if (!str(p.name)) throw bad('The flat list needs a project name');
  if (p.status && !PROJECT_STATUSES.includes(p.status)) throw bad(`Invalid project status "${p.status}"`);
  const seen = new Set();
  const units = (Array.isArray(data.units) ? data.units : []).map((u, i) => {
    const [tower, floor, unit_no, configuration, area_sqft] = Array.isArray(u) ? u : [u?.tower, u?.floor, u?.unit_no, u?.configuration, u?.area_sqft];
    const f = parseUnitFields({ configuration, area_sqft });
    const row = { tower: str(tower, 20), floor: Number(floor), unit_no: str(unit_no, 20), ...f };
    if (!row.tower || !row.unit_no || !Number.isInteger(row.floor) || row.floor < 0 || row.floor > 150) throw bad(`Flat #${i + 1} needs a tower, floor (0 = ground) and flat number`);
    const k = `${row.tower}-${row.unit_no}`;
    if (seen.has(k)) throw bad(`Flat ${k} appears twice in the list`);
    seen.add(k);
    return row;
  });
  if (!units.length) throw bad('The list has no flats');
  if (units.length > 5000) throw bad('At most 5,000 flats at a time');
  return { project: p, units, source: str(data.source, 200) };
}

app.get('/api/flat-presets', adminOnly, wrap(() => ({
  presets: Object.entries(FLAT_PRESETS).map(([key, load]) => { const d = load(); return { key, name: d.project.name, flats: d.units.length, source: d.source || '' }; }),
})));

app.post('/api/projects/import-flats', adminOnly, wrap((req) => {
  const b = req.body || {};
  const raw = b.preset ? FLAT_PRESETS[b.preset]?.() : b.data;
  if (!raw) throw bad('Choose a flat list to import');
  const { project: p, units, source } = parseFlatImport(raw);
  const replaceAll = b.replace_all === true;
  let removed = 0;
  let created = 0;
  let skipped = 0;
  let project;
  transaction(() => {
    if (replaceAll) {
      const locked = db.prepare(`SELECT u.tower, u.unit_no, u.status, pr.name AS project FROM units u JOIN projects pr ON pr.id = u.project_id
        WHERE u.status IN ('hold', 'booked') OR EXISTS (SELECT 1 FROM payments pm WHERE pm.unit_id = u.id AND pm.status = 'paid') ORDER BY pr.name, u.tower, u.unit_no LIMIT 20`).all();
      if (locked.length) throw bad(`These flats are held, booked or paid for, so nothing was removed: ${locked.map((u) => `${u.project} ${u.tower}-${u.unit_no} (${u.status})`).join(', ')}. Release them first.`);
      removed = db.prepare('DELETE FROM units').run().changes;
    }
    project = db.prepare('SELECT * FROM projects WHERE name = ?').get(str(p.name, 80));
    if (!project) {
      const row = { name: str(p.name, 80), location: str(p.location, 120), address: str(p.address, 300), rera: str(p.rera, 60), status: p.status || 'Under construction',
        possession: str(p.possession, 7), configurations: str(p.configurations, 120), amenities: str(p.amenities, 500), description: str(p.description, 1000),
        basic_rate: intOrNull(p.basic_rate), ...pickLogo(str(p.name, 80)) };
      const cols = Object.keys(row);
      const info = db.prepare(`INSERT INTO projects (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c]));
      project = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(info.lastInsertRowid));
    }
    // One statement for the whole list: on Vercel every statement is a round trip to Turso, so per-flat inserts time out.
    created = db.prepare(`INSERT OR IGNORE INTO units (project_id, tower, floor, unit_no, configuration, area_sqft)
      SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]') FROM json_each(?)`)
      .run(project.id, JSON.stringify(units.map((u) => [u.tower, u.floor, u.unit_no, u.configuration, u.area_sqft]))).changes;
    skipped = units.length - created;
    db.prepare(`UPDATE projects SET total_units = (SELECT COUNT(*) FROM units WHERE units.project_id = projects.id)${replaceAll ? '' : ' WHERE id = ?'}`).run(...(replaceAll ? [] : [project.id]));
  });
  audit(req.user.id, 'units_imported', `${project.name}: ${created} flats added${skipped ? `, ${skipped} already existed` : ''}${removed ? `; ${removed} previous flats removed from all projects` : ''}${source ? ` · ${source}` : ''}`);
  return { project_id: project.id, project: project.name, created, skipped, removed };
}));

app.post('/api/projects/:id/units/generate', adminOnly, wrap((req) => {
  const p = getProjectOr404(req.params.id);
  const b = req.body || {};
  const tower = str(b.tower, 20) || 'A';
  const from = Number(b.floor_from);
  const to = Number(b.floor_to);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > 150 || from > to) throw bad('Enter a valid floor range (0 = ground floor)');
  if (to - from > 100) throw bad('At most 100 floors at a time');
  const layout = (Array.isArray(b.layout) ? b.layout : []).slice(0, 20).map((l) => parseUnitFields(l));
  if (!layout.length) throw bad('Add at least one flat per floor');
  let created = 0;
  let skipped = 0;
  const ins = db.prepare('INSERT OR IGNORE INTO units (project_id, tower, floor, unit_no, configuration, area_sqft, dimensions, facing, rate_override) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  transaction(() => {
    for (let f = from; f <= to; f++) {
      layout.forEach((l, i) => {
        const no = `${f === 0 ? 'G' : f}${String(i + 1).padStart(2, '0')}`;
        const r = ins.run(p.id, tower, f, no, l.configuration, l.area_sqft, l.dimensions || '', l.facing || '', l.rate_override ?? null);
        if (r.changes) created++; else skipped++;
      });
    }
    syncTotalUnits(p.id);
  });
  audit(req.user.id, 'units_generated', `${p.name} tower ${tower}: ${created} flats created${skipped ? `, ${skipped} already existed` : ''}`);
  return { created, skipped };
}));

app.put('/api/units/:id', adminOnly, wrap((req) => {
  const u = getUnitOr404(req.params.id);
  const b = req.body || {};
  const fields = parseUnitFields(b, u);
  if (b.status !== undefined) {
    if (!['available', 'blocked'].includes(b.status)) throw bad('Status can only be set to available or blocked here');
    if (['hold', 'booked'].includes(u.status)) throw bad('Release the hold / reopen the booking first');
    fields.status = b.status;
  }
  const cols = Object.keys(fields);
  if (cols.length) db.prepare(`UPDATE units SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => fields[c]), u.id);
  audit(req.user.id, 'unit_updated', `${u.project_name} ${u.tower}-${u.unit_no}: ${cols.join(', ')}`);
  return { ok: true };
}));

app.delete('/api/units/:id', adminOnly, wrap((req) => {
  const u = getUnitOr404(req.params.id);
  if (['hold', 'booked'].includes(u.status)) throw bad('This flat is held or booked and cannot be deleted');
  db.prepare('DELETE FROM units WHERE id = ?').run(u.id);
  syncTotalUnits(u.project_id);
  audit(req.user.id, 'unit_deleted', `${u.project_name} ${u.tower}-${u.unit_no}`);
  return { ok: true };
}));

app.post('/api/units/:id/hold', wrap((req) => {
  releaseExpiredHolds();
  const u = getUnitOr404(req.params.id);
  if (u.status !== 'available') throw bad('This flat is not available any more');
  const lead = getLeadFor(req, req.body?.lead_id);
  requireOpen(lead);
  const existing = db.prepare("SELECT tower, unit_no FROM units WHERE lead_id = ? AND status = 'hold'").get(lead.id);
  if (existing) throw bad(`This customer already holds ${existing.tower}-${existing.unit_no}. Release it first.`);
  transaction(() => {
    db.prepare(`UPDATE units SET status = 'hold', lead_id = ?, held_by = ?, hold_until = datetime('now', '+${HOLD_HOURS} hours'), ${CLEAR_QUOTE} WHERE id = ?`).run(lead.id, req.user.id, u.id);
    if (lead.project !== u.project_name) db.prepare('UPDATE leads SET project = ? WHERE id = ?').run(u.project_name, lead.id);
    logActivity(lead.id, req.user.id, 'unit_hold', `Holding ${u.project_name} ${u.tower}-${u.unit_no} (${u.configuration}, ${u.area_sqft} sq ft) for ${HOLD_HOURS} hours`);
  });
  return { ok: true };
}));

app.post('/api/units/:id/release', wrap((req) => {
  const u = getUnitOr404(req.params.id);
  if (u.status !== 'hold') throw bad('This flat is not on hold');
  const owner = u.lead_id ? db.prepare('SELECT assigned_to FROM leads WHERE id = ?').get(u.lead_id)?.assigned_to : null;
  if (req.user.role !== 'admin' && u.held_by !== req.user.id && owner !== req.user.id) throw new HttpError(403, 'Only the sales person holding this flat or the admin can release it');
  transaction(() => {
    db.prepare(`UPDATE units SET status = 'available', lead_id = NULL, held_by = NULL, hold_until = NULL, ${CLEAR_QUOTE} WHERE id = ?`).run(u.id);
    if (u.lead_id) logActivity(u.lead_id, req.user.id, 'unit_release', `Released hold on ${u.project_name} ${u.tower}-${u.unit_no}`);
  });
  return { ok: true };
}));

// Negotiated / discounted price for a flat held for a customer. Send price (₹) or discount_pct; price null clears it.
app.post('/api/units/:id/quote', wrap((req) => {
  releaseExpiredHolds();
  const u = getUnitOr404(req.params.id);
  if (u.status !== 'hold' || !u.lead_id) throw bad('Hold this flat for the customer before negotiating a price');
  const lead = getLeadFor(req, u.lead_id);
  requireOpen(lead);
  const b = req.body || {};
  const label = `${u.project_name} ${u.tower}-${u.unit_no}`;
  const list = u.area_sqft * (u.rate_override ?? u.basic_rate ?? 0);
  const inr = (n) => `₹${n.toLocaleString('en-IN')}`;
  if (b.price === null || b.price === '') {
    if (u.quoted_price == null) throw bad('No negotiated price to remove');
    transaction(() => {
      db.prepare(`UPDATE units SET ${CLEAR_QUOTE} WHERE id = ?`).run(u.id);
      logActivity(lead.id, req.user.id, 'quote', `Removed negotiated price for ${label} — back to list price${list ? ` ${inr(list)}` : ''}`);
    });
    return { ok: true };
  }
  let price;
  if (b.discount_pct !== undefined && b.discount_pct !== '' && (b.price === undefined || b.price === '')) {
    const pctOff = Number(b.discount_pct);
    if (!list) throw bad('Set the project basic rate first, or enter the negotiated price in ₹');
    if (!Number.isFinite(pctOff) || pctOff <= 0 || pctOff >= 100) throw bad('Discount must be between 0 and 100%');
    price = Math.round(list * (1 - pctOff / 100));
  } else {
    price = intOrNull(b.price);
  }
  if (!price || price < 1) throw bad('Enter the negotiated price');
  if (price > 1e11) throw bad('Price looks too large');
  const note = str(b.note, 500);
  const diff = list ? (price < list ? ` — ${inr(list - price)} (${((1 - price / list) * 100).toFixed(1)}%) off list price ${inr(list)}` : price > list ? ` — ${inr(price - list)} above list price ${inr(list)}` : ' — same as list price') : '';
  transaction(() => {
    db.prepare("UPDATE units SET quoted_price = ?, quote_note = ?, quoted_by = ?, quoted_at = datetime('now') WHERE id = ?").run(price, note, req.user.id, u.id);
    logActivity(lead.id, req.user.id, 'quote', `Negotiated price for ${label}: ${inr(price)}${diff}${note ? `. ${note}` : ''}`);
  });
  return { ok: true, quoted_price: price, list_price: list };
}));

// ----- Admin dashboard -----
function incomeBracket(n) {
  if (n === null || n === undefined) return 'Not given';
  if (n < 1000000) return '< ₹10 L';
  if (n < 2500000) return '₹10–25 L';
  if (n < 5000000) return '₹25–50 L';
  if (n < 10000000) return '₹50 L–1 Cr';
  return '> ₹1 Cr';
}
const INCOME_ORDER = ['< ₹10 L', '₹10–25 L', '₹25–50 L', '₹50 L–1 Cr', '> ₹1 Cr', 'Not given'];
const NON_WORK = "('created','updated','reassigned','reopened','enquiry','payment','missed_call')";

app.get('/api/dashboard', adminOnly, wrap((req) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 3650);
  const agent = req.query.agent ? Number(req.query.agent) : null;
  const project = req.query.project ? String(req.query.project) : null;
  const since = `-${days} days`;
  const sd = `-${staleDays()} days`;
  // Every lead-based query gets the same optional agent + project filter.
  const F = ' AND (? IS NULL OR l.assigned_to = ?) AND (? IS NULL OR l.project = ?)';
  const fp = [agent, agent, project, project];
  const PJ = ' AND (? IS NULL OR l.project = ?)';
  const pp = [project, project];
  const PJA = ' AND (? IS NULL OR a.lead_id IN (SELECT id FROM leads WHERE project = ?))';

  const periodLeads = db.prepare(`SELECT l.* FROM leads l WHERE l.created_at >= datetime('now', ?)${F}`).all(since, ...fp);

  const kpi = db.prepare(`
    SELECT
      SUM(l.status = 'open') AS open_total,
      COALESCE(SUM(CASE WHEN l.status = 'open' THEN l.budget END), 0) AS pipeline_value,
      SUM(l.status = 'open' AND l.next_follow_up < datetime('now')) AS overdue,
      SUM(l.status = 'open' AND l.last_activity_at < datetime('now', ?)) AS stale,
      SUM(l.status = 'open' AND (l.next_follow_up IS NULL OR l.next_follow_up < datetime('now'))) AS no_plan,
      SUM(l.status = 'won' AND l.closed_at >= datetime('now', ?)) AS won_in_period,
      COALESCE(SUM(CASE WHEN l.status = 'won' AND l.closed_at >= datetime('now', ?) THEN l.deal_value END), 0) AS won_value_in_period,
      AVG(CASE WHEN l.status = 'won' AND l.closed_at >= datetime('now', ?) THEN julianday(l.closed_at) - julianday(l.created_at) END) AS avg_days_to_book
    FROM leads l WHERE 1 = 1${F}`).get(sd, since, since, since, ...fp);
  const actCount = db.prepare(`SELECT COUNT(*) AS c FROM activities a JOIN leads l ON l.id = a.lead_id
    WHERE a.created_at >= datetime('now', ?) AND a.type NOT IN ${NON_WORK}${F}`).get(since, ...fp).c;
  const speed = db.prepare(`SELECT COUNT(*) AS total,
      SUM(l.first_call_at IS NOT NULL AND (julianday(l.first_call_at) - julianday(l.created_at)) * 1440 <= 15) AS fast,
      SUM(l.first_call_at IS NULL) AS never
    FROM leads l WHERE l.integration_id IS NOT NULL AND l.created_at >= datetime('now', ?)${F}`).get(since, ...fp);
  const dupAttempts = db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'duplicate_lead_attempt' AND created_at >= datetime('now', ?)").get(since).c;

  const total = periodLeads.length;
  const won = periodLeads.filter((l) => l.status === 'won').length;
  const lost = periodLeads.filter((l) => l.status === 'lost').length;
  const kpis = {
    new_leads: total, won_from_new: won, lost_from_new: lost,
    conversion: total ? won / total : 0,
    open_total: kpi.open_total || 0, pipeline_value: kpi.pipeline_value, overdue: kpi.overdue || 0, stale: kpi.stale || 0,
    no_plan: kpi.no_plan || 0, won_in_period: kpi.won_in_period || 0, won_value_in_period: kpi.won_value_in_period,
    avg_days_to_book: kpi.avg_days_to_book, activities: actCount, duplicate_attempts: dupAttempts,
  };

  // Funnel: a lead "reached" a stage if its current stage is at or beyond it.
  const funnel = STAGES.map((s, i) => ({ key: s.key, label: s.label, count: periodLeads.filter((l) => STAGE_INDEX[l.stage] >= i).length }));

  const group = (fn, order) => {
    const m = new Map();
    for (const l of periodLeads) {
      const k = fn(l) || 'Not given';
      const r = m.get(k) || { label: k, count: 0, won: 0, lost: 0 };
      r.count++; if (l.status === 'won') r.won++; if (l.status === 'lost') r.lost++;
      m.set(k, r);
    }
    const arr = [...m.values()];
    return order ? arr.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label)) : arr.sort((a, b) => b.count - a.count);
  };
  const breakdowns = {
    source: group((l) => l.lead_source),
    configuration: group((l) => l.configuration),
    income: group((l) => incomeBracket(l.annual_income), INCOME_ORDER),
    occupation: group((l) => l.occupation),
    nationality: group((l) => l.nationality),
    gender: group((l) => l.gender),
    timeline: group((l) => l.purchase_timeline, OPTIONS.timelines.concat('Not given')),
    project: group((l) => l.project),
    lost_reason: group((l) => (l.status === 'lost' ? l.lost_reason : null)).filter((r) => r.label !== 'Not given'),
  };

  // Daily trend (IST dates), max 90 days.
  const trendDays = Math.min(days, 90);
  const tSince = `-${trendDays} days`;
  const toMap = (rows) => Object.fromEntries(rows.map((r) => [r.d, r.c]));
  const ml = toMap(db.prepare(`SELECT date(l.created_at, '+330 minutes') AS d, COUNT(*) AS c FROM leads l WHERE l.created_at >= datetime('now', ?)${F} GROUP BY d`).all(tSince, ...fp));
  const ma = toMap(db.prepare(`SELECT date(a.created_at, '+330 minutes') AS d, COUNT(*) AS c FROM activities a JOIN leads l ON l.id = a.lead_id
    WHERE a.created_at >= datetime('now', ?) AND a.type NOT IN ${NON_WORK}${F} GROUP BY d`).all(tSince, ...fp));
  const mw = toMap(db.prepare(`SELECT date(l.closed_at, '+330 minutes') AS d, COUNT(*) AS c FROM leads l
    WHERE l.status = 'won' AND l.closed_at >= datetime('now', ?)${F} GROUP BY d`).all(tSince, ...fp));
  const trend = [];
  const nowIst = new Date(Date.now() + 330 * 60e3);
  for (let i = trendDays - 1; i >= 0; i--) {
    const d = new Date(nowIst.getTime() - i * 86400e3).toISOString().slice(0, 10);
    trend.push({ date: d, leads: ml[d] || 0, activities: ma[d] || 0, won: mw[d] || 0 });
  }

  const aging = db.prepare(`SELECT
      SUM(julianday('now') - julianday(l.last_activity_at) < 3) AS a,
      SUM(julianday('now') - julianday(l.last_activity_at) >= 3 AND julianday('now') - julianday(l.last_activity_at) < 7) AS b,
      SUM(julianday('now') - julianday(l.last_activity_at) >= 7 AND julianday('now') - julianday(l.last_activity_at) < 15) AS c,
      SUM(julianday('now') - julianday(l.last_activity_at) >= 15) AS d
    FROM leads l WHERE l.status = 'open'${F}`).get(...fp);
  const agingBuckets = [
    { label: '0–2 days', count: aging.a || 0 }, { label: '3–6 days', count: aging.b || 0 },
    { label: '7–14 days', count: aging.c || 0 }, { label: '15+ days', count: aging.d || 0 },
  ];

  const hist = db.prepare(`SELECT a.lead_id, a.to_stage, a.created_at FROM activities a JOIN leads l ON l.id = a.lead_id
    WHERE a.to_stage IS NOT NULL AND l.created_at >= datetime('now', ?)${F} ORDER BY a.lead_id, a.created_at, a.id`).all(since, ...fp);
  const stageDur = {};
  for (let i = 0; i < hist.length - 1; i++) {
    const cur = hist[i];
    const nxt = hist[i + 1];
    if (cur.lead_id !== nxt.lead_id) continue;
    (stageDur[cur.to_stage] ||= []).push((new Date(nxt.created_at + 'Z') - new Date(cur.created_at + 'Z')) / 86400e3);
  }
  const velocity = STAGES.slice(0, -1).map((s) => {
    const arr = stageDur[s.key] || [];
    return { key: s.key, label: s.label, avg_days: arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null, samples: arr.length };
  });

  const activityMix = db.prepare(`SELECT a.type, COUNT(*) AS count FROM activities a JOIN leads l ON l.id = a.lead_id
    WHERE a.created_at >= datetime('now', ?)${F} GROUP BY a.type ORDER BY count DESC`).all(since, ...fp);

  const agents = db.prepare(`
    SELECT u.id, TRIM(u.first_name || ' ' || u.last_name) AS name, u.phone, u.active, u.last_login_at,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.created_at >= datetime('now', ?)${PJ}) AS new_leads,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status = 'open'${PJ}) AS open_leads,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status = 'won' AND l.closed_at >= datetime('now', ?)${PJ}) AS won,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status = 'lost' AND l.closed_at >= datetime('now', ?)${PJ}) AS lost,
      (SELECT COALESCE(SUM(l.deal_value), 0) FROM leads l WHERE l.assigned_to = u.id AND l.status = 'won' AND l.closed_at >= datetime('now', ?)${PJ}) AS won_value,
      (SELECT COUNT(*) FROM activities a WHERE a.user_id = u.id AND a.created_at >= datetime('now', ?) AND a.type NOT IN ${NON_WORK}${PJA}) AS activities,
      (SELECT COUNT(*) FROM activities a WHERE a.user_id = u.id AND a.created_at >= datetime('now', ?) AND a.type = 'site_visit'${PJA}) AS site_visits,
      (SELECT COUNT(*) FROM activities a WHERE a.user_id = u.id AND a.created_at >= datetime('now', ?) AND a.type = 'stage_change'${PJA}) AS stage_moves,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status = 'open' AND l.next_follow_up < datetime('now')${PJ}) AS overdue,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status = 'open' AND l.last_activity_at < datetime('now', ?)${PJ}) AS stale,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status = 'open' AND l.next_follow_up >= datetime('now') AND l.last_activity_at >= datetime('now', ?)${PJ}) AS healthy,
      (SELECT MAX(a.created_at) FROM activities a WHERE a.user_id = u.id) AS last_activity_at
    FROM users u WHERE u.deleted = 0 AND u.role = 'sales' AND (? IS NULL OR u.id = ?) ORDER BY u.first_name`)
    .all(since, ...pp, ...pp, since, ...pp, since, ...pp, since, ...pp, since, ...pp, since, ...pp, since, ...pp, ...pp, sd, ...pp, sd, ...pp, agent, agent)
    .map((a) => ({
      ...a,
      active: !!a.active,
      conversion: a.won + a.lost ? a.won / (a.won + a.lost) : null,
      // Discipline = share of open leads touched recently AND with a future follow-up planned.
      discipline: a.open_leads ? a.healthy / a.open_leads : null,
    }));

  const alertSelect = `SELECT l.id, l.full_name, l.phone, l.stage, l.project, l.next_follow_up, l.last_activity_at, TRIM(u.first_name || ' ' || u.last_name) AS assigned_name
    FROM leads l LEFT JOIN users u ON u.id = l.assigned_to`;
  const overdueList = db.prepare(`${alertSelect} WHERE l.status = 'open' AND l.next_follow_up < datetime('now')${F} ORDER BY l.next_follow_up LIMIT 30`).all(...fp);
  const staleList = db.prepare(`${alertSelect} WHERE l.status = 'open' AND l.last_activity_at < datetime('now', ?)${F} ORDER BY l.last_activity_at LIMIT 30`).all(sd, ...fp);
  const hotList = db.prepare(`${alertSelect} WHERE l.status = 'open' AND l.stage IN ('site_visit','negotiation')${F} ORDER BY l.last_activity_at DESC LIMIT 30`).all(...fp);

  // Per-project performance + inventory.
  const projStats = db.prepare(`
    SELECT l.project AS name,
      SUM(l.created_at >= datetime('now', ?)) AS new_leads,
      SUM(l.status = 'open') AS open_leads,
      SUM(l.status = 'won') AS units_booked,
      COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.deal_value END), 0) AS booked_value,
      SUM(l.status = 'won' AND l.closed_at >= datetime('now', ?)) AS won_in_period,
      COALESCE(SUM(CASE WHEN l.status = 'won' AND l.closed_at >= datetime('now', ?) THEN l.deal_value END), 0) AS won_value_in_period,
      SUM(l.status = 'lost' AND l.closed_at >= datetime('now', ?)) AS lost_in_period,
      SUM(l.status = 'open' AND l.stage IN ('site_visit','negotiation')) AS hot_leads,
      AVG(CASE WHEN l.status = 'won' THEN l.deal_value END) AS avg_deal
    FROM leads l WHERE l.project != '' AND (? IS NULL OR l.assigned_to = ?) GROUP BY l.project`).all(since, since, since, since, agent, agent);
  const visits = Object.fromEntries(db.prepare(`SELECT l.project AS name, COUNT(*) AS c FROM activities a JOIN leads l ON l.id = a.lead_id
    WHERE a.type = 'site_visit' AND a.created_at >= datetime('now', ?) AND (? IS NULL OR l.assigned_to = ?) GROUP BY l.project`).all(since, agent, agent).map((r) => [r.name, r.c]));
  const topSources = {};
  for (const r of db.prepare(`SELECT l.project AS name, l.lead_source AS src, COUNT(*) AS c FROM leads l
    WHERE l.project != '' AND l.created_at >= datetime('now', ?) AND (? IS NULL OR l.assigned_to = ?) GROUP BY l.project, l.lead_source ORDER BY c DESC`).all(since, agent, agent)) {
    topSources[r.name] ??= r.src;
  }
  const statsByName = Object.fromEntries(projStats.map((s) => [s.name, s]));
  const projects = listProjects(false)
    .filter((p) => p.active || statsByName[p.name])
    .map((p) => {
      const s = statsByName[p.name] || {};
      const closed = (s.won_in_period || 0) + (s.lost_in_period || 0);
      return {
        ...p,
        new_leads: s.new_leads || 0, open_leads: s.open_leads || 0, hot_leads: s.hot_leads || 0,
        units_booked: s.units_booked || 0, booked_value: s.booked_value || 0, avg_deal: s.avg_deal || null,
        won_in_period: s.won_in_period || 0, won_value_in_period: s.won_value_in_period || 0,
        win_rate: closed ? (s.won_in_period || 0) / closed : null,
        site_visits: visits[p.name] || 0, top_source: topSources[p.name] || null,
        units_left: p.total_units ? Math.max(p.total_units - (s.units_booked || 0), 0) : null,
      };
    });

  // ---- Earnings: actual (booking amounts) vs estimated (flats at list price = area x rate) ----
  releaseExpiredHolds();
  const earnProjects = listProjects(false).filter((p) => !project || p.name === project).map((p) => {
    const r = p.basic_rate || 0;
    const u = db.prepare(`SELECT COUNT(*) AS units, SUM(status = 'available') AS available, SUM(status = 'hold') AS hold,
        SUM(status = 'booked') AS booked, SUM(status = 'blocked') AS blocked,
        COALESCE(SUM(area_sqft * COALESCE(rate_override, ?)), 0) AS estimated,
        COALESCE(SUM(CASE WHEN status = 'booked' THEN area_sqft * COALESCE(rate_override, ?) END), 0) AS booked_list,
        COALESCE(SUM(CASE WHEN status = 'booked' THEN deal_value END), 0) AS booked_actual,
        COALESCE(SUM(CASE WHEN status IN ('available','hold') THEN area_sqft * COALESCE(rate_override, ?) END), 0) AS remaining,
        COALESCE(SUM(area_sqft), 0) AS area, COALESCE(SUM(CASE WHEN status = 'booked' THEN area_sqft END), 0) AS booked_area,
        COALESCE(SUM(CASE WHEN status IN ('available','hold') THEN area_sqft END), 0) AS remaining_area,
        COALESCE(SUM(CASE WHEN status = 'booked' THEN COALESCE(deal_value, area_sqft * COALESCE(rate_override, ?)) END), 0) AS booked_value
      FROM units WHERE project_id = ?`).get(r, r, r, r, p.id);
    const a = db.prepare(`SELECT COALESCE(SUM(l.deal_value), 0) AS actual,
        COALESCE(SUM(CASE WHEN l.closed_at >= datetime('now', ?) THEN l.deal_value END), 0) AS actual_period
      FROM leads l WHERE l.status = 'won' AND l.project = ? AND (? IS NULL OR l.assigned_to = ?)`).get(since, p.name, agent, agent);
    const byConfig = db.prepare(`SELECT configuration, COUNT(*) AS total, SUM(status = 'available') AS available, MIN(area_sqft) AS min_area, MAX(area_sqft) AS max_area
      FROM units WHERE project_id = ? GROUP BY configuration ORDER BY MIN(area_sqft)`).all(p.id);
    const ms = marginSettings(p.id);
    let margin = null;
    if (ms) {
      const left = (u.available || 0) + (u.hold || 0);
      const est = marginOf(ms, u.estimated, u.area, u.units || 0);
      const earned = marginOf(ms, u.booked_value, u.booked_area, u.booked || 0);
      const earnedAtList = marginOf(ms, u.booked_list, u.booked_area, u.booked || 0);
      margin = {
        ...ms, estimated: est.net, estimated_gross: est.gross, earned: earned.net, earned_gross: earned.gross, booked_value: u.booked_value,
        to_earn: marginOf(ms, u.remaining, u.remaining_area, left).net, lost: Math.max(0, earnedAtList.net - earned.net),
        per_config: r ? byConfig.map((c) => ({ configuration: c.configuration, min: marginOf(ms, c.min_area * r, c.min_area, 1).net, max: marginOf(ms, c.max_area * r, c.max_area, 1).net })) : [],
      };
    }
    return {
      id: p.id, name: p.name, logo_color: p.logo_color, logo_motif: p.logo_motif, basic_rate: p.basic_rate,
      units: u.units || 0, available: u.available || 0, hold: u.hold || 0, booked: u.booked || 0, blocked: u.blocked || 0,
      estimated: u.estimated, booked_list: u.booked_list, booked_actual: u.booked_actual, remaining: u.remaining,
      actual: a.actual, actual_period: a.actual_period,
      achieved: u.estimated ? a.actual / u.estimated : null,
      discount: u.booked_list ? 1 - u.booked_actual / u.booked_list : null,
      by_config: byConfig, margin,
    };
  }).filter((r) => r.units || r.actual);
  const sum = (k) => earnProjects.reduce((t, r) => t + (r[k] || 0), 0);
  const totals = {
    estimated: sum('estimated'), actual: sum('actual'), actual_period: sum('actual_period'), remaining: sum('remaining'),
    booked_list: sum('booked_list'), booked_actual: sum('booked_actual'), units: sum('units'), available: sum('available'), booked: sum('booked'), hold: sum('hold'),
  };
  totals.achieved = totals.estimated ? totals.actual / totals.estimated : null;
  totals.discount = totals.booked_list ? 1 - totals.booked_actual / totals.booked_list : null;
  const monthRows = Object.fromEntries(db.prepare(`SELECT strftime('%Y-%m', l.closed_at, '+330 minutes') AS m, COALESCE(SUM(l.deal_value), 0) AS v, COUNT(*) AS c
    FROM leads l WHERE l.status = 'won' AND l.closed_at >= datetime('now', '-400 days')${F} GROUP BY m`).all(...fp).map((r) => [r.m, r]));
  const monthly = [];
  const base = new Date(Date.now() + 330 * 60e3);
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - i, 1));
    const m = d.toISOString().slice(0, 7);
    monthly.push({ month: m, value: monthRows[m]?.v || 0, count: monthRows[m]?.c || 0 });
  }
  const agentDiscount = db.prepare(`SELECT l.assigned_to AS id, TRIM(us.first_name || ' ' || us.last_name) AS name,
      SUM(u.area_sqft * COALESCE(u.rate_override, p.basic_rate, 0)) AS list, SUM(u.deal_value) AS actual, COUNT(*) AS flats
    FROM units u JOIN leads l ON l.id = u.lead_id JOIN projects p ON p.id = u.project_id JOIN users us ON us.id = l.assigned_to
    WHERE u.status = 'booked' AND (? IS NULL OR p.name = ?) AND (? IS NULL OR l.assigned_to = ?) GROUP BY l.assigned_to ORDER BY name`)
    .all(project, project, agent, agent)
    .map((r) => ({ ...r, discount: r.list ? 1 - r.actual / r.list : null }));
  const earnByName = Object.fromEntries(earnProjects.map((e) => [e.name, e]));
  // Margin is company-level (all flats), so it is not split by sales person.
  let margin = null;
  if (!agent) {
    const withM = earnProjects.filter((e) => e.margin);
    const msum = (k) => withM.reduce((t, e) => t + (e.margin[k] || 0), 0);
    const settings = Object.fromEntries(withM.map((e) => [e.id, e.margin]));
    const mMonth = {};
    for (const b of db.prepare(`SELECT u.project_id, u.area_sqft, COALESCE(u.deal_value, u.area_sqft * COALESCE(u.rate_override, p.basic_rate, 0)) AS v,
        strftime('%Y-%m', u.booked_at, '+330 minutes') AS m FROM units u JOIN projects p ON p.id = u.project_id
        WHERE u.status = 'booked' AND u.booked_at >= datetime('now', '-400 days') AND (? IS NULL OR p.name = ?)`).all(project, project)) {
      if (!settings[b.project_id]) continue;
      mMonth[b.m] ||= { v: 0, c: 0 };
      mMonth[b.m].v += marginOf(settings[b.project_id], b.v, b.area_sqft, 1).net;
      mMonth[b.m].c++;
    }
    margin = {
      estimated: msum('estimated'), earned: msum('earned'), to_earn: msum('to_earn'), lost: msum('lost'), booked_value: msum('booked_value'),
      projects_set: withM.length, projects_missing: earnProjects.filter((e) => !e.margin).map((e) => ({ id: e.id, name: e.name })),
      monthly: monthly.map((x) => ({ month: x.month, value: mMonth[x.month]?.v || 0, count: mMonth[x.month]?.c || 0 })),
    };
    margin.margin_pct = margin.booked_value ? margin.earned / margin.booked_value : null;
  }
  for (const p of projects) {
    const e = earnByName[p.name];
    if (e && e.units) Object.assign(p, { total_units: e.units, units_booked: e.booked, units_left: e.available + e.hold, available: e.available, by_config: e.by_config, estimated: e.estimated, actual: e.actual });
  }

  return {
    days, staleDays: staleDays(), kpis, funnel, breakdowns, trend, aging: agingBuckets, velocity, activityMix, agents, projects,
    earnings: { projects: earnProjects, totals, monthly, agents: agentDiscount, margin },
    speed: { total: speed.total || 0, fast: speed.fast || 0, never: speed.never || 0 },
    alerts: { overdue: overdueList, stale: staleList, hot: hotList },
  };
}));

app.get('/api/activity', adminOnly, wrap((req) => {
  const limit = Math.min(Number(req.query.limit) || 100, 300);
  const params = [];
  let where = '1 = 1';
  if (req.query.agent) { where += ' AND a.user_id = ?'; params.push(Number(req.query.agent)); }
  if (req.query.type) { where += ' AND a.type = ?'; params.push(String(req.query.type)); }
  const rows = db.prepare(`SELECT a.*, l.full_name AS lead_name, TRIM(u.first_name || ' ' || u.last_name) AS user_name
    FROM activities a JOIN leads l ON l.id = a.lead_id LEFT JOIN users u ON u.id = a.user_id
    WHERE ${where} ORDER BY a.created_at DESC, a.id DESC LIMIT ?`).all(...params, limit);
  return rows;
}));

app.get('/api/audit', adminOnly, wrap(() =>
  db.prepare(`SELECT al.id, al.actor_id, al.action AS action, al.details AS details, al.created_at AS created_at,
    TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS actor_name FROM audit_log al
    LEFT JOIN users u ON u.id = al.actor_id ORDER BY al.created_at DESC, al.id DESC LIMIT 200`).all()));

// ======================= Integrations: portals, social ads, payments, call tracking =======================
const PLATFORMS = {
  '99acres': { label: '99acres', source: '99acres', group: 'portal', code: '99A' },
  magicbricks: { label: 'MagicBricks', source: 'MagicBricks', group: 'portal', code: 'MB' },
  housing: { label: 'Housing.com', source: 'Housing.com', group: 'portal', code: 'HSG' },
  nobroker: { label: 'NoBroker', source: 'NoBroker', group: 'portal', code: 'NB' },
  facebook: { label: 'Facebook Lead Ads', source: 'Facebook Ads', group: 'social', code: 'FB' },
  instagram: { label: 'Instagram Lead Ads', source: 'Instagram Ads', group: 'social', code: 'IG' },
  google_ads: { label: 'Google Ads', source: 'Google Ads', group: 'social', code: 'GAD' },
  website: { label: 'Website / own property page', source: 'Company Website', group: 'web', code: 'WEB' },
  other: { label: 'Other source', source: 'Other', group: 'web', code: 'OTH' },
};
const SECRET_KEYS = ['key_secret', 'webhook_secret', 'api_token', 'api_key', 'page_access_token', 'app_secret', 'smtp_pass'];
const wrapAsync = (fn) => (req, res, next) => {
  Promise.resolve().then(() => fn(req, res)).then((out) => { if (out !== undefined && !res.headersSent) res.json(out); }).catch(next);
};
const randId = (n) => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let o = ''; for (const b of crypto.randomBytes(n)) o += a[b % a.length]; return o; };
const safeEqual = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const parseJson = (s, d = {}) => { try { return JSON.parse(s); } catch { return d; } };
const integConfig = (i) => parseJson(i?.config);
const gateway = () => ({ mode: 'test', key_id: '', key_secret: '', webhook_secret: '', token_amount: 25000, upi_id: '', upi_name: 'Krish Real Estate', ...getSetting('payment_gateway', {}) });
const providerFor = (mode) => ({ live: 'razorpay', upi: 'upi' }[mode] || 'test');
const emailSettings = () => ({ smtp_user: '', smtp_pass: '', from_name: 'Krish Real Estate', ...getSetting('email', {}) });
const VPA_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/;
let mailer = null;
let mailerKey = '';
// Sends through Gmail SMTP (free) using a Google "app password". Returns false when email is not configured.
async function sendEmail(to, subject, text, html) {
  const e = emailSettings();
  if (!e.smtp_user || !e.smtp_pass || !to) return false;
  const key = `${e.smtp_user}:${e.smtp_pass}`;
  if (!mailer || mailerKey !== key) {
    mailer = require('nodemailer').createTransport({ service: 'gmail', auth: { user: e.smtp_user, pass: e.smtp_pass.replace(/\s/g, '') } });
    mailerKey = key;
  }
  await mailer.sendMail({ from: { name: e.from_name || 'Krish Real Estate', address: e.smtp_user }, to, subject, text, html });
  return true;
}
const telephony = () => ({ provider: 'manual', sid: '', api_key: '', api_token: '', subdomain: 'api.exotel.com', caller_id: '', webhook_token: '', ...getSetting('telephony', {}) });
function ensureTelephonyToken() {
  const t = telephony();
  if (!t.webhook_token) { t.webhook_token = crypto.randomBytes(16).toString('hex'); setSetting('telephony', t); }
  return t;
}
const mask = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, SECRET_KEYS.includes(k) && v ? `••••${String(v).slice(-4)}` : v]));
const unmask = (incoming, old) => Object.fromEntries(Object.entries(incoming).map(([k, v]) => [k, typeof v === 'string' && v.startsWith('••••') ? old[k] : v]));
const baseUrl = (req) => (getSetting('public_base_url', '') || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
const fmtSecs = (s) => `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
const inrFmt = (n) => `₹${Number(n).toLocaleString('en-IN')}`;

function logEvent(integId, kind, status, leadId, message, payload) {
  db.prepare('INSERT INTO integration_events (integration_id, kind, status, lead_id, message, payload) VALUES (?, ?, ?, ?, ?, ?)')
    .run(integId ?? null, kind, status, leadId ?? null, String(message || '').slice(0, 500), payload ? JSON.stringify(payload).slice(0, 3000) : '');
  if (integId) db.prepare("UPDATE integrations SET last_event_at = datetime('now') WHERE id = ?").run(integId);
}

// Every incoming enquiry is assigned to the admin, who then reassigns it to a sales person.
const firstAdmin = () => db.prepare("SELECT * FROM users WHERE role = 'admin' AND active = 1 AND deleted = 0 ORDER BY id LIMIT 1").get();

// Accepts the field names used by portals, Facebook/Zapier exports, website forms and telephony providers.
function normaliseLeadPayload(raw) {
  let src = raw || {};
  const flat = {};
  const walk = (o, depth = 0) => {
    if (!o || typeof o !== 'object' || depth > 4) return;
    if (Array.isArray(o.field_data)) for (const f of o.field_data) flat[String(f.name).toLowerCase().replace(/[^a-z0-9]/g, '')] = Array.isArray(f.values) ? f.values[0] : f.value;
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === 'object') walk(v, depth + 1);
      else { const key = k.toLowerCase().replace(/[^a-z0-9]/g, ''); if (!(key in flat)) flat[key] = v; }
    }
  };
  walk(src);
  const pick = (...keys) => { for (const k of keys) if (flat[k] != null && String(flat[k]).trim() !== '') return String(flat[k]).trim(); return ''; };
  const name = pick('name', 'fullname', 'sendername', 'customername', 'contactname', 'leadname', 'buyername')
    || [pick('firstname'), pick('lastname')].filter(Boolean).join(' ');
  return {
    name,
    phone: pick('phone', 'mobile', 'mobileno', 'mobilenumber', 'phonenumber', 'sendermobile', 'contactnumber', 'contactno', 'contact', 'cellphone', 'from', 'callfrom', 'caller', 'callernumber'),
    email: pick('email', 'emailid', 'emailaddress', 'senderemail'),
    project: pick('project', 'projectname', 'property', 'propertyname', 'listing', 'listingname', 'subject'),
    configuration: pick('configuration', 'bhk', 'unittype', 'propertytype', 'flattype'),
    budget: pick('budget', 'price', 'maxbudget'),
    message: pick('message', 'query', 'querymessage', 'comments', 'remarks', 'requirement', 'enquiry', 'description'),
    campaign: pick('campaign', 'campaignname', 'adname', 'utmcampaign', 'formname', 'adsetname'),
    city: pick('city', 'location', 'locality'),
    external_ref: pick('leadid', 'enquiryid', 'queryid', 'leadgenid', 'id'),
  };
}
const matchProject = (name) => {
  if (!name) return '';
  const all = db.prepare('SELECT name FROM projects WHERE active = 1').all().map((r) => r.name);
  const n = name.toLowerCase();
  return all.find((p) => p.toLowerCase() === n) || all.find((p) => n.includes(p.toLowerCase().split(' - ')[0]) || p.toLowerCase().includes(n)) || '';
};
const matchConfig = (c) => OPTIONS.configurations.find((x) => c && c.replace(/\s/g, '').toLowerCase().startsWith(x.replace(/\s/g, '').toLowerCase())) || '';
// Converts budgets like 8500000, "₹75 L – 1 Cr", "Under ₹30 L" or "1.2 crore" to rupees (upper end of a range); null if unclear.
const BUDGET_UNITS = { cr: 1e7, crore: 1e7, crores: 1e7, l: 1e5, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5, k: 1e3 };
function parseBudget(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
  const toks = [...String(v).replace(/,/g, '').matchAll(/(\d+(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|lac|l|k)?\b/gi)].map((m) => ({ n: Number(m[1]), u: m[2] && BUDGET_UNITS[m[2].toLowerCase()] }));
  if (!toks.length) return null;
  for (let i = toks.length - 2; i >= 0; i--) if (!toks[i].u) toks[i].u = toks[i + 1].u; // "₹30 – 60 L" → both lakh
  const vals = toks.map((t) => t.n * (t.u || 1)).filter((x) => x > 0);
  return vals.length ? Math.round(Math.max(...vals)) : null;
}

// Creates (or matches) a lead coming from an external channel. Returns { lead, status }.
function ingestLead(integ, d, { kind = 'lead', payload, label } = {}) {
  const phone = normalizeLeadPhone(d.phone);
  const srcLabel = label || integ?.name || 'Online';
  if (!phone) { logEvent(integ?.id, kind, 'error', null, 'Missing or invalid phone number', payload); throw bad('A valid phone number is required'); }
  const existing = db.prepare("SELECT * FROM leads WHERE phone = ? AND status = 'open' ORDER BY id DESC LIMIT 1").get(phone);
  if (existing) {
    logActivity(existing.id, null, 'enquiry', `Enquired again via ${srcLabel}${d.campaign ? ` · ${d.campaign}` : ''}${d.message ? ` — "${str(d.message, 300)}"` : ''}`);
    logEvent(integ?.id, kind, 'duplicate', existing.id, `Existing open lead #${existing.id} (${existing.full_name})`, payload);
    return { lead: existing, status: 'duplicate' };
  }
  const assignee = firstAdmin();
  const platform = PLATFORMS[integ?.platform] || PLATFORMS.website;
  const budget = parseBudget(d.budget);
  const id = transaction(() => {
    const info = db.prepare(`INSERT INTO leads (full_name, phone, email, lead_source, project, configuration, budget, notes, city, assigned_to, created_by,
        integration_id, campaign, external_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`)
      .run(str(d.name, 120) || `New enquiry ${phone}`, phone, str(d.email, 120), platform.source, matchProject(d.project) || integ?.project || '',
        matchConfig(d.configuration), budget, str(d.message, 2000), str(d.city, 60), assignee?.id ?? null, integ?.id ?? null, str(d.campaign, 120), str(d.external_ref, 80));
    const leadId = Number(info.lastInsertRowid);
    logActivity(leadId, null, 'created', `Lead received from ${srcLabel}${integ ? ` (${integ.public_id})` : ''}${d.campaign ? ` · campaign "${str(d.campaign, 80)}"` : ''}. Auto-assigned to ${assignee ? fullName(assignee) : 'nobody'} (admin).${d.message ? `\nCustomer: "${str(d.message, 300)}"` : ''}`, null, 'registered');
    return leadId;
  });
  logEvent(integ?.id, kind, 'created', id, `New lead #${id} → ${assignee ? fullName(assignee) : 'unassigned'}`, payload);
  return { lead: db.prepare('SELECT * FROM leads WHERE id = ?').get(id), status: 'created' };
}

function getIntegrationByKey(key) {
  const integ = db.prepare('SELECT * FROM integrations WHERE public_id = ?').get(String(key || ''));
  if (!integ || !integ.active) throw new HttpError(404, 'Unknown or paused integration');
  return integ;
}
function checkHookToken(req, integ) {
  const t = req.get('x-krish-token') || req.query.token || req.body?.token;
  if (t && safeEqual(t, integ.token)) return true;
  const cfg = integConfig(integ);
  const sig = req.get('x-hub-signature-256');
  if (cfg.app_secret && sig && req.rawBody) {
    const expected = 'sha256=' + crypto.createHmac('sha256', cfg.app_secret).update(req.rawBody).digest('hex');
    if (safeEqual(sig, expected)) return true;
  }
  logEvent(integ.id, 'lead', 'error', null, 'Rejected: wrong or missing token', null);
  throw new HttpError(401, 'Invalid token');
}

// ---- Incoming leads (portals, Facebook / Instagram, Google Ads, website forms) ----
app.get('/hooks/lead/:key', (req, res, next) => {
  try {
    const integ = getIntegrationByKey(req.params.key);
    // Facebook / Instagram webhook verification handshake
    if (req.query['hub.mode'] === 'subscribe') {
      if (safeEqual(req.query['hub.verify_token'] || '', integ.token)) { logEvent(integ.id, 'verify', 'created', null, 'Webhook verified by Meta'); return res.type('text').send(String(req.query['hub.challenge'] || '')); }
      return res.status(403).send('Verification token mismatch');
    }
    res.json({ ok: true, integration: integ.public_id, name: integ.name, hint: 'POST leads to this URL with ?token=…' });
  } catch (e) { next(e); }
});

app.post('/hooks/lead/:key', wrapAsync(async (req) => {
  const integ = getIntegrationByKey(req.params.key);
  checkHookToken(req, integ);
  const body = { ...req.query, ...(req.body || {}) };
  delete body.token;
  const results = [];
  // Meta Lead Ads webhook: entry[].changes[].value.leadgen_id → fetch the lead from the Graph API
  if (body.object === 'page' && Array.isArray(body.entry)) {
    const cfg = integConfig(integ);
    for (const entry of body.entry) {
      for (const ch of entry.changes || []) {
        if (ch.field !== 'leadgen') continue;
        const v = ch.value || {};
        let data = v;
        if (!v.field_data) {
          if (!cfg.page_access_token) { logEvent(integ.id, 'lead', 'error', null, `Lead ${v.leadgen_id}: add a Page access token to fetch lead details`, v); continue; }
          const r = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(v.leadgen_id)}?fields=field_data,campaign_name,ad_name,form_id,platform,created_time&access_token=${encodeURIComponent(cfg.page_access_token)}`);
          data = await r.json();
          if (!r.ok) { logEvent(integ.id, 'lead', 'error', null, `Graph API: ${data.error?.message || r.status}`, v); continue; }
        }
        const d = normaliseLeadPayload(data);
        d.external_ref ||= v.leadgen_id || '';
        try { const r = ingestLead(integ, d, { payload: data }); results.push({ lead_id: r.lead.id, status: r.status }); } catch (e) { results.push({ error: e.message }); }
      }
    }
    return { ok: true, results };
  }
  const items = Array.isArray(body.leads) ? body.leads : Array.isArray(req.body) ? req.body : [body];
  for (const item of items.slice(0, 50)) {
    try { const r = ingestLead(integ, normaliseLeadPayload(item), { payload: item }); results.push({ lead_id: r.lead.id, status: r.status }); } catch (e) { results.push({ error: e.message }); }
  }
  return { ok: true, results };
}));

// ---- Own property page + enquiry form (tracking link for each platform) ----
const pageRate = new Map();
function publicRateLimit(req) {
  const now = Date.now();
  const r = (pageRate.get(req.ip) || []).filter((t) => now - t < 3600e3);
  if (r.length >= 15) throw new HttpError(429, 'Too many enquiries from this network. Please call us instead.');
  r.push(now); pageRate.set(req.ip, r);
}
const h = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function publicPage(res, title, body, { csp } = {}) {
  if (csp) res.setHeader('Content-Security-Policy', csp);
  res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${h(title)} · Krish Real Estate</title><link rel="icon" href="/icon.svg"><link rel="stylesheet" href="/portal.css"></head>
<body><header class="ph"><img src="/icon.svg" alt=""><div><b>Krish Real Estate</b><span>Bangalore</span></div></header><main class="pm">${body}</main>
<footer class="pf">© Krish Real Estate · Your details are used only to contact you about our projects.</footer></body></html>`);
}
function propertyCards() {
  return db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM units u WHERE u.project_id = p.id AND u.status = 'available') AS free FROM projects p WHERE p.active = 1 ORDER BY p.name`).all();
}

app.get('/p/:key', (req, res, next) => {
  try {
    const integ = getIntegrationByKey(req.params.key);
    const g = gateway();
    const projects = propertyCards();
    const sel = Number(req.query.project) || 0;
    publicPage(res, 'Find your home', `
      <section class="hero"><h1>Find your new home in Bangalore</h1><p>Tell us what you are looking for — our property expert will call you within 15 minutes.</p></section>
      <section class="cards">${projects.map((p) => `<article class="pc${p.id === sel ? ' sel' : ''}"><h3>${h(p.name)}</h3><p>📍 ${h(p.location)} · ${h(p.status)}</p>
        <p>${h(p.configurations)}</p><p><b>${p.price_from ? `${inrFmt(p.price_from)}${p.price_to ? ` – ${inrFmt(p.price_to)}` : '+'}` : ''}</b></p>${p.free ? `<p class="ok">${p.free} flats available</p>` : ''}</article>`).join('')}</section>
      <form class="pform" method="post" action="/p/${h(integ.public_id)}">
        <h2>I'm interested</h2>
        <label>Full name<input name="name" required maxlength="120" autocomplete="name"></label>
        <label>Mobile number<input name="phone" required inputmode="tel" maxlength="16" autocomplete="tel" placeholder="10-digit mobile or +country code"></label>
        <label>Email (optional)<input name="email" type="email" maxlength="120" autocomplete="email"></label>
        <label>Project<select name="project"><option value="">Any project</option>${projects.map((p) => `<option${p.id === sel ? ' selected' : ''}>${h(p.name)}</option>`).join('')}</select></label>
        <label>Looking for<select name="configuration"><option value="">Any</option>${OPTIONS.configurations.map((c) => `<option>${h(c)}</option>`).join('')}</select></label>
        <label>Message (optional)<textarea name="message" maxlength="1000"></textarea></label>
        <input type="hidden" name="campaign" value="${h(req.query.utm_campaign || req.query.campaign || '')}">
        <label class="chk"><input type="checkbox" name="pay" value="1"><span>Reserve priority with a refundable booking token of <b>${inrFmt(g.token_amount)}</b></span></label>
        <button type="submit">Request a call back</button>
        <p class="fine">By submitting you agree to be contacted by Krish Real Estate by phone, WhatsApp or email.</p>
      </form>`);
  } catch (e) { next(e); }
});

app.post('/p/:key', (req, res, next) => {
  try {
    const integ = getIntegrationByKey(req.params.key);
    publicRateLimit(req);
    const d = normaliseLeadPayload({ name: req.body.name, phone: req.body.phone, email: req.body.email, project: req.body.project, configuration: req.body.configuration, message: req.body.message, campaign: req.body.campaign });
    if (!str(d.name)) throw bad('Please enter your name');
    let r;
    try { r = ingestLead(integ, d, { kind: 'lead', payload: { ...d, via: 'property page' }, label: `${integ.name} (property page)` }); } catch (e) {
      return publicPage(res.status(400), 'Check your details', `<section class="msg err"><h1>Please check your mobile number</h1><p>${h(e.message)}</p><a class="btn" href="javascript:history.back()">Go back</a></section>`);
    }
    if (req.body.pay === '1') {
      const g = gateway();
      const token = crypto.randomBytes(18).toString('base64url');
      db.prepare('INSERT INTO payments (lead_id, integration_id, purpose, amount, token, provider, payer_name, payer_phone, payer_email) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(r.lead.id, integ.id, 'Booking token', g.token_amount, token, providerFor(g.mode), str(d.name, 120), r.lead.phone, str(d.email, 120));
      logActivity(r.lead.id, null, 'payment', `Customer started an online booking-token payment of ${inrFmt(g.token_amount)} from ${integ.name}`);
      return res.redirect(303, `/pay/${token}`);
    }
    publicPage(res, 'Thank you', `<section class="msg"><h1>Thank you, ${h(str(d.name, 60))}! 🎉</h1><p>Our property expert will call you on <b>${h(r.lead.phone)}</b> shortly.</p></section>`);
  } catch (e) { next(e); }
});

// ---- Payments ----
const payJoin = `SELECT pm.*, l.full_name AS lead_name, l.phone AS lead_phone, l.assigned_to, l.project AS lead_project, ig.name AS integration_name, ig.public_id AS integration_key,
    u.tower, u.unit_no, TRIM(rq.first_name || ' ' || rq.last_name) AS requested_by_name
  FROM payments pm LEFT JOIN leads l ON l.id = pm.lead_id LEFT JOIN integrations ig ON ig.id = COALESCE(pm.integration_id, l.integration_id)
  LEFT JOIN units u ON u.id = pm.unit_id LEFT JOIN users rq ON rq.id = pm.requested_by`;
function getPaymentByToken(token) {
  const p = db.prepare(`${payJoin} WHERE pm.token = ?`).get(String(token || ''));
  if (!p) throw new HttpError(404, 'Payment link not found');
  return p;
}
function markPaid(pay, { provider, provider_payment_id, method = '', payer = {} }) {
  if (pay.status === 'paid') return;
  transaction(() => {
    db.prepare(`UPDATE payments SET status = 'paid', provider = ?, provider_payment_id = ?, method = ?, paid_at = datetime('now'),
      payer_name = COALESCE(NULLIF(?, ''), payer_name), payer_phone = COALESCE(NULLIF(?, ''), payer_phone), payer_email = COALESCE(NULLIF(?, ''), payer_email) WHERE id = ?`)
      .run(provider, provider_payment_id, method, str(payer.name, 120), str(payer.phone, 20), str(payer.email, 120), pay.id);
    if (pay.lead_id) {
      logActivity(pay.lead_id, null, 'payment', `💳 Payment received: ${inrFmt(pay.amount)} (${pay.purpose}) via ${provider}${method ? ` / ${method}` : ''} · ref ${provider_payment_id}`);
      if (pay.unit_id) {
        db.prepare(`UPDATE units SET status = 'hold', lead_id = ?, hold_until = datetime('now', '+7 days') WHERE id = ? AND (status = 'available' OR (status = 'hold' AND lead_id = ?))`).run(pay.lead_id, pay.unit_id, pay.lead_id);
      }
    }
  });
  logEvent(pay.integration_id, 'payment', 'created', pay.lead_id, `Payment ${provider_payment_id} ${inrFmt(pay.amount)} received`, { provider, method });
}
async function razorpay(path, body) {
  const g = gateway();
  if (!g.key_id || !g.key_secret) throw new HttpError(503, 'Payment gateway keys are not configured');
  const r = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${g.key_id}:${g.key_secret}`).toString('base64') }, body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, d.error?.description || 'Payment gateway error');
  return d;
}
const PAY_CSP = "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' https://checkout.razorpay.com; frame-src https://*.razorpay.com; connect-src 'self' https://*.razorpay.com; frame-ancestors 'none'";

app.get('/pay/:token', wrapAsync(async (req, res) => {
  const pay = getPaymentByToken(req.params.token);
  const g = gateway();
  const flat = pay.unit_no ? ` · Flat ${h(pay.tower)}-${h(pay.unit_no)}` : '';
  if (pay.status === 'paid') {
    return publicPage(res, 'Payment received', `<section class="msg"><h1>Payment received ✅</h1><p>${inrFmt(pay.amount)} for ${h(pay.purpose)}${flat}.</p><p>Reference: <b>${h(pay.provider_payment_id)}</b></p><p>Thank you, ${h(pay.lead_name || pay.payer_name)}. Our team will contact you shortly.</p></section>`);
  }
  if (pay.status !== 'created') return publicPage(res, 'Link inactive', '<section class="msg err"><h1>This payment link is no longer active</h1></section>');
  const summary = `<section class="paybox"><h1>Pay ${inrFmt(pay.amount)}</h1><p>${h(pay.purpose)} · ${h(pay.lead_project || 'Krish Real Estate')}${flat}</p><p>For <b>${h(pay.lead_name || pay.payer_name)}</b> · ${h(pay.lead_phone || pay.payer_phone)}</p>`;
  if (g.mode === 'live') {
    let orderId = pay.provider_order_id;
    if (!orderId) {
      const order = await razorpay('/orders', { amount: pay.amount * 100, currency: 'INR', receipt: `krish_${pay.id}`, notes: { krish_token: pay.token, lead_id: String(pay.lead_id || ''), source: pay.integration_key || '' } });
      orderId = order.id;
      db.prepare("UPDATE payments SET provider_order_id = ?, provider = 'razorpay' WHERE id = ?").run(orderId, pay.id);
    }
    return publicPage(res, 'Secure payment', `${summary}<button id="rzp" class="btn" data-key="${h(g.key_id)}" data-order="${h(orderId)}" data-amount="${pay.amount * 100}"
      data-name="${h(pay.lead_name || pay.payer_name)}" data-phone="${h(pay.lead_phone || pay.payer_phone)}" data-email="${h(pay.payer_email)}" data-token="${h(pay.token)}">Pay securely (UPI / Card / Net banking)</button>
      <p class="fine">Payments are processed by Razorpay.</p></section><script src="https://checkout.razorpay.com/v1/checkout.js"></script><script src="/pay.js"></script>`, { csp: PAY_CSP });
  }
  if (g.mode === 'upi') return upiPayPage(req, res, pay, g, summary);
  publicPage(res, 'Payment (test mode)', `${summary}<form method="post" action="/pay/${h(pay.token)}/test"><button class="btn" type="submit">Pay ${inrFmt(pay.amount)} (test mode)</button></form>
    <p class="fine">⚠️ Test mode — no real money is charged. The admin can switch to live Razorpay payments in Integrations.</p></section>`);
}));

app.post('/pay/:token/test', (req, res, next) => {
  try {
    const pay = getPaymentByToken(req.params.token);
    if (gateway().mode !== 'test') throw new HttpError(403, 'Test payments are disabled');
    if (pay.status === 'created') markPaid(pay, { provider: 'test', provider_payment_id: `test_${randId(10)}`, method: 'upi (test)' });
    res.redirect(303, `/pay/${pay.token}`);
  } catch (e) { next(e); }
});

// ---- Direct UPI (no gateway fees): opens GPay / PhonePe / Paytm with the amount filled in; the admin confirms the UTR. ----
const UPI_APPS = [
  { name: 'Google Pay', cls: 'gpay', pkg: 'com.google.android.apps.nbu.paisa.user', ios: 'gpay://upi/pay' },
  { name: 'PhonePe', cls: 'phonepe', pkg: 'com.phonepe.app', ios: 'phonepe://pay' },
  { name: 'Paytm', cls: 'paytm', pkg: 'net.one97.paytm', ios: 'paytmmp://pay' },
];
function upiQuery(pay, g) {
  const note = `${pay.purpose} KRE${pay.id}`.replace(/[^\w .-]/g, '').slice(0, 50);
  return [['pa', g.upi_id], ['pn', g.upi_name || 'Krish Real Estate'], ['am', pay.amount.toFixed(2)], ['cu', 'INR'], ['tn', note]]
    .map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%40/g, '@')}`).join('&');
}
async function upiPayPage(req, res, pay, g, summary) {
  if (!g.upi_id) return publicPage(res.status(503), 'Payment unavailable', '<section class="msg err"><h1>Online payment is not set up yet</h1><p>Please contact your Krish Real Estate advisor.</p></section>');
  const q = upiQuery(pay, g);
  const upiLink = `upi://pay?${q}`;
  const ua = req.get('user-agent') || '';
  const android = /android/i.test(ua);
  const ios = /iphone|ipad|ipod/i.test(ua);
  const appLink = (a) => (android ? `intent://pay?${q}#Intent;scheme=upi;package=${a.pkg};end` : `${a.ios}?${q}`);
  const qr = await require('qrcode').toString(upiLink, { type: 'svg', margin: 1, width: 240, errorCorrectionLevel: 'M' });
  const qrImg = `<img class="upi-qr" alt="UPI QR code" src="data:image/svg+xml;base64,${Buffer.from(qr).toString('base64')}">`;
  const reported = pay.utr ? `<p class="ok">✅ We received your UPI reference <b>${h(pay.utr)}</b>. Our team will confirm your payment shortly.</p>` : '';
  publicPage(res, 'Pay with UPI', `${summary}${reported}
    ${android || ios ? `<div class="upi-apps">${UPI_APPS.map((a) => `<a class="btn upi-btn ${a.cls}" href="${h(appLink(a))}">Pay with ${a.name}</a>`).join('')}
      <a class="btn upi-btn other" href="${h(upiLink)}">Pay with any UPI app</a></div>
      <p class="fine">Tap your app — the amount and our UPI ID are filled in automatically. Or scan / screenshot the QR code below.</p>`
    : '<p>Scan this QR code with Google Pay, PhonePe, Paytm or any UPI app on your phone.</p>'}
    <div class="upi-qr-box">${qrImg}<p class="fine">UPI ID: <b>${h(g.upi_id)}</b> · ${h(g.upi_name)}</p></div>
    <form class="pform" method="post" action="/pay/${h(pay.token)}/utr">
      <h2>${pay.utr ? 'Update your payment reference' : 'Paid? Tell us your reference'}</h2>
      <label>UPI transaction ID / UTR (12 digits, shown in your UPI app after paying)<input name="utr" required inputmode="numeric" maxlength="30" autocomplete="off" value="${h(pay.utr)}" placeholder="e.g. 412345678901"></label>
      <button type="submit">Submit payment reference</button>
    </form></section>`);
}
app.post('/pay/:token/utr', (req, res, next) => {
  try {
    const pay = getPaymentByToken(req.params.token);
    publicRateLimit(req);
    const utr = String(req.body.utr || '').replace(/[\s-]/g, '').toUpperCase();
    if (pay.status !== 'created') return res.redirect(303, `/pay/${pay.token}`);
    if (!/^[A-Z0-9]{10,22}$/.test(utr)) {
      return publicPage(res.status(400), 'Check your reference', `<section class="msg err"><h1>Please check the UTR</h1><p>It is the 12-digit UPI transaction ID shown in your UPI app after a successful payment.</p><a class="btn" href="/pay/${h(pay.token)}">Go back</a></section>`);
    }
    if (utr !== pay.utr) {
      db.prepare("UPDATE payments SET utr = ?, utr_at = datetime('now') WHERE id = ?").run(utr, pay.id);
      if (pay.lead_id) logActivity(pay.lead_id, null, 'payment', `🧾 Customer reports UPI payment of ${inrFmt(pay.amount)} (${pay.purpose}) · UTR ${utr} — check your bank/UPI app and confirm in Payments`);
      logEvent(pay.integration_id, 'payment', 'pending', pay.lead_id, `UTR ${utr} reported for ${inrFmt(pay.amount)} — awaiting confirmation`, { utr });
    }
    publicPage(res, 'Thank you', `<section class="msg"><h1>Thank you! 🙏</h1><p>We received your UPI reference <b>${h(utr)}</b> for ${inrFmt(pay.amount)}.</p><p>Our team will verify it and confirm your payment shortly.</p></section>`);
  } catch (e) { next(e); }
});

// Razorpay Checkout success callback (signature = HMAC(order_id|payment_id, key_secret))
app.post('/pay/:token/verify', (req, res, next) => {
  try {
    const pay = getPaymentByToken(req.params.token);
    const g = gateway();
    const { razorpay_payment_id: pid, razorpay_order_id: oid, razorpay_signature: sig } = req.body || {};
    const expected = crypto.createHmac('sha256', g.key_secret || '').update(`${oid}|${pid}`).digest('hex');
    if (!pid || oid !== pay.provider_order_id || !sig || !safeEqual(sig, expected)) throw new HttpError(400, 'Payment could not be verified');
    markPaid(pay, { provider: 'razorpay', provider_payment_id: pid });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Razorpay server-to-server webhook (payment.captured / payment.failed / refund.processed)
app.post('/hooks/razorpay', (req, res, next) => {
  try {
    const g = gateway();
    const sig = req.get('x-razorpay-signature') || '';
    const expected = crypto.createHmac('sha256', g.webhook_secret || '').update(req.rawBody || '').digest('hex');
    if (!g.webhook_secret || !safeEqual(sig, expected)) throw new HttpError(401, 'Invalid signature');
    const ev = req.body || {};
    const p = ev.payload?.payment?.entity;
    if (!p) return res.json({ ok: true, ignored: ev.event });
    const notes = p.notes || {};
    let pay = (notes.krish_token && db.prepare('SELECT * FROM payments WHERE token = ?').get(notes.krish_token))
      || (p.order_id && db.prepare('SELECT * FROM payments WHERE provider_order_id = ?').get(p.order_id))
      || db.prepare('SELECT * FROM payments WHERE provider_payment_id = ?').get(p.id);
    if (ev.event === 'payment.captured') {
      if (!pay) {
        // Payment made outside our links (e.g. Razorpay payment page on a portal listing): create / match the lead and attribute the source.
        const integ = notes.source ? db.prepare('SELECT * FROM integrations WHERE public_id = ?').get(notes.source) : null;
        const r = ingestLead(integ, { name: notes.name || p.email || '', phone: p.contact, email: p.email, project: notes.project, campaign: notes.campaign }, { kind: 'payment', payload: { id: p.id, notes }, label: integ ? integ.name : 'Razorpay payment' });
        const token = crypto.randomBytes(18).toString('base64url');
        const info = db.prepare("INSERT INTO payments (lead_id, integration_id, purpose, amount, token, provider, provider_order_id, payer_phone, payer_email) VALUES (?, ?, ?, ?, ?, 'razorpay', ?, ?, ?)")
          .run(r.lead.id, integ?.id ?? null, notes.purpose || 'Online payment', Math.round(p.amount / 100), token, p.order_id || null, str(p.contact, 20), str(p.email, 120));
        pay = db.prepare('SELECT * FROM payments WHERE id = ?').get(info.lastInsertRowid);
      }
      markPaid(pay, { provider: 'razorpay', provider_payment_id: p.id, method: p.method, payer: { phone: p.contact, email: p.email } });
    } else if (ev.event === 'payment.failed' && pay && pay.status === 'created') {
      db.prepare("UPDATE payments SET note = ? WHERE id = ?").run(`Attempt failed: ${p.error_description || 'unknown'}`, pay.id);
      if (pay.lead_id) logActivity(pay.lead_id, null, 'payment', `⚠️ Payment attempt of ${inrFmt(pay.amount)} failed: ${p.error_description || 'unknown reason'}`);
    } else if (ev.event === 'refund.processed' && pay) {
      db.prepare("UPDATE payments SET status = 'refunded' WHERE id = ?").run(pay.id);
      if (pay.lead_id) logActivity(pay.lead_id, null, 'payment', `↩️ Payment of ${inrFmt(pay.amount)} refunded`);
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---- Call tracking (Exotel / Knowlarity / MyOperator style status callbacks) ----
function upsertCall(c) {
  const existing = c.provider_call_id ? db.prepare('SELECT * FROM calls WHERE provider_call_id = ?').get(c.provider_call_id) : null;
  if (existing) {
    db.prepare(`UPDATE calls SET status = ?, duration_sec = MAX(duration_sec, ?), recording_url = COALESCE(NULLIF(?, ''), recording_url),
      agent_number = COALESCE(NULLIF(?, ''), agent_number), user_id = COALESCE(user_id, ?) WHERE id = ?`)
      .run(c.status, c.duration_sec, c.recording_url || '', c.agent_number || '', c.user_id ?? null, existing.id);
    return { ...existing, ...c, id: existing.id, user_id: existing.user_id ?? c.user_id, lead_id: existing.lead_id ?? c.lead_id, wasNew: false, prevStatus: existing.status };
  }
  const info = db.prepare(`INSERT INTO calls (lead_id, user_id, integration_id, direction, customer_number, agent_number, tracking_number, status, duration_sec, recording_url, provider, provider_call_id, notes, started_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`)
    .run(c.lead_id ?? null, c.user_id ?? null, c.integration_id ?? null, c.direction, c.customer_number || '', c.agent_number || '', c.tracking_number || '', c.status,
      c.duration_sec || 0, c.recording_url || '', c.provider || 'manual', c.provider_call_id || null, c.notes || '', c.started_at || null);
  return { ...c, id: Number(info.lastInsertRowid), wasNew: true, prevStatus: null };
}
// Records the tracked call on the customer's journey so it counts as proof of work.
function logCallActivity(call) {
  if (!call.lead_id || ['initiated'].includes(call.status)) return;
  const who = call.user_id ? db.prepare('SELECT * FROM users WHERE id = ?').get(call.user_id) : null;
  const dir = call.direction === 'inbound' ? 'Inbound' : 'Outbound';
  if (call.status === 'answered') {
    logActivity(call.lead_id, call.user_id ?? null, 'call', `${dir} tracked call · ${fmtSecs(call.duration_sec || 0)}${who ? ` · ${fullName(who)}` : ''}${call.notes ? `\n${call.notes}` : ''}`);
    db.prepare("UPDATE leads SET first_call_at = COALESCE(first_call_at, datetime('now')) WHERE id = ?").run(call.lead_id);
  } else if (call.direction === 'inbound') {
    logActivity(call.lead_id, null, 'missed_call', `📵 Missed inbound call from ${call.customer_number}${call.tracking_number ? ` on ${call.tracking_number}` : ''} — call back!`);
  } else {
    logActivity(call.lead_id, call.user_id ?? null, 'call', `Outbound call attempt · ${call.status.replace('_', ' ')}${call.notes ? `\n${call.notes}` : ''}`);
    db.prepare("UPDATE leads SET first_call_at = COALESCE(first_call_at, datetime('now')) WHERE id = ?").run(call.lead_id);
  }
}
const CALL_STATUS_MAP = { completed: 'answered', answered: 'answered', 'in-progress': 'answered', connected: 'answered', missed: 'missed', 'no-answer': 'no_answer', noanswer: 'no_answer', no_answer: 'no_answer', busy: 'busy', failed: 'failed', canceled: 'missed', cancelled: 'missed' };

app.all('/hooks/call', (req, res, next) => {
  try {
    const t = telephony();
    const tok = req.get('x-krish-token') || req.query.token || req.body?.token;
    if (!t.webhook_token || !tok || !safeEqual(tok, t.webhook_token)) throw new HttpError(401, 'Invalid token');
    const b = { ...req.query, ...(req.body || {}) };
    const f = {};
    for (const [k, v] of Object.entries(b)) f[k.toLowerCase().replace(/[^a-z0-9]/g, '')] = v;
    const pick = (...ks) => { for (const k of ks) if (f[k] != null && String(f[k]) !== '') return String(f[k]); return ''; };
    const dirRaw = pick('direction', 'calltype', 'type').toLowerCase();
    const direction = /out/.test(dirRaw) ? 'outbound' : 'inbound';
    const from = pick('from', 'callfrom', 'caller', 'callernumber', 'customernumber');
    const to = pick('to', 'callto', 'did', 'virtualnumber', 'callednumber', 'dialednumber');
    const agentNum = pick('dialwhomnumber', 'agentnumber', 'answeredby', 'agent');
    const customer = direction === 'inbound' ? from : (pick('customernumber') || to);
    const tracking = direction === 'inbound' ? to : pick('callerid', 'virtualnumber');
    const statusRaw = pick('dialcallstatus', 'callstatus', 'status').toLowerCase();
    const duration = Number(pick('dialcallduration', 'conversationduration', 'billsec', 'duration', 'callduration')) || 0;
    let status = CALL_STATUS_MAP[statusRaw] || (duration > 0 ? 'answered' : direction === 'inbound' ? 'missed' : 'no_answer');
    if (status === 'answered' && duration === 0 && direction === 'inbound') status = 'missed';
    const custPhone = normalizeLeadPhone(customer);
    const agentPhone = normalizeIndianMobile(agentNum || (direction === 'outbound' ? from : ''));
    const agent = agentPhone ? db.prepare('SELECT * FROM users WHERE phone = ? AND deleted = 0').get(agentPhone) : null;
    const trackDigits = String(tracking).replace(/\D/g, '').slice(-10);
    const integ = trackDigits ? db.prepare("SELECT * FROM integrations WHERE substr(replace(replace(replace(tracking_number, ' ', ''), '-', ''), '+', ''), -10) = ?").get(trackDigits) : null;
    let lead = custPhone ? (db.prepare("SELECT * FROM leads WHERE phone = ? ORDER BY status = 'open' DESC, id DESC LIMIT 1").get(custPhone)) : null;
    if (!lead && direction === 'inbound' && custPhone) {
      lead = ingestLead(integ, { phone: custPhone, name: `Caller ${custPhone}` }, { kind: 'call', payload: b, label: integ ? `${integ.name} (tracked call)` : 'Tracked phone call' }).lead;
    }
    const call = upsertCall({
      lead_id: lead?.id, user_id: agent?.id ?? (direction === 'inbound' && status === 'answered' ? lead?.assigned_to : null), integration_id: integ?.id ?? lead?.integration_id,
      direction, customer_number: custPhone || customer, agent_number: agentPhone || agentNum, tracking_number: tracking, status, duration_sec: duration,
      recording_url: /^https:\/\//.test(pick('recordingurl', 'recording')) ? pick('recordingurl', 'recording') : '',
      provider: t.provider === 'exotel' ? 'exotel' : 'telephony', provider_call_id: pick('callsid', 'callid', 'uuid', 'calluuid', 'sid') || null,
      started_at: toDbTimeSafe(pick('starttime', 'datecreated', 'calltime')),
    });
    if (call.prevStatus !== call.status) logCallActivity(call);
    if (integ) logEvent(integ.id, 'call', status, lead?.id, `${direction} call ${status} · ${fmtSecs(duration)}`, null);
    res.json({ ok: true, call_id: call.id });
  } catch (e) { next(e); }
});
function toDbTimeSafe(v) { try { return v ? toDbTime(v.includes('T') || v.includes('Z') ? v : `${v.replace(' ', 'T')}+05:30`) : null; } catch { return null; } }

// ---- App APIs (logged-in) ----
app.get('/api/integrations', adminOnly, wrap((req) => {
  const list = db.prepare(`SELECT i.*, TRIM(u.first_name || ' ' || u.last_name) AS assign_user_name,
      (SELECT COUNT(*) FROM leads l WHERE l.integration_id = i.id) AS leads_total,
      (SELECT COUNT(*) FROM leads l WHERE l.integration_id = i.id AND l.created_at >= datetime('now', '-30 days')) AS leads_30d,
      (SELECT COUNT(*) FROM leads l WHERE l.integration_id = i.id AND l.status = 'won') AS won,
      (SELECT COUNT(*) FROM calls c WHERE c.integration_id = i.id) AS calls,
      (SELECT COALESCE(SUM(amount), 0) FROM payments pm WHERE pm.status = 'paid' AND (pm.integration_id = i.id OR pm.lead_id IN (SELECT id FROM leads WHERE integration_id = i.id))) AS paid
    FROM integrations i LEFT JOIN users u ON u.id = i.assign_user ORDER BY i.active DESC, i.platform, i.id`).all()
    .map((i) => ({ ...i, config: mask(integConfig(i)), platform_label: PLATFORMS[i.platform]?.label || i.platform, group: PLATFORMS[i.platform]?.group || 'web' }));
  return {
    integrations: list, platforms: PLATFORMS, base_url: baseUrl(req),
    gateway: mask(gateway()), telephony: mask(ensureTelephonyToken()), email: mask(emailSettings()),
  };
}));

function parseIntegrationBody(b, existing) {
  const out = {};
  if (!existing) {
    if (!PLATFORMS[b.platform]) throw bad('Choose a platform');
    out.platform = b.platform;
  }
  if (b.name !== undefined || !existing) { out.name = str(b.name, 80) || PLATFORMS[b.platform]?.label; }
  if (b.project !== undefined) out.project = str(b.project, 80);
  if (b.tracking_number !== undefined) {
    out.tracking_number = str(b.tracking_number, 20);
    if (out.tracking_number && !/^\+?[\d\s-]{8,16}$/.test(out.tracking_number)) throw bad('Tracking number looks invalid');
  }
  if (b.config && typeof b.config === 'object') {
    const old = integConfig(existing);
    const allowed = ['page_access_token', 'app_secret', 'page_id', 'notes'];
    out.config = JSON.stringify({ ...old, ...unmask(Object.fromEntries(Object.entries(b.config).filter(([k]) => allowed.includes(k)).map(([k, v]) => [k, str(v, 500)])), old) });
  }
  if (b.active !== undefined) out.active = b.active ? 1 : 0;
  return out;
}

app.post('/api/integrations', adminOnly, wrap((req) => {
  const d = parseIntegrationBody(req.body || {});
  const code = PLATFORMS[d.platform].code;
  let publicId;
  do publicId = `KRE-${code}-${randId(4)}`; while (db.prepare('SELECT 1 FROM integrations WHERE public_id = ?').get(publicId));
  const row = { ...d, public_id: publicId, token: crypto.randomBytes(16).toString('hex') };
  const cols = Object.keys(row);
  const info = db.prepare(`INSERT INTO integrations (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c]));
  audit(req.user.id, 'integration_created', `${row.name} (${publicId})`);
  return { id: Number(info.lastInsertRowid), public_id: publicId };
}));

const getIntegrationOr404 = (id) => { const i = db.prepare('SELECT * FROM integrations WHERE id = ?').get(Number(id)); if (!i) throw new HttpError(404, 'Integration not found'); return i; };

app.put('/api/integrations/:id', adminOnly, wrap((req) => {
  const i = getIntegrationOr404(req.params.id);
  const d = parseIntegrationBody(req.body || {}, i);
  const cols = Object.keys(d);
  if (cols.length) db.prepare(`UPDATE integrations SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => d[c]), i.id);
  audit(req.user.id, 'integration_updated', `${i.name} (${i.public_id}): ${cols.join(', ')}`);
  return { ok: true };
}));

app.post('/api/integrations/:id/rotate-token', adminOnly, wrap((req) => {
  const i = getIntegrationOr404(req.params.id);
  db.prepare('UPDATE integrations SET token = ? WHERE id = ?').run(crypto.randomBytes(16).toString('hex'), i.id);
  audit(req.user.id, 'integration_token_rotated', `${i.name} (${i.public_id})`);
  return { ok: true };
}));

app.delete('/api/integrations/:id', adminOnly, wrap((req) => {
  const i = getIntegrationOr404(req.params.id);
  const used = db.prepare('SELECT COUNT(*) AS c FROM leads WHERE integration_id = ?').get(i.id).c;
  if (used) { db.prepare('UPDATE integrations SET active = 0 WHERE id = ?').run(i.id); audit(req.user.id, 'integration_paused', i.public_id); return { ok: true, paused: true, message: `${used} leads came from this integration, so it was paused instead of deleted.` }; }
  db.prepare('DELETE FROM integration_events WHERE integration_id = ?').run(i.id);
  db.prepare('UPDATE calls SET integration_id = NULL WHERE integration_id = ?').run(i.id);
  db.prepare('UPDATE payments SET integration_id = NULL WHERE integration_id = ?').run(i.id);
  db.prepare('DELETE FROM integrations WHERE id = ?').run(i.id);
  audit(req.user.id, 'integration_deleted', i.public_id);
  return { ok: true };
}));

app.get('/api/integrations/:id/events', adminOnly, wrap((req) => {
  const i = getIntegrationOr404(req.params.id);
  return db.prepare('SELECT e.*, l.full_name AS lead_name FROM integration_events e LEFT JOIN leads l ON l.id = e.lead_id WHERE e.integration_id = ? ORDER BY e.id DESC LIMIT 60').all(i.id);
}));

app.post('/api/integrations/:id/test', adminOnly, wrap((req) => {
  const i = getIntegrationOr404(req.params.id);
  const n = Math.floor(Math.random() * 9000) + 1000;
  const d = { name: `Test lead ${n} (${PLATFORMS[i.platform]?.label})`, phone: `+9199900${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}`, email: `test${n}@example.com`,
    project: i.project, configuration: '3 BHK', message: 'TEST lead sent from the Integrations page — safe to delete.', campaign: 'Test campaign' };
  const r = ingestLead(i, d, { payload: d });
  return { lead_id: r.lead.id, status: r.status };
}));

app.put('/api/settings/gateways', adminOnly, wrap((req) => {
  const b = req.body || {};
  if (b.gateway) {
    const old = gateway();
    const g = unmask({ mode: ['live', 'upi'].includes(b.gateway.mode) ? b.gateway.mode : 'test', key_id: str(b.gateway.key_id, 60), key_secret: str(b.gateway.key_secret, 120), webhook_secret: str(b.gateway.webhook_secret, 120) }, old);
    const amt = intOrNull(b.gateway.token_amount);
    g.token_amount = amt && amt >= 1 ? amt : old.token_amount;
    if (b.gateway.upi_id !== undefined) g.upi_id = str(b.gateway.upi_id, 120).replace(/\s/g, '').toLowerCase();
    if (b.gateway.upi_name !== undefined) g.upi_name = str(b.gateway.upi_name, 50) || 'Krish Real Estate';
    if (g.upi_id && !VPA_RE.test(g.upi_id)) throw bad('UPI ID looks invalid — it should look like krishrealestate@okhdfcbank');
    if (g.mode === 'live' && (!g.key_id || !g.key_secret)) throw bad('Enter the Razorpay Key ID and Key Secret before switching to live mode');
    if (g.mode === 'upi' && !(g.upi_id ?? old.upi_id)) throw bad('Enter your UPI ID before switching to direct UPI payments');
    setSetting('payment_gateway', { ...old, ...g });
  }
  if (b.email) {
    const old = emailSettings();
    const e = unmask({ smtp_user: str(b.email.smtp_user, 120).toLowerCase(), smtp_pass: str(b.email.smtp_pass, 60), from_name: str(b.email.from_name, 60) || 'Krish Real Estate' }, old);
    if (e.smtp_user && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.smtp_user)) throw bad('Enter a valid Gmail address');
    if (e.smtp_user && !e.smtp_pass) throw bad('Enter the Gmail app password');
    setSetting('email', e);
    mailer = null;
  }
  if (b.telephony) {
    const old = ensureTelephonyToken();
    const t = unmask({ provider: b.telephony.provider === 'exotel' ? 'exotel' : 'manual', sid: str(b.telephony.sid, 80), api_key: str(b.telephony.api_key, 120), api_token: str(b.telephony.api_token, 120),
      subdomain: str(b.telephony.subdomain, 80) || 'api.exotel.com', caller_id: str(b.telephony.caller_id, 20) }, old);
    if (t.provider === 'exotel' && (!t.sid || !t.api_key || !t.api_token || !t.caller_id)) throw bad('Enter Exotel SID, API key, API token and caller ID (ExoPhone)');
    if (b.telephony.rotate) t.webhook_token = crypto.randomBytes(16).toString('hex');
    setSetting('telephony', { ...old, ...t });
  }
  if (b.public_base_url !== undefined) {
    const u = str(b.public_base_url, 200);
    if (u && !/^https?:\/\/[^\s]+$/.test(u)) throw bad('Public address must start with https://');
    setSetting('public_base_url', u.replace(/\/$/, ''));
  }
  audit(req.user.id, 'gateway_settings_updated', Object.keys(b).join(', '));
  return { ok: true };
}));

// Payments for a lead (sales person can request for own leads)
app.post('/api/leads/:id/payment-request', wrapAsync(async (req) => {
  const lead = getLeadFor(req, req.params.id);
  const b = req.body || {};
  const amount = intOrNull(b.amount);
  if (!amount || amount < 1) throw bad('Enter the amount');
  if (amount > 50000000) throw bad('Amount is too large for an online payment link');
  let unitId = null;
  if (b.unit_id) {
    const u = getUnitOr404(b.unit_id);
    if (!(u.status === 'available' || u.lead_id === lead.id)) throw bad('That flat is not available');
    unitId = u.id;
  }
  const token = crypto.randomBytes(18).toString('base64url');
  const g = gateway();
  const purpose = str(b.purpose, 60) || 'Booking token';
  const info = db.prepare('INSERT INTO payments (lead_id, integration_id, unit_id, requested_by, purpose, amount, token, provider, payer_name, payer_phone, payer_email, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(lead.id, lead.integration_id ?? null, unitId, req.user.id, purpose, amount, token, providerFor(g.mode), lead.full_name, lead.phone, lead.email, str(b.note, 300));
  const link = `${baseUrl(req)}/pay/${token}`;
  const how = g.mode === 'upi' ? 'Tap the link to pay instantly with Google Pay, PhonePe, Paytm or any UPI app' : 'Please use this secure link to pay';
  const message = `Dear ${lead.full_name}, ${how}: ${inrFmt(amount)} towards ${purpose} with Krish Real Estate.\n${link}`;
  let emailed = false; let emailError = '';
  if (lead.email) {
    try {
      emailed = await sendEmail(lead.email, `Payment link: ${inrFmt(amount)} – ${purpose} · Krish Real Estate`, `${message}\n\nThank you,\nKrish Real Estate`,
        `<p>Dear ${h(lead.full_name)},</p><p>${h(how)}: <b>${inrFmt(amount)}</b> towards ${h(purpose)} with Krish Real Estate.</p>
        <p><a href="${h(link)}" style="display:inline-block;padding:12px 22px;background:#1a73e8;color:#fff;border-radius:8px;text-decoration:none;font-weight:bold">Pay ${inrFmt(amount)} now</a></p>
        <p style="color:#666;font-size:13px">Or open: ${h(link)}</p><p>Thank you,<br>Krish Real Estate</p>`);
    } catch (e) { emailError = e.message; }
  }
  logActivity(lead.id, req.user.id, 'payment', `Payment link sent: ${inrFmt(amount)} (${purpose})${emailed ? ` · emailed to ${lead.email}` : ''}${emailError ? ` · email failed: ${str(emailError, 120)}` : ''}`);
  return {
    id: Number(info.lastInsertRowid), link, emailed, email: lead.email || '', email_error: emailError, email_configured: !!emailSettings().smtp_user,
    whatsapp: `https://wa.me/${lead.phone.startsWith('+') ? lead.phone.slice(1) : `91${lead.phone}`}?text=${encodeURIComponent(message)}`,
  };
}));

// Admin confirms a direct UPI / bank payment after seeing it in the bank or UPI business app.
app.post('/api/payments/:id/confirm', adminOnly, wrap((req) => {
  const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(Number(req.params.id));
  if (!p) throw new HttpError(404, 'Payment not found');
  if (p.status !== 'created') throw bad('Only unpaid links can be confirmed');
  const ref = String(req.body?.utr || p.utr || '').replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z0-9]{6,30}$/.test(ref)) throw bad('Enter the UTR / transaction reference you see in your bank or UPI app');
  if (db.prepare('SELECT 1 FROM payments WHERE provider_payment_id = ? AND id != ?').get(ref, p.id)) throw bad('This reference is already recorded on another payment');
  markPaid(p, { provider: 'upi', provider_payment_id: ref, method: 'upi (confirmed by admin)' });
  audit(req.user.id, 'payment_confirmed', `Payment #${p.id} ${inrFmt(p.amount)} · ref ${ref}`);
  return { ok: true };
}));

app.post('/api/payments/:id/cancel', wrap((req) => {
  const p = db.prepare(`${payJoin} WHERE pm.id = ?`).get(Number(req.params.id));
  if (!p || (req.user.role !== 'admin' && p.assigned_to !== req.user.id)) throw new HttpError(404, 'Payment not found');
  if (p.status !== 'created') throw bad('Only unpaid links can be cancelled');
  db.prepare("UPDATE payments SET status = 'cancelled' WHERE id = ?").run(p.id);
  if (p.lead_id) logActivity(p.lead_id, req.user.id, 'payment', `Payment link for ${inrFmt(p.amount)} cancelled`);
  return { ok: true };
}));

app.get('/api/payments', wrap((req) => {
  const admin = req.user.role === 'admin';
  const where = ['1 = 1']; const params = [];
  if (!admin) { where.push('l.assigned_to = ?'); params.push(req.user.id); }
  if (req.query.lead) { where.push('pm.lead_id = ?'); params.push(Number(req.query.lead)); }
  if (req.query.status) { where.push('pm.status = ?'); params.push(String(req.query.status)); }
  const rows = db.prepare(`${payJoin} WHERE ${where.join(' AND ')} ORDER BY pm.id DESC LIMIT 300`).all(...params)
    .map((p) => ({ ...p, link: `${baseUrl(req)}/pay/${p.token}`, source: p.integration_name || 'Direct / sales team' }));
  const paid = rows.filter((r) => r.status === 'paid');
  const bySource = {};
  for (const r of paid) { const k = r.source; bySource[k] ||= { label: k, count: 0, amount: 0 }; bySource[k].count++; bySource[k].amount += r.amount; }
  return {
    payments: rows, gateway_mode: gateway().mode,
    totals: { paid: paid.reduce((t, r) => t + r.amount, 0), paid_count: paid.length, pending: rows.filter((r) => r.status === 'created').length, pending_amount: rows.filter((r) => r.status === 'created').reduce((t, r) => t + r.amount, 0) },
    by_source: Object.values(bySource).sort((a, b) => b.amount - a.amount),
  };
}));

// Click-to-call. With Exotel the agent's phone rings first and is then bridged to the customer (recorded).
app.post('/api/leads/:id/call', wrapAsync(async (req) => {
  const lead = getLeadFor(req, req.params.id);
  const t = ensureTelephonyToken();
  if (t.provider === 'exotel') {
    const body = new URLSearchParams({ From: req.user.phone, To: lead.phone, CallerId: t.caller_id, Record: 'true', StatusCallback: `${baseUrl(req)}/hooks/call?token=${t.webhook_token}`, 'StatusCallbackEvents[0]': 'terminal' });
    const r = await fetch(`https://${t.subdomain}/v1/Accounts/${encodeURIComponent(t.sid)}/Calls/connect.json`, {
      method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(`${t.api_key}:${t.api_token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' }, body,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new HttpError(502, d.RestException?.Message || 'Calling service error');
    const call = upsertCall({ lead_id: lead.id, user_id: req.user.id, integration_id: lead.integration_id, direction: 'outbound', customer_number: lead.phone, agent_number: req.user.phone,
      tracking_number: t.caller_id, status: 'initiated', provider: 'exotel', provider_call_id: d.Call?.Sid || null });
    return { mode: 'exotel', call_id: call.id };
  }
  const call = upsertCall({ lead_id: lead.id, user_id: req.user.id, integration_id: lead.integration_id, direction: 'outbound', customer_number: lead.phone, agent_number: req.user.phone, status: 'initiated', provider: 'manual' });
  return { mode: 'manual', call_id: call.id, tel: lead.phone.startsWith('+') ? lead.phone : `+91${lead.phone}` };
}));

// Manual outcome for calls made from the phone's dialer (or to add notes to a tracked call)
app.put('/api/calls/:id', wrap((req) => {
  const c = db.prepare('SELECT c.*, l.assigned_to FROM calls c LEFT JOIN leads l ON l.id = c.lead_id WHERE c.id = ?').get(Number(req.params.id));
  if (!c || (req.user.role !== 'admin' && c.user_id !== req.user.id)) throw new HttpError(404, 'Call not found');
  const b = req.body || {};
  const notes = str(b.notes, 1000);
  if (c.provider === 'manual' && c.status === 'initiated') {
    const status = ['answered', 'no_answer', 'busy', 'failed'].includes(b.status) ? b.status : null;
    if (!status) throw bad('Choose how the call went');
    const dur = Math.max(0, Math.min(Number(b.duration_sec) || 0, 4 * 3600));
    if (status === 'answered' && dur < 5) throw bad('Enter how long you spoke');
    if (status === 'answered' && notes.length < 5) throw bad('Add a short note about the conversation');
    db.prepare('UPDATE calls SET status = ?, duration_sec = ?, notes = ? WHERE id = ?').run(status, status === 'answered' ? dur : 0, notes, c.id);
    logCallActivity({ ...c, status, duration_sec: status === 'answered' ? dur : 0, notes });
  } else {
    db.prepare('UPDATE calls SET notes = ? WHERE id = ?').run(notes, c.id);
  }
  if (b.next_follow_up && c.lead_id) {
    const fu = toDbTime(b.next_follow_up);
    db.prepare("UPDATE leads SET next_follow_up = ? WHERE id = ? AND status = 'open'").run(fu, c.lead_id);
    logActivity(c.lead_id, req.user.id, 'follow_up', `Next follow-up scheduled for ${fmtIst(fu)}`);
  }
  return { ok: true };
}));

const callJoin = `SELECT c.*, l.full_name AS lead_name, l.assigned_to, TRIM(u.first_name || ' ' || u.last_name) AS user_name, ig.name AS integration_name, ig.public_id AS integration_key
  FROM calls c LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN users u ON u.id = c.user_id LEFT JOIN integrations ig ON ig.id = c.integration_id`;
app.get('/api/calls', wrap((req) => {
  const admin = req.user.role === 'admin';
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 3650);
  const since = `-${days} days`;
  const where = ["c.started_at >= datetime('now', ?)", "c.status != 'initiated'"]; const params = [since];
  if (!admin) { where.push('(c.user_id = ? OR l.assigned_to = ?)'); params.push(req.user.id, req.user.id); }
  else if (req.query.agent) { where.push('(c.user_id = ? OR (c.user_id IS NULL AND l.assigned_to = ?))'); params.push(Number(req.query.agent), Number(req.query.agent)); }
  if (req.query.lead) { where.push('c.lead_id = ?'); params.push(Number(req.query.lead)); }
  if (req.query.direction) { where.push('c.direction = ?'); params.push(String(req.query.direction)); }
  if (req.query.status) { where.push(req.query.status === 'missed' ? "c.status IN ('missed','no_answer','busy','failed')" : 'c.status = ?'); if (req.query.status !== 'missed') params.push(String(req.query.status)); }
  const calls = db.prepare(`${callJoin} WHERE ${where.join(' AND ')} ORDER BY c.started_at DESC, c.id DESC LIMIT 400`).all(...params);
  const pending = db.prepare(`${callJoin} WHERE c.status = 'initiated' AND c.provider = 'manual' AND c.user_id = ? AND c.started_at >= datetime('now', '-2 days') ORDER BY c.id DESC LIMIT 10`).all(req.user.id);
  // Missed inbound calls not followed by any later call to the same number
  const unreturned = db.prepare(`${callJoin} WHERE c.direction = 'inbound' AND c.status IN ('missed','no_answer','busy') AND c.started_at >= datetime('now', ?)
      AND NOT EXISTS (SELECT 1 FROM calls c2 WHERE c2.customer_number = c.customer_number AND c2.id != c.id AND c2.started_at > c.started_at AND (c2.direction = 'outbound' OR c2.status = 'answered'))
      ${admin ? '' : 'AND (c.user_id = ? OR l.assigned_to = ?)'} ORDER BY c.started_at DESC LIMIT 50`).all(since, ...(admin ? [] : [req.user.id, req.user.id]));
  const exec = db.prepare(`SELECT u.id, TRIM(u.first_name || ' ' || u.last_name) AS name, u.phone,
      COUNT(c.id) AS total, SUM(c.direction = 'outbound') AS outbound, SUM(c.direction = 'inbound') AS inbound,
      SUM(c.status = 'answered') AS answered, SUM(c.status != 'answered') AS not_connected, COALESCE(SUM(c.duration_sec), 0) AS talk_sec,
      COUNT(DISTINCT c.lead_id) AS leads_called, SUM(c.recording_url != '') AS recorded,
      (SELECT AVG((julianday(l.first_call_at) - julianday(l.created_at)) * 1440) FROM leads l WHERE l.assigned_to = u.id AND l.integration_id IS NOT NULL AND l.first_call_at IS NOT NULL AND l.created_at >= datetime('now', ?)) AS avg_first_call_min,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.integration_id IS NOT NULL AND l.first_call_at IS NULL AND l.status = 'open' AND l.created_at >= datetime('now', ?)) AS never_called,
      (SELECT MAX(c3.started_at) FROM calls c3 WHERE c3.user_id = u.id AND c3.status != 'initiated') AS last_call_at
    FROM users u LEFT JOIN calls c ON c.user_id = u.id AND c.started_at >= datetime('now', ?) AND c.status != 'initiated'
    WHERE u.deleted = 0 AND u.role = 'sales' ${admin ? '' : 'AND u.id = ?'} GROUP BY u.id ORDER BY talk_sec DESC`).all(since, since, since, ...(admin ? [] : [req.user.id]));
  const trendRows = Object.fromEntries(db.prepare(`SELECT date(c.started_at, '+330 minutes') AS d, SUM(c.status = 'answered') AS a, SUM(c.status != 'answered') AS m FROM calls c LEFT JOIN leads l ON l.id = c.lead_id
    WHERE c.started_at >= datetime('now', ?) AND c.status != 'initiated' ${admin ? '' : 'AND (c.user_id = ? OR l.assigned_to = ?)'} GROUP BY d`).all(`-${Math.min(days, 60)} days`, ...(admin ? [] : [req.user.id, req.user.id])).map((r) => [r.d, r]));
  const trend = [];
  const nowIst = new Date(Date.now() + 330 * 60e3);
  for (let i = Math.min(days, 60) - 1; i >= 0; i--) { const d = new Date(nowIst - i * 86400e3).toISOString().slice(0, 10); trend.push({ date: d, answered: trendRows[d]?.a || 0, missed: trendRows[d]?.m || 0 }); }
  const bySource = db.prepare(`SELECT COALESCE(ig.name, 'Direct / no tracking number') AS label, COUNT(*) AS count, SUM(c.status = 'answered') AS won FROM calls c LEFT JOIN integrations ig ON ig.id = c.integration_id LEFT JOIN leads l ON l.id = c.lead_id
    WHERE c.direction = 'inbound' AND c.started_at >= datetime('now', ?) ${admin ? '' : 'AND (c.user_id = ? OR l.assigned_to = ?)'} GROUP BY label ORDER BY count DESC`).all(since, ...(admin ? [] : [req.user.id, req.user.id]));
  const tot = calls.reduce((t, c) => { t.total++; if (c.status === 'answered') { t.answered++; t.talk += c.duration_sec; } return t; }, { total: 0, answered: 0, talk: 0 });
  return { calls, pending, unreturned, executives: exec, trend, by_source: bySource, totals: { ...tot, unreturned: unreturned.length }, provider: telephony().provider };
}));

// ======================= Testimonials (admin-managed, shown on the public website) =======================
const TESTIMONIAL_KINDS = ['happy', 'finance', 'care'];
function testimonialInput(b) {
  const t = {
    name: str(b.name, 80), place: str(b.place, 80), project: str(b.project, 80), title: str(b.title, 140), quote: str(b.quote, 900),
    kind: TESTIMONIAL_KINDS.includes(b.kind) ? b.kind : 'happy',
    rating: Math.min(5, Math.max(1, Number(b.rating) || 5)),
    purchase_year: b.purchase_year ? Number(b.purchase_year) : null,
    verified: b.verified === true || b.verified === 'on' || b.verified === '1' || b.verified === 1 ? 1 : 0,
    published: b.published === false || b.published === '0' || b.published === 0 ? 0 : 1,
    sort: Number(b.sort) || 0,
  };
  if (t.name.length < 2) throw bad('Customer name is required');
  if (t.quote.length < 20) throw bad('Write the customer’s words (at least 20 characters)');
  if (t.purchase_year !== null && (!Number.isInteger(t.purchase_year) || t.purchase_year < 1980 || t.purchase_year > new Date().getFullYear())) throw bad('Purchase year looks wrong');
  return t;
}
app.get('/api/testimonials', adminOnly, wrap(() => db.prepare('SELECT * FROM testimonials ORDER BY sort, id').all()));
app.post('/api/testimonials', adminOnly, wrap((req) => {
  const t = testimonialInput(req.body || {});
  const info = db.prepare('INSERT INTO testimonials (name, place, project, kind, title, quote, rating, purchase_year, verified, published, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(t.name, t.place, t.project, t.kind, t.title, t.quote, t.rating, t.purchase_year, t.verified, t.published, t.sort);
  audit(req.user.id, 'testimonial_added', t.name);
  return { id: Number(info.lastInsertRowid) };
}));
app.put('/api/testimonials/:id', adminOnly, wrap((req) => {
  const cur = db.prepare('SELECT * FROM testimonials WHERE id = ?').get(Number(req.params.id));
  if (!cur) throw new HttpError(404, 'Not found');
  const t = testimonialInput({ ...cur, ...(req.body || {}) });
  db.prepare('UPDATE testimonials SET name = ?, place = ?, project = ?, kind = ?, title = ?, quote = ?, rating = ?, purchase_year = ?, verified = ?, published = ?, sort = ? WHERE id = ?')
    .run(t.name, t.place, t.project, t.kind, t.title, t.quote, t.rating, t.purchase_year, t.verified, t.published, t.sort, cur.id);
  audit(req.user.id, 'testimonial_updated', t.name);
  return { ok: true };
}));
app.delete('/api/testimonials/:id', adminOnly, wrap((req) => {
  db.prepare('DELETE FROM testimonials WHERE id = ?').run(Number(req.params.id));
  audit(req.user.id, 'testimonial_deleted', `#${req.params.id}`);
  return { ok: true };
}));

// ======================= Public website: customer accounts (no access to the staff portal) =======================
const CUST_COOKIE = 'krish_cust';
const CUST_SESSION_DAYS = 30;
const PORTAL_INTEGRATION = 'Customer portal – website sign-ups';
const REQUEST_KINDS = {
  property: 'Interested in a property', site_visit: 'Site visit request', interior: 'Interior design consultation', home_loan: 'Home loan assistance',
  legal: 'Legal & registration help', nri: 'NRI desk', management: 'Property management / rental', callback: 'Call-back request', aftercare: 'After-sales care (existing owner)', plot: 'Land / plot purchase',
  listing: 'Property listing enquiry',
};
const LOOKING_FOR = { flat: 'Buy a flat / apartment', villa: 'Buy a villa / independent house', plot: 'Buy land / plot', interior: 'Interior design',
  loan: 'Home loan help', rent: 'Rent out / manage my property', exploring: 'Just exploring' };
const FRIENDLY_STAGE = { registered: 'Request received', onboarded: 'Advisor assigned', project_explained: 'Exploring options', floor_plan: 'Exploring options',
  pricing: 'Pricing shared', site_visit: 'Site visit done', negotiation: 'Finalising your home', booked: 'Home booked 🎉' };

function portalIntegration() {
  let i = db.prepare("SELECT * FROM integrations WHERE platform = 'website' AND name = ?").get(PORTAL_INTEGRATION);
  if (!i) {
    let pid;
    do pid = `KRE-WEB-${randId(4)}`; while (db.prepare('SELECT 1 FROM integrations WHERE public_id = ?').get(pid));
    db.prepare('INSERT INTO integrations (public_id, platform, name, token) VALUES (?, ?, ?, ?)').run(pid, 'website', PORTAL_INTEGRATION, crypto.randomBytes(16).toString('hex'));
    i = db.prepare('SELECT * FROM integrations WHERE public_id = ?').get(pid);
  }
  return i;
}
function setCustCookie(req, res, c) {
  const token = sign({ cid: c.id, tv: c.token_version, t: 'c', exp: Date.now() + CUST_SESSION_DAYS * 86400e3 });
  const secure = process.env.COOKIE_SECURE === '1' || req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${CUST_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${CUST_SESSION_DAYS * 86400}${secure}`);
}
function currentCustomer(req) {
  const p = unsign(readCookie(req, CUST_COOKIE));
  if (!p || p.t !== 'c') return null;
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(p.cid);
  return c && c.token_version === p.tv ? c : null;
}
const custAuth = (req, _res, next) => { const c = currentCustomer(req); if (!c) return next(new HttpError(401, 'Please sign in')); req.customer = c; next(); };
const custRate = new Map();
function customerRateLimit(id) {
  const now = Date.now();
  const r = (custRate.get(id) || []).filter((t) => now - t < 3600e3);
  if (r.length >= 30) throw new HttpError(429, 'Too many requests – your advisor will contact you shortly.');
  r.push(now); custRate.set(id, r);
}
// Every customer action is mirrored into the staff lead pipeline (existing open lead is reused).
function customerToLead(c, d) {
  const r = ingestLead(portalIntegration(), { name: c.name, phone: c.phone, email: c.email, city: c.city, ...d }, { kind: 'lead', payload: { customer_id: c.id, ...d }, label: 'Customer portal' });
  if (r.lead.id !== c.lead_id) db.prepare('UPDATE customers SET lead_id = ? WHERE id = ?').run(r.lead.id, c.id);
  return r.lead;
}
function publicCustomer(c) {
  return { id: c.id, name: c.name, first_name: c.name.split(' ')[0], phone: c.phone, email: c.email, city: c.city, since: c.created_at };
}

app.get('/c/api/projects', wrap((_req, res) => {
  releaseExpiredHolds();
  res.setHeader('Cache-Control', 'public, max-age=60');
  const brochures = brochureMap('/c/projects');
  return db.prepare(`SELECT ${projectColumns} FROM projects WHERE active = 1 ORDER BY name`).all().map((p) => {
    const cfg = db.prepare(`SELECT configuration, COUNT(*) AS total, SUM(status = 'available') AS available, MIN(area_sqft) AS min_area, MAX(area_sqft) AS max_area,
        MIN(area_sqft * COALESCE(rate_override, ?)) AS min_price, MAX(area_sqft * COALESCE(rate_override, ?)) AS max_price, GROUP_CONCAT(DISTINCT facing) AS facings
      FROM units WHERE project_id = ? GROUP BY configuration ORDER BY MIN(area_sqft)`).all(p.basic_rate || 0, p.basic_rate || 0, p.id);
    return {
      id: p.id, name: p.name, location: p.location, address: p.address, rera: p.rera, status: p.status, possession: p.possession,
      price_from: p.price_from, price_to: p.price_to, basic_rate: p.basic_rate, configurations: p.configurations, amenities: p.amenities, description: p.description,
      logo_color: p.logo_color, logo_motif: p.logo_motif,
      brochure: brochures.has(p.id) ? (({ downloads, ...b }) => b)(brochures.get(p.id)) : null,
      units: cfg.reduce((t, r) => t + r.total, 0), available: cfg.reduce((t, r) => t + (r.available || 0), 0),
      by_config: cfg.map((r) => ({ ...r, available: r.available || 0, min_price: p.basic_rate ? r.min_price : null, max_price: p.basic_rate ? r.max_price : null })),
    };
  });
}));

// Public property listings (published, not closed) and their photos.
const publicListingWhere = "published = 1 AND status IN ('available','under_offer')";
app.get('/c/api/listings', wrap((_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  return db.prepare(`SELECT * FROM listings WHERE ${publicListingWhere} ORDER BY (status = 'under_offer'), updated_at DESC, id DESC`).all().map((l) => listingOut(l));
}));
app.get('/c/listings/photos/:pid', (req, res, next) => {
  try {
    const row = db.prepare("SELECT ph.mime, ph.data, ph.thumb FROM listing_photos ph JOIN listings l ON l.id = ph.listing_id WHERE ph.id = ? AND l.published = 1 AND l.status IN ('available','under_offer')").get(Number(req.params.pid));
    if (!row) throw new HttpError(404, 'Photo not found');
    sendPhoto(res, row, req.query.size === 'thumb');
  } catch (e) { next(e); }
});

// Public brochure cover & download (active projects only). Downloads are counted for the admin.
function publicBrochure(id) {
  const p = db.prepare('SELECT id, name FROM projects WHERE id = ? AND active = 1').get(Number(id));
  const b = p && readyBrochure(p.id);
  if (!b) throw new HttpError(404, 'Brochure not found');
  return { p, b };
}
app.get('/c/projects/:id/brochure/cover', (req, res, next) => { try { sendBrochureCover(res, publicBrochure(req.params.id).b); } catch (e) { next(e); } });
// Downloads need a website account (or a staff login); a shared link sends guests to the sign-in / sign-up popup.
app.get('/c/projects/:id/brochure/download', asyncRoute(async (req, res) => {
  const { p, b } = publicBrochure(req.params.id);
  const c = currentCustomer(req);
  if (!c && !currentStaff(req)) {
    if (req.accepts(['html', 'json']) === 'html') return res.redirect(302, `/#/brochure/${p.id}`);
    throw new HttpError(401, 'Please sign in or create a free account to download the brochure');
  }
  try {
    db.prepare('UPDATE brochures SET downloads = downloads + 1 WHERE id = ?').run(b.id);
    const lead = c?.lead_id && db.prepare("SELECT id FROM leads WHERE id = ? AND status = 'open'").get(c.lead_id);
    if (lead) logActivity(lead.id, null, 'enquiry', `Downloaded the ${p.name} brochure from the website`);
  } catch { /* tracking must never block a download */ }
  await sendBrochureFile(res, b, p.name);
}));

app.get('/c/api/testimonials', wrap((_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  return db.prepare('SELECT id, name, place, project, kind, title, quote, rating, purchase_year, verified FROM testimonials WHERE published = 1 ORDER BY sort, id LIMIT 60').all()
    .map((t) => ({ ...t, verified: !!t.verified }));
}));

app.post('/c/api/signup', wrap((req, res) => {
  publicRateLimit(req);
  const b = req.body || {};
  const name = str(b.name, 120);
  const phone = normalizeLeadPhone(b.phone);
  const email = str(b.email, 120);
  if (name.length < 2) throw bad('Please enter your full name');
  if (!phone) throw bad('Enter a valid mobile number (10 digits, or +country code)');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Email address looks invalid');
  validatePassword(b.password);
  if (b.consent !== true) throw bad('Please agree to be contacted about your enquiry');
  if (db.prepare('SELECT 1 FROM customers WHERE phone = ?').get(phone)) throw new HttpError(409, 'This mobile number is already registered. Please sign in.');
  const staffPhone = normalizeIndianMobile(b.phone);
  if (staffPhone && db.prepare('SELECT 1 FROM users WHERE phone = ? AND deleted = 0').get(staffPhone)) throw new HttpError(409, 'This number belongs to a Krish Real Estate team member. Please sign in.');
  const info = db.prepare('INSERT INTO customers (name, phone, email, city, password_hash) VALUES (?, ?, ?, ?, ?)')
    .run(name, phone, email, str(b.city, 60), hashPassword(b.password));
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(info.lastInsertRowid);
  const lf = LOOKING_FOR[b.looking_for] || '';
  const sizeOrType = b.looking_for === 'plot' ? (b.plot_size ? `Plot / land – ${str(b.plot_size, 40)}` : 'Plot / land')
    : b.looking_for === 'villa' ? 'Villa / Row House' : b.looking_for === 'flat' || !lf ? str(b.configuration, 30) : '';
  const isProperty = !lf || ['flat', 'villa', 'plot'].includes(b.looking_for);
  const looking = [lf, isProperty && sizeOrType, b.budget && `budget ${str(b.budget, 40)}`, isProperty && b.project && str(b.project, 80),
    b.location && `${b.looking_for === 'plot' ? 'in' : 'at'} ${str(b.location, 120)}`].filter(Boolean).join(', ');
  customerToLead(c, { ...(isProperty ? { project: str(b.project, 80), configuration: str(sizeOrType, 30), budget: str(b.budget, 40) } : {}),
    message: `Created a customer account on the website${looking ? ` · looking for ${looking}` : ''}${b.message ? ` — "${str(b.message, 300)}"` : ''}`, campaign: lf ? `Website sign-up – ${lf}` : 'Website sign-up' });
  setCustCookie(req, res, c);
  return { ok: true };
}));

// Single sign-in on the public site: admin / sales credentials open the staff app, everyone else gets a customer session.
function currentStaff(req) {
  const p = unsign(readCookie(req, COOKIE));
  if (!p || p.t) return null;
  const u = db.prepare('SELECT * FROM users WHERE id = ? AND deleted = 0').get(p.uid);
  return u && u.active && u.token_version === p.tv ? u : null;
}
app.post('/c/api/login', wrap((req, res) => {
  const b = req.body || {};
  const phone = normalizeLeadPhone(b.phone);
  const key = `c|${req.ip}|${phone || b.phone}`;
  checkRateLimit(key);
  const staffPhone = normalizeIndianMobile(b.phone);
  const staff = staffPhone && db.prepare('SELECT * FROM users WHERE phone = ? AND deleted = 0').get(staffPhone);
  if (staff && verifyPassword(String(b.password || ''), staff.password_hash)) {
    if (!staff.active) throw new HttpError(403, 'Your account is deactivated. Contact the admin.');
    loginFailures.delete(key);
    db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(staff.id);
    setSessionCookie(req, res, staff);
    return { ok: true, staff: true, role: staff.role, redirect: '/staff/#/dashboard' };
  }
  const c = phone && db.prepare('SELECT * FROM customers WHERE phone = ?').get(phone);
  if (!c || !verifyPassword(String(b.password || ''), c.password_hash)) { recordFailure(key); throw new HttpError(401, 'Incorrect mobile number or password'); }
  loginFailures.delete(key);
  db.prepare("UPDATE customers SET last_login_at = datetime('now') WHERE id = ?").run(c.id);
  setCustCookie(req, res, c);
  return { ok: true };
}));

app.post('/c/api/logout', (_req, res) => {
  res.setHeader('Set-Cookie', `${CUST_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

app.get('/c/api/me', wrap((req) => {
  const s = currentStaff(req);
  const staff = s ? { name: fullName(s), first_name: s.first_name, role: s.role } : null;
  const c = currentCustomer(req);
  if (!c) return { customer: null, staff };
  const lead = c.lead_id ? db.prepare('SELECT l.*, u.first_name AS adv_first, u.last_name AS adv_last, u.phone AS adv_phone FROM leads l LEFT JOIN users u ON u.id = l.assigned_to WHERE l.id = ?').get(c.lead_id) : null;
  const requests = db.prepare('SELECT r.id, r.kind, r.details, r.created_at, p.name AS project FROM customer_requests r LEFT JOIN projects p ON p.id = r.project_id WHERE r.customer_id = ? ORDER BY r.id DESC LIMIT 50').all(c.id)
    .map((r) => ({ ...r, label: REQUEST_KINDS[r.kind] || r.kind }));
  const payments = db.prepare(`SELECT pm.id, pm.amount, pm.purpose, pm.status, pm.token, pm.created_at, pm.paid_at, pr.name AS project, u.tower, u.unit_no
      FROM payments pm LEFT JOIN units u ON u.id = pm.unit_id LEFT JOIN projects pr ON pr.id = u.project_id
      WHERE pm.lead_id IN (SELECT id FROM leads WHERE phone = ?) AND pm.status IN ('created','paid','refunded') ORDER BY pm.id DESC LIMIT 30`).all(c.phone)
    .map(({ token, ...p }) => ({ ...p, link: p.status === 'created' ? `/pay/${token}` : null }));
  const stages = Object.keys(FRIENDLY_STAGE);
  return {
    customer: publicCustomer(c),
    journey: lead ? { stage: lead.status === 'lost' ? 'closed' : lead.stage, label: lead.status === 'lost' ? 'Closed – tell us if you want to restart' : FRIENDLY_STAGE[lead.stage] || 'In progress',
      step: lead.status === 'won' ? 5 : Math.min(4, [0, 1, 2, 2, 3, 4, 4, 5][stages.indexOf(lead.stage)] ?? 0), won: lead.status === 'won', project: lead.project, configuration: lead.configuration } : null,
    advisor: lead?.adv_first ? { name: `${lead.adv_first} ${lead.adv_last || ''}`.trim(), phone: lead.adv_phone } : null,
    requests, payments,
  };
}));

app.post('/c/api/requests', custAuth, wrap((req) => {
  const c = req.customer;
  customerRateLimit(c.id);
  const b = req.body || {};
  if (!REQUEST_KINDS[b.kind]) throw bad('Choose what you need help with');
  const project = b.project_id ? db.prepare('SELECT id, name FROM projects WHERE id = ? AND active = 1').get(Number(b.project_id)) : null;
  const listing = b.kind === 'listing' ? db.prepare("SELECT * FROM listings WHERE id = ? AND published = 1 AND status IN ('available','under_offer')").get(Number(b.listing_id)) : null;
  if (b.kind === 'listing' && !listing) throw bad('This property is no longer available. Please ask your advisor about similar options.');
  let when = '';
  if (b.kind === 'site_visit') {
    if (!b.visit_date) throw bad('Choose a date for your site visit');
    const d = new Date(`${b.visit_date}T00:00:00+05:30`);
    if (Number.isNaN(d.getTime()) || d < new Date(Date.now() - 86400e3) || d > new Date(Date.now() + 120 * 86400e3)) throw bad('Choose a date within the next few months');
    when = `${d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}${b.visit_slot ? `, ${str(b.visit_slot, 20)}` : ''}`;
  }
  let svcParts = [];
  if (b.kind === 'interior') {
    const location = str(b.location, 120);
    if (location.length < 2) throw bad('Please tell us where the property is');
    const rooms = (Array.isArray(b.rooms) ? b.rooms : [b.rooms]).filter(Boolean).slice(0, 10).map((r) => str(r, 30));
    svcParts = [`at ${location}`, project && `Krish home: ${project.name}`, b.home_type && str(b.home_type, 40), b.home_status && str(b.home_status, 60),
      rooms.length && `rooms: ${rooms.join(', ')}`, b.style && `style: ${str(b.style, 40)}`, b.budget && `budget ${str(b.budget, 40)}`, b.timeline && `timing: ${str(b.timeline, 40)}`].filter(Boolean);
  }
  if (b.kind === 'plot') {
    const location = str(b.location, 120);
    if (location.length < 2) throw bad('Tell us which area you would like the plot in');
    svcParts = [`in ${location}`, b.plot_size && `size ${str(b.plot_size, 40)}`, b.purpose && `for ${str(b.purpose, 40)}`, b.budget && `budget ${str(b.budget, 40)}`].filter(Boolean);
  }
  if (listing) {
    svcParts = [`${listingRef(listing.id)} ${listing.title}`, `${LISTING_DEALS[listing.deal]} · ${LISTING_CATEGORIES[listing.category]}`, listingPriceLabel(listing),
      `${listing.locality}${listing.city ? `, ${listing.city}` : ''}`, b.visit_pref && str(b.visit_pref, 40)].filter(Boolean);
  }
  const parts = ['interior', 'plot', 'listing'].includes(b.kind) ? [REQUEST_KINDS[b.kind], ...svcParts]
    : [REQUEST_KINDS[b.kind], project && project.name, b.configuration && str(b.configuration, 30), when && `visit ${when}`, b.budget && `budget ${str(b.budget, 40)}`, b.area && `${str(b.area, 20)} sq ft`].filter(Boolean);
  const details = `${parts.slice(1).join(' · ')}${b.message ? `${parts.length > 1 ? ' — ' : ''}${str(b.message, 600)}` : ''}`;
  // Interior answers (budget, home type) describe the décor job, so they are kept in the note rather than the lead's property fields.
  const listingCfg = listing && ({ land: 'Plot / Land', farm: 'Plot / Land', villa: 'Villa / Row House', flat: listing.configuration }[listing.category] || '');
  const leadFields = b.kind === 'interior' ? {}
    : listing ? (listing.deal === 'sale' ? { configuration: str(listingCfg, 30), budget: listing.price ? String(listing.price) : '' } : { configuration: str(listingCfg, 30) })
    : b.kind === 'plot' ? { configuration: str(`Plot / land${b.plot_size ? ` – ${b.plot_size}` : ''}`, 30), budget: str(b.budget, 40) }
      : { project: project?.name || '', configuration: str(b.configuration, 30), budget: str(b.budget, 40) };
  const lead = customerToLead(c, { ...leadFields,
    message: `🌐 ${parts.join(' · ')}${b.message ? ` — "${str(b.message, 600)}"` : ''}`, campaign: listing ? `Listing ${listingRef(listing.id)} – ${LISTING_DEALS[listing.deal]}` : REQUEST_KINDS[b.kind] });
  if (b.kind === 'site_visit' && lead.status === 'open') {
    const visit = new Date(`${b.visit_date}T${b.visit_slot === 'Evening' ? '17' : b.visit_slot === 'Afternoon' ? '14' : '11'}:00:00+05:30`);
    db.prepare('UPDATE leads SET next_follow_up = ? WHERE id = ?').run(visit.toISOString().replace('T', ' ').slice(0, 19), lead.id);
  }
  db.prepare('INSERT INTO customer_requests (customer_id, lead_id, kind, project_id, details) VALUES (?, ?, ?, ?, ?)').run(c.id, lead.id, b.kind, project?.id ?? null, details.slice(0, 1000));
  return { ok: true };
}));

app.post('/c/api/password', custAuth, wrap((req, res) => {
  const b = req.body || {};
  if (!verifyPassword(String(b.current_password || ''), req.customer.password_hash)) throw bad('Current password is incorrect');
  validatePassword(b.new_password);
  db.prepare('UPDATE customers SET password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(hashPassword(b.new_password), req.customer.id);
  setCustCookie(req, res, db.prepare('SELECT * FROM customers WHERE id = ?').get(req.customer.id));
  return { ok: true };
}));
app.use('/c', (_req, _res, next) => next(new HttpError(404, 'Not found')));

// ---------- Static & errors ----------
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html', maxAge: 0 }));
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));
app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Krish Real Estate CRM running at http://localhost:${PORT}`);
    if (!adminExists()) console.log('First run: open the URL to create the admin account.');
  });
}

module.exports = { app, STAGES };
