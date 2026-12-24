// Reine Logik ohne Netz und ohne Datenbank: EXT-Token-IDs, Account-IDs, Floor, Umformen der Canister-Antworten.
import { Principal } from '@icp-sdk/core/principal';
import { sha224 } from '@noble/hashes/sha2';

const TID = [0x0a, 0x74, 0x69, 0x64]; // "\x0Atid"

// EXT TokenIdentifier aus Canister und Index.
export function tokenIdentifier(canister: string, index: number): string {
  const c = Principal.fromText(canister).toUint8Array();
  const b = new Uint8Array(4 + c.length + 4);
  b.set(TID); b.set(c, 4);
  new DataView(b.buffer).setUint32(4 + c.length, index);
  return Principal.fromUint8Array(b).toText();
}

// Index aus einem EXT TokenIdentifier. Prüft, dass er zur Sammlung gehört.
export function tokenIndex(tid: string, canister: string): number | null {
  const b = Principal.fromText(tid).toUint8Array();
  const c = Principal.fromText(canister).toUint8Array();
  if (b.length !== c.length + 8 || TID.some((x, i) => b[i] !== x) || c.some((x, i) => b[4 + i] !== x)) return null;
  return new DataView(b.buffer, b.byteOffset).getUint32(4 + c.length);
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

// ICP-Ledger Account-ID (hex) eines Principals mit Standard-Subaccount.
export function accountId(principal: string, sub: Uint8Array = new Uint8Array(32)): string {
  const p = Principal.fromText(principal).toUint8Array();
  const h = sha224(Uint8Array.from([0x0a, ...new TextEncoder().encode('account-id'), ...p, ...sub]));
  const out = new Uint8Array(32);
  new DataView(out.buffer).setUint32(0, crc32(h));
  out.set(h, 4);
  return hex(out);
}

// Schreibbremse: solange der heutige Verbrauch unter dem Tageslimit liegt, darf der Cron schreiben.
export const budgetOffen = (verbraucht: number, limit: number) => verbraucht < limit;
// D1-Kosten je Monat: Freikontingent 50 Mio. geschriebene und 25 Mrd. gelesene Zeilen, darüber 1 $ je Mio. bzw. 0,001 $ je Mio.
export const d1Kosten = (schreiben: number, lesen: number) => Math.max(0, schreiben - 50e6) / 1e6 + Math.max(0, lesen - 25e9) / 1e6 * 0.001;
// Hochrechnung auf 30 Tage aus den bisher gezählten Tagen.
export const monatsPrognose = (summe: number, tage: number) => Math.round(summe / Math.max(tage, 1) * 30);

export type Listing = { token: number; price: bigint; locked?: bigint | null; seller: string };

// Floor: billigstes Listing, das nicht gerade in einem Kauf gesperrt ist. Preise in e8s.
export function floor(listings: Listing[], nowNs: bigint): bigint | null {
  let f: bigint | null = null;
  for (const l of listings) {
    if (l.price <= 0n || (l.locked != null && l.locked > nowNs)) continue;
    if (f === null || l.price < f) f = l.price;
  }
  return f;
}

const text = (p: any) => (typeof p === 'string' ? p : p.toText());

// EXT transactions() -> Zeilen für sales. Zeit kommt in ns, gespeichert wird ms wie im Archiv.
export function extSales(canister: string, txs: any[]) {
  const out: { token: number; t: number; price: number; buyer: string; seller: string }[] = [];
  for (const x of txs) {
    const token = typeof x.token === 'string' ? tokenIndex(x.token, canister) : Number(x.token);
    if (token === null) continue;
    out.push({ token, t: Number(BigInt(x.time) / 1_000_000n), price: Number(x.price), buyer: x.buyer, seller: text(x.seller) });
  }
  return out;
}

// EXT listings() -> Listing[]
export const extListings = (rows: any[]): Listing[] =>
  rows.map(([token, l]) => ({ token: Number(token), price: BigInt(l.price), locked: l.locked?.[0] ?? null, seller: text(l.seller) }));

// ICRC-7 icrc7_owner_of: Besitzer ist Principal (Standard-Subaccount) oder Principal mit Subaccount.
// account = Ledger-Account-ID, damit Portfolio-Suchen per Principal oder Account-ID beide Standards treffen.
export function icrc7Owners(tokens: bigint[], owners: any[]) {
  const out: { token: number; account: string; principal: string }[] = [];
  tokens.forEach((t, i) => {
    const o = owners[i]?.[0];
    if (!o) return;
    const p = text(o.owner), sub = o.subaccount?.[0];
    out.push({ token: Number(t), account: accountId(p, sub ? Uint8Array.from(sub) : undefined), principal: p });
  });
  return out;
}

// Besitzerwechsel zwischen altem Stand (Token -> Account) und neuer Besitzerliste. Verschwundene Token zählen nicht.
export function ownerChanges(before: Map<number, string>, owners: { token: number; account: string }[]) {
  return owners.filter(o => before.has(o.token) && before.get(o.token) !== o.account).map(o => ({ token: o.token, from: before.get(o.token)!, to: o.account }));
}

// Token-Transaktionen aus ICP-Index und ICRC-Index-ng in eine Form: Zeit in ms, Beträge als Text (Nat kann groß sein).
export type TokenTx = { id: string; t: number; op: string; from: string | null; to: string | null; amount: string };
const hexb = (b: Iterable<number>) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
// ICRC-Konto als Text: Principal, mit Subaccount als principal.subhex (nur wenn nicht der Standard-Subaccount).
export const accountText = (a: any): string | null => {
  if (!a) return null;
  const sub = a.subaccount?.[0];
  return sub && Array.from(sub as Iterable<number>).some(x => x !== 0) ? `${text(a.owner)}.${hexb(sub)}` : text(a.owner);
};
export function icrcIndexTx(rows: any[]): TokenTx[] {
  return rows.map(({ id, transaction: x }) => {
    const op = x.transfer[0] ? 'transfer' : x.mint[0] ? 'mint' : x.burn[0] ? 'burn' : x.approve[0] ? 'approve' : x.kind;
    const d = x.transfer[0] ?? x.mint[0] ?? x.burn[0] ?? x.approve[0] ?? {};
    return { id: String(id), t: Number(BigInt(x.timestamp) / 1_000_000n), op, from: accountText(d.from), to: accountText(op === 'approve' ? d.spender : d.to), amount: String(d.amount ?? 0) };
  });
}
export function icpIndexTx(rows: any[]): TokenTx[] {
  return rows.map(({ id, transaction: x }) => {
    const [k, d]: [string, any] = Object.entries(x.operation)[0] as any;
    const ns = x.timestamp[0]?.timestamp_nanos ?? x.created_at_time[0]?.timestamp_nanos ?? 0n;
    return { id: String(id), t: Number(BigInt(ns) / 1_000_000n), op: k.toLowerCase(), from: d.from ?? null, to: d.to ?? d.spender ?? null, amount: String((d.amount ?? d.allowance)?.e8s ?? 0) };
  });
}

// Tageszahlen aus Token-Transaktionen: Anzahl und Volumen der Transfers (in ganzen Token, als Zahl).
export function tokenDaily(rows: TokenTx[], decimals: number) {
  const m = new Map<number, { tx: number; volume: number }>();
  for (const r of rows) {
    const day = Math.floor(r.t / 864e5) * 864e5, d = m.get(day) ?? { tx: 0, volume: 0 };
    d.tx++; if (r.op === 'transfer') d.volume += Number(BigInt(r.amount)) / 10 ** decimals;
    m.set(day, d);
  }
  return [...m].map(([day, d]) => ({ day, ...d }));
}

// SQL-Literale für Massen-Inserts (Archiv-Import und Indexer).
const MAX = 90_000; // D1 erlaubt 100 KB je Anweisung

export const q = (v: unknown): string =>
  v === null || v === undefined ? 'NULL' : typeof v === 'number' ? (Number.isFinite(v) ? String(v) : 'NULL') : `'${String(v).replaceAll("'", "''")}'`;

// Mehrzeilige INSERTs, jeder unter MAX Bytes.
export function inserts(head: string, rows: unknown[][]): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let len = 0;
  for (const r of rows) {
    const s = `(${r.map(q).join(',')})`;
    if (cur.length && len + s.length > MAX) { out.push(`${head} VALUES ${cur.join(',')};`); cur = []; len = 0; }
    cur.push(s); len += s.length + 1;
  }
  if (cur.length) out.push(`${head} VALUES ${cur.join(',')};`);
  return out;
}

