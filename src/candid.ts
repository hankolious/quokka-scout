// Schmaler Candid-Decoder für große Query-Antworten (EXT transactions, getRegistry, listings).
// Grund: Der Decoder von @icp-sdk brauchte in der Cloudflare-Laufzeit für transactions() von Poked Bots
// (12.417 Einträge, 1,9 MB) 14 bis 28 s CPU, das Limit ist 30 s. Dieser liest mit Index statt mit Kopien.
// Liefert, was auf dem Draht steht, ohne Typprüfung gegen ein erwartetes Interface: Records als Objekt mit den
// bekannten Feldnamen (unbekannte fallen weg), Tupel als Array, opt als [] oder [x], nat/int/nat64/int64 als bigint,
// vec nat8 als Uint8Array, principal als Principal. Das entspricht der Ausgabe von @icp-sdk für dieselben Typen.
// ponytail: func und service fehlen (kommen in diesen Antworten nicht vor), Decoder wirft dann.
import { Principal } from '@icp-sdk/core/principal';

const hash = (s: string) => { let h = 0; for (const c of new TextEncoder().encode(s)) h = (h * 223 + c) % 2 ** 32; return h; };
const NAMEN = new Map(['token', 'seller', 'price', 'buyer', 'time', 'locked'].map(n => [hash(n), n]));
const utf8 = new TextDecoder('utf8', { fatal: true });

type Typ = number | { k: 'opt' | 'vec'; t: Typ } | { k: 'rec' | 'var'; f: [number, Typ][] };

export function decode(b: Uint8Array): any[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 0;
  const leb = () => { let r = 0n, s = 0n, x; do { x = b[i++]; r |= BigInt(x & 0x7f) << s; s += 7n; } while (x & 0x80); return r; };
  const n = () => { let r = 0, m = 1, x; do { x = b[i++]; r += (x & 0x7f) * m; m *= 128; } while (x & 0x80); return r; };
  const sleb = () => { let r = 0n, s = 0n, x; do { x = b[i++]; r |= BigInt(x & 0x7f) << s; s += 7n; } while (x & 0x80); return x & 0x40 ? r - (1n << s) : r; };
  const sn = () => Number(sleb());
  if (String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'DIDL') throw new Error('kein Candid');
  i = 4;
  const tab: Typ[] = [];
  for (let k = n(); k > 0; k--) {
    const c = sn();
    if (c === -18 || c === -19) tab.push({ k: c === -18 ? 'opt' : 'vec', t: sn() });
    else if (c === -20 || c === -21) { const f: [number, Typ][] = []; for (let m = n(); m > 0; m--) f.push([n(), sn()]); tab.push({ k: c === -20 ? 'rec' : 'var', f }); }
    else throw new Error(`Candid-Typ ${c} nicht unterstützt`);
  }
  const args: Typ[] = []; for (let k = n(); k > 0; k--) args.push(sn());
  const typ = (t: Typ): Typ => (typeof t === 'number' && t >= 0 ? tab[t] : t);
  const wert = (t0: Typ): any => {
    const t = typ(t0);
    if (typeof t === 'number') switch (t) {
      case -1: case -16: return null;
      case -2: return b[i++] === 1;
      case -3: return leb();
      case -4: return sleb();
      case -5: return b[i++];
      case -6: i += 2; return v.getUint16(i - 2, true);
      case -7: i += 4; return v.getUint32(i - 4, true);
      case -8: i += 8; return v.getBigUint64(i - 8, true);
      case -9: return v.getInt8(i++);
      case -10: i += 2; return v.getInt16(i - 2, true);
      case -11: i += 4; return v.getInt32(i - 4, true);
      case -12: i += 8; return v.getBigInt64(i - 8, true);
      case -13: i += 4; return v.getFloat32(i - 4, true);
      case -14: i += 8; return v.getFloat64(i - 8, true);
      case -15: { const l = n(); i += l; return utf8.decode(b.subarray(i - l, i)); }
      case -24: { if (b[i++] !== 1) throw new Error('opaque principal'); const l = n(); i += l; return Principal.fromUint8Array(b.slice(i - l, i)); }
      default: throw new Error(`Candid-Typ ${t} nicht unterstützt`);
    }
    if (t.k === 'opt') return b[i++] === 1 ? [wert(t.t)] : [];
    if (t.k === 'vec') {
      const l = n();
      if (typ(t.t) === -5) { i += l; return b.slice(i - l, i); }
      const out = new Array(l); for (let k = 0; k < l; k++) out[k] = wert(t.t); return out;
    }
    if (t.k === 'var') { const [h, ft] = t.f[n()]; return { [NAMEN.get(h) ?? `_${h}`]: wert(ft) }; }
    if (t.f.length && t.f.every(([h], k) => h === k)) return t.f.map(([, ft]) => wert(ft));
    const o: Record<string, any> = {};
    // Unbekannte Felder lesen und verwerfen, wie @icp-sdk bei einem schmaleren erwarteten Record.
    for (const [h, ft] of t.f) { const x = wert(ft), name = NAMEN.get(h); if (name) o[name] = x; }
    return o;
  };
  return args.map(wert);
}
