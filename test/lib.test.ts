import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Principal } from '@icp-sdk/core/principal';
import { createHash } from 'node:crypto';
import { accountId, accountText, extListings, extSales, floor, icpIndexTx, icrc7Owners, icrcIndexTx, ownerChanges, srcKey, tokenIdentifier, tokenIndex } from '../src/lib.ts';

const POKED = 'bzsui-sqaaa-aaaah-qce2a-cai';

// Echte Werte: transactions() von Poked Bots am 19.12.2026 und derselbe Verkauf im nftGeek-Abzug (Token 2104).
test('EXT TokenIdentifier hin und zurück', () => {
  assert.equal(tokenIndex('ej3pw-sqkor-uwiaa-aaaaa-b4arg-qaqca-aaba4-a', POKED), 2104);
  assert.equal(tokenIdentifier(POKED, 2104), 'ej3pw-sqkor-uwiaa-aaaaa-b4arg-qaqca-aaba4-a');
  assert.equal(tokenIndex(tokenIdentifier('mreap-uqaaa-aaaag-qazva-cai', 7), POKED), null);
});

test('Indexer-Parser: EXT-Verkauf wird wie im Archiv gespeichert', () => {
  const [s] = extSales(POKED, [{ token: 'ej3pw-sqkor-uwiaa-aaaaa-b4arg-qaqca-aaba4-a', time: 1795321316071761388n, price: 20000000000n,
    buyer: '3ee92452ba07088ca20d90b5a69e495b8403d9ff83033d47d051c830ba4e1bc9', seller: Principal.fromText('2npbb-r54ks-3z2gh-vu3tn-2oyk6-uq2xn-vzsrb-s35x2-hl2tm-nelqk-bqe') }]);
  assert.deepEqual(s, { token: 2104, t: 1795321316071, price: 20000000000, buyer: '3ee92452ba07088ca20d90b5a69e495b8403d9ff83033d47d051c830ba4e1bc9', seller: '2npbb-r54ks-3z2gh-vu3tn-2oyk6-uq2xn-vzsrb-s35x2-hl2tm-nelqk-bqe' });
});

test('Indexer-Parser: neuere EXT-Form mit Token-Index und Account-ID als Verkäufer', () => {
  const [s] = extSales(POKED, [{ token: 7, time: 2_000_000n, price: 5n, buyer: 'aa', seller: 'bb' }]);
  assert.deepEqual(s, { token: 7, t: 2, price: 5, buyer: 'aa', seller: 'bb' });
});

test('Account-ID aus Principal (Paar aus der nftGeek-Registry)', () => {
  assert.equal(accountId('swzv3-ndtn7-mttwa-3i3x5-7hb2g-tsy63-cjsue-6kfc5-xfoet-xy4fz-7ae'), 'a200e3034e0038ff18614b5d58c2a03ed2b237c4c0a32c566bd30f58aba2763f');
});

test('Floor: billigstes freies Listing, gesperrte und 0 zählen nicht', () => {
  const now = 1000n;
  const l = extListings([
    [1, { price: 500n, locked: [], seller: 'aaaaa-aa' }],
    [2, { price: 300n, locked: [2000n], seller: 'aaaaa-aa' }], // gerade im Kauf
    [3, { price: 400n, locked: [10n], seller: 'aaaaa-aa' }],   // Sperre abgelaufen
    [4, { price: 0n, locked: [], seller: 'aaaaa-aa' }],
  ]);
  assert.equal(floor(l, now), 400n);
  assert.equal(floor([], now), null);
});

test('ICRC-7 Besitzer: fehlende Token fallen raus, Account-ID wird berechnet', () => {
  const p = Principal.fromText('swzv3-ndtn7-mttwa-3i3x5-7hb2g-tsy63-cjsue-6kfc5-xfoet-xy4fz-7ae');
  const o = icrc7Owners([1n, 2n], [[{ owner: p, subaccount: [] }], []]);
  assert.deepEqual(o, [{ token: 1, account: 'a200e3034e0038ff18614b5d58c2a03ed2b237c4c0a32c566bd30f58aba2763f', principal: p.toText() }]);
});