// Schlüssel eines Vorschaubilds je Quelladresse: die ersten 32 Hex-Zeichen von SHA-256 (gleich in thumbs.ts).
export async function srcKey(src: string) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(src)));
  return Array.from(h.subarray(0, 16), b => b.toString(16).padStart(2, '0')).join('');
}

// Listing-Ereignisse aus zwei Ständen: neu gelistet, Preis rauf/runter, zurückgezogen.
// Verkaufte Token fallen aus „zurückgezogen“ heraus, die stehen schon als Verkauf im Feed.
export function listingEvents(before: Map<number, number>, after: Listing[], sold: Set<number>) {
  const ev: { token: number; kind: 'listed' | 'up' | 'down' | 'removed'; price: number | null; old: number | null }[] = [];
  const now = new Map(after.map(l => [l.token, Number(l.price)]));
  for (const [token, price] of now) {
    const old = before.get(token);
    if (old === undefined) ev.push({ token, kind: 'listed', price, old: null });
    else if (old !== price) ev.push({ token, kind: price < old ? 'down' : 'up', price, old });
  }
  for (const [token, old] of before) if (!now.has(token) && !sold.has(token)) ev.push({ token, kind: 'removed', price: null, old });
  return ev;
}

// Listings gegen den gespeicherten Stand: neu oder geändert (Preis, Verkäufer) und verschwunden.
export function listingDiff(before: { token: number; price: number; seller: string | null }[], after: Listing[]) {
  const alt = new Map(before.map(r => [r.token, r])), jetzt = new Set(after.map(l => l.token));
  return { neu: after.filter(l => { const a = alt.get(l.token); return !a || a.price !== Number(l.price) || a.seller !== l.seller; }),
    weg: before.filter(r => !jetzt.has(r.token)).map(r => r.token) };
}

