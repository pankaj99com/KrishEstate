// Safe backup of the live database (works while the app is running).
// Usage: npm run backup   → creates backups\krish-YYYY-MM-DD-HHMM.db
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const src = process.env.DB_FILE || path.join(dataDir, 'krish.db');
if (!fs.existsSync(src)) { console.error(`Database not found: ${src}`); process.exit(1); }
const outDir = process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups');
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 16).replace('T', '-').replace(':', '');
const out = path.join(outDir, `krish-${stamp}.db`);
const db = new DatabaseSync(src);
db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
db.close();
console.log(`Backup saved: ${out}`);