test('Besitzerwechsel: nur geänderte Token, neue und verschwundene nicht', () => {
  const before = new Map([[1, 'a'], [2, 'b'], [3, 'c']]);
  assert.deepEqual(ownerChanges(before, [{ token: 1, account: 'a' }, { token: 2, account: 'x' }, { token: 4, account: 'y' }]), [{ token: 2, from: 'b', to: 'x' }]);
});

// Echte Antwort des ICP-Index (qhbym) für Hanks Account, Transaktion 38227339, am 19.12.2026 abgefragt.
test('ICP-Index: Transfer in die einheitliche Form', () => {
  const [x] = icpIndexTx([{ id: 38227339n, transaction: { memo: 0n, icrc1_memo: [], created_at_time: [], timestamp: [{ timestamp_nanos: 1788745775046000000n }],
    operation: { Transfer: { to: '84d4112aa4b62fecc3d8a56d19119547ddc7729c316652b3acfc04fdd5b46202', fee: { e8s: 10000n }, from: '26b8e2beb1bb9f6de4d9594064beb41778367babbd5c97504643f62f141ce7e0', amount: { e8s: 443719251n }, spender: [] } } } }]);
  assert.deepEqual(x, { id: '38227339', t: 1788745775046, op: 'transfer', from: '26b8e2beb1bb9f6de4d9594064beb41778367babbd5c97504643f62f141ce7e0', to: '84d4112aa4b62fecc3d8a56d19119547ddc7729c316652b3acfc04fdd5b46202', amount: '443719251' });
});

test('ICRC-Index: Mint und Transfer, Subaccount als principal.hex, große Beträge als Text', () => {
  const P = Principal.fromText('rypm6-ztvpz-aqr5r-4jpsy-gmh53-jwcir-uhjdi-x7x5n-qqmdr-zsmyd-oae'), sub = new Array(32).fill(0); sub[31] = 1;
  const none = { burn: [], mint: [], approve: [], transfer: [] };
  const rows = icrcIndexTx([
    { id: 7n, transaction: { ...none, kind: 'mint', timestamp: 2_000_000n, mint: [{ to: { owner: P, subaccount: [] }, amount: 10n ** 30n, memo: [], created_at_time: [] }] } },
    { id: 8n, transaction: { ...none, kind: 'transfer', timestamp: 3_000_000n, transfer: [{ from: { owner: P, subaccount: [sub] }, to: { owner: P, subaccount: [new Array(32).fill(0)] }, amount: 5n, fee: [], memo: [], created_at_time: [], spender: [] }] } },
  ]);
  assert.deepEqual(rows.map(r => [r.op, r.t, r.from, r.to, r.amount]), [
    ['mint', 2, null, P.toText(), '1000000000000000000000000000000'],
    ['transfer', 3, P.toText() + '.' + '00'.repeat(31) + '01', P.toText(), '5'],
  ]);
  assert.equal(accountText(null), null);
});

test('Vorschaubild-Schlüssel: Worker (WebCrypto) und thumbs.ts (node:crypto) rechnen gleich', async () => {
  const u = 'https://enmg6-iqaaa-aaaak-qbpka-cai.raw.ic0.app/file/4pa74-jyaaa-aaaah-abqfq-cai_oat.gif';
  assert.equal(await srcKey(u), createHash('sha256').update(u).digest('hex').slice(0, 32));
});

test('listingEvents: gelistet, Preis runter/rauf, zurückgezogen, verkauft', async () => {
  const { listingEvents } = await import('../src/lib.ts');
  const before = new Map([[1, 500], [2, 300], [3, 100], [4, 200], [5, 700]]);
  const after = [{ token: 1, price: 400n }, { token: 2, price: 350n }, { token: 3, price: 100n }, { token: 9, price: 50n }].map(l => ({ ...l, locked: null, seller: 'x' }));
  const ev = listingEvents(before, after, new Set([5]));
  assert.deepEqual(ev.map(e => `${e.token}:${e.kind}:${e.price}:${e.old}`).sort(),
    ['1:down:400:500', '2:up:350:300', '4:removed:null:200', '9:listed:50:null']);
});

