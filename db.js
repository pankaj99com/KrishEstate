const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

// Storage driver:
//  - default: built-in node:sqlite file in ./data (PC / VPS / Azure)
//  - TURSO_DATABASE_URL set (Vercel): libSQL embedded replica in /tmp that syncs with the Turso cloud database
//  - DB_DRIVER=libsql: libSQL with a local file (used to test the Vercel code path locally)
const TURSO_URL = process.env.TURSO_DATABASE_URL;
const USE_LIBSQL = !!TURSO_URL || process.env.DB_DRIVER === 'libsql';

// Gives libSQL the same calling convention as node:sqlite (positional values, no booleans/undefined, plain rows).
function wrapLibsql(raw) {
  const norm = (p) => p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));
  const clean = (r) => { if (r && typeof r === 'object') delete r._metadata; return r; };
  let lastSync = 0;
  return {
    exec: (sql) => raw.exec(sql),
    prepare(sql) {
      const s = raw.prepare(sql);
      return {
        get: (...p) => clean(s.get(norm(p))),
        all: (...p) => s.all(norm(p)).map(clean),
        run: (...p) => { const r = s.run(norm(p)); return { changes: r.changes, lastInsertRowid: r.lastInsertRowid }; },
      };
    },
    // Pull changes made by other server instances (at most every 300 ms unless forced). A Vercel instance that was idle can
    // hold a stale HTTP connection to Turso (hyper IncompleteMessage); retrying makes the client open a fresh one.
    sync(force = false) {
      if (!TURSO_URL || (!force && Date.now() - lastSync <= 300)) return;
      for (let attempt = 1; ; attempt++) {
        try { raw.sync(); break; } catch (e) { if (attempt >= 3) throw e; }
      }
      lastSync = Date.now();
    },
  };
}

if (process.env.VERCEL && !TURSO_URL) throw new Error('No database connected: add a Turso database to this Vercel project (Storage tab) so TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are set.');