// ICP/USD aus Coinbase ({data:{amount}}) oder Kraken ({result:{ICPUSD:{c:[last]}}}). Unplausibles gibt null.
export function kursAus(j: any): number | null {
  const v = Number(j?.data?.amount ?? Object.values(j?.result ?? {})[0]?.['c']?.[0]);
  return Number.isFinite(v) && v > 0.01 && v < 10_000 ? v : null;
}
// e8s und Kurs -> USD in 1/10000 $ wie im Archiv.
export const usdE4 = (e8s: number, usd: number) => Math.round(e8s / 1e8 * usd * 1e4);

// Zustand eines Canisters aus der Ablehnung einer Query. null heißt: Canister läuft (z. B. nur Methode unbekannt).
// IC0537: kein Wasm mehr, passiert, wenn die Cycles ausgehen (das IC entfernt den Code). IC0207: eingefroren, zu wenig Cycles.
export function canisterZustand(code: string | null | undefined, msg = ''): 'leer' | 'gestoppt' | 'eingefroren' | null {
  if (code === 'IC0537' || /no Wasm module/i.test(msg)) return 'leer';
  if (code === 'IC0508' || /is stopped/i.test(msg)) return 'gestoppt';
  if (code === 'IC0207' || /out of cycles|frozen/i.test(msg)) return 'eingefroren';
  return null;
}

// Canister-IDs in Bildadressen, SVG- oder HTML-Inhalt (z. B. <image href="https://t4icb-…-cai.raw.ic0.app/?index=78">), ohne die Sammlung selbst.
export function canisterIds(text: string, ohne: string): string[] {
  return [...new Set([...text.matchAll(/\b([a-z0-9]{5}-[a-z0-9]{5}-[a-z0-9]{5}-[a-z0-9]{5}-cai)\b/g)].map(m => m[1]))].filter(x => x !== ohne);
}