test('listingDiff: nur neue, geänderte und verschwundene Listings', async () => {
  const { listingDiff } = await import('../src/lib.ts');
  const l = (token: number, price: bigint, seller = 'a') => ({ token, price, seller, locked: null });
  const alt = [1, 2, 3, 4].map(token => ({ token, price: 100, seller: 'a' }));
  const d = listingDiff(alt, [l(1, 100n), l(2, 90n), l(3, 100n, 'b'), l(5, 100n)]);
  assert.deepEqual(d.neu.map(x => x.token), [2, 3, 5]);
  assert.deepEqual(d.weg, [4]);
  assert.deepEqual(listingDiff(alt, alt.map(x => l(x.token, 100n))), { neu: [], weg: [] });
});

test('feedRows: nftGeek-Feed in events', async () => {
  const { feedRows } = await import('../import.ts');
  const c = 'skjpp-haaaa-aaaae-qac7q-cai';
  assert.deepEqual(feedRows([
    { type: 'LISTING_ADD', canisterId: c, value: { tokenId: 3994, timeMillis: 1, price: 2200000000 } },
    { type: 'LISTING_PRICE_DOWN', canisterId: c, value: { tokenId: 3140, timeMillis: 2, priceFrom: 3999000000, priceTo: 2999000000 } },
    { type: 'LISTING_FLOOR_DOWN', canisterId: c, value: { tokenId: 3140, timeMillis: 3, priceFrom: 3000000000, priceTo: 2999000000 } },
    { type: 'LISTING_DELETE', canisterId: c, value: { tokenId: 4534, timeMillis: 4, price: 15000000 } },
    { type: 'TRANSACTION', canisterId: c, value: { tokenId: 4534, timeMillis: 5, price: 15000000 } },
  ]), [[c, 3994, 1, 'listed', 2200000000, null], [c, 3140, 2, 'down', 2999000000, 3999000000],
    [c, 3140, 3, 'floor', 2999000000, 3000000000], [c, 4534, 4, 'removed', null, 15000000]]);
});

test('Schreibbremse: Tageslimit', async () => {
  const { budgetOffen } = await import('../src/lib.ts');
  assert.equal(budgetOffen(0, 1_500_000), true);
  assert.equal(budgetOffen(1_499_999, 1_500_000), true);
  assert.equal(budgetOffen(1_500_000, 1_500_000), false);
});

test('Kosten: Freikontingent und Hochrechnung', async () => {
  const { d1Kosten, monatsPrognose } = await import('../src/lib.ts');
  assert.equal(d1Kosten(110e6, 2.21e9), 60);
  assert.equal(d1Kosten(10e6, 1e9), 0);
  assert.equal(monatsPrognose(3e6, 3), 30e6);
});

