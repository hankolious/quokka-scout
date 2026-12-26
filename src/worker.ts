// Quokka Scout: API und Indexer in einem Worker. Lesen per GET /api/..., Indexer per Cron oder POST /api/admin/...
import { Actor, HttpAgent } from '@icp-sdk/core/agent';
import { Principal } from '@icp-sdk/core/principal';
import { decode } from './candid.ts';
import { befehl, beschreibung, nachricht, sprache, tgText, treffer, type Alert, type Item, type Lang } from './telegram.ts';
import { budgetOffen, d1Kosten, monatsPrognose, accountId, extListings, extSales, floor, icpIndexTx, icrc7Owners, icrcIndexTx, inserts, kursAus, listingEvents, listingDiff, canisterZustand, canisterIds, usdE4, ownerChanges, q, srcKey, tokenDaily, tokenIdentifier, type TokenTx } from './lib.ts';

// TOKEN_FULL_MAX: Ledger ohne Index nur bis zu so vielen Blöcken komplett speichern (lokal wegen Plattenplatz), leer = alle.
type Env = { DB: D1Database; IC_HOST: string; BATCH: string; MARKT?: string; TG_TOKEN?: string; TG_SECRET?: string; TG_API?: string; SCOUT_URL?: string; ADMIN_TOKEN?: string; TOKEN_FULL_MAX?: string; THUMBS?: R2Bucket };
const agentFuer = (env: Env) => HttpAgent.create({ host: env.IC_HOST, fetch: fetch.bind(globalThis) });

const icrc7 = ({ IDL }: any) => {
  const Account = IDL.Record({ owner: IDL.Principal, subaccount: IDL.Opt(IDL.Vec(IDL.Nat8)) });
  return IDL.Service({
    icrc7_tokens: IDL.Func([IDL.Opt(IDL.Nat), IDL.Opt(IDL.Nat)], [IDL.Vec(IDL.Nat)], ['query']),
    icrc7_owner_of: IDL.Func([IDL.Vec(IDL.Nat)], [IDL.Vec(IDL.Opt(Account))], ['query']),
  });
};

// http_request mit Streaming. Manche Sammlungen (z. B. Poked Bots Mutant Army) streamen aus einem zweiten Canister;
// das HTTP-Gateway lehnt das ab (503), per Query-Call geht es.
const httpTypes = (IDL: any) => {
  const Token = IDL.Rec(), Callback = IDL.Rec();
  const Chunk = IDL.Record({ body: IDL.Vec(IDL.Nat8), token: IDL.Opt(Token) });
  Callback.fill(IDL.Func([Token], [Chunk], ['query']));
  Token.fill(IDL.Record({ key: IDL.Text, nested: IDL.Vec(IDL.Tuple(Callback, Token)), start: IDL.Tuple(IDL.Nat, IDL.Nat), stop: IDL.Tuple(IDL.Nat, IDL.Nat) }));
  return { Token, Chunk, Callback };
};
const httpIdl = ({ IDL }: any) => {
  const { Token, Callback } = httpTypes(IDL), H = IDL.Tuple(IDL.Text, IDL.Text);
  return IDL.Service({ http_request: IDL.Func([IDL.Record({ url: IDL.Text, method: IDL.Text, body: IDL.Vec(IDL.Nat8), headers: IDL.Vec(H) })],
    [IDL.Record({ body: IDL.Vec(IDL.Nat8), headers: IDL.Vec(H), status_code: IDL.Nat16,
      streaming_strategy: IDL.Opt(IDL.Variant({ Callback: IDL.Record({ callback: Callback, token: Token }) })) })], ['query']) });
};
const MAX_BYTES = 20_000_000;

