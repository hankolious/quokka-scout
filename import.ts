// Lädt den nftGeek-Abzug (archiv/nftgeek/<canister>/*.json.gz) in die lokale D1.
// Aufruf: node import.ts [archivordner]. Nur lokal. Erzeugt SQL-Dateien unter .import/ und führt sie mit
// `wrangler d1 execute scout --local` aus. Mehrfach ausführbar: Verkäufe über UNIQUE, der Rest wird je Sammlung ersetzt.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { inserts, q } from './src/lib.ts';

type Id = { id: string } | undefined;
export type Parts = {
  meta?: { canisterId: string; name?: string; alias?: string; interface?: string };
  summary?: any; market?: any; transactions?: any[]; saleTransactions?: any[]; registry?: any[]; listings?: any[]; chart?: any[][]; resources?: any[];
  daily?: Record<string, { x: number[]; y: number[] } | undefined>;
};

const VIDEO = /\.(mp4|webm|mov)(\?|$)/i;
// nftGeek-Ressourcen in (thumb, url). thumb ist immer ein Bild, url darf Video oder 3D sein.
// Die Form {canisterId} fehlt bewusst: diese Canister liefern heute 503 (gemessen 19.12.2026).
export function mediaRow(r: any): [string | null, string | null] | null {
  const img = (u?: string) => (u && !VIDEO.test(u) && !/\.glb(\?|$)/i.test(u) ? u : null);
  if (r.thumb || r.image || r.url) return [img(r.thumb) ?? img(r.image) ?? img(r.url), r.url ?? r.image ?? null];
  if (r.filePath) return [r.fileType === 'image' ? r.filePath : null, r.filePath];
  if (r.photoLink || r.videoLink) return [img(r.photoLink), r.videoLink ?? r.photoLink];
  return null;
}

const KIND: Record<string, string> = { registryHolders: 'holders', listings: 'listed', listingsHolders: 'sellers',
  transactions: 'tx', transactionsNewAccounts: 'accounts_new', transactionsUniques: 'uniques', transactionsVolume: 'volume', transactionsVolumeUsd: 'volume_usd' };
export const chartSql = (id: string, daily: Parts['daily'] = {}) => Object.entries(daily).flatMap(([k, c]) => c && KIND[k]
  ? inserts('INSERT OR REPLACE INTO charts (id,kind,day,v)', c.x.map((x, i) => [id, KIND[k], x, c.y[i]])) : []);

// Alle Anweisungen für eine Sammlung. Hat der Indexer sie schon abgefragt, bleiben Besitzer, Listings und Kennzahlen
// vom Indexer; aus dem Archiv kommen dann nur Verkäufe, Erstverkäufe, Bilder und Verläufe dazu.
export function collectionSql(cid: string, p: Parts, indexed = false): string[] {
  const s = p.summary ?? {}, m = p.market ?? {}, meta = p.meta ?? s.collection ?? m.collection ?? {};
  const id = (x: Id) => x?.id ?? null;
  const sql = indexed ? [`DELETE FROM primary_sales WHERE cid=${q(cid)};`] : [
    `INSERT OR REPLACE INTO collections (id,name,alias,interface,supply,floor,floor_usd,listed,holders,volume,volume_usd,sales,first_sale,last_sale,indexed_at) VALUES (${[
      cid, (meta.name ?? cid).trim(), meta.alias, meta.interface, m.registryTotal ?? s.registryTotal, m.floorPrice, m.floorPriceUsd, m.listingSize,
      m.uniqueRegistryAccountIdentifiers, s.transactionsVolume, s.transactionsVolumeUsd, s.transactions, s.firstTransactionTimeMillis,
      s.lastTransactionTimeMillis, null].map(q).join(',')});`,
    `DELETE FROM owners WHERE cid=${q(cid)};`,
    `DELETE FROM listings WHERE cid=${q(cid)};`,
    `DELETE FROM primary_sales WHERE cid=${q(cid)};`,
  ];
  sql.push(...inserts('INSERT OR IGNORE INTO sales (cid,token,t,price,price_usd,buyer,seller,src)',
    (p.transactions ?? []).map(t => [cid, t.tokenId, t.timeMillis, t.price, t.priceUsd, id(t.buyerUniqueIdentifier), id(t.sellerUniqueIdentifier), 'archiv'])));
  sql.push(...inserts('INSERT INTO primary_sales (cid,t,price,price_usd,buyer,seller,tokens)',
    (p.saleTransactions ?? []).map(t => [cid, t.timeMillis, t.price, t.priceUsd, id(t.buyerUniqueIdentifier), id(t.sellerUniqueIdentifier), JSON.stringify(t.tokenIds ?? [])])));
  if (!indexed) {
    sql.push(...inserts('INSERT OR REPLACE INTO owners (cid,token,account,principal)',
      (p.registry ?? []).flatMap(r => (r.tokenIds ?? []).map((tok: number) => [cid, tok, id(r.uniqueIdentifier), id(r.principal)]))));
    sql.push(...inserts('INSERT OR REPLACE INTO listings (cid,token,price,price_usd,seller,t)',
      (p.listings ?? []).map(l => [cid, l.tokenId, l.price, l.priceUsd, id(l.uniqueIdentifier), l.timeMillis])));
  }
  sql.push(`DELETE FROM media WHERE cid=${q(cid)};`, ...inserts('INSERT OR REPLACE INTO media (cid,token,thumb,url)',
    (p.resources ?? []).flatMap(r => { const m = mediaRow(r.resources ?? {}); return m ? [[cid, r.tokenId, ...m]] : []; })));
  sql.push(...inserts('INSERT OR REPLACE INTO floor_history (cid,t,o,h,l,c)', (p.chart ?? []).map(r => [cid, r[0], r[1], r[2], r[3], r[4]])));
  sql.push(...chartSql(cid, p.daily));
  return sql;
}

