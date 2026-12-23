// Trägt Sammlungen aus sammlungen.csv in die Scout-Datenbank ein (nur neue, bestehende bleiben unverändert).
// Aufruf: node scripts/sammlungen-import.mjs sammlungen.csv [--dry-run]
// Der Cron indexiert neue Einträge beim nächsten Lauf von selbst (indexed_at ist leer).
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [datei = 'sammlungen.csv', ...flags] = process.argv.slice(2);
const trocken = flags.includes('--dry-run');
const zeilen = readFileSync(datei, 'utf8').split(/\r?\n/).map(z => z.trim()).filter(z => z && !z.startsWith('#'));
const [kopf, ...daten] = zeilen;
if (kopf !== 'canister_id,name,interface') throw new Error('Kopfzeile muss canister_id,name,interface sein');

const sql = [], fehler = [];
daten.forEach((z, i) => {
  const [id, name, iface] = z.split(',').map(x => x.trim());
  if (!/^[a-z0-9]{5}(-[a-z0-9]{1,5})+$/.test(id ?? '')) return fehler.push(`Zeile ${i + 2}: Canister-ID ungültig (${id})`);
  if (!name || name.length > 60) return fehler.push(`Zeile ${i + 2}: Name fehlt oder ist zu lang`);
  if (!['EXT', 'ICRC7'].includes(iface)) return fehler.push(`Zeile ${i + 2}: interface muss EXT oder ICRC7 sein`);
  const q = s => `'${s.replace(/'/g, "''")}'`;
  sql.push(`INSERT OR IGNORE INTO collections (id,name,alias,interface) VALUES (${q(id)},${q(name)},${q(id)},${q(iface)});`);
});
if (fehler.length) { console.error(fehler.join('\n')); process.exit(1); }
console.log(`${sql.length} Sammlung(en) geprüft`);
if (!sql.length) process.exit(0);
if (trocken) { console.log(sql.join('\n')); process.exit(0); }

const tmp = join(tmpdir(), `sammlungen-${Date.now()}.sql`);
writeFileSync(tmp, sql.join('\n'));
try {
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'scout', '--remote', `--file=${tmp}`], { stdio: 'inherit', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } });
} finally { unlinkSync(tmp); }