async function image(env: Env, cid: string, token: number): Promise<Response> {
  // Erst das Thumbnail, sonst das volle Bild: manche Canister (8 Years Gang) lehnen &type=thumbnail ab.
  const erst = await imageUrl(env, cid, `/?tokenid=${tokenIdentifier(cid, token)}&type=thumbnail`).catch(() => null);
  return erst?.ok ? erst : imageUrl(env, cid, `/?tokenid=${tokenIdentifier(cid, token)}`);
}
// Weiterleitungen nur zu bekannten Gateways. Canister-HTML kann sonst auf beliebige Seiten zeigen.
const SICHERE_HOSTS = ['ipfs.io', 'cf-assets.yuku.app', 'gateway.filedrive.io', 'd29zz868qz8x9u.cloudfront.net', 'arweave.net'];
const sicherZiel = (u: string) => { try { const h = new URL(u).hostname; return new URL(u).protocol === 'https:' && (SICHERE_HOSTS.includes(h) || /\.(raw\.ic0\.app|raw\.icp0\.io|ipfs\.w3s\.link|ipfs\.dweb\.link)$/.test(h)); } catch { return false; } };
// Bilder vom Canister laufen auf unserer Domain: SVG darf dort keine Skripte ausführen.
const BILD_SICHER = { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'x-content-type-options': 'nosniff' };
async function imageUrl(env: Env, cid: string, pfad: string): Promise<Response> {
  const agent = await agentFuer(env);
  const a: any = Actor.createActor(httpIdl, { agent, canisterId: cid });
  const r = await a.http_request({ url: pfad, method: 'GET', body: [], headers: [] });
  if (r.status_code !== 200) return new Response('not found', { status: 404 });
  const parts: Uint8Array[] = [Uint8Array.from(r.body)];
  let size = parts[0].length;
  const s = r.streaming_strategy[0]?.Callback;
  if (s) {
    const [p, method] = s.callback;
    const cb: any = Actor.createActor(({ IDL }: any) => { const { Token, Chunk } = httpTypes(IDL); return IDL.Service({ [method]: IDL.Func([Token], [Chunk], ['query']) }); }, { agent, canisterId: p });
    for (let tok = s.token; tok && size < MAX_BYTES;) { const c = await cb[method](tok); parts.push(Uint8Array.from(c.body)); size += c.body.length; tok = c.token[0]; }
  }
  const type = r.headers.find(([k]: string[]) => k.toLowerCase() === 'content-type')?.[1] ?? 'application/octet-stream';
  const body = new Uint8Array(size);
  let o = 0; for (const x of parts) { body.set(x, o); o += x.length; }
  // Manche Canister liefern nur eine HTML-Hülle mit <img src="..."> (IPFS, anderer Canister): dorthin weiterleiten.
  if (/text\/html/.test(type)) {
    const src = new TextDecoder().decode(body.subarray(0, 20_000)).match(/<(?:img|video|source)[^>]+src=['"](https:\/\/[^'"]+)['"]/i)?.[1];
    return src && sicherZiel(src) ? new Response(null, { status: 302, headers: { location: src, 'cache-control': 'public, max-age=604800' } }) : new Response('not media', { status: 415 });
  }
  // SVG, das nur ein externes Bild einbettet (8 Years Gang u. a.): Browser laden das in <img> nicht, also direkt dorthin.
  if (/svg/.test(type) && body.length < 4000) {
    const svg = new TextDecoder().decode(body), hrefs = [...svg.matchAll(/<image[^>]+href=['"](https:\/\/[^'"]+)['"]/gi)];
    if (hrefs.length === 1 && sicherZiel(hrefs[0][1])) {
      // Ziel einmal anfragen: Ist dessen Canister leer, gestoppt oder eingefroren, zeigen wir das Platzhalterbild mit roter Schrift.
      const ziel = hrefs[0][1].replace('.raw.ic0.app', '.raw.icp0.io');
      // Jeder 5xx zählt: die Fehlertexte des Gateways schwanken. Den Platzhalter nur eine Stunde merken, falls es vorübergehend war.
      const tot = await fetch(ziel, { method: 'HEAD' }).then(r => r.status >= 500).catch(() => false);
      return new Response(null, { status: 302, headers: { location: tot ? '/tot.png' : ziel, 'cache-control': `public, max-age=${tot ? 3600 : 86400}` } });
    }
  }
  if (!/^(image|video)\//.test(type)) return new Response('not media', { status: 415 });
  return new Response(body, { headers: { 'content-type': type, 'cache-control': 'public, max-age=604800, immutable', 'access-control-allow-origin': '*', ...BILD_SICHER } });
}

// Salden über alle bekannten ICRC-1-Ledger. Mit Account-ID statt Principal geht nur der ICP-Ledger (account_balance).
const ICP_LEDGER = 'ryjl3-tyaaa-aaaaa-aaaba-cai';
async function balances(env: Env, principal: string | null, acc: string) {
  const agent = await agentFuer(env);
  const { results } = await env.DB.prepare('SELECT id, symbol, name, decimals FROM ledgers').all<any>();
  const out = await Promise.all(results.filter(l => principal || l.id === ICP_LEDGER).map(async l => {
    try {
      let bal: bigint;
      if (principal) {
        const a: any = Actor.createActor(({ IDL }: any) => IDL.Service({ icrc1_balance_of: IDL.Func([IDL.Record({ owner: IDL.Principal, subaccount: IDL.Opt(IDL.Vec(IDL.Nat8)) })], [IDL.Nat], ['query']) }), { agent, canisterId: l.id });
        bal = await a.icrc1_balance_of({ owner: Principal.fromText(principal), subaccount: [] });
      } else {
        const a: any = Actor.createActor(({ IDL }: any) => IDL.Service({ account_balance: IDL.Func([IDL.Record({ account: IDL.Vec(IDL.Nat8) })], [IDL.Record({ e8s: IDL.Nat64 })], ['query']) }), { agent, canisterId: l.id });
        bal = (await a.account_balance({ account: Array.from(acc.match(/../g) ?? [], h => parseInt(h, 16)) })).e8s;
      }
      return bal > 0n ? { ...l, balance: bal.toString() } : null;
    } catch { return null; }
  }));
  return out.filter(Boolean);
}

// --- Token-Transaktionen über Index-Canister (dauerhaft on-chain, nichts zu speichern) ---
const ICP_INDEX = 'qhbym-qaaaa-aaaaa-aaafq-cai';
const Account = (IDL: any) => IDL.Record({ owner: IDL.Principal, subaccount: IDL.Opt(IDL.Vec(IDL.Nat8)) });
const icpIndexIdl = ({ IDL }: any) => {
  const Tokens = IDL.Record({ e8s: IDL.Nat64 }), Ts = IDL.Record({ timestamp_nanos: IDL.Nat64 });
  const Op = IDL.Variant({
    Approve: IDL.Record({ fee: Tokens, from: IDL.Text, allowance: Tokens, expires_at: IDL.Opt(Ts), spender: IDL.Text, expected_allowance: IDL.Opt(Tokens) }),
    Burn: IDL.Record({ from: IDL.Text, amount: Tokens, spender: IDL.Opt(IDL.Text) }),
    Mint: IDL.Record({ to: IDL.Text, amount: Tokens }),
    Transfer: IDL.Record({ to: IDL.Text, fee: Tokens, from: IDL.Text, amount: Tokens, spender: IDL.Opt(IDL.Text) }),
  });
  const Tx = IDL.Record({ memo: IDL.Nat64, icrc1_memo: IDL.Opt(IDL.Vec(IDL.Nat8)), operation: Op, created_at_time: IDL.Opt(Ts), timestamp: IDL.Opt(Ts) });
  return IDL.Service({ get_account_identifier_transactions: IDL.Func([IDL.Record({ max_results: IDL.Nat64, start: IDL.Opt(IDL.Nat64), account_identifier: IDL.Text })],
    [IDL.Variant({ Ok: IDL.Record({ balance: IDL.Nat64, transactions: IDL.Vec(IDL.Record({ id: IDL.Nat64, transaction: Tx })), oldest_tx_id: IDL.Opt(IDL.Nat64) }), Err: IDL.Record({ message: IDL.Text }) })], ['query']) });
};
const icrcTxType = (IDL: any) => {
  const A = Account(IDL), M = IDL.Opt(IDL.Vec(IDL.Nat8)), T = IDL.Opt(IDL.Nat64);
  return IDL.Record({
    burn: IDL.Opt(IDL.Record({ from: A, memo: M, created_at_time: T, amount: IDL.Nat, spender: IDL.Opt(A) })),
    kind: IDL.Text,
    mint: IDL.Opt(IDL.Record({ to: A, memo: M, created_at_time: T, amount: IDL.Nat })),
    approve: IDL.Opt(IDL.Record({ fee: IDL.Opt(IDL.Nat), from: A, memo: M, created_at_time: T, amount: IDL.Nat, expected_allowance: IDL.Opt(IDL.Nat), expires_at: T, spender: A })),
    timestamp: IDL.Nat64,
    transfer: IDL.Opt(IDL.Record({ to: A, fee: IDL.Opt(IDL.Nat), from: A, memo: M, created_at_time: T, amount: IDL.Nat, spender: IDL.Opt(A) })),
  });
};
const icrcIndexIdl = ({ IDL }: any) => IDL.Service({ get_account_transactions: IDL.Func([IDL.Record({ max_results: IDL.Nat, start: IDL.Opt(IDL.Nat), account: Account(IDL) })],
  [IDL.Variant({ Ok: IDL.Record({ balance: IDL.Nat, transactions: IDL.Vec(IDL.Record({ id: IDL.Nat, transaction: icrcTxType(IDL) })), oldest_tx_id: IDL.Opt(IDL.Nat) }), Err: IDL.Record({ message: IDL.Text }) })], ['query']) });

// Letzte Transaktionen eines Kontos über alle Ledger mit Index. Mit Account-ID nur ICP (die anderen kennen nur Principals).
async function tokenTxs(env: Env, principal: string | null, acc: string, per = 100) {
  const agent = await agentFuer(env);
  const { results } = await env.DB.prepare('SELECT l.id, l.symbol, l.decimals, m.index_id FROM ledgers l LEFT JOIN ledger_meta m ON m.id=l.id').all<any>();
  const out = await Promise.all(results.map(async (l): Promise<(TokenTx & { ledger: string; symbol: string; decimals: number })[]> => {
    try {
      let rows: TokenTx[] = [];
      if (l.id === ICP_LEDGER) {
        const r: any = await (Actor.createActor(icpIndexIdl, { agent, canisterId: ICP_INDEX }) as any).get_account_identifier_transactions({ max_results: BigInt(per), start: [], account_identifier: acc });
        rows = r.Ok ? icpIndexTx(r.Ok.transactions) : [];
      } else if (principal && l.index_id) {
        const r: any = await (Actor.createActor(icrcIndexIdl, { agent, canisterId: l.index_id }) as any).get_account_transactions({ max_results: BigInt(per), start: [], account: { owner: Principal.fromText(principal), subaccount: [] } });
        rows = r.Ok ? icrcIndexTx(r.Ok.transactions) : [];
      }
      return rows.map(x => ({ ...x, ledger: l.id, symbol: l.symbol, decimals: l.decimals }));
    } catch { return []; }
  }));
  // Ledger ohne Index: aus dem eigenen Token-Index (und den bei nftGeek geretteten Blöcken).
  const own = principal ? (await env.DB.prepare(`SELECT x.ledger, l.symbol, l.decimals, x.id, x.t, x.op, x.from_acc "from", x.to_acc "to", x.amount
    FROM token_tx x JOIN ledgers l ON l.id=x.ledger WHERE x.from_acc=?1 OR x.to_acc=?1 ORDER BY x.t DESC LIMIT 2000`).bind(principal).all<any>()).results : [];
  return [...out.flat(), ...own.map(r => ({ ...r, id: String(r.id) }))].sort((a, b) => b.t - a.t);
}

// Letzte Transaktionen eines Ledgers live. ICRC: get_transactions über die Blöcke im Ledger selbst (die neuesten liegen
// dort, ältere in Archiv-Canistern). ICP: query_blocks.
const icrcLedgerIdl = ({ IDL }: any) => IDL.Service({
  get_transactions: IDL.Func([IDL.Record({ start: IDL.Nat, length: IDL.Nat })], [IDL.Record({ log_length: IDL.Nat, first_index: IDL.Nat, transactions: IDL.Vec(icrcTxType(IDL)) })], ['query']),
  icrc1_total_supply: IDL.Func([], [IDL.Nat], ['query']),
});
const icpLedgerIdl = ({ IDL }: any) => {
  const Tokens = IDL.Record({ e8s: IDL.Nat64 }), B = IDL.Vec(IDL.Nat8), Ts = IDL.Record({ timestamp_nanos: IDL.Nat64 });
  const Op = IDL.Variant({
    Approve: IDL.Record({ fee: Tokens, from: B, allowance_e8s: IDL.Int, allowance: Tokens, expected_allowance: IDL.Opt(Tokens), expires_at: IDL.Opt(Ts), spender: B }),
    Burn: IDL.Record({ from: B, amount: Tokens, spender: IDL.Opt(B) }),
    Mint: IDL.Record({ to: B, amount: Tokens }),
    Transfer: IDL.Record({ to: B, fee: Tokens, from: B, amount: Tokens, spender: IDL.Opt(IDL.Vec(IDL.Nat8)) }),
  });
  const Block = IDL.Record({ transaction: IDL.Record({ memo: IDL.Nat64, icrc1_memo: IDL.Opt(B), operation: IDL.Opt(Op), created_at_time: Ts }), timestamp: Ts, parent_hash: IDL.Opt(B) });
  return IDL.Service({
    query_blocks: IDL.Func([IDL.Record({ start: IDL.Nat64, length: IDL.Nat64 })], [IDL.Record({ chain_length: IDL.Nat64, first_block_index: IDL.Nat64, blocks: IDL.Vec(Block), certificate: IDL.Opt(B), archived_blocks: IDL.Vec(IDL.Reserved) })], ['query']),
    icrc1_total_supply: IDL.Func([], [IDL.Nat], ['query']),
  });
};
async function ledgerLive(env: Env, id: string, n = 100) {
  const agent = await agentFuer(env);
  const hex = (b: any) => Array.from(b as Iterable<number>, x => x.toString(16).padStart(2, '0')).join('');
  if (id === ICP_LEDGER) {
    const a: any = Actor.createActor(icpLedgerIdl, { agent, canisterId: id });
    const head = await a.query_blocks({ start: 0n, length: 0n }), len = head.chain_length;
    const r = await a.query_blocks({ start: len > BigInt(n) ? len - BigInt(n) : 0n, length: BigInt(n) });
    const tx = r.blocks.map((b: any, i: number) => {
      const [k, d]: [string, any] = Object.entries(b.transaction.operation[0] ?? { none: {} })[0] as any;
      return { id: String(r.first_block_index + BigInt(i)), t: Number(b.timestamp.timestamp_nanos / 1_000_000n), op: k.toLowerCase(), from: d.from ? hex(d.from) : null, to: d.to ? hex(d.to) : d.spender ? hex(d.spender) : null, amount: String((d.amount ?? d.allowance)?.e8s ?? 0) };
    });
    return { log_length: Number(len), supply: String(await a.icrc1_total_supply()), tx: tx.reverse() };
  }
  const a: any = Actor.createActor(icrcLedgerIdl, { agent, canisterId: id });
  const head = await a.get_transactions({ start: 0n, length: 0n }), len = head.log_length;
  const r = await a.get_transactions({ start: len > BigInt(n) ? len - BigInt(n) : 0n, length: BigInt(n) });
  const tx = icrcIndexTx(r.transactions.map((x: any, i: number) => ({ id: r.first_index + BigInt(i), transaction: x })));
  return { log_length: Number(len), supply: String(await a.icrc1_total_supply()), tx: tx.reverse() };
}

// Blöcke eines Ledgers ab `next` lesen. ICRC: get_transactions, ältere Blöcke über den Archiv-Callback. ICP: query_blocks
// (nur Blöcke im Ledger selbst; für ICP zählen wir nur ab Start des Indexers, die liegen dort).
const icrcRangeIdl = ({ IDL }: any) => {
  const Req = IDL.Record({ start: IDL.Nat, length: IDL.Nat }), Tx = icrcTxType(IDL);
  const Cb = IDL.Func([Req], [IDL.Record({ transactions: IDL.Vec(Tx) })], ['query']);
  return IDL.Service({ get_transactions: IDL.Func([Req], [IDL.Record({ log_length: IDL.Nat, first_index: IDL.Nat, transactions: IDL.Vec(Tx),
    archived_transactions: IDL.Vec(IDL.Record({ start: IDL.Nat, length: IDL.Nat, callback: Cb })) })], ['query']) });
};
async function readBlocks(agent: HttpAgent, id: string, next: bigint, n: bigint): Promise<{ rows: TokenTx[]; end: bigint; len: bigint; lost?: bigint }> {
  if (id === ICP_LEDGER) {
    const a: any = Actor.createActor(icpLedgerIdl, { agent, canisterId: id });
    const r = await a.query_blocks({ start: next, length: n });
    const hex = (b: any) => Array.from(b as Iterable<number>, x => x.toString(16).padStart(2, '0')).join('');
    const rows = r.blocks.map((b: any, i: number) => {
      const [k, d]: [string, any] = Object.entries(b.transaction.operation[0] ?? { none: {} })[0] as any;
      return { id: String(r.first_block_index + BigInt(i)), t: Number(b.timestamp.timestamp_nanos / 1_000_000n), op: k.toLowerCase(), from: d.from ? hex(d.from) : null, to: d.to ? hex(d.to) : null, amount: String((d.amount ?? d.allowance)?.e8s ?? 0) };
    });
    // Liegt `next` schon im Archiv, springen wir an den Anfang der Blöcke im Ledger (nur Zählung, kein Verlust für ICP-Konten: die hat der ICP-Index).
    return { rows, end: r.blocks.length ? r.first_block_index + BigInt(r.blocks.length) : r.first_block_index > next ? r.first_block_index : next, len: r.chain_length };
  }
  const a: any = Actor.createActor(icrcRangeIdl, { agent, canisterId: id });
  const r = await a.get_transactions({ start: next, length: n });
  const rows: TokenTx[] = [];
  for (const arc of r.archived_transactions) {
    const [p, method] = arc.callback;
    const cb: any = Actor.createActor(({ IDL }: any) => IDL.Service({ [method]: IDL.Func([IDL.Record({ start: IDL.Nat, length: IDL.Nat })], [IDL.Record({ transactions: IDL.Vec(icrcTxType(IDL)) })], ['query']) }), { agent, canisterId: p });
    // Archiv-Canister ohne Programm (z. B. QUOKKA rvdph-...): diese Blöcke sind on-chain verloren, überspringen und melden.
    const x = await cb[method]({ start: arc.start, length: arc.length }).catch(() => null);
    if (!x) return { rows: [], end: arc.start + arc.length, len: r.log_length, lost: arc.length };
    rows.push(...icrcIndexTx(x.transactions.map((t: any, i: number) => ({ id: arc.start + BigInt(i), transaction: t }))));
  }
  rows.push(...icrcIndexTx(r.transactions.map((t: any, i: number) => ({ id: r.first_index + BigInt(i), transaction: t }))));
  rows.sort((a, b) => Number(BigInt(a.id) - BigInt(b.id)));
  // Nur lückenlos ab `next` übernehmen, sonst beim nächsten Lauf weiter.
  let end = next; const keep: TokenTx[] = [];
  for (const x of rows) { if (BigInt(x.id) !== end) break; keep.push(x); end++; }
  return { rows: keep, end, len: r.log_length };
}

// Ein Ledger ein Stück weiter lesen. full: Zeilen speichern (Ledger ohne Index), sonst nur Tageszahlen.
export async function indexLedger(env: Env, id: string, maxBlocks = 20_000) {
  const agent = await agentFuer(env);
  const l: any = await env.DB.prepare(`SELECT l.decimals, m.index_id, m.api, m.log_length, s.next, s.full FROM ledgers l LEFT JOIN ledger_meta m ON m.id=l.id
    LEFT JOIN ledger_scan s ON s.id=l.id WHERE l.id=?`).bind(id).first();
  if (!l || !['get_transactions', 'query_blocks'].includes(l.api)) return { skipped: l?.api ?? 'unbekannt' };
  let next: bigint, full = l.full;
  if (l.next == null) {
    // Erster Lauf: ohne Index ab Block 0 (alles speichern), mit Index ab heute (nur zählen; Verlauf davor aus dem Abzug).
    const max = Number(env.TOKEN_FULL_MAX) || Infinity;
    full = l.index_id || l.log_length > max ? 0 : 1;
    next = full ? 0n : (await readBlocks(agent, id, 0n, 0n)).len;
  } else next = BigInt(l.next);
  const start = next, rows: TokenTx[] = [];
  let lost = 0n;
  for (let len = next + 1n; next < len && rows.length < maxBlocks;) {
    const r = await readBlocks(agent, id, next, 2000n);
    len = r.len;
    if (r.end === next) break;
    rows.push(...r.rows); next = r.end; lost += r.lost ?? 0n;
  }
  const sql = full ? inserts('INSERT OR IGNORE INTO token_tx (ledger,id,t,op,from_acc,to_acc,amount)', rows.map(r => [id, Number(r.id), r.t, r.op, r.from, r.to, r.amount])) : [];
  sql.push(...tokenDaily(rows, l.decimals).map(d => `INSERT INTO token_daily (id,day,tx,volume) VALUES (${q(id)},${d.day},${d.tx},${d.volume})
    ON CONFLICT (id,day) DO UPDATE SET tx=tx+excluded.tx, volume=volume+excluded.volume;`));
  sql.push(`INSERT OR REPLACE INTO ledger_scan (id,next,full,t) VALUES (${q(id)},${Number(next)},${full},${Date.now()});`);
  const res = await env.DB.batch(sql.map(x => env.DB.prepare(x)));
  if (lost) console.log(id, 'Blöcke im Archiv nicht lesbar:', String(lost));
  return { full: !!full, from: Number(start), to: Number(next), rows: rows.length, lost: Number(lost), written: res.reduce((n, r) => n + (r.meta.rows_written ?? 0), 0), gelesen: res.reduce((n, r) => n + (r.meta.rows_read ?? 0), 0) };
}

// ICNaming-Name (z. B. hankolious.ic) per Reverse-Lookup, wie nftGeek. Fehler heißt: kein Name.
const icNamingIdl = ({ IDL }: any) => IDL.Service({ reverse_resolve_principal: IDL.Func([IDL.Principal],
  [IDL.Variant({ Ok: IDL.Opt(IDL.Text), Err: IDL.Record({ code: IDL.Nat32, message: IDL.Text }) })], ['query']) });
// Vorwärts: Name (hankolious.ic) zum Principal, für die Suche. Kleinbuchstaben, sonst findet ICNaming nichts.
const icNamingFwdIdl = ({ IDL }: any) => IDL.Service({ get_record_value: IDL.Func([IDL.Text],
  [IDL.Variant({ Ok: IDL.Vec(IDL.Tuple(IDL.Text, IDL.Text)), Err: IDL.Record({ code: IDL.Nat32, message: IDL.Text }) })], ['query']) });
async function icNamingPrincipal(env: Env, name: string): Promise<string | null> {
  try {
    const agent = await agentFuer(env);
    const r: any = await (Actor.createActor(icNamingFwdIdl, { agent, canisterId: 'fi3lu-jyaaa-aaaam-aafoa-cai' }) as any).get_record_value(name.toLowerCase());
    const p = (r.Ok ?? []).find(([k]: [string]) => k === 'principal.icp')?.[1];
    return p && isPrincipal(p) ? p : null;
  } catch { return null; }
}
async function icNaming(env: Env, p: string): Promise<string | null> {
  try {
    const agent = await agentFuer(env);
    const r: any = await (Actor.createActor(icNamingIdl, { agent, canisterId: 'fi3lu-jyaaa-aaaam-aafoa-cai' }) as any).reverse_resolve_principal(Principal.fromText(p));
    return r.Ok?.[0]?.trim() || null;
  } catch { return null; }
}

// Ledger einmal abtasten: Index-Canister (ICRC-106) und welche Abfrage die Blöcke liefert. Für /api/admin/ledgers.
async function probeLedgers(env: Env) {
  const agent = await agentFuer(env);
  const { results } = await env.DB.prepare('SELECT id FROM ledgers').all<any>();
  const i106 = ({ IDL }: any) => IDL.Service({ icrc106_get_index_principal: IDL.Func([], [IDL.Variant({ Ok: IDL.Principal, Err: IDL.Reserved })], ['query']) });
  const gt = ({ IDL }: any) => IDL.Service({ get_transactions: IDL.Func([IDL.Record({ start: IDL.Nat, length: IDL.Nat })], [IDL.Record({ log_length: IDL.Nat })], ['query']) });
  const i3 = ({ IDL }: any) => IDL.Service({ icrc3_get_blocks: IDL.Func([IDL.Vec(IDL.Record({ start: IDL.Nat, length: IDL.Nat }))], [IDL.Record({ log_length: IDL.Nat })], ['query']) });
  const rows = await Promise.all(results.map(async ({ id }) => {
    let index_id: string | null = id === ICP_LEDGER ? ICP_INDEX : null, api = 'none', n: bigint | null = null;
    if (!index_id) try { const r: any = await (Actor.createActor(i106, { agent, canisterId: id }) as any).icrc106_get_index_principal(); index_id = r.Ok?.toText() ?? null; } catch { /* kein ICRC-106 */ }
    if (id === ICP_LEDGER) { n = (await (Actor.createActor(icpLedgerIdl, { agent, canisterId: id }) as any).query_blocks({ start: 0n, length: 0n })).chain_length; api = 'query_blocks'; }
    else try { n = (await (Actor.createActor(gt, { agent, canisterId: id }) as any).get_transactions({ start: 0n, length: 0n })).log_length; api = 'get_transactions'; } catch {
      try { n = (await (Actor.createActor(i3, { agent, canisterId: id }) as any).icrc3_get_blocks([{ start: 0n, length: 0n }])).log_length; api = 'icrc3'; } catch { /* kein ICRC-Ledger */ }
    }
    return [id, index_id, api, n == null ? null : Number(n), Date.now()];
  }));
  await env.DB.batch(inserts('INSERT OR REPLACE INTO ledger_meta (id,index_id,api,log_length,checked)', rows).map(x => env.DB.prepare(x)));
  return { ledgers: rows.length, index: rows.filter(r => r[1]).length, get_transactions: rows.filter(r => r[2] === 'get_transactions').length, icrc3: rows.filter(r => r[2] === 'icrc3').length };
}

// Query ohne Argumente, Antwort mit dem eigenen Decoder.
const extQuery = async (agent: HttpAgent, cid: string, methodName: string) => {
  const r: any = await agent.query(cid, { methodName, arg: new Uint8Array([68, 73, 68, 76, 0, 0]) });
  if (r.status !== 'replied') throw new Error(`${methodName}: ${r.reject_message ?? r.status}`);
  return decode(r.reply.arg)[0];
};
const tryCall = async <T>(p: Promise<T>): Promise<T | null> => { try { return await p; } catch (e) { console.error(String(e).slice(0, 300)); return null; } };

// Eine Sammlung vom Mainnet holen (nur Query-Calls) und in D1 schreiben. Gibt gezählte Zeilen zurück.
// nurMarkt: nur Listings und Verkäufe (zwei Query-Calls), für den Live-Feed. Besitzer bleiben beim vollen Lauf.
export async function indexCollection(env: Env, cid: string, iface: string, nurMarkt = false) {
  const agent = await agentFuer(env);
  const now = Date.now();
  const sql: string[] = [];
  let owners: { token: number; account: string; principal: string | null }[] | null = null;
  let listings: ReturnType<typeof extListings> | null = null;
  let sales: ReturnType<typeof extSales> = [];

  if (iface === 'EXT') {
    // Eigener Decoder statt Actor: @icp-sdk brauchte für große Antworten in der Cloud bis 28 s CPU (src/candid.ts).
    // Er liest beide EXT-Formen (Token als Text oder Index, Verkäufer als Principal oder Account-ID).
    const [reg, lst, txs] = await Promise.all([nurMarkt ? null : tryCall(extQuery(agent, cid, 'getRegistry')),
      tryCall(extQuery(agent, cid, 'listings')), tryCall(extQuery(agent, cid, 'transactions'))]);
    if (reg) owners = (reg as any[]).map(([t, acc]) => ({ token: Number(t), account: acc, principal: null }));
    if (lst) listings = extListings(lst as any[]);
    if (txs) sales = extSales(cid, txs as any[]);
  } else if (iface === 'ICRC7') {
    const a: any = Actor.createActor(icrc7, { agent, canisterId: cid });
    const tokens: bigint[] = [];
    for (let prev: bigint[] = []; ;) {
      const page: bigint[] | null = await tryCall(a.icrc7_tokens(prev, []));
      if (!page?.length) break;
      tokens.push(...page);
      prev = [page[page.length - 1]];
    }
    owners = [];
    for (let i = 0; i < tokens.length; i += 100) {
      const chunk = tokens.slice(i, i + 100);
      owners.push(...icrc7Owners(chunk, (await tryCall(a.icrc7_owner_of(chunk))) ?? []));
    }
  } else {
    await env.DB.prepare('UPDATE collections SET indexed_at=? WHERE id=?').bind(now, cid).run();
    return { skipped: iface };
  }

  if (owners) {
    // Besitzerwechsel gegen den letzten Stand. Beim allerersten Lauf einer Sammlung gibt es keinen Vergleich.
    const before = new Map(((await env.DB.prepare('SELECT token, account FROM owners WHERE cid=?').bind(cid).all<any>()).results).map(r => [r.token, r.account]));
    if (before.size) sql.push(...inserts('INSERT OR IGNORE INTO transfers (cid,token,t,from_acc,to_acc)',
      ownerChanges(before, owners).map(c => [cid, c.token, now, c.from, c.to])));
    // Nur Geändertes schreiben: alles neu schreiben kostete bei 10.000 NFTs über 20 s CPU (Cloudflare-Limit 30 s).
    // Upsert statt Löschen: nftGeek kannte zu vielen Account-IDs den Principal, der bleibt, solange der Besitzer gleich ist.
    const jetzt = new Set(owners.map(o => o.token)), neu = owners.filter(o => before.get(o.token) !== o.account);
    sql.push(...inserts('INSERT INTO owners (cid,token,account,principal,seen)', neu.map(o => [cid, o.token, o.account, o.principal, now]))
      .map(s => s.replace(/;$/, ` ON CONFLICT (cid,token) DO UPDATE SET principal=CASE WHEN owners.account=excluded.account
        THEN coalesce(excluded.principal, owners.principal) ELSE excluded.principal END, account=excluded.account, seen=excluded.seen;`)),
      ...[...before.keys()].filter(t => !jetzt.has(t)).map(t => `DELETE FROM owners WHERE cid='${cid}' AND token=${Number(t)};`));
  }
  const usd = (await env.DB.prepare('SELECT usd FROM rates WHERE t > ? ORDER BY t DESC LIMIT 1').bind(now - 36e5).first<any>())?.usd as number | undefined;
  let f: bigint | null = null;
  if (listings) {
    f = floor(listings, BigInt(now) * 1_000_000n);
    // Ereignisse gegen den letzten Stand. Beim ersten Lauf einer Sammlung gibt es keinen Vergleich.
    const prev = (await env.DB.prepare('SELECT token, price, seller, t FROM listings WHERE cid=?').bind(cid).all<any>()).results;
    if (prev.length) {
      // Zeit des letzten Laufs mit Listings (sellers ist sonst NULL). listings.t taugt nicht: Unverändertes behält seine alte Zeit.
      const since = (await env.DB.prepare('SELECT t FROM stats_history WHERE cid=? AND sellers IS NOT NULL ORDER BY t DESC LIMIT 1').bind(cid).first<any>())?.t
        ?? Math.max(...prev.map(r => r.t));
      const ev = listingEvents(new Map(prev.map(r => [r.token, r.price])), listings, new Set(sales.filter(x => x.t >= since).map(x => x.token)));
      const old = (await env.DB.prepare('SELECT floor FROM collections WHERE id=?').bind(cid).first<any>())?.floor;
      if (f !== null && old && Number(f) !== old) ev.push({ token: listings.find(l => l.price === f)!.token, kind: 'floor', price: Number(f), old } as any);
      sql.push(...inserts('INSERT INTO events (cid,token,t,kind,price,old)', ev.map(e => [cid, e.token, now, e.kind, e.price, e.old])));
    }
    // Nur Geändertes schreiben: alles löschen und neu schreiben waren 45 Mio. D1-Zeilen am Tag (50 Mio. im Monat sind im Plan).
    const { neu, weg } = listingDiff(prev as any[], listings);
    sql.push(...(weg.length ? [`DELETE FROM listings WHERE cid='${cid}' AND token IN (${weg.map(Number).join(',')});`] : []),
      ...inserts('INSERT OR REPLACE INTO listings (cid,token,price,seller,t)', neu.map(l => [cid, l.token, Number(l.price), l.seller, now])));
    if (f !== null) sql.push(`INSERT OR REPLACE INTO floor_history (cid,t,o,h,l,c) VALUES ('${cid}',${now},${f},${f},${f},${f});`);
  }
  // Nur Verkäufe ab dem letzten bekannten (gleiche Zeit zur Sicherheit mit, Doppelte fängt OR IGNORE).
  const bis = (await env.DB.prepare('SELECT max(t) t FROM sales WHERE cid=?').bind(cid).first<any>())?.t ?? 0;
  sales = sales.filter(s => s.t >= bis);
  // USD nur für Verkäufe der letzten 24 h, ältere kennt der aktuelle Kurs nicht.
  sql.push(...inserts('INSERT OR IGNORE INTO sales (cid,token,t,price,price_usd,buyer,seller,src)', sales.map(s => [cid, s.token, s.t, s.price,
    usd && s.t > now - 864e5 ? usdE4(s.price, usd) : null, s.buyer, s.seller, 'indexer'])));
  // Kennzahlen aus den eigenen Tabellen, damit Archiv und neue Daten zusammenpassen.
  sql.push(`INSERT OR REPLACE INTO market_scan (cid,t) VALUES ('${cid}',${now});`);
  sql.push(`UPDATE collections SET ${nurMarkt ? 'id=id' : `indexed_at=${now}`}
    ${owners ? `, supply=(SELECT count(*) FROM owners WHERE cid='${cid}'), holders=(SELECT count(DISTINCT account) FROM owners WHERE cid='${cid}')` : ''}
    ${listings ? `, listed=${listings.length}, floor=${f ?? 'NULL'}, floor_usd=${f !== null && usd ? usdE4(Number(f), usd) : 'NULL'}` : ''}
    , sales=(SELECT count(*) FROM sales WHERE cid='${cid}'), volume=(SELECT sum(price) FROM sales WHERE cid='${cid}'),
    first_sale=(SELECT min(t) FROM sales WHERE cid='${cid}'), last_sale=(SELECT max(t) FROM sales WHERE cid='${cid}')
    WHERE id='${cid}';`);
  sql.push(`INSERT OR REPLACE INTO stats_history (cid,t,supply,holders,listed,sellers,floor) SELECT id, ${now}, supply, holders, listed,
    ${listings ? new Set(listings.map(l => l.seller)).size : 'NULL'}, floor FROM collections WHERE id='${cid}';`);
  // cid ist oben als Principal geprüft, deshalb direkt im SQL.
  const res = await env.DB.batch(sql.map(s => env.DB.prepare(s)));
  const written = res.reduce((n, r) => n + (r.meta.rows_written ?? 0), 0);
  const gelesen = res.reduce((n, r) => n + (r.meta.rows_read ?? 0), 0);
  const newSales = sales.length ? res.filter((_, i) => sql[i].startsWith('INSERT OR IGNORE INTO sales')).reduce((n, r) => n + (r.meta.changes ?? 0), 0) : 0;
  const transfers = res.filter((_, i) => sql[i].startsWith('INSERT OR IGNORE INTO transfers')).reduce((n, r) => n + (r.meta.changes ?? 0), 0);
  return { owners: owners?.length ?? null, listings: listings?.length ?? null, floor: f?.toString() ?? null, sales: sales.length, newSales, transfers, written, gelesen };
}

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });
const isPrincipal = (s: string) => { try { Principal.fromText(s); return true; } catch { return false; } };

