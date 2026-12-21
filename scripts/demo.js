// Starts the app against a separate demo database (data/demo.db) filled with realistic sample data.
// Your real data in data/krish.db is never touched.
const path = require('path');
process.env.DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'demo.db');

const { db, hashPassword, transaction } = require('../db');
const { app, STAGES } = require('../server');

const PASSWORD = 'Demo@1234';

function randId() { return Math.random().toString(36).slice(2, 12).toUpperCase(); }
function seed() {
  if (db.prepare('SELECT COUNT(*) AS c FROM users').get().c > 0) return;
  let seedState = 42;
  const rand = () => { seedState = (seedState * 1103515245 + 12345) % 2147483648; return seedState / 2147483648; };
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const ts = (msAgo) => new Date(Date.now() - msAgo).toISOString().replace('T', ' ').slice(0, 19);
  const DAY = 86400e3;

  transaction(() => {
    const addUser = (first, last, phone, role) => Number(db.prepare('INSERT INTO users (first_name, last_name, phone, password_hash, role, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(first, last, phone, hashPassword(PASSWORD), role, ts(120 * DAY), ts(rand() * 2 * DAY)).lastInsertRowid);
    addUser('Krish', 'Owner', '9000000001', 'admin');
    // Each agent gets a "diligence" factor so the dashboard shows realistic differences.
    const agents = [
      { id: addUser('Ravi', 'Kumar', '9000000011', 'sales'), diligence: 0.9 },
      { id: addUser('Priya', 'Sharma', '9000000012', 'sales'), diligence: 0.8 },
      { id: addUser('Arjun', 'Reddy', '9000000013', 'sales'), diligence: 0.55 },
      { id: addUser('Meena', 'Iyer', '9000000014', 'sales'), diligence: 0.7 },
      { id: addUser('Suresh', 'Gowda', '9000000015', 'sales'), diligence: 0.3 },
    ];
    const insProject = db.prepare(`INSERT INTO projects (name, location, address, rera, status, possession, total_units, price_from, price_to, configurations, amenities, description, logo_color, logo_motif, basic_rate)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    insProject.run('Krish Greens - Whitefield', 'Whitefield', 'ITPL Main Road, Whitefield, Bangalore 560066', 'PRM/KA/RERA/1251/446/PR/010125/007001', 'Under construction', '2028-06', 240, 8500000, 16500000,
      '2 BHK, 3 BHK', 'Clubhouse, Pool, Gym, Kids play area, EV charging', 'Garden-themed gated community with 70% open space.', 0, 'leaf', 7200);
    insProject.run('Krish Heights - Sarjapur Road', 'Sarjapur Road', 'Off Sarjapur Road, Bangalore 560035', 'PRM/KA/RERA/1251/308/PR/220324/006812', 'Pre-launch', '2029-12', 320, 7200000, 14000000,
      '2 BHK, 2.5 BHK, 3 BHK', 'Sky lounge, Co-working, Pool, Jogging track', '32-floor high-rise towers close to the IT corridor.', 1, 'peaks', 6500);
    insProject.run('Krish Lakeview - Hebbal', 'Hebbal', 'Near Hebbal Lake, Bangalore 560024', 'PRM/KA/RERA/1251/309/PR/150623/005911', 'Ready to move', '2026-03', 120, 15000000, 32000000,
      '3 BHK, 4 BHK, Penthouse', 'Lake-facing decks, Private lift lobby, Spa', 'Premium lake-facing residences near the airport road.', 2, 'waves', 11500);

    const first = ['Aarav', 'Vivaan', 'Aditya', 'Ananya', 'Diya', 'Ishaan', 'Kavya', 'Rohan', 'Sneha', 'Vikram', 'Neha', 'Rahul', 'Pooja', 'Karthik', 'Lakshmi', 'Manoj', 'Deepa', 'Sanjay', 'Divya', 'Harish', 'John', 'Fatima', 'Imran', 'Shreya'];
    const last = ['Rao', 'Nair', 'Shetty', 'Menon', 'Patel', 'Gupta', 'Hegde', 'Pillai', 'Joshi', 'Singh', 'Das', 'Fernandes', 'Khan', 'Bhat'];
    const sources = ['99acres', 'MagicBricks', 'Housing.com', 'Facebook / Instagram Ads', 'Google Ads', 'Walk-in', 'Referral', 'Channel Partner / Broker', 'Company Website'];
    const sourceQuality = { Referral: 0.35, 'Walk-in': 0.3, 'Channel Partner / Broker': 0.25, 'Google Ads': 0.18, '99acres': 0.15, MagicBricks: 0.12, 'Company Website': 0.15, 'Housing.com': 0.1, 'Facebook / Instagram Ads': 0.06 };
    const occupations = ['Salaried - IT/ITES', 'Salaried - IT/ITES', 'Salaried - IT/ITES', 'Salaried - Non-IT', 'Business Owner', 'Self-employed Professional', 'Government Employee', 'Retired'];
    const configs = ['2 BHK', '2 BHK', '3 BHK', '3 BHK', '3 BHK', '2.5 BHK', '4 BHK', '1 BHK'];
    const projects = ['Krish Greens - Whitefield', 'Krish Heights - Sarjapur Road', 'Krish Lakeview - Hebbal'];
    const areas = ['Whitefield', 'Marathahalli', 'HSR Layout', 'Koramangala', 'Electronic City', 'Hebbal', 'Indiranagar', 'JP Nagar', 'Yelahanka', 'Bellandur'];
    const notesByStage = {
      onboarded: 'Introduced company, understood family size and requirement.',
      project_explained: 'Explained project amenities, RERA status and possession timeline.',
      floor_plan: 'Shared floor plans for preferred configuration, customer liked east-facing units.',
      pricing: 'Shared cost sheet with all-inclusive pricing and payment plan.',
      site_visit: 'Customer visited site with family, checked model flat.',
      negotiation: 'Discussed discount on floor rise and parking; customer comparing with another builder.',
    };

    const insLead = db.prepare(`INSERT INTO leads (full_name, phone, email, gender, nationality, occupation, employer, annual_income, address, city, pincode,
      lead_source, project, configuration, budget, purchase_purpose, purchase_timeline, home_loan, stage, status, lost_reason, deal_value, next_follow_up,
      assigned_to, created_by, created_at, updated_at, last_activity_at, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insAct = db.prepare('INSERT INTO activities (lead_id, user_id, type, from_stage, to_stage, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');

    for (let i = 0; i < 140; i++) {
      const agent = pick(agents);
      const src = pick(sources);
      const ageDays = rand() * 100;
      const createdMs = ageDays * DAY;
      const gender = rand() < 0.65 ? 'Male' : 'Female';
      const name = `${pick(first)} ${pick(last)}`;
      const income = Math.round((6 + rand() * rand() * 120) * 1e5);
      const budget = Math.round((income * (3 + rand() * 4)) / 1e5) * 1e5;
      const nri = rand() < 0.12;
      // How far the lead progresses depends on lead source quality, agent diligence and age.
      const potential = sourceQuality[src] * 2 + agent.diligence * 0.6 + rand() * 0.6;
      let maxStage = Math.min(Math.floor(potential * 5 * Math.min(1, ageDays / 20 + 0.2)), 7);
      if (maxStage < 0) maxStage = 0;
      let status = 'open';
      let lostReason = '';
      if (maxStage === 7) status = 'won';
      else if (ageDays > 10 && rand() < 0.35 - agent.diligence * 0.15) { status = 'lost'; lostReason = pick(['Budget mismatch', 'Location not suitable', 'Bought elsewhere', 'Not responding', 'Not responding', 'Loan not approved']); }

      const events = [];
      let t = createdMs;
      const stepGap = () => (0.5 + rand() * 5 * (1.3 - agent.diligence)) * DAY;
      events.push({ type: 'created', to: 'registered', note: 'Customer registered', at: t });
      for (let s = 1; s <= Math.min(maxStage, 6); s++) {
        t = Math.max(t - stepGap(), 0.05 * DAY);
        if (rand() < 0.6) events.push({ type: pick(['call', 'whatsapp', 'call', 'meeting']), note: pick(['Discussed requirement over call.', 'Shared brochure on WhatsApp.', 'Customer asked for loan options.', 'Explained payment plan.']), at: t + 0.1 * DAY });
        events.push({ type: s === 5 ? 'stage_change' : 'stage_change', from: STAGES[s - 1].key, to: STAGES[s].key, note: notesByStage[STAGES[s].key], at: t });
        if (s === 5) events.push({ type: 'site_visit', note: 'Site visit completed, showed model flat and clubhouse.', at: t + 0.01 * DAY });
      }
      let deal = null;
      let closedAt = null;
      if (status === 'won') {
        t = Math.max(t - stepGap(), 0.02 * DAY);
        deal = Math.round(budget * (0.92 + rand() * 0.1) / 1e4) * 1e4;
        events.push({ type: 'won', from: 'negotiation', to: 'booked', note: `Booked unit ${pick(['A', 'B', 'C'])}-${Math.floor(rand() * 15 + 1)}0${Math.floor(rand() * 4 + 1)}. Token received.`, at: t });
        closedAt = t;
      } else if (status === 'lost') {
        t = Math.max(t - stepGap(), 0.02 * DAY);
        events.push({ type: 'lost', note: `${lostReason}: customer informed over call.`, at: t });
        closedAt = t;
      } else if (rand() < agent.diligence) {
        t = Math.max(t - rand() * 3 * DAY, 0.01 * DAY);
        events.push({ type: pick(['call', 'whatsapp', 'note']), note: 'Followed up, customer will revert this week.', at: t });
      }
      const lastAt = Math.min(...events.map((e) => e.at));
      let followUp = null;
      if (status === 'open') {
        const r = rand();
        if (r < agent.diligence) followUp = ts(-(rand() * 4 * DAY));
        else if (r < agent.diligence + 0.25) followUp = ts(rand() * 6 * DAY);
      }
      const phone = String(9100000000 + Math.floor(rand() * 899999999));
      const leadId = Number(insLead.run(name, nri ? `+971${Math.floor(500000000 + rand() * 99999999)}` : phone, `${name.split(' ')[0].toLowerCase()}${i}@example.com`, gender,
        nri ? 'NRI (Indian citizen abroad)' : rand() < 0.04 ? 'Foreign National' : 'Indian', nri ? 'Salaried - Non-IT' : pick(occupations), pick(['Infosys', 'Wipro', 'TCS', 'Accenture', 'Own business', 'SAP Labs', 'Bosch', '']),
        income, `${Math.floor(rand() * 400)}, ${pick(['1st', '4th', '9th', '12th'])} Cross, ${pick(areas)}`, nri ? 'Dubai' : 'Bangalore', nri ? '' : `5600${Math.floor(10 + rand() * 89)}`,
        src, pick(projects), pick(configs), budget, pick(['Self use', 'Self use', 'Investment', 'Both']), pick(['Immediate (0-1 month)', '1-3 months', '3-6 months', '6-12 months', 'Just exploring']),
        pick(['Yes - pre-approved', 'Yes - required', 'No']), STAGES[status === 'won' ? 7 : Math.min(maxStage, 6)].key, status, lostReason, deal, followUp,
        agent.id, agent.id, ts(createdMs), ts(lastAt), ts(lastAt), closedAt !== null ? ts(closedAt) : null).lastInsertRowid);
      for (const e of events) insAct.run(leadId, agent.id, e.type, e.from || null, e.to || null, e.note, ts(e.at));
    }

    // ---- Flats inventory ----
    const insUnit = db.prepare('INSERT INTO units (project_id, tower, floor, unit_no, configuration, area_sqft, dimensions, facing) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const layouts = {
      1: { towers: ['A', 'B'], floors: 15, flats: [['2 BHK', 1180, "38' x 31'", 'East'], ['3 BHK', 1620, "45' x 36'", 'East'], ['3 BHK', 1650, "46' x 36'", 'North'], ['2 BHK', 1210, "39' x 31'", 'North'],
        ['2 BHK', 1180, "38' x 31'", 'West'], ['3 BHK', 1600, "44' x 36'", 'West'], ['3 BHK', 1650, "46' x 36'", 'South'], ['2 BHK', 1150, "37' x 31'", 'South']] },
      2: { towers: ['A', 'B'], floors: 20, flats: [['2 BHK', 1080, "36' x 30'", 'East'], ['2.5 BHK', 1320, "40' x 33'", 'East'], ['3 BHK', 1540, "44' x 35'", 'North-East'], ['2 BHK', 1095, "36' x 30'", 'North'],
        ['2 BHK', 1080, "36' x 30'", 'West'], ['2.5 BHK', 1320, "40' x 33'", 'West'], ['3 BHK', 1560, "44' x 35'", 'South-West'], ['2 BHK', 1100, "37' x 30'", 'South']] },
      3: { towers: ['A', 'B'], floors: 15, flats: [['3 BHK', 1950, "50' x 39'", 'East'], ['4 BHK', 2650, "58' x 46'", 'North-East'], ['4 BHK', 2700, "60' x 45'", 'West'], ['3 BHK', 2000, "51' x 39'", 'South']] },
    };
    for (const [pid, L] of Object.entries(layouts)) {
      for (const t of L.towers) {
        for (let f = 1; f <= L.floors; f++) {
          L.flats.forEach(([cfg, area, dim, face], i) => {
            const top = Number(pid) === 3 && f === L.floors && i < 2;
            insUnit.run(Number(pid), t, f, `${f}${String(i + 1).padStart(2, '0')}`, top ? 'Penthouse' : cfg, top ? 3800 : area, top ? "70' x 54'" : dim, face);
          });
        }
      }
      db.prepare('UPDATE projects SET total_units = (SELECT COUNT(*) FROM units WHERE project_id = ?) WHERE id = ?').run(Number(pid), Number(pid));
    }
    const projRate = Object.fromEntries(db.prepare('SELECT id, name, basic_rate FROM projects').all().map((p) => [p.name, p]));
    const freeUnit = (pid, cfg) => db.prepare("SELECT * FROM units WHERE project_id = ? AND status = 'available' AND (? IS NULL OR configuration = ?) ORDER BY RANDOM() LIMIT 1").get(pid, cfg, cfg)
      || db.prepare("SELECT * FROM units WHERE project_id = ? AND status = 'available' ORDER BY RANDOM() LIMIT 1").get(pid);
    // Link every booking to a real flat; actual price is list price minus a discount that varies by sales person.
    const agentDiscount = Object.fromEntries(agents.map((a) => [a.id, 0.01 + (1 - a.diligence) * 0.08]));
    for (const l of db.prepare("SELECT id, project, configuration, assigned_to, closed_at FROM leads WHERE status = 'won'").all()) {
      const p = projRate[l.project];
      const u = freeUnit(p.id, l.configuration);
      const list = u.area_sqft * p.basic_rate;
      const deal = Math.round((list * (1 - agentDiscount[l.assigned_to] - rand() * 0.02)) / 1e4) * 1e4;
      db.prepare("UPDATE units SET status = 'booked', lead_id = ?, deal_value = ?, booked_at = ? WHERE id = ?").run(l.id, deal, l.closed_at, u.id);
      db.prepare('UPDATE leads SET deal_value = ?, budget = MAX(COALESCE(budget, 0), ?) WHERE id = ?').run(deal, deal, l.id);
      db.prepare("UPDATE activities SET note = ? WHERE lead_id = ? AND type = 'won'").run(`Booked ${l.project} ${u.tower}-${u.unit_no} (${u.configuration}, ${u.area_sqft} sq ft) for ₹${deal.toLocaleString('en-IN')}. Token received.`, l.id);
    }
    // Holds for hot customers, and a few flats blocked for management quota.
    for (const l of db.prepare("SELECT id, project, configuration, assigned_to FROM leads WHERE status = 'open' AND stage IN ('site_visit','negotiation') ORDER BY RANDOM() LIMIT 14").all()) {
      const u = freeUnit(projRate[l.project].id, l.configuration);
      db.prepare("UPDATE units SET status = 'hold', lead_id = ?, held_by = ?, hold_until = datetime('now', ?) WHERE id = ?").run(l.id, l.assigned_to, `+${Math.floor(2 + rand() * 40)} hours`, u.id);
      insAct.run(l.id, l.assigned_to, 'unit_hold', null, null, `Holding ${l.project} ${u.tower}-${u.unit_no} (${u.configuration}, ${u.area_sqft} sq ft) for 48 hours`, ts(rand() * DAY));
    }
    db.exec("UPDATE units SET status = 'blocked' WHERE id IN (SELECT id FROM units WHERE status = 'available' ORDER BY RANDOM() LIMIT 10)");

    // ---- Integrations, tracked calls & payments ----
    const crypto = require('crypto');
    const insInt = db.prepare('INSERT INTO integrations (public_id, platform, name, token, tracking_number) VALUES (?, ?, ?, ?, ?)');
    const ints = {};
    [['99acres', '99acres listings', 'KRE-99A-7K3Q', '080 4718 2201'], ['magicbricks', 'MagicBricks listings', 'KRE-MB-M4XP', '080 4718 2202'], ['housing', 'Housing.com', 'KRE-HSG-H2RD', '080 4718 2203'],
      ['facebook', 'Facebook Lead Ads', 'KRE-FB-F9TB', '080 4718 2204'], ['instagram', 'Instagram Lead Ads', 'KRE-IG-G6WA', '080 4718 2205'], ['google_ads', 'Google Ads – Search', 'KRE-GAD-Q8LN', '080 4718 2206'],
      ['website', 'Website property page', 'KRE-WEB-W5EZ', '080 4718 2207']].forEach(([pf, name, pid, num]) => {
      ints[pf] = { id: Number(insInt.run(pid, pf, name, crypto.randomBytes(16).toString('hex'), num).lastInsertRowid), num };
    });
    const dil = Object.fromEntries(agents.map((a) => [a.id, a.diligence]));
    const toTs = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
    const parseTs = (s) => new Date(s.replace(' ', 'T') + 'Z').getTime();
    const srcMap = { '99acres': '99acres', MagicBricks: 'magicbricks', 'Housing.com': 'housing', 'Google Ads': 'google_ads', 'Company Website': 'website' };
    const campaigns = ['Diwali offer – 3 BHK', 'Whitefield launch', 'NRI special', 'Ready-to-move Hebbal'];
    for (const l of db.prepare('SELECT id, lead_source, created_at, assigned_to FROM leads').all()) {
      let pf = srcMap[l.lead_source];
      let src = l.lead_source;
      if (l.lead_source === 'Facebook / Instagram Ads') { pf = rand() < 0.55 ? 'facebook' : 'instagram'; src = pf === 'facebook' ? 'Facebook Ads' : 'Instagram Ads'; }
      if (!pf) continue;
      const mins = 2 + rand() * rand() * (1.2 - dil[l.assigned_to]) * 600;
      const first = parseTs(l.created_at) + mins * 60e3;
      db.prepare('UPDATE leads SET integration_id = ?, lead_source = ?, campaign = ?, first_call_at = ? WHERE id = ?')
        .run(ints[pf].id, src, ['facebook', 'instagram', 'google_ads'].includes(pf) ? pick(campaigns) : '', rand() < 0.1 + (1 - dil[l.assigned_to]) * 0.2 || first > Date.now() ? null : toTs(first), l.id);
    }
    db.prepare('UPDATE leads SET first_call_at = NULL WHERE integration_id IS NULL').run();
    const insCall = db.prepare(`INSERT INTO calls (lead_id, user_id, integration_id, direction, customer_number, agent_number, tracking_number, status, duration_sec, provider, provider_call_id, notes, started_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'exotel', ?, ?, ?)`);
    const phoneOf = Object.fromEntries(db.prepare('SELECT id, phone FROM users').all().map((u) => [u.id, u.phone]));
    const numOf = Object.fromEntries(Object.values(ints).map((i) => [i.id, i.num]));
    let n = 0;
    for (const a of db.prepare("SELECT a.lead_id, a.user_id, a.created_at, l.phone, l.integration_id FROM activities a JOIN leads l ON l.id = a.lead_id WHERE a.type = 'call'").all()) {
      const at = parseTs(a.created_at);
      if (rand() < 0.35) insCall.run(a.lead_id, a.user_id, a.integration_id, 'outbound', a.phone, phoneOf[a.user_id], '080 4718 2200', pick(['no_answer', 'busy', 'no_answer']), 0, `demo_${++n}`, '', toTs(at - 3600e3 * (1 + rand() * 5)));
      insCall.run(a.lead_id, a.user_id, a.integration_id, 'outbound', a.phone, phoneOf[a.user_id], '080 4718 2200', 'answered', Math.round(40 + rand() * 420 * (0.5 + dil[a.user_id])), `demo_${++n}`, '', a.created_at);
    }
    for (const l of db.prepare("SELECT id, phone, integration_id, assigned_to FROM leads WHERE integration_id IS NOT NULL ORDER BY RANDOM() LIMIT 60").all()) {
      const missed = rand() < 0.3;
      insCall.run(l.id, missed ? null : l.assigned_to, l.integration_id, 'inbound', l.phone, missed ? '' : phoneOf[l.assigned_to], numOf[l.integration_id], missed ? 'missed' : 'answered',
        missed ? 0 : Math.round(60 + rand() * 500), `demo_${++n}`, '', ts(rand() * 25 * DAY));
      if (missed) insAct.run(l.id, null, 'missed_call', null, null, `📵 Missed inbound call from ${l.phone} on ${numOf[l.integration_id]} — call back!`, ts(rand() * 25 * DAY));
    }
    const insPay = db.prepare(`INSERT INTO payments (lead_id, integration_id, unit_id, requested_by, purpose, amount, status, token, provider, provider_payment_id, method, payer_name, payer_phone, created_at, paid_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const l of db.prepare("SELECT l.id, l.integration_id, l.assigned_to, l.full_name, l.phone, l.deal_value, l.closed_at, u.id AS unit_id FROM leads l LEFT JOIN units u ON u.lead_id = l.id WHERE l.status = 'won'").all()) {
      insPay.run(l.id, l.integration_id, l.unit_id, l.assigned_to, 'Booking amount (10%)', Math.round(l.deal_value * 0.1 / 1000) * 1000, 'paid', crypto.randomBytes(18).toString('base64url'), 'razorpay',
        `pay_DEMO${randId()}`, pick(['upi', 'netbanking', 'card']), l.full_name, l.phone, l.closed_at, l.closed_at);
    }
    for (const l of db.prepare("SELECT id, integration_id, assigned_to, full_name, phone FROM leads WHERE status = 'open' AND stage IN ('site_visit','negotiation','pricing') ORDER BY RANDOM() LIMIT 18").all()) {
      const paid = rand() < 0.6;
      const when = ts(rand() * 20 * DAY);
      insPay.run(l.id, l.integration_id, null, l.assigned_to, 'Booking token', 25000, paid ? 'paid' : 'created', crypto.randomBytes(18).toString('base64url'), paid ? 'razorpay' : 'test',
        paid ? `pay_DEMO${randId()}` : null, paid ? pick(['upi', 'card']) : '', l.full_name, l.phone, when, paid ? when : null);
      insAct.run(l.id, paid ? null : l.assigned_to, 'payment', null, null, paid ? '💳 Payment received: ₹25,000 (Booking token) via razorpay / upi' : 'Payment link sent: ₹25,000 (Booking token)', when);
    }
    db.prepare("INSERT INTO audit_log (actor_id, action, details, created_at) VALUES (NULL, 'duplicate_lead_attempt', 'Demo: phone already open with Ravi Kumar', ?)").run(ts(3 * DAY));
  });
  console.log('Demo data created.');
}

seed();
const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`DEMO mode (data/demo.db) running at http://localhost:${PORT}`);
  console.log(`Admin: 9000000001 / ${PASSWORD}   Sales: 9000000011..9000000015 / ${PASSWORD}`);
});
