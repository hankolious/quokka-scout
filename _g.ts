import { Actor, HttpAgent } from '@icp-sdk/core/agent';
import { Principal } from '@icp-sdk/core/principal';
import { readFileSync } from 'node:fs';
const agent = await HttpAgent.create({ host: 'https://icp-api.io' });
const P = 'rypm6-ztvpz-aqr5r-4jpsy-gmh53-jwcir-uhjdi-x7x5n-qqmdr-zsmyd-oae', ACC = '26b8e2beb1bb9f6de4d9594064beb41778367babbd5c97504643f62f141ce7e0';
// ICP-Index
const icpIdx = ({ IDL }: any) => {
  const Tokens = IDL.Record({ e8s: IDL.Nat64 });
  const Op = IDL.Variant({
    Approve: IDL.Record({ fee: Tokens, from: IDL.Text, allowance: Tokens, expires_at: IDL.Opt(IDL.Record({ timestamp_nanos: IDL.Nat64 })), spender: IDL.Text, expected_allowance: IDL.Opt(Tokens) }),
    Burn: IDL.Record({ from: IDL.Text, amount: Tokens, spender: IDL.Opt(IDL.Text) }),
    Mint: IDL.Record({ to: IDL.Text, amount: Tokens }),
    Transfer: IDL.Record({ to: IDL.Text, fee: Tokens, from: IDL.Text, amount: Tokens, spender: IDL.Opt(IDL.Text) }),
  });
  const Tx = IDL.Record({ memo: IDL.Nat64, icrc1_memo: IDL.Opt(IDL.Vec(IDL.Nat8)), operation: Op, created_at_time: IDL.Opt(IDL.Record({ timestamp_nanos: IDL.Nat64 })), timestamp: IDL.Opt(IDL.Record({ timestamp_nanos: IDL.Nat64 })) });
  return IDL.Service({ get_account_identifier_transactions: IDL.Func([IDL.Record({ max_results: IDL.Nat64, start: IDL.Opt(IDL.Nat64), account_identifier: IDL.Text })],
    [IDL.Variant({ Ok: IDL.Record({ balance: IDL.Nat64, transactions: IDL.Vec(IDL.Record({ id: IDL.Nat64, transaction: Tx })), oldest_tx_id: IDL.Opt(IDL.Nat64) }), Err: IDL.Record({ message: IDL.Text }) })], ['query']) });
};
const r: any = await (Actor.createActor(icpIdx, { agent, canisterId: 'qhbym-qaaaa-aaaaa-aaafq-cai' }) as any).get_account_identifier_transactions({ max_results: 5n, start: [], account_identifier: ACC });
console.log('ICP', r.Ok ? { n: r.Ok.transactions.length, oldest: r.Ok.oldest_tx_id[0], first: JSON.stringify(r.Ok.transactions[0], (k, v) => typeof v === 'bigint' ? v.toString() : v).slice(0, 300) } : r);
// ICRC index-ng
const Account = (IDL: any) => IDL.Record({ owner: IDL.Principal, subaccount: IDL.Opt(IDL.Vec(IDL.Nat8)) });
const icrcIdx = ({ IDL }: any) => {
  const A = Account(IDL);
  const Tx = IDL.Record({
    burn: IDL.Opt(IDL.Record({ from: A, memo: IDL.Opt(IDL.Vec(IDL.Nat8)), created_at_time: IDL.Opt(IDL.Nat64), amount: IDL.Nat, spender: IDL.Opt(A) })),
    kind: IDL.Text,
    mint: IDL.Opt(IDL.Record({ to: A, memo: IDL.Opt(IDL.Vec(IDL.Nat8)), created_at_time: IDL.Opt(IDL.Nat64), amount: IDL.Nat })),
    approve: IDL.Opt(IDL.Record({ fee: IDL.Opt(IDL.Nat), from: A, memo: IDL.Opt(IDL.Vec(IDL.Nat8)), created_at_time: IDL.Opt(IDL.Nat64), amount: IDL.Nat, expected_allowance: IDL.Opt(IDL.Nat), expires_at: IDL.Opt(IDL.Nat64), spender: A })),
    timestamp: IDL.Nat64,
    transfer: IDL.Opt(IDL.Record({ to: A, fee: IDL.Opt(IDL.Nat), from: A, memo: IDL.Opt(IDL.Vec(IDL.Nat8)), created_at_time: IDL.Opt(IDL.Nat64), amount: IDL.Nat, spender: IDL.Opt(A) })),
  });
  return IDL.Service({ get_account_transactions: IDL.Func([IDL.Record({ max_results: IDL.Nat, start: IDL.Opt(IDL.Nat), account: A })],
    [IDL.Variant({ Ok: IDL.Record({ balance: IDL.Nat, transactions: IDL.Vec(IDL.Record({ id: IDL.Nat, transaction: Tx })), oldest_tx_id: IDL.Opt(IDL.Nat) }), Err: IDL.Record({ message: IDL.Text }) })], ['query']) });
};
const idx = JSON.parse(readFileSync('/private/tmp/claude-501/s/646769023479/scratchpad/index106.json', 'utf8'));
let ok = 0, fail: string[] = [], txs = 0; const t0 = Date.now();
await Promise.all(Object.entries(idx).filter(([, v]) => v).map(async ([l, ix]: any) => {
  try { const x: any = await (Actor.createActor(icrcIdx, { agent, canisterId: ix }) as any).get_account_transactions({ max_results: 100n, start: [], account: { owner: Principal.fromText(P), subaccount: [] } });
    if (x.Ok) { ok++; txs += x.Ok.transactions.length; } else fail.push(l + ':' + x.Err.message.slice(0, 40)); }
  catch (e) { fail.push(l + ':' + String(e).slice(0, 80)); }
}));
console.log('ICRC-Index ok', ok, 'Tx', txs, 'Fehler', fail.length, ((Date.now() - t0) / 1000).toFixed(1) + 's'); console.log(fail.slice(0, 5).join('\n'));
