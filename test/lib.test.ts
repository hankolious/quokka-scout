import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Principal } from '@icp-sdk/core/principal';
import { accountId, extListings, extSales, floor, icrc7Owners, ownerChanges, tokenIdentifier, tokenIndex } from '../src/lib.ts';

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
