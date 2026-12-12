// Usage: node scripts/restore-logical-export.mjs <export.json> [--apply]
// Reads SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY from the environment. Dry-run unless --apply.
// WARNING: point this at the intended project only; --apply upserts rows (it never deletes).
import fs from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { restoreLogicalBackup } from '../lib/backup.js';

const [file, ...flags] = process.argv.slice(2);
if (!file) { console.error('usage: node scripts/restore-logical-export.mjs <export.json> [--apply]'); process.exit(2); }
const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY'); process.exit(2); }

const payload = JSON.parse(await fs.readFile(file, 'utf8'));
const apply = flags.includes('--apply');
console.log(`target: ${new URL(url).host} · mode: ${apply ? 'APPLY' : 'dry-run'}`);
const report = await restoreLogicalBackup(createClient(url, key, { auth: { persistSession: false } }), payload, { apply });
for (const [table, r] of Object.entries(report.tables)) console.log(table.padEnd(28), r.skipped || `${r.rows} rows${apply ? `, written ${r.written}` : ''}`);
if (report.errors.length) { console.error('ERRORS:\n' + report.errors.join('\n')); process.exit(1); }