let db;
if (USE_LIBSQL) {
  const Database = require('libsql');
  if (TURSO_URL) {
    const raw = new Database(path.join(os.tmpdir(), `krish-replica-${process.pid}.db`), { syncUrl: TURSO_URL, authToken: process.env.TURSO_AUTH_TOKEN });
    raw.sync();
    db = wrapLibsql(raw);
  } else {
    const dir = process.env.DATA_DIR || path.join(__dirname, 'data');
    fs.mkdirSync(dir, { recursive: true });
    db = wrapLibsql(new Database(process.env.DB_FILE || path.join(dir, 'krish-libsql.db')));
  }
} else {
  const { DatabaseSync } = require('node:sqlite');
  const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  db = new DatabaseSync(process.env.DB_FILE || path.join(DATA_DIR, 'krish.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.sync = () => {};
}

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','sales')),
  active INTEGER NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_users_phone ON users(phone) WHERE deleted = 0;

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  alt_phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT '',
  date_of_birth TEXT NOT NULL DEFAULT '',
  nationality TEXT NOT NULL DEFAULT '',
  occupation TEXT NOT NULL DEFAULT '',
  employer TEXT NOT NULL DEFAULT '',
  annual_income INTEGER,
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  pincode TEXT NOT NULL DEFAULT '',
  lead_source TEXT NOT NULL DEFAULT '',
  project TEXT NOT NULL DEFAULT '',
  configuration TEXT NOT NULL DEFAULT '',
  budget INTEGER,
  purchase_purpose TEXT NOT NULL DEFAULT '',
  purchase_timeline TEXT NOT NULL DEFAULT '',
  home_loan TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT 'registered',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','won','lost')),
  lost_reason TEXT NOT NULL DEFAULT '',
  deal_value INTEGER,
  next_follow_up TEXT,
  assigned_to INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_activity_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_leads_assigned ON leads(assigned_to);
CREATE INDEX IF NOT EXISTS ix_leads_phone ON leads(phone);

CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id),
  type TEXT NOT NULL,
  from_stage TEXT,
  to_stage TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_act_lead ON activities(lead_id);
CREATE INDEX IF NOT EXISTS ix_act_user ON activities(user_id, created_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  location TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  rera TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Under construction',
  possession TEXT NOT NULL DEFAULT '',
  total_units INTEGER,
  price_from INTEGER,
  price_to INTEGER,
  configurations TEXT NOT NULL DEFAULT '',
  amenities TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  logo_color INTEGER NOT NULL DEFAULT 0,
  logo_motif TEXT NOT NULL DEFAULT 'towers',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  tower TEXT NOT NULL DEFAULT 'A',
  floor INTEGER NOT NULL,
  unit_no TEXT NOT NULL,
  configuration TEXT NOT NULL,
  area_sqft INTEGER NOT NULL,
  dimensions TEXT NOT NULL DEFAULT '',
  facing TEXT NOT NULL DEFAULT '',
  rate_override INTEGER,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','hold','booked','blocked')),
  lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  held_by INTEGER REFERENCES users(id),
  hold_until TEXT,
  deal_value INTEGER,
  booked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (project_id, tower, unit_no)
);
CREATE INDEX IF NOT EXISTS ix_units_project ON units(project_id);
CREATE INDEX IF NOT EXISTS ix_units_lead ON units(lead_id);

CREATE TABLE IF NOT EXISTS integrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL,
  name TEXT NOT NULL,
  token TEXT NOT NULL,
  project TEXT NOT NULL DEFAULT '',
  assign_mode TEXT NOT NULL DEFAULT 'round_robin',
  assign_user INTEGER REFERENCES users(id),
  tracking_number TEXT NOT NULL DEFAULT '',
  config TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_event_at TEXT
);
CREATE TABLE IF NOT EXISTS integration_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  integration_id INTEGER REFERENCES integrations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  lead_id INTEGER,
  message TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_ievents ON integration_events(integration_id, created_at);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  integration_id INTEGER REFERENCES integrations(id) ON DELETE SET NULL,
  unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL,
  requested_by INTEGER REFERENCES users(id),
  purpose TEXT NOT NULL DEFAULT 'Booking token',
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created','paid','failed','refunded','cancelled')),
  token TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL DEFAULT 'test',
  provider_order_id TEXT,
  provider_payment_id TEXT UNIQUE,
  method TEXT NOT NULL DEFAULT '',
  payer_name TEXT NOT NULL DEFAULT '',
  payer_phone TEXT NOT NULL DEFAULT '',
  payer_email TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_pay_lead ON payments(lead_id);
CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  user_id INTEGER REFERENCES users(id),
  integration_id INTEGER REFERENCES integrations(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  customer_number TEXT NOT NULL DEFAULT '',
  agent_number TEXT NOT NULL DEFAULT '',
  tracking_number TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated','answered','missed','no_answer','busy','failed')),
  duration_sec INTEGER NOT NULL DEFAULT 0,
  recording_url TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT 'manual',
  provider_call_id TEXT UNIQUE,
  notes TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_calls_user ON calls(user_id, started_at);
CREATE INDEX IF NOT EXISTS ix_calls_lead ON calls(lead_id);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  lead_id INTEGER,
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS customer_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL,
  lead_id INTEGER,
  kind TEXT NOT NULL,
  project_id INTEGER,
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_creq_customer ON customer_requests(customer_id);

CREATE TABLE IF NOT EXISTS testimonials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  place TEXT NOT NULL DEFAULT '',
  project TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'happy',
  title TEXT NOT NULL DEFAULT '',
  quote TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 5,
  purchase_year INTEGER,
  verified INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Project brochures. Files are kept in the database (Vercel has no persistent disk), split into chunks
-- because hosting platforms cap the size of a single request.
CREATE TABLE IF NOT EXISTS brochures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  ext TEXT NOT NULL,
  size INTEGER NOT NULL,
  chunks INTEGER NOT NULL,
  cover TEXT,
  cover_mime TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready')),
  uploaded_by INTEGER REFERENCES users(id),
  downloads INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_brochures_project ON brochures(project_id, status);
CREATE TABLE IF NOT EXISTS brochure_chunks (
  brochure_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  len INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (brochure_id, seq)
);

-- Individual property postings (land, flats, villas, commercial) for sale, rent or lease, each with a photo gallery.
CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  deal TEXT NOT NULL CHECK (deal IN ('sale','rent','lease')),
  price INTEGER,
  deposit INTEGER,
  negotiable INTEGER NOT NULL DEFAULT 0,
  area INTEGER,
  area_unit TEXT NOT NULL DEFAULT 'sq ft',
  configuration TEXT NOT NULL DEFAULT '',
  furnishing TEXT NOT NULL DEFAULT '',
  facing TEXT NOT NULL DEFAULT '',
  locality TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT 'Bangalore',
  address TEXT NOT NULL DEFAULT '',
  available_from TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  features TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL DEFAULT '',
  owner_phone TEXT NOT NULL DEFAULT '',
  internal_notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','under_offer','closed')),
  published INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS listing_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  mime TEXT NOT NULL,
  data TEXT NOT NULL,
  thumb TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_listing_photos ON listing_photos(listing_id, sort);
`);

// Columns added after the first release.
const projectCols = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
if (!projectCols.includes('basic_rate')) db.exec('ALTER TABLE projects ADD COLUMN basic_rate INTEGER');
// How Krish earns on a project (admin only): commission % of price, fixed amount per flat, or resale (cost per sq ft).
if (!projectCols.includes('margin_mode')) db.exec("ALTER TABLE projects ADD COLUMN margin_mode TEXT NOT NULL DEFAULT ''");
if (!projectCols.includes('margin_value')) db.exec('ALTER TABLE projects ADD COLUMN margin_value REAL');
if (!projectCols.includes('incentive_pct')) db.exec('ALTER TABLE projects ADD COLUMN incentive_pct REAL');
if (!projectCols.includes('other_cost')) db.exec('ALTER TABLE projects ADD COLUMN other_cost INTEGER');

const leadCols = db.prepare('PRAGMA table_info(leads)').all().map((c) => c.name);
if (!leadCols.includes('integration_id')) db.exec('ALTER TABLE leads ADD COLUMN integration_id INTEGER REFERENCES integrations(id)');
if (!leadCols.includes('campaign')) db.exec("ALTER TABLE leads ADD COLUMN campaign TEXT NOT NULL DEFAULT ''");
if (!leadCols.includes('external_ref')) db.exec("ALTER TABLE leads ADD COLUMN external_ref TEXT NOT NULL DEFAULT ''");
if (!leadCols.includes('first_call_at')) db.exec('ALTER TABLE leads ADD COLUMN first_call_at TEXT');

// Negotiated (discounted) price agreed with the customer for a held flat.
const unitCols = db.prepare('PRAGMA table_info(units)').all().map((c) => c.name);
if (!unitCols.includes('quoted_price')) db.exec('ALTER TABLE units ADD COLUMN quoted_price INTEGER');
if (!unitCols.includes('quote_note')) db.exec("ALTER TABLE units ADD COLUMN quote_note TEXT NOT NULL DEFAULT ''");
if (!unitCols.includes('quoted_by')) db.exec('ALTER TABLE units ADD COLUMN quoted_by INTEGER REFERENCES users(id)');
if (!unitCols.includes('quoted_at')) db.exec('ALTER TABLE units ADD COLUMN quoted_at TEXT');

// Direct UPI payments: the UPI transaction reference (UTR) the customer reports, awaiting admin confirmation.
const payCols = db.prepare('PRAGMA table_info(payments)').all().map((c) => c.name);
if (!payCols.includes('utr')) db.exec("ALTER TABLE payments ADD COLUMN utr TEXT NOT NULL DEFAULT ''");
if (!payCols.includes('utr_at')) db.exec('ALTER TABLE payments ADD COLUMN utr_at TEXT');

// Starter stories for the public website. They are marked unverified, so the site labels them "Illustrative story"
// until the admin replaces them with real customers' words (with consent) and ticks "verified".
// Seeding runs once, atomically; stories already present (by name) are skipped, so an interrupted earlier seed is completed.
// A failure here (e.g. another server instance holding the write lock) must never stop the app – it is retried on the next start.
try { if (!db.prepare("SELECT 1 FROM settings WHERE key = 'testimonials_seed_v2'").get()) transaction(() => {
  if (db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('testimonials_seed_v2', '1')").run().changes !== 1) return;
  const add = db.prepare(`INSERT INTO testimonials (name, place, project, kind, title, quote, rating, purchase_year, verified, sort)
    SELECT ?, ?, ?, ?, ?, ?, 5, ?, 0, ? WHERE NOT EXISTS (SELECT 1 FROM testimonials WHERE name = ?1)`);
  [
    ['Meera & Arjun', 'Whitefield', '3 BHK', 'happy', 'Eleven projects later, we finally felt sure',
      'Every other site gave us a “special price”. Krish showed the rate per square foot upfront, walked us through the tower floor by floor and held our flat for 48 hours so my parents could see it. No pressure – just clarity.', 2025],
    ['Farhan S.', 'Dubai (NRI)', '2 BHK', 'happy', 'Bought, registered and furnished from 2,500 km away',
      'Video walkthroughs on weekends, documents signed digitally, and the interiors were finished before I flew in. My advisor was one WhatsApp away the entire time.', 2024],
    ['Lakshmi N.', 'Hebbal', '2 BHK · ready to move', 'happy', 'A retired teacher’s first home of her own',
      'I wanted a ground-floor home near the lift and a park. They found exactly that and sat with me through every page of the registration.', 2025],
    ['Ravi & Divya', 'Sarjapur Road', '3 BHK', 'finance', 'We were ₹6 lakh short of the down payment',
      'We had almost given up. Our advisor checked our loan eligibility, added Divya as a co-applicant, and suggested a construction-linked plan so the payments were spread across the build. Two years later, we have the keys.', 2024],
    ['Sandeep G.', 'Yelahanka', '2 BHK', 'finance', 'Self-employed, and banks kept saying no',
      'I run a small delivery business, so my paperwork was messy. The Krish team helped me organise ITRs and bank statements, approached lenders who understand business owners, and the loan came through.', 2025],
    ['Anitha J.', 'Electronic City', 'Compact 2 BHK', 'finance', 'A single mother’s dream, one step at a time',
      'I started with a small booking amount and paid in stages as construction progressed. They also checked which government housing schemes I could apply for. My daughter now has her own room.', 2023],
    ['The Rao family', 'Koramangala', '3 BHK', 'care', 'Twelve years after handover, still the same care desk',
      'When we moved to Pune, Krish found us a tenant and handled rent and repairs. When we came back, their studio redid our kitchen. Twelve years on, one call still gets things done.', 2013],
    ['Col. Mohan Das (retd.)', 'Jayanagar', '3 BHK', 'care', 'They answered the phone ten years later',
      'A seepage problem appeared long after the builder’s warranty ended. Krish’s team arranged the repair, coordinated with the association and kept me updated until it was fixed.', 2014],
  ].forEach((t, i) => add.run(...t, i));
}); } catch (e) { console.error('testimonial seed skipped:', e.message); }

function getSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const row = db.prepare("SELECT value FROM settings WHERE key = 'session_secret'").get();
  if (row) return row.value;
  const secret = crypto.randomBytes(32).toString('hex');
  db.prepare("INSERT INTO settings (key, value) VALUES ('session_secret', ?)").run(secret);
  return secret;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { db, getSecret, hashPassword, verifyPassword, transaction };
