import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { collectionSql, mediaRow } from '../import.ts';
import { inserts } from '../src/lib.ts';

const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
const P = (id: string) => ({ uniqueIdentifierType: 'PRINCIPAL', id });
const parts = {
  meta: { canisterId: 'aaaaa-aa', name: "Bob's Bots ", alias: 'bobs', interface: 'EXT' },
  summary: { transactions: 2, transactionsVolume: 300, firstTransactionTimeMillis: 1, lastTransactionTimeMillis: 2 },
  market: { registryTotal: 3, floorPrice: 100, listingSize: 1, uniqueRegistryAccountIdentifiers: 2 },
  transactions: [
    { tokenId: 1, timeMillis: 1, price: 100, priceUsd: 5, buyerUniqueIdentifier: P('b'), sellerUniqueIdentifier: P('s') },
    { tokenId: 2, timeMillis: 2, price: 200, priceUsd: 9, buyerUniqueIdentifier: P('b'), sellerUniqueIdentifier: P('s') },
  ],
  saleTransactions: [{ tokenIds: [0, 1], timeMillis: 0, price: 50, buyerUniqueIdentifier: P('b'), sellerUniqueIdentifier: P('m') }],
  registry: [{ uniqueIdentifier: { id: 'acc1' }, principal: P('p1'), tokenIds: [0, 1] }, { uniqueIdentifier: { id: 'acc2' }, tokenIds: [2] }],
  listings: [{ tokenId: 2, price: 100, timeMillis: 5, uniqueIdentifier: P('s') }],
  chart: [[1000, 1, 2, 0, 1, 0]],
  resources: [{ tokenId: 2, resources: { thumb: 'https://x/t.jpg', url: 'https://x/v.mp4' } }, { tokenId: 1, resources: { canisterId: 'aaaaa-aa' } }],
  daily: { registryHolders: { x: [86400000, 172800000], y: [2, 3] }, listings: { x: [86400000], y: [1] } },
};

test('Import schreibt alle Teile und ist wiederholbar', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  for (let i = 0; i < 2; i++) for (const s of collectionSql('aaaaa-aa', parts)) db.exec(s);
  const n = (t: string) => (db.prepare(`SELECT count(*) n FROM ${t}`).get() as any).n;
  assert.deepEqual([n('collections'), n('sales'), n('primary_sales'), n('owners'), n('listings'), n('floor_history'), n('media')], [1, 2, 1, 3, 1, 1, 1]);
  const c: any = db.prepare('SELECT * FROM collections').get();
  assert.equal(c.name, "Bob's Bots");
  assert.equal(c.floor, 100);
  assert.equal((db.prepare("SELECT principal FROM owners WHERE token=0").get() as any).principal, 'p1');
  assert.equal(n('charts'), 3);
});

test('Import setzt vom Indexer abgefragte Sammlungen nicht zurück', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  for (const s of collectionSql('aaaaa-aa', parts)) db.exec(s);
  db.exec("UPDATE collections SET indexed_at=9, floor=777; UPDATE owners SET account='neu' WHERE token=0; DELETE FROM listings;");
  for (const s of collectionSql('aaaaa-aa', parts, true)) db.exec(s);
  const c: any = db.prepare('SELECT floor, indexed_at FROM collections').get();
  assert.deepEqual([c.floor, c.indexed_at], [777, 9]);
  assert.equal((db.prepare('SELECT account FROM owners WHERE token=0').get() as any).account, 'neu');
  assert.equal((db.prepare('SELECT count(*) n FROM listings').get() as any).n, 0);
  assert.equal((db.prepare('SELECT count(*) n FROM primary_sales').get() as any).n, 1);
});

test('Lange INSERTs werden unter 100 KB geteilt', () => {
  const rows = Array.from({ length: 5000 }, (_, i) => ['x'.repeat(50), i]);
  const s = inserts('INSERT INTO t (a,b)', rows);
  assert.ok(s.length > 1);
  assert.ok(s.every(x => x.length < 100_000));
  assert.equal(s.join('').match(/\('x/g)!.length, 5000);
});

test('Bildzuordnung: Thumbnail ist nie Video oder 3D', () => {
  assert.deepEqual(mediaRow({ thumb: 'a.jpeg', url: 'a.mp4' }), ['a.jpeg', 'a.mp4']);
  assert.deepEqual(mediaRow({ url: 'b.mp4' }), [null, 'b.mp4']);
  assert.deepEqual(mediaRow({ url: 'm.glb' }), [null, 'm.glb']);
  assert.deepEqual(mediaRow({ fileType: 'video', filePath: 'https://c/19' }), [null, 'https://c/19']);
  assert.deepEqual(mediaRow({ fileType: 'image', filePath: 'https://c/18' }), ['https://c/18', 'https://c/18']);
  assert.deepEqual(mediaRow({ photoLink: 'p.png', videoLink: 'v.mp4' }), ['p.png', 'v.mp4']);
  assert.equal(mediaRow({ canisterId: 'aaaaa-aa' }), null);
});