test('Telegram: Befehl, Treffer, Nachricht mit DGDG-Link', async () => {
  const { befehl, treffer, nachricht } = await import('../src/telegram.ts');
  assert.deepEqual(befehl('/listing Poked Bots 5,5'), { cmd: '/listing', name: 'Poked Bots', preis: 550000000, arg: 'Poked Bots 5,5' });
  assert.equal(befehl('/floor@QuokkaScoutBot motoko').preis, null);
  const g = 'oeee4-qaaaa-aaaak-qaaeq-cai';
  const A = [
    { id: 1, chat: 7, kind: 'floor', cid: g, account: null, principal: null, max: 120000000000, lang: 'de' },
    { id: 2, chat: 7, kind: 'listing', cid: g, account: null, principal: null, max: 200000000000, lang: 'en' },
    { id: 3, chat: 8, kind: 'wallet', cid: null, account: 'aa', principal: 'p-1', max: null, lang: 'es' },
  ] as any[];
  const I = [
    { src: 'event', cid: g, name: 'Motoko Ghosts', token: 4905, t: 1, kind: 'floor', price: 115000000000, old: 160000000000 },
    { src: 'event', cid: g, name: 'Motoko Ghosts', token: 3571, t: 1, kind: 'listed', price: 175000000000, old: null },
    { src: 'event', cid: g, name: 'Motoko Ghosts', token: 1, t: 1, kind: 'listed', price: 900000000000, old: null },
    { src: 'event', cid: g, name: 'Motoko Ghosts', token: 2, t: 1, kind: 'floor', price: 170000000000, old: 160000000000 },
    { src: 'sale', cid: g, name: 'Motoko Ghosts', token: 5, t: 1, price: 100000000, buyer: 'aa', seller: 'x' },
    { src: 'transfer', cid: g, name: 'Motoko Ghosts', token: 6, t: 1, from_acc: 'y', to_acc: 'z' },
  ] as any[];
  const h = treffer(A, I);
  assert.deepEqual(h.map(x => `${x.alert.id}:${x.item.token}`), ['1:4905', '2:3571', '3:5']);
  const m = nachricht(h[0].alert, h[0].item, 'https://scout.test');
  assert.equal(m, '📉 Floor runter: Motoko Ghosts #4906 jetzt 1,150 ICP (vorher 1,600)\nKaufen auf DGDG: https://dgdg.app/nfts/collections/motokos?selectBy=all&minMintNumber=4906&maxMintNumber=4906\nAuf Scout ansehen: https://scout.test/#/t/oeee4-qaaaa-aaaak-qaaeq-cai/4905');
  assert.match(nachricht(h[2].alert, h[2].item, ''), /^👛 p-1 compró Motoko Ghosts #6 por 1 ICP/);
});

test('kursAus und usdE4', async () => {
  const { kursAus, usdE4 } = await import('../src/lib.ts');
  assert.equal(kursAus({ data: { amount: '1.5601', base: 'ICP', currency: 'USD' } }), 1.5601);
  assert.equal(kursAus({ result: { ICPUSD: { c: ['1.56100', '3.1'] } }, error: [] }), 1.561);
  assert.equal(kursAus({ errors: [{ id: 'not_found' }] }), null);
  assert.equal(usdE4(15000000, 1.56), 2340); // 0,15 ICP = 0,234 $
});

test('Telegram: Feed-Notification für Verkauf, Listing, Rückzug', async () => {
  const { treffer, nachricht } = await import('../src/telegram.ts');
  const r = 'oeee4-qaaaa-aaaak-qaaeq-cai', a = { id: 9, chat: -1, kind: 'feed', cid: null, account: null, principal: null, max: null, lang: 'en' } as any;
  const I = [
    { src: 'sale', cid: r, name: 'Motoko Ghosts', token: 1, t: 1, price: 15000000 },
    { src: 'event', cid: r, name: 'Motoko Ghosts', token: 2, t: 1, kind: 'listed', price: 500000000, old: null },
    { src: 'event', cid: r, name: 'Motoko Ghosts', token: 3, t: 1, kind: 'removed', price: null, old: 15000000 },
    { src: 'event', cid: r, name: 'Motoko Ghosts', token: 4, t: 1, kind: 'floor', price: 1, old: 2 },
  ] as any[];
  const h = treffer([a], I);
  assert.equal(h.length, 3);
  assert.deepEqual(h.map(x => nachricht(x.alert, x.item, 'S').split('\n')[0]),
    ['💰 Motoko Ghosts #2 sold for 0.15 ICP', '🔔 Motoko Ghosts #3 listed for 5 ICP', '❌ Motoko Ghosts #4 listing removed (was 0.15 ICP)']);
});

test('Candid: eigener Decoder liefert dasselbe wie @icp-sdk (EXT alt und neu, Listings, Registry)', async () => {
  const { IDL } = await import('@icp-sdk/core/candid');
  const { Principal } = await import('@icp-sdk/core/principal');
  const { decode } = await import('../src/candid.ts');
  const p = Principal.fromText('oeee4-qaaaa-aaaak-qaaeq-cai'), acc = 'a'.repeat(64);
  const Tx = IDL.Record({ token: IDL.Text, seller: IDL.Principal, price: IDL.Nat64, buyer: IDL.Text, time: IDL.Int });
  const Tx2 = IDL.Record({ token: IDL.Nat32, seller: IDL.Text, price: IDL.Nat64, buyer: IDL.Text, time: IDL.Int });
  const Listing = IDL.Record({ locked: IDL.Opt(IDL.Int), seller: IDL.Principal, price: IDL.Nat64 });
  const Meta = IDL.Variant({ nonfungible: IDL.Record({ metadata: IDL.Opt(IDL.Vec(IDL.Nat8)) }) });
  const faelle: [any[], any[], any[]][] = [
    [[IDL.Vec(Tx)], [IDL.Vec(Tx)], [[{ token: 'xyz', seller: p, price: 2n ** 63n + 5n, buyer: acc, time: 1642907152857080629n }]]],
    [[IDL.Vec(Tx2)], [IDL.Vec(Tx2)], [[{ token: 4905, seller: acc, price: 115000000000n, buyer: acc, time: -7n }]]],
    [[IDL.Vec(IDL.Tuple(IDL.Nat32, Listing, Meta))], [IDL.Vec(IDL.Tuple(IDL.Nat32, Listing, IDL.Reserved))],
      [[[7, { locked: [123n], seller: p, price: 0n }, { nonfungible: { metadata: [Uint8Array.from([1, 2])] } }]]]],
    [[IDL.Vec(IDL.Tuple(IDL.Nat32, IDL.Text))], [IDL.Vec(IDL.Tuple(IDL.Nat32, IDL.Text))], [[[0, acc], [9999, 'ü€']]]],
  ];
  const norm = (x: any): any => typeof x === 'bigint' ? `n${x}` : x?.toText ? `p${x.toText()}` : Array.isArray(x) ? x.map(norm)
    : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, norm(v)])) : x;
  for (const [enc, dec, werte] of faelle) {
    const b = IDL.encode(enc, werte), ref = IDL.decode(dec, b), mine = decode(b);
    // Reserved liefert bei @icp-sdk null, der eigene Decoder die echten Daten: dritte Spalte bei Listings nicht vergleichen.
    const kurz = (v: any) => (dec[0].display().includes('reserved') ? v[0].map((r: any) => r.slice(0, 2)) : v);
    assert.deepEqual(norm(kurz(mine)), norm(kurz(ref)));
  }
});