const read = (f: string) => existsSync(f) ? JSON.parse(gunzipSync(readFileSync(f)).toString('utf8')) : undefined;

export function readCollection(dir: string, meta?: Parts['meta']): Parts {
  const f = (n: string) => read(join(dir, n + '.json.gz'));
  return {
    meta, summary: f('collectionSummaries')?.collectionSummary, market: f('marketCollectionSummaries')?.marketCollectionSummary,
    transactions: f('collection-transactions')?.transactions, saleTransactions: f('collection-saleTransactions')?.saleTransactions,
    registry: f('collection-registry')?.registry, listings: f('collection-listings')?.listings, chart: f('chart-collection-floorPrice')?.chart,
    resources: f('collection-resources')?.resources,
    daily: Object.fromEntries(['registryHolders', 'listings', 'listingsHolders'].map(k => [k, f('chart-daily-' + k)?.chart])),
  };
}

// nftGeek-Feed (archiv/nftgeek/feed) in events. Verkäufe (TRANSACTION) stehen schon in sales.
const ART: Record<string, string> = { LISTING_ADD: 'listed', LISTING_DELETE: 'removed', LISTING_PRICE_DOWN: 'down', LISTING_PRICE_UP: 'up', LISTING_FLOOR_DOWN: 'floor', LISTING_FLOOR_UP: 'floor' };
export function feedRows(records: any[]) {
  return records.filter(r => ART[r.type]).map(({ type, canisterId, value: v }) => [canisterId, v.tokenId ?? null, v.timeMillis, ART[type],
    type === 'LISTING_DELETE' ? null : v.priceTo ?? v.price ?? null, type === 'LISTING_DELETE' ? v.price ?? null : v.priceFrom ?? null]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = resolve(fileURLToPath(import.meta.url), '..');
  const archiv = resolve(process.argv[2] ?? join(here, '../archiv/nftgeek'));
  const out = join(here, '.import');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out);
  const metas = new Map<string, any>((read(join(archiv, 'collections.json.gz'))?.collections ?? []).map((c: any) => [c.canisterId, c]));
  const dirs = readdirSync(archiv, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  // Sammlungen, die im Abzug noch keine Dateien haben, kommen trotzdem in die Liste (Indexer füllt sie).
  for (const c of metas.keys()) if (!dirs.includes(c)) dirs.push(c);
  let file = 0, buf: string[] = [], size = 0, stmts = 0;
  const flush = () => { if (buf.length) { writeFileSync(join(out, `${String(file++).padStart(4, '0')}.sql`), buf.join('\n')); buf = []; size = 0; } };
  // Vom Indexer schon abgefragte Sammlungen nicht auf Archivstand zurücksetzen.
  let indexed = new Set<string>();
  try {
    const r = JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'scout', '--local', '--json', '--command', 'SELECT id FROM collections WHERE indexed_at IS NOT NULL'], { cwd: here }).toString());
    indexed = new Set(r[0].results.map((x: any) => x.id));
  } catch { /* leere Datenbank */ }
  console.log(`${indexed.size} Sammlungen schon vom Indexer, dort nur Verkäufe, Bilder und Verläufe aus dem Archiv`);
  for (const c of dirs.filter(d => d !== 'tokens')) {
    for (const s of collectionSql(c, readCollection(join(archiv, c), metas.get(c)), indexed.has(c))) { buf.push(s); size += s.length; stmts++; if (size > 25_000_000) flush(); }
  }
  const ledgers = read(join(archiv, 'tokens.json.gz'))?.tokens ?? [];
  buf.push('DELETE FROM ledgers;', ...inserts('INSERT INTO ledgers (id,symbol,name,decimals)', ledgers.map((t: any) => [t.canisterId, t.tokenSymbol, t.name, t.decimals])));
  for (const t of ledgers) {
    const d = join(archiv, 'tokens', t.canisterId), f = (n: string) => read(join(d, n + '.json.gz'));
    const sum = f('summary')?.summary, top = f('topHolders')?.data?.topHolders ?? [];
    if (sum) buf.push(`INSERT OR REPLACE INTO ledger_stats (id,holders,tx,t) VALUES (${[t.canisterId, sum.holders, sum.transactions, Date.UTC(2026, 11, 19)].map(q).join(',')});`);
    buf.push(`DELETE FROM token_holders WHERE ledger=${q(t.canisterId)};`, ...inserts('INSERT INTO token_holders (ledger,rank,account,amount)',
      top.map((h: any, i: number) => [t.canisterId, i + 1, h.uniqueIdentifier?.id, h.amount])));
    // Bei nftGeek gerettete Blöcke (Archiv-Canister on-chain verloren). Betrag kommt dort als Kommazahl in ganzen Token.
    const txDir = join(d, 'tx');
    if (existsSync(txDir)) for (const f of readdirSync(txDir).sort()) {
      const rows = read(join(txDir, f))?.data?.transactions ?? [];
      buf.push(...inserts('INSERT OR IGNORE INTO token_tx (ledger,id,t,op,from_acc,to_acc,amount)', rows.map((x: any) => [t.canisterId, Number(x.id), x.timeMillis,
        String(x.operation).toLowerCase(), x.uniqueIdentifierFrom?.id ?? null, x.uniqueIdentifierTo?.id ?? null, BigInt(Math.round(x.amount * 10 ** Math.min(t.decimals, 8))) * 10n ** BigInt(Math.max(t.decimals - 8, 0)) + ''])));
    }
    buf.push(...chartSql(t.canisterId, Object.fromEntries(['transactions', 'transactionsNewAccounts', 'transactionsUniques', 'transactionsVolume', 'transactionsVolumeUsd'].map(k => [k, f('chart-daily-' + k)?.chart]))));
  }
  const feedDir = join(archiv, 'feed');
  if (existsSync(feedDir)) for (const f of readdirSync(feedDir).sort())
    buf.push(...inserts('INSERT OR IGNORE INTO events (cid,token,t,kind,price,old)', feedRows(read(join(feedDir, f))?.feed?.records ?? [])));
  flush();
  console.log(`${dirs.length} Sammlungen, ${stmts} Anweisungen, ${file} Dateien in ${out}`);
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'scout', '--local', '--file', join(here, 'schema.sql')], { cwd: here, stdio: 'inherit' });
  for (const f of readdirSync(out).sort()) {
    const t = Date.now();
    execFileSync('npx', ['wrangler', 'd1', 'execute', 'scout', '--local', '--file', join(out, f)], { cwd: here, stdio: ['ignore', 'ignore', 'inherit'] });
    console.log(f, `${((Date.now() - t) / 1000).toFixed(1)} s`);
  }
}
