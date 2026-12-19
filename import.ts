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

// Alle Anweisungen für eine Sammlung.
export function collectionSql(cid: string, p: Parts): string[] {
  const s = p.summary ?? {}, m = p.market ?? {}, meta = p.meta ?? s.collection ?? m.collection ?? {};
  const id = (x: Id) => x?.id ?? null;
  const sql = [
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
  sql.push(...inserts('INSERT OR REPLACE INTO owners (cid,token,account,principal)',
    (p.registry ?? []).flatMap(r => (r.tokenIds ?? []).map((tok: number) => [cid, tok, id(r.uniqueIdentifier), id(r.principal)]))));
  sql.push(...inserts('INSERT OR REPLACE INTO listings (cid,token,price,price_usd,seller,t)',
    (p.listings ?? []).map(l => [cid, l.tokenId, l.price, l.priceUsd, id(l.uniqueIdentifier), l.timeMillis])));
  sql.push(`DELETE FROM media WHERE cid=${q(cid)};`, ...inserts('INSERT OR REPLACE INTO media (cid,token,thumb,url)',
    (p.resources ?? []).flatMap(r => { const m = mediaRow(r.resources ?? {}); return m ? [[cid, r.tokenId, ...m]] : []; })));
  sql.push(...inserts('INSERT OR REPLACE INTO floor_history (cid,t,o,h,l,c)', (p.chart ?? []).map(r => [cid, r[0], r[1], r[2], r[3], r[4]])));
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
  };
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
  for (const c of dirs) {
    for (const s of collectionSql(c, readCollection(join(archiv, c), metas.get(c)))) { buf.push(s); size += s.length; stmts++; if (size > 25_000_000) flush(); }
  }
  const ledgers = read(join(archiv, 'tokens.json.gz'))?.tokens ?? [];
  buf.push('DELETE FROM ledgers;', ...inserts('INSERT INTO ledgers (id,symbol,name,decimals)', ledgers.map((t: any) => [t.canisterId, t.tokenSymbol, t.name, t.decimals])));
  flush();
  console.log(`${dirs.length} Sammlungen, ${stmts} Anweisungen, ${file} Dateien in ${out}`);
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'scout', '--local', '--file', join(here, 'schema.sql')], { cwd: here, stdio: 'inherit' });
  for (const f of readdirSync(out).sort()) {
    const t = Date.now();
    execFileSync('npx', ['wrangler', 'd1', 'execute', 'scout', '--local', '--file', join(out, f)], { cwd: here, stdio: ['ignore', 'ignore', 'inherit'] });
    console.log(f, `${((Date.now() - t) / 1000).toFixed(1)} s`);
  }
}