test('canisterZustand: leer, gestoppt, eingefroren, läuft', async () => {
  const { canisterZustand } = await import('../src/lib.ts');
  assert.equal(canisterZustand('IC0537', 'Attempted to execute a message, but the canister contains no Wasm module..'), 'leer');
  assert.equal(canisterZustand('IC0508', 'Canister x is stopped and therefore does not have a CallContextManager'), 'gestoppt');
  assert.equal(canisterZustand('IC0207', 'Canister x is out of cycles'), 'eingefroren');
  assert.equal(canisterZustand('IC0536', "Canister has no query method 'availableCycles'"), null);
  assert.equal(canisterZustand(undefined, ''), null);
});

test('canisterIds: Bild-Canister aus SVG und Adressen', async () => {
  const { canisterIds } = await import('../src/lib.ts');
  const svg = '<svg><image href="https://t4icb-3yaaa-aaaag-qaxtq-cai.raw.ic0.app/?index=78"/><image href="https://t4icb-3yaaa-aaaag-qaxtq-cai.raw.ic0.app/?index=2"/></svg>';
  assert.deepEqual(canisterIds(svg, 'tskpj-aiaaa-aaaag-qaxsq-cai'), ['t4icb-3yaaa-aaaag-qaxtq-cai']);
  assert.deepEqual(canisterIds('https://tskpj-aiaaa-aaaag-qaxsq-cai.raw.icp0.io/?tokenid=x', 'tskpj-aiaaa-aaaag-qaxsq-cai'), []);
});