async function api(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const [, , what, id, sub] = url.pathname.split('/');
  const db = env.DB;
  const all = async (s: string, ...b: unknown[]) => (await db.prepare(s).bind(...b).all()).results;
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 500) || 500, 50_000);
  const offset = Number(url.searchParams.get('offset') ?? 0) || 0;

  if (req.method === 'POST' && what === 'telegram') {
    if (!env.TG_TOKEN || !env.TG_SECRET || req.headers.get('x-telegram-bot-api-secret-token') !== env.TG_SECRET) return json({ error: 'forbidden' }, 403);
    await tgUpdate(env, await req.json());
    return json({ ok: true });
  }
  if (req.method === 'POST' && what === 'admin') {
    if (!env.ADMIN_TOKEN || req.headers.get('authorization') !== `Bearer ${env.ADMIN_TOKEN}`) return json({ error: 'forbidden' }, 403);
    if (id === 'cron') return json(await cron(env));
    if (id === 'ledgers') return json(await probeLedgers(env));
    // Bot einrichten: Webhook auf SCOUT_URL/api/telegram mit Geheimnis, Befehlsliste.
    if (id === 'telegram') return json({
      webhook: await tg(env, 'setWebhook', { url: `${env.SCOUT_URL}/api/telegram`, secret_token: env.TG_SECRET, allowed_updates: ['message', 'my_chat_member'] }),
      commands: await tg(env, 'setMyCommands', { commands: Object.entries({ floor: 'Notify when a collection floor drops', listing: 'Notify on new listings up to a price', wallet: 'Notify on wallet buys, sales, transfers', feed: 'Every sale and listing of a collection (or all)', test: 'Send the latest sale, listing, removal',
        list: 'Show your notifications', del: 'Delete one notification', stop: 'Delete all notifications', help: 'How it works' }).map(([command, description]) => ({ command, description })) }),
      // Alles Englisch: die frühere deutsche Befehlsliste entfernen, Telegram zeigt dann die allgemeine.
      befehleDe: await tg(env, 'deleteMyCommands', { language_code: 'de' }),
    });
    // Test in einen bekannten Chat schicken (chat, optional thread), z. B. nachdem der Bot in eine Gruppe kam.
    if (id === 'telegram-test') { const c = Number(url.searchParams.get('chat')), th = Number(url.searchParams.get('thread')) || null;
      await testSenden(env, c, th, (url.searchParams.get('lang') as Alert['lang']) ?? 'en'); return json({ ok: true, chat: c, thread: th }); }
    if (id === 'telegram-info') return json({ webhook: await tg(env, 'getWebhookInfo', {}), bot: (await tg(env, 'getMe', {})).result?.username });
    if (id === 'alarme') return json(await alarme(env));
    if (id === 'thumb') {
      // Vorschaubild ablegen: POST /api/admin/thumb?cid=..&token=.. mit WebP im Body.
      // Entweder je Token (cid, token) oder je Quelladresse (u = srcKey), wenn mehrere NFTs dasselbe Bild teilen.
      const c = url.searchParams.get('cid') ?? '', tk = url.searchParams.get('token') ?? '', u = url.searchParams.get('u') ?? '';
      const key = /^[0-9a-f]{32}$/.test(u) ? `u/${u}.webp` : isPrincipal(c) && /^\d+$/.test(tk) ? `${c}/${tk}.webp` : null;
      if (!env.THUMBS || !key) return json({ error: 'thumb' }, 400);
      await env.THUMBS.put(key, req.body, { httpMetadata: { contentType: 'image/webp' } });
      return json({ ok: true });
    }
    if (id === 'ledger') { const l = url.searchParams.get('id') ?? ''; return isPrincipal(l) ? json(await indexLedger(env, l, Number(url.searchParams.get('max') ?? 20000))) : json({ error: 'id' }, 400); }
    const cid = url.searchParams.get('cid') ?? '';
    if (!isPrincipal(cid)) return json({ error: 'cid' }, 400);
    if (id === 'add') {
      const iface = url.searchParams.get('interface') ?? 'EXT';
      if (!['EXT', 'ICRC7'].includes(iface)) return json({ error: 'interface' }, 400);
      await db.prepare('INSERT OR IGNORE INTO collections (id,name,alias,interface) VALUES (?,?,?,?)').bind(cid, url.searchParams.get('name') ?? cid, cid, iface).run();
    }
    const c: any = await db.prepare('SELECT interface FROM collections WHERE id=?').bind(cid).first();
    if (!c) return json({ error: 'unknown collection' }, 404);
    return json(await indexCollection(env, cid, c.interface));
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return json({ error: 'method' }, 405);

  if (what === 'thumb' && id === 'u' && /^[0-9a-f]{32}$/.test(sub ?? '')) {
    const o = await env.THUMBS?.get(`u/${sub}.webp`);
    if (!o) return new Response(null, { status: 404 });
    return new Response(o.body, { headers: { 'content-type': 'image/webp', 'cache-control': 'public, max-age=604800, immutable', etag: o.httpEtag } });
  }
  if (what === 'thumb' && id && isPrincipal(id) && /^\d+$/.test(sub ?? '')) {
    // Hat das NFT eine Bildadresse aus dem Abzug, liegt das Vorschaubild unter dieser Adresse (geteilt), sonst je Token.
    const m: any = await db.prepare('SELECT coalesce(thumb, url) src FROM media WHERE cid=? AND token=?').bind(id, Number(sub)).first();
    if (m?.src) {
      const u = await srcKey(m.src);
      if (await env.THUMBS?.head(`u/${u}.webp`)) return new Response(null, { status: 302, headers: { location: `/api/thumb/u/${u}`, 'cache-control': 'public, max-age=86400' } });
    }
    const o = await env.THUMBS?.get(`${id}/${sub}.webp`);
    // Kein Vorschaubild: 404, das Frontend nimmt dann die Originalquelle.
    if (!o) return new Response(null, { status: 404, headers: { 'cache-control': 'public, max-age=600' } });
    return new Response(o.body, { headers: { 'content-type': 'image/webp', 'cache-control': 'public, max-age=604800', etag: o.httpEtag } });
  }
  if (what === 'img' && id && isPrincipal(id) && /^\d+$/.test(sub ?? '')) {
    // Nur als Rückfall, wenn das Gateway scheitert. Ergebnis im Cloudflare-Cache, damit jeder Canister einmal gefragt wird.
    const cache = (caches as any).default as Cache, key = new Request(`${url.origin}${url.pathname}?v=2`); // v=2: alte Einträge ohne Sicherheits-Header nicht mehr treffen
    const hit = await cache.match(key);
    if (hit) return hit;
    const res = await image(env, id, Number(sub)).catch(() => new Response('not found', { status: 404 }));
    if (res.ok || res.status === 302) await cache.put(key, res.clone());
    return res;
  }
  if (what === 'market') {
    // Zeitraum: 24h, 7d, 30d oder all. Veränderung je Sammlung gegen den gleich langen Zeitraum davor.
    const span = ({ '24h': 1, '7d': 7, '30d': 30 } as Record<string, number>)[url.searchParams.get('range') ?? '24h'];
    const now = Date.now(), since = span ? now - span * 864e5 : 0, prev = span ? since - span * 864e5 : 0;
    const S = `SELECT s.cid, c.name, c.interface, s.token, s.t, s.price, s.price_usd, s.buyer, s.seller, m.thumb, m.url media
      FROM sales s JOIN collections c ON c.id=s.cid LEFT JOIN media m ON m.cid=s.cid AND m.token=s.token WHERE s.t >= ?`;
    const [totals, period, top, low, buyers, sellers, collections] = await Promise.all([
      db.prepare('SELECT count(*) sales, sum(price) volume, sum(price_usd) volume_usd FROM sales').first(),
      db.prepare('SELECT count(*) sales, sum(price) volume, count(DISTINCT buyer) buyers, count(DISTINCT seller) sellers FROM sales WHERE t >= ?').bind(since).first(),
      all(`${S} ORDER BY s.price DESC LIMIT 12`, since),
      all(`${S} AND s.price > 0 ORDER BY s.price ASC LIMIT 6`, since),
      all('SELECT buyer who, count(*) n, sum(price) volume FROM sales WHERE t >= ? GROUP BY buyer ORDER BY volume DESC LIMIT 8', since),
      all('SELECT seller who, count(*) n, sum(price) volume FROM sales WHERE t >= ? GROUP BY seller ORDER BY volume DESC LIMIT 8', since),
      all(`SELECT s.cid id, c.name, c.interface, c.floor, c.supply, count(*) sales, sum(s.price) volume, count(DISTINCT s.buyer) buyers,
          (SELECT sum(price) FROM sales p WHERE p.cid=s.cid AND p.t >= ?2 AND p.t < ?1) prev_volume,
          (SELECT thumb FROM media m WHERE m.cid=s.cid AND m.thumb IS NOT NULL LIMIT 1) cover,
          (SELECT min(token) FROM owners o WHERE o.cid=s.cid) first_token
        FROM sales s JOIN collections c ON c.id=s.cid WHERE s.t >= ?1 GROUP BY s.cid ORDER BY volume DESC LIMIT 25`, since, prev),
    ]);
    return json({ now, since, totals, period, top, low, buyers, sellers, collections });
  }
  // Live-Feed wie bei nftGeek: Verkäufe plus Listing-Ereignisse, neueste zuerst.
  if (what === 'rate') return json(await db.prepare('SELECT t, usd FROM rates ORDER BY t DESC LIMIT 1').first() ?? {});
  if (what === 'live') {
    // Optional nur Merkliste: cids (Sammlungen) und wallets (Principal oder Account-ID), je höchstens 50, geprüft und dann ins SQL.
    const liste = (k: string) => (url.searchParams.get(k) ?? '').split(',').filter(Boolean).slice(0, 50);
    const cids = liste('cids').filter(isPrincipal);
    const ws = liste('wallets').flatMap(w => /^[0-9a-f]{64}$/i.test(w) ? [w.toLowerCase()] : isPrincipal(w) ? [w, accountId(w)] : []);
    const filter = url.searchParams.has('cids') || url.searchParams.has('wallets');
    const inn = (xs: string[]) => `(${xs.map(q).join(',') || 'NULL'})`;
    const ev = filter ? `WHERE cid IN ${inn(cids)}` : '';
    const sa = filter ? `WHERE cid IN ${inn(cids)} OR buyer IN ${inn(ws)} OR seller IN ${inn(ws)}` : '';
    return json(await all(`SELECT e.*, c.name, c.interface, m.thumb, m.url media FROM (
      SELECT cid, token, t, kind, price, old, NULL buyer, NULL seller FROM (SELECT * FROM events ${ev} ORDER BY t DESC LIMIT ?1)
      UNION ALL SELECT cid, token, t, 'sold', price, NULL, buyer, seller FROM (SELECT * FROM sales ${sa} ORDER BY t DESC LIMIT ?1)
    ) e JOIN collections c ON c.id=e.cid LEFT JOIN media m ON m.cid=e.cid AND m.token=e.token ORDER BY e.t DESC LIMIT ?1`, Math.min(limit, 500)));
  }
  if (what === 'feed') return json(await all(`SELECT s.cid, c.name, c.interface, s.token, s.t, s.price, s.price_usd, s.buyer, s.seller, m.thumb, m.url media
    FROM sales s JOIN collections c ON c.id=s.cid LEFT JOIN media m ON m.cid=s.cid AND m.token=s.token ORDER BY s.t DESC LIMIT ? OFFSET ?`, Math.min(limit, 1000), offset));
  if (what === 'daily') return json((await all(
    'SELECT t / 86400000 * 86400000 day, count(*) n, sum(price) volume FROM sales WHERE t >= ? GROUP BY day ORDER BY day', Date.now() - 730 * 864e5))
    .map((r: any) => [r.day, r.n, r.volume]));
  if (what === 'collections') return json(await all(
    `SELECT id,name,interface,supply,floor,listed,holders,volume,volume_usd,sales,last_sale,indexed_at,status,cycles,
       (SELECT count(*) FROM canisters k WHERE k.cid=c.id) bild_n, (SELECT count(*) FROM canisters k WHERE k.cid=c.id AND k.status<>'ok') bild_tot,
       (SELECT min(token) FROM owners o WHERE o.cid=c.id) first_token,
       (SELECT thumb FROM media m WHERE m.cid=c.id AND m.thumb IS NOT NULL LIMIT 1) cover
     FROM collections c ORDER BY volume DESC NULLS LAST`));
  if (what === 'collection' && id) {
    if (!sub) {
      const c = await db.prepare(`SELECT *, (SELECT min(token) FROM owners o WHERE o.cid=c.id) first_token,
        (SELECT thumb FROM media m WHERE m.cid=c.id AND m.thumb IS NOT NULL LIMIT 1) cover FROM collections c WHERE id=?`).bind(id).first();
      if (!c) return json({ error: 'not found' }, 404);
      const primary = await db.prepare('SELECT count(*) n, sum(price) volume FROM primary_sales WHERE cid=?').bind(id).first();
      const canister = (await db.prepare('SELECT canister, status, cycles, t FROM canisters WHERE cid=? ORDER BY canister').bind(id).all()).results;
      return json({ ...c, primary, canister });
    }
    if (sub === 'holders') return json(await all(
      'SELECT account, max(principal) principal, count(*) tokens FROM owners WHERE cid=? GROUP BY account ORDER BY tokens DESC LIMIT ? OFFSET ?', id, limit, offset));
    if (sub === 'sales') return json(await all('SELECT x.token,t,price,price_usd,buyer,seller,m.thumb,m.url media FROM sales x LEFT JOIN media m ON m.cid=x.cid AND m.token=x.token WHERE x.cid=? ORDER BY t DESC LIMIT ? OFFSET ?', id, limit, offset));
    if (sub === 'listings') return json(await all('SELECT x.token,price,round(price * (SELECT usd FROM rates ORDER BY t DESC LIMIT 1) / 1e4) price_usd,seller,m.thumb,m.url media FROM listings x LEFT JOIN media m ON m.cid=x.cid AND m.token=x.token WHERE x.cid=? ORDER BY price LIMIT ? OFFSET ?', id, limit, offset));
    if (sub === 'snapshot') return json(await all('SELECT x.token,account,principal,m.thumb,m.url media FROM owners x LEFT JOIN media m ON m.cid=x.cid AND m.token=x.token WHERE x.cid=? ORDER BY x.token LIMIT ? OFFSET ?', id, limit, offset));
    if (sub === 'floor') return json((await all('SELECT t,c FROM floor_history WHERE cid=? ORDER BY t', id)).map((r: any) => [r.t, r.c]));
    if (sub === 'primary') return json(await all('SELECT t,price,price_usd,buyer,seller,tokens FROM primary_sales WHERE cid=? ORDER BY t DESC LIMIT ? OFFSET ?', id, limit, offset));
    if (sub === 'nfts') return json(await all(`SELECT o.token, o.account, o.principal, l.price, m.thumb, m.url media FROM owners o
      LEFT JOIN listings l ON l.cid=o.cid AND l.token=o.token LEFT JOIN media m ON m.cid=o.cid AND m.token=o.token
      WHERE o.cid=? ORDER BY l.price IS NULL, l.price, o.token LIMIT ? OFFSET ?`, id, limit, offset));
    if (sub === 'stats') {
      // Tagesreihen: Verkäufe aus sales, Halter/Listings aus dem Archiv-Verlauf plus den Indexer-Läufen (letzter Wert je Tag).
      const S = 'SELECT x.token,t,price,price_usd,buyer,seller,m.thumb,m.url media FROM sales x LEFT JOIN media m ON m.cid=x.cid AND m.token=x.token WHERE x.cid=?';
      const [daily, charts, hist, top, low] = await Promise.all([
        all('SELECT t / 86400000 * 86400000 day, count(*) n, sum(price) volume FROM sales WHERE cid=? GROUP BY day ORDER BY day', id),
        all('SELECT kind, day, v FROM charts WHERE id=? ORDER BY day', id),
        all(`SELECT t / 86400000 * 86400000 day, holders, listed, sellers FROM stats_history h WHERE cid=?1
          AND t = (SELECT max(t) FROM stats_history g WHERE g.cid=?1 AND g.t / 86400000 = h.t / 86400000) ORDER BY day`, id),
        all(`${S} ORDER BY price DESC LIMIT 10`, id),
        all(`${S} AND price > 0 ORDER BY price ASC LIMIT 10`, id),
      ]);
      const reihe = (kind: string) => {
        const m = new Map<number, number>();
        for (const r of charts as any[]) if (r.kind === kind) m.set(r.day, r.v);
        for (const r of hist as any[]) if (r[kind] != null) m.set(r.day, r[kind]);
        return [...m].sort((a, b) => a[0] - b[0]);
      };
      return json({ daily: (daily as any[]).map(r => [r.day, r.n, r.volume]), holders: reihe('holders'), listed: reihe('listed'), sellers: reihe('sellers'), top, low });
    }
  }
  if (what === 'token' && id && /^\d+$/.test(sub ?? '')) {
    const t = Number(sub);
    const [c, owner, listing, media, history] = await Promise.all([
      db.prepare('SELECT id,name,interface,floor,supply,sales FROM collections WHERE id=?').bind(id).first(),
      db.prepare('SELECT account,principal FROM owners WHERE cid=? AND token=?').bind(id, t).first(),
      db.prepare('SELECT price,seller,t FROM listings WHERE cid=? AND token=?').bind(id, t).first(),
      db.prepare('SELECT thumb,url media FROM media WHERE cid=? AND token=?').bind(id, t).first(),
      all('SELECT t,price,price_usd,buyer,seller FROM sales WHERE cid=? AND token=? ORDER BY t DESC', id, t),
    ]);
    if (!c) return json({ error: 'not found' }, 404);
    return json({ collection: c, token: t, owner, listing, ...(media ?? {}), history });
  }
  if (what === 'tokens') return json(await all(`SELECT l.id, l.symbol, l.name, l.decimals, m.index_id, m.api, m.log_length, s.holders, s.tx archived_tx
    FROM ledgers l LEFT JOIN ledger_meta m ON m.id=l.id LEFT JOIN ledger_stats s ON s.id=l.id ORDER BY coalesce(m.log_length, s.tx, 0) DESC`));
  if (what === 'ledger' && id && isPrincipal(id)) {
    const l: any = await db.prepare(`SELECT l.*, m.index_id, m.api, s.holders, s.tx archived_tx, s.t archived_at FROM ledgers l
      LEFT JOIN ledger_meta m ON m.id=l.id LEFT JOIN ledger_stats s ON s.id=l.id WHERE l.id=?`).bind(id).first();
    if (!l) return json({ error: 'not found' }, 404);
    const [charts, top, live] = await Promise.all([
      all('SELECT kind, day, v FROM charts WHERE id=? ORDER BY day', id),
      all('SELECT rank, account, amount FROM token_holders WHERE ledger=? ORDER BY rank LIMIT 500', id),
      ledgerLive(env, id).catch(e => ({ error: String(e).slice(0, 200) })),
    ]);
    const daily = await all('SELECT day, tx, volume FROM token_daily WHERE id=? ORDER BY day', id);
    const reihe = (k: string) => {
      const m = new Map((charts as any[]).filter(r => r.kind === k).map(r => [r.day, r.v]));
      // Eigene Zählung erst ab dem Tag nach dem Abzug, sonst doppelt.
      const ab = Math.max(0, ...m.keys()) + 864e5;
      if (k === 'tx' || k === 'volume') for (const d of daily as any[]) if (d.day >= ab || !m.size) m.set(d.day, (m.get(d.day) ?? 0) + d[k]);
      return [...m].sort((a, b) => a[0] - b[0]);
    };
    return json({ ...l, charts: { tx: reihe('tx'), volume: reihe('volume'), uniques: reihe('uniques'), accounts_new: reihe('accounts_new') }, top, live });
  }
  if (what === 'snapshot') {
    // Halter über mehrere Sammlungen (z. B. für Airdrops): je Konto die Anzahl je Sammlung.
    const ids = (url.searchParams.get('ids') ?? '').split(',').filter(isPrincipal).slice(0, 20);
    if (!ids.length) return json({ error: 'ids' }, 400);
    const rows = await all(`SELECT account, max(principal) principal, cid, count(*) n FROM owners WHERE cid IN (${ids.map(() => '?').join(',')})
      GROUP BY account, cid`, ...ids);
    const m = new Map<string, any>();
    for (const r of rows as any[]) {
      const x = m.get(r.account) ?? { account: r.account, principal: r.principal, total: 0, per: {} };
      x.per[r.cid] = r.n; x.total += r.n; x.principal ??= r.principal; m.set(r.account, x);
    }
    return json([...m.values()].sort((a, b) => b.total - a.total));
  }
  if (what === 'name' && id) {
    const name = /\.ic$/i.test(id) ? id : id + '.ic';
    return json({ name: name.toLowerCase(), principal: await icNamingPrincipal(env, name) });
  }
  if (what === 'wallet' && id) {
    // Principal oder Account-ID. Beim Principal auch die Account-ID des Standard-Subaccounts suchen.
    const principal = isPrincipal(id) ? id : null, acc = principal ? accountId(id) : id.toLowerCase();
    if (sub === 'tokentx') {
      const cache = (caches as any).default as Cache, key = new Request(url.toString());
      const hit = await cache.match(key);
      if (hit) return hit;
      const res = new Response(JSON.stringify(await tokenTxs(env, principal, acc)), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
      await cache.put(key, res.clone());
      return res;
    }
    if (sub === 'tokens') {
      // 117 Ledger dauern lokal ~12 s, deshalb 5 Minuten im Cache.
      const cache = (caches as any).default as Cache, key = new Request(url.toString());
      const hit = await cache.match(key);
      if (hit) return hit;
      const res = new Response(JSON.stringify(await balances(env, principal, acc)), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
      await cache.put(key, res.clone());
      return res;
    }
    const W = '(?1, ?2)';
    const [name, tokens, activity, bought, sold, listed, primary] = await Promise.all([
      principal ? icNaming(env, principal) : null,
      all(`SELECT o.cid, o.token, c.name, c.interface, c.floor, m.thumb, m.url media FROM owners o JOIN collections c ON c.id=o.cid
        LEFT JOIN media m ON m.cid=o.cid AND m.token=o.token WHERE o.account IN ${W} OR o.principal=?1 ORDER BY c.floor DESC NULLS LAST, o.cid, o.token LIMIT 5000`, id, acc),
      all(`SELECT s.cid, c.name, c.interface, s.token, s.t, s.price, s.price_usd, s.buyer, s.seller, CASE WHEN s.buyer IN ${W} THEN 'Kauf' ELSE 'Verkauf' END kind
        FROM sales s JOIN collections c ON c.id=s.cid WHERE s.buyer IN ${W} OR s.seller IN ${W} ORDER BY s.t DESC LIMIT 2000`, id, acc),
      db.prepare(`SELECT count(*) n, sum(price) volume, sum(price_usd) volume_usd FROM sales WHERE buyer IN ${W}`).bind(id, acc).first(),
      db.prepare(`SELECT count(*) n, sum(price) volume, sum(price_usd) volume_usd FROM sales WHERE seller IN ${W}`).bind(id, acc).first(),
      all(`SELECT l.cid, c.name, c.interface, l.token, l.price, c.floor, m.thumb, m.url media FROM listings l JOIN collections c ON c.id=l.cid
        LEFT JOIN media m ON m.cid=l.cid AND m.token=l.token WHERE l.seller IN ${W} ORDER BY l.price DESC LIMIT 2000`, id, acc),
      all(`SELECT p.cid, c.name, c.interface, p.t, p.price, p.price_usd, p.seller, p.tokens FROM primary_sales p JOIN collections c ON c.id=p.cid
        WHERE p.buyer IN ${W} ORDER BY p.t DESC LIMIT 2000`, id, acc),
    ]);
    return json({ query: id, principal, account: acc, name, tokens, activity, bought, sold, listed, primary });
  }
  return json({ error: 'not found' }, 404);
}

export default {
  // Wallet-Antworten 60 s im Cache des Standorts: wiederholte Aufrufe lesen die Datenbank nicht neu.
  fetch: async (req: Request, env: Env, ctx: ExecutionContext) => {
    const cacheln = req.method === 'GET' && new URL(req.url).pathname.startsWith('/api/wallet/');
    const hit = cacheln ? await caches.default.match(req) : undefined;
    if (hit) {
      // Treffer neu beschriften: die Zone setzt sonst ihre Browser-TTL (4 h) darüber.
      const r = new Response(hit.body, hit);
      r.headers.set('cache-control', hit.headers.get('cache-control') ?? 'public, max-age=60');
      return r;
    }
    const res = await api(req, env).catch(e => json({ error: String(e) }, 500));
    if (!cacheln || res.status !== 200) return res;
    const kopie = new Response(res.body, res);
    if (!/max-age=/.test(kopie.headers.get('cache-control') ?? '')) kopie.headers.set('cache-control', 'public, max-age=60');
    ctx.waitUntil(caches.default.put(req, kopie.clone()));
    return kopie;
  },
  // ponytail: feste Charge je Lauf, nach Fälligkeit. Zuerst Sammlungen ganz ohne Besitzerdaten, dann aktive (Verkauf in den
  // letzten 30 Tagen) jede Stunde, ruhende einmal am Tag. Reicht die Charge nicht, BATCH oder Takt erhöhen.
  scheduled: (_: ScheduledController, env: Env) => cron(env),
};

async function kostenBericht(env: Env, now: number) {
  const gestern = new Date(now - 864e5).toISOString().slice(0, 10), monat = gestern.slice(0, 7);
  const tage = (await env.DB.prepare("SELECT day, rows, gelesen FROM budget WHERE day LIKE ?1 || '%'").bind(monat).all<any>()).results;
  const tag = tage.find(t => t.day === gestern) ?? { rows: 0, gelesen: 0 };
  const summe = tage.reduce((a, t) => ({ rows: a.rows + t.rows, gelesen: a.gelesen + t.gelesen }), { rows: 0, gelesen: 0 });
  const schreibenProg = monatsPrognose(summe.rows, tage.length), lesenProg = monatsPrognose(summe.gelesen, tage.length);
  const chat = await env.DB.prepare("SELECT chat FROM tg_alerts WHERE kind='feed' ORDER BY id LIMIT 1").first<any>();
  if (!chat) return;
  const zahl = (n: number) => n.toLocaleString('de-DE');
  const text = [
    `📊 Scout Kostenbericht, ${gestern}`,
    `Cron gestern: ${zahl(tag.rows)} Zeilen geschrieben, ${zahl(tag.gelesen)} gelesen`,
    `Monat bisher (${tage.length} Tage): ${zahl(summe.rows)} geschrieben, ${zahl(summe.gelesen)} gelesen`,
    `Prognose Monat: ${zahl(schreibenProg)} geschrieben (Freikontingent 50 Mio.), ${zahl(lesenProg)} gelesen (25 Mrd.)`,
    `Geschätzte D1-Kosten Monat: ${d1Kosten(schreibenProg, lesenProg).toFixed(2)} $`,
    `Nicht enthalten: Worker-CPU, Requests, Wallet-Abfragen. Dafür das Cloudflare-Dashboard.`,
  ].join('\n');
  await tg(env, 'sendMessage', { chat_id: chat.chat, text, disable_web_page_preview: true });
}

async function cron(env: Env) {
  const now = Date.now();
  // Schreibbremse: über dem Tageslimit schreibt der Lauf nichts mehr, bis der Tag um ist.
  const heute = new Date(now).toISOString().slice(0, 10);
  const verbraucht = (await env.DB.prepare('SELECT rows FROM budget WHERE day=?').bind(heute).first<any>())?.rows ?? 0;
  const frei = budgetOffen(verbraucht, 1_500_000);
  const { results } = await env.DB.prepare(`SELECT id, interface FROM collections c WHERE interface IN ('EXT','ICRC7')
    AND (indexed_at IS NULL OR indexed_at + CASE WHEN last_sale > ?1 - 30 * 864e5 THEN 36e5 ELSE 864e5 END < ?1)
    ORDER BY (indexed_at IS NULL AND NOT EXISTS (SELECT 1 FROM owners o WHERE o.cid=c.id)) DESC, indexed_at NULLS FIRST LIMIT ?2`)
    .bind(now, Number(env.BATCH) || 3).all<any>();
  const out: Record<string, unknown> = {};
  out.kurs = await kurs(env).catch(e => ({ error: String(e).slice(0, 200) }));
  // Ledger: je Lauf die drei am längsten nicht gelesenen, je bis zu 20.000 Blöcke.
  const led = (await env.DB.prepare(`SELECT m.id FROM ledger_meta m LEFT JOIN ledger_scan s ON s.id=m.id WHERE m.api IN ('get_transactions','query_blocks')
    ORDER BY s.t NULLS FIRST LIMIT 3`).all<any>()).results;
  for (const l of frei ? led : []) out['ledger:' + l.id] = await indexLedger(env, l.id).catch(e => ({ error: String(e).slice(0, 200) }));
  // Markt-Runde für den Live-Feed: aktive Sammlungen (Verkauf in 90 Tagen) alle 5 min, andere mit Listings alle 2 h.
  const markt = (await env.DB.prepare(`SELECT c.id FROM collections c LEFT JOIN market_scan m ON m.cid=c.id WHERE c.interface='EXT'
    AND (c.listed > 0 OR c.last_sale > ?1 - 90 * 864e5) AND coalesce(m.t, 0) + CASE WHEN c.last_sale > ?1 - 90 * 864e5 THEN 3e5 ELSE 72e5 END < ?1
    ORDER BY c.last_sale > ?1 - 90 * 864e5 DESC, m.t NULLS FIRST LIMIT ?2`).bind(now, Number(env.MARKT) || 25).all<any>()).results;
  for (let i = 0; frei && i < markt.length; i += 5) await Promise.all(markt.slice(i, i + 5).map(async c => {
    out['markt:' + c.id] = await indexCollection(env, c.id, 'EXT', true).catch(e => ({ error: String(e).slice(0, 200) }));
  }));
  for (const c of frei ? results : []) {
    out[c.id] = await indexCollection(env, c.id, c.interface).catch(async e => {
      // Auch Fehlschläge hinten anstellen, sonst belegen kaputte Sammlungen jede Runde alle Plätze.
      await env.DB.prepare('UPDATE collections SET indexed_at=? WHERE id=?').bind(now, c.id).run();
      return { error: String(e).slice(0, 200) };
    });
    console.log(c.id, JSON.stringify(out[c.id]));
  }
  out.zustand = await canisterRunde(env).catch(e => ({ error: String(e).slice(0, 200) }));
  out.alarme = await alarme(env).catch(e => ({ error: String(e).slice(0, 200) }));
  if (!frei) out.schreibbremse = `Tageslimit erreicht (${verbraucht} Zeilen), nur Lesen bis morgen`;
  const summe = (feld: string) => Object.values(out).reduce((n, v: any) => n + (typeof v?.[feld] === 'number' ? v[feld] : 0), 0);
  const geschrieben = summe('written'), gelesen = summe('gelesen');
  if (geschrieben || gelesen) await env.DB.prepare('INSERT INTO budget (day, rows, gelesen) VALUES (?1, ?2, ?3) ON CONFLICT (day) DO UPDATE SET rows=rows+excluded.rows, gelesen=gelesen+excluded.gelesen').bind(heute, geschrieben, gelesen).run();
  // Täglicher Kostenbericht kurz nach Mitternacht UTC, in den allgemeinen Telegram-Chat.
  const jetzt = new Date(now);
  if (jetzt.getUTCHours() === 0 && jetzt.getUTCMinutes() < 5) await kostenBericht(env, now);
  return out;
}

// Wöchentlich je Sammlung: läuft der Canister, und wie viele Cycles hat er? Nur Query-Calls, die kosten uns keine Cycles.
// Je Cron-Lauf 40 Canister, damit sind alle ~1.050 in knapp einer halben Stunde durch.
const CYCLES_METHODEN = ['availableCycles', 'getCycles', 'get_cycles', 'cycles'];
async function canisterRunde(env: Env) {
  const now = Date.now(), agent = await agentFuer(env);
  // 6 Sammlungen je Lauf: je bis zu 24 Bildabrufe plus die Abfragen der gefundenen Canister (Cloudflare-Grenze für Unteranfragen).
  const cols = (await env.DB.prepare(`SELECT id, interface FROM collections WHERE id LIKE '%-cai' AND coalesce(status_t, 0) < ? ORDER BY status_t NULLS FIRST LIMIT 6`)
    .bind(now - 7 * 864e5).all<any>()).results;
  const pruefen = async (cid: string): Promise<[string, number | null] | null> => {
    for (const methodName of CYCLES_METHODEN) {
      const r: any = await agent.query(cid, { methodName, arg: new Uint8Array([68, 73, 68, 76, 0, 0]) }).catch(e => ({ status: 'error', reject_message: String(e) }));
      if (r.status === 'replied') { const v = decode(r.reply.arg)[0]; return ['ok', typeof v === 'bigint' ? Number(v) : null]; }
      const z = canisterZustand(r.error_code, r.reject_message);
      if (z) return [z, null];
      if (r.status === 'error') return null; // Netz o. ä.: nächster Lauf
      if (r.error_code !== 'IC0536') return ['ok', null]; // Methode da, aber Fehler: Canister läuft
    }
    return ['ok', null];
  };
  const sql: string[] = []; let n = 0, bilder = 0;
  for (let i = 0; i < cols.length; i += 4) await Promise.all(cols.slice(i, i + 4).map(async ({ id: cid, interface: iface }: any) => {
    const r = await pruefen(cid);
    if (!r) return;
    n++;
    sql.push(`UPDATE collections SET status='${r[0]}', cycles=${r[1] ?? 'NULL'}, status_t=${now} WHERE id='${cid}';`);
    if (r[0] !== 'ok') return;
    // Bild-Canister finden: Adressen aus dem Archiv und 24 NFTs, gleichmäßig über die Token verteilt (Sammlungen wie 8 Years Gang teilen ihre Bilder auf mehrere Canister auf).
    const gefunden = new Set<string>(), fehler: string[] = [];
    for (const m of (await env.DB.prepare(`SELECT url, thumb FROM media WHERE cid=? AND (url LIKE '%-cai%' OR thumb LIKE '%-cai%') LIMIT 500`).bind(cid).all<any>()).results)
      for (const x of canisterIds(`${m.url} ${m.thumb}`, cid)) gefunden.add(x);
    if (iface === 'EXT') {
      const g: any = await env.DB.prepare('SELECT min(token) a, max(token) b FROM owners WHERE cid=?').bind(cid).first();
      if (g?.b != null) {
        const toks = [...new Set(Array.from({ length: 24 }, (_, k) => Math.round(g.a + k * (g.b - g.a) / 23)))];
        await Promise.all(toks.map(async t => {
          const res = await fetch(`https://${cid}.raw.icp0.io/?tokenid=${tokenIdentifier(cid, t)}`, { signal: AbortSignal.timeout(10_000) }).catch(e => (fehler.push(String(e).slice(0, 80)), null));
          if (!res) return;
          if (!res.ok) fehler.push(`${t}:${res.status}`);
          const ct = res.headers.get('content-type') ?? '';
          const text = /svg|html|text|json/.test(ct) ? (await res.text()).slice(0, 20_000) : (res.body?.cancel(), '');
          for (const x of canisterIds(`${res.url} ${text}`, cid)) gefunden.add(x);
        }));
      }
    }
    console.log('bildcanister', cid, iface, [...gefunden].join(' ') || '-', fehler.slice(0, 3).join(' | '));
    for (const x of [...gefunden].slice(0, 25)) {
      const z = await pruefen(x);
      if (z) { bilder++; sql.push(`INSERT OR REPLACE INTO canisters (cid,canister,status,cycles,t) VALUES ('${cid}','${x}','${z[0]}',${z[1] ?? 'NULL'},${now});`); }
    }
  }));
  if (sql.length) await env.DB.batch(sql.map(s => env.DB.prepare(s)));
  return { geprueft: n, von: cols.length, bildCanister: bilder };
}

// Vorschaubild eines NFTs aus R2 (über die Archiv-Adresse geteilt oder je Token), für Telegram-Fotos.
async function thumbObjekt(env: Env, cid: string, token: number) {
  const m: any = await env.DB.prepare('SELECT coalesce(thumb, url) src FROM media WHERE cid=? AND token=?').bind(cid, token).first();
  if (m?.src) { const o = await env.THUMBS?.get(`u/${await srcKey(m.src)}.webp`); if (o) return o; }
  return (await env.THUMBS?.get(`${cid}/${token}.webp`)) ?? null;
}

// --- Telegram ---
async function tg(env: Env, method: string, body: unknown) {
  const r = await fetch(`${env.TG_API ?? 'https://api.telegram.org'}/bot${env.TG_TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return r.json<any>().catch(() => ({ ok: false, status: r.status }));
}
// thread: Thema in einer Gruppe mit Themen (Forum), sonst landet die Nachricht im allgemeinen Chat.
const senden = (env: Env, chat: number, text: string, thread?: number | null) => tg(env, 'sendMessage', { chat_id: chat, text, disable_web_page_preview: true, ...(thread ? { message_thread_id: thread } : {}) });
// Foto für Telegram: erst das Vorschaubild aus R2, sonst das Original von der Bild-Adresse aus dem Abzug (wie auf der Seite).
async function fotoFuer(env: Env, cid: string, token: number): Promise<{ buf: ArrayBuffer; type: string } | null> {
  const r2 = await thumbObjekt(env, cid, token).catch(() => null);
  if (r2) return { buf: await r2.arrayBuffer(), type: 'image/webp' };
  const m: any = await env.DB.prepare('SELECT coalesce(thumb, url) src FROM media WHERE cid=? AND token=?').bind(cid, token).first();
  // Ohne Adresse im Abzug holt der Worker das Bild direkt vom Canister, wie die Bild-Route.
  const res = /^https:\/\//.test(m?.src ?? '') ? await fetch(m.src, { signal: AbortSignal.timeout(8000) }).catch(() => null) : await image(env, cid, token).catch(() => null);
  const type = res?.headers.get('content-type')?.split(';')[0] ?? '';
  if (!res?.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) return null;
  const buf = await res.arrayBuffer();
  return buf.byteLength <= 5_000_000 ? { buf, type } : null;
}
// Mit Bild: Foto, Text als Bildunterschrift (max. 1024 Zeichen). Ohne Bild oder bei Fehler nur Text.
async function sendenMitBild(env: Env, chat: number, text: string, thread: number | null | undefined, cid?: string, token?: number | null) {
  const o = cid && token != null ? await fotoFuer(env, cid, token).catch(() => null) : null;
  if (o && text.length <= 1024) {
    const f = new FormData();
    f.append('chat_id', String(chat)); f.append('caption', text);
    if (thread) f.append('message_thread_id', String(thread));
    f.append('photo', new Blob([o.buf], { type: o.type }), `nft.${o.type.split('/')[1]}`);
    const r: any = await fetch(`${env.TG_API ?? 'https://api.telegram.org'}/bot${env.TG_TOKEN}/sendPhoto`, { method: 'POST', body: f }).then(x => x.json()).catch(() => null);
    if (r?.ok) return r;
    console.log('tg: Foto abgelehnt', r?.description);
  }
  return senden(env, chat, text, thread);
}

// Sammlung aus Canister-ID, Kurzname oder Name; bei mehreren Treffern die mit dem meisten Volumen.
const sammlungFinden = (env: Env, x: string) => env.DB.prepare(`SELECT id, name FROM collections WHERE id=?1 OR lower(alias)=lower(?1) OR lower(name)=lower(?1)
  OR name LIKE '%' || ?1 || '%' ORDER BY (id=?1 OR lower(alias)=lower(?1) OR lower(name)=lower(?1)) DESC, volume DESC NULLS LAST LIMIT 1`).bind(x).first<any>();

// Letzter Verkauf, letztes Listing, letzter Rückzug aus dem Feed, wie eine Feed-Notification. Speichert nichts. Für /test und die Admin-Route.
async function testSenden(env: Env, chat: number, thread: number | null, lang: Alert['lang']) {
  const db = env.DB;
  const antwort = (k: Parameters<typeof tgText>[0], ...a: (string | number)[]) => senden(env, chat, tgText(k, lang, ...a), thread);
    const q1 = (s: string) => db.prepare(s).first<any>();
    const rows = [await q1(`SELECT 'sale' src, s.*, c.name FROM sales s JOIN collections c ON c.id=s.cid ORDER BY s.t DESC LIMIT 1`),
      await q1(`SELECT 'event' src, e.*, c.name FROM events e JOIN collections c ON c.id=e.cid WHERE e.kind='listed' ORDER BY e.t DESC LIMIT 1`),
      await q1(`SELECT 'event' src, e.*, c.name FROM events e JOIN collections c ON c.id=e.cid WHERE e.kind='removed' ORDER BY e.t DESC LIMIT 1`)].filter(Boolean);
    const a: Alert = { id: 0, chat, kind: 'feed', cid: null, account: null, principal: null, max: null, lang, thread };
    await antwort('testKopf');
    for (const r of rows) await sendenMitBild(env, chat, nachricht(a, r as Item, env.SCOUT_URL ?? ''), thread, (r as any).cid, (r as any).token);
}

async function tgUpdate(env: Env, u: any) {
  // Bot neu in einer Gruppe: kurz sagen, wie man den Feed in ein Thema holt (sonst merkt niemand, dass er da ist).
  const cm = u.my_chat_member;
  if (cm && ['group', 'supergroup'].includes(cm.chat?.type) && ['member', 'administrator'].includes(cm.new_chat_member?.status)
    && !['member', 'administrator'].includes(cm.old_chat_member?.status)) {
    console.log('tg: in Gruppe aufgenommen', cm.chat.id, cm.chat.title);
    const l = sprache(cm.from?.language_code);
    await senden(env, cm.chat.id, tgText('willkommen', l));
    return testSenden(env, cm.chat.id, null, l);
  }
  const m = u.message;
  if (m?.chat?.id) console.log('tg: Nachricht', m.chat.type, m.chat.id, m.is_topic_message ? m.message_thread_id : '-', (m.text ?? '').slice(0, 40));
  if (!m?.text || !m.chat?.id) return;
  const chat = m.chat.id as number, lang = sprache(m.from?.language_code), thread = m.is_topic_message ? m.message_thread_id as number : null;
  const { cmd, name, preis, arg } = befehl(m.text);
  const antwort = (k: Parameters<typeof tgText>[0], ...a: (string | number)[]) => senden(env, chat, tgText(k, lang, ...a), thread);
  const db = env.DB;
  if (cmd === '/test') return testSenden(env, chat, thread, lang);
  if (cmd === '/floor' || cmd === '/listing' || cmd === '/wallet' || cmd === '/feed') {
    if (((await db.prepare('SELECT count(*) n FROM tg_alerts WHERE chat=?').bind(chat).first<any>())?.n ?? 0) >= 20) return antwort('zuViele');
    const a: Alert = { id: 0, chat, kind: cmd.slice(1) as Alert['kind'], cid: null, account: null, principal: null, max: preis, lang };
    let label = '';
    if (a.kind === 'wallet') {
      const w = arg.trim();
      if (/^[0-9a-f]{64}$/i.test(w)) a.account = w.toLowerCase();
      else if (isPrincipal(w)) { a.principal = w; a.account = accountId(w); }
      else return antwort('walletFalsch');
    } else if (a.kind === 'feed' && /^(all|alle|todas?)$/i.test(name)) {
      label = '';
    } else {
      if (a.kind === 'listing' && preis === null) return antwort('preisFehlt');
      const c = name && await sammlungFinden(env, name);
      if (!c) return antwort('nichtGefunden', name || '–');
      a.cid = c.id; label = c.name;
    }
    const r = await db.prepare('INSERT INTO tg_alerts (chat,kind,cid,account,principal,max,lang,created,thread) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(chat, a.kind, a.cid, a.account, a.principal, a.max, lang, Date.now(), thread).run();
    return antwort('angelegt', Number(r.meta.last_row_id), beschreibung(a, label));
  }
  if (cmd === '/list' || cmd === '/liste' || cmd === '/lista') {
    const rows = (await db.prepare('SELECT a.*, c.name FROM tg_alerts a LEFT JOIN collections c ON c.id=a.cid WHERE chat=? ORDER BY a.id').bind(chat).all<any>()).results;
    return senden(env, chat, rows.length ? rows.map(r => `${r.id}: ${beschreibung({ ...r, lang }, r.name ?? '')}`).join('\n') : tgText('keine', lang), thread);
  }
  if (cmd === '/del' || cmd === '/stop') {
    const r = cmd === '/stop' ? await db.prepare('DELETE FROM tg_alerts WHERE chat=?').bind(chat).run()
      : await db.prepare('DELETE FROM tg_alerts WHERE chat=? AND id=?').bind(chat, Number(arg) || 0).run();
    return antwort('geloescht', r.meta.changes ?? 0);
  }
  return antwort('hilfe');
}

// Neue Zeilen seit dem letzten Lauf (rowid je Tabelle) gegen die Alarme prüfen. Beim ersten Lauf nur den Stand merken,
// damit Archiv-Importe keine Flut auslösen. Älter als 2 h wird nicht mehr gemeldet.
async function alarme(env: Env) {
  if (!env.TG_TOKEN) return { aus: true };
  const db = env.DB, jetzt = Date.now();
  const tabs = { event: 'events', sale: 'sales', transfer: 'transfers' } as const;
  const cur = new Map((await db.prepare('SELECT tab, rid FROM tg_cursor').all<any>()).results.map(r => [r.tab, r.rid]));
  const items: Item[] = [];
  for (const [src, tab] of Object.entries(tabs)) {
    const max = (await db.prepare(`SELECT coalesce(max(rowid),0) m FROM ${tab}`).first<any>())!.m;
    if (!cur.has(tab)) { await db.prepare('INSERT INTO tg_cursor (tab,rid) VALUES (?,?)').bind(tab, max).run(); continue; }
    if (max <= cur.get(tab)) continue;
    const rows = (await db.prepare(`SELECT x.*, c.name FROM ${tab} x JOIN collections c ON c.id=x.cid WHERE x.rowid > ? AND x.rowid <= ? AND x.t > ? LIMIT 5000`)
      .bind(cur.get(tab), max, jetzt - 72e5).all<any>()).results;
    items.push(...rows.map(r => ({ ...r, src } as Item)));
    await db.prepare('UPDATE tg_cursor SET rid=? WHERE tab=?').bind(max, tab).run();
  }
  if (!items.length) return { neu: 0 };
  const alerts = (await db.prepare('SELECT * FROM tg_alerts').all<Alert>()).results;
  const hits = treffer(alerts, items);
  const scout = env.SCOUT_URL ?? '';
  for (const h of hits.slice(0, 200)) await sendenMitBild(env, h.alert.chat, nachricht(h.alert, h.item, scout), h.alert.thread, h.item.cid, h.item.token);
  return { neu: items.length, gesendet: Math.min(hits.length, 200) };
}

// ICP/USD höchstens alle 5 Minuten holen. Coinbase zuerst, Kraken als Ersatz.
async function kurs(env: Env) {
  const now = Date.now();
  const last = await env.DB.prepare('SELECT t, usd FROM rates ORDER BY t DESC LIMIT 1').first<any>();
  if (last && last.t > now - 3e5) return last.usd;
  for (const u of ['https://api.coinbase.com/v2/prices/ICP-USD/spot', 'https://api.kraken.com/0/public/Ticker?pair=ICPUSD']) {
    const v = kursAus(await fetch(u).then(r => r.json()).catch(() => null));
    if (v) { await env.DB.prepare('INSERT OR REPLACE INTO rates (t, usd) VALUES (?, ?)').bind(now, v).run(); return v; }
  }
  return null;
}
