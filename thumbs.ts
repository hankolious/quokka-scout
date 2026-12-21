// Vorschaubilder vorberechnen: je NFT ein WebP (max. 256 px, Animation bleibt) in R2 über die Admin-Route.
// Grund: GIFs bis 9 MB laden über das ICP-Gateway bis zu 56 s, SVG-Flowers laden 4 PNG-Ebenen nach.
// Aufruf: node thumbs.ts <api> <sammlung|top:N> ...   ADMIN_TOKEN aus der Umgebung. Fortsetzbar: Vorhandenes wird übersprungen.
// Beispiel lokal: ADMIN_TOKEN=lokal node thumbs.ts http://localhost:8790/api top:20 4ggk4-mqaaa-aaaae-qad6q-cai
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { Principal } from '@icp-sdk/core/principal';

const [api, ...ziele] = process.argv.slice(2);
const TOKEN = process.env.ADMIN_TOKEN, PARALLEL = Number(process.env.PARALLEL ?? 8);
if (!api || !TOKEN || !ziele.length) { console.error('node thumbs.ts <api> <sammlung|top:N> ...  (ADMIN_TOKEN setzen)'); process.exit(1); }

const tid = (c: string, i: number) => Principal.fromUint8Array(Uint8Array.from([10, 116, 105, 100, ...Principal.fromText(c).toUint8Array(), i >>> 24, (i >> 16) & 255, (i >> 8) & 255, i & 255])).toText();
const get = async (u: string, ms = 90_000) => { const r = await fetch(u, { signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(`${r.status} ${u}`); return r; };

// SVG mit externen <image href> (Flowers): Ebenen einmal holen und als data: einbetten. Viele NFTs teilen Ebenen.
const ebenen = new Map<string, Promise<string>>();
async function inline(svg: string, base: string) {
  for (const h of new Set([...svg.matchAll(/(?:xlink:)?href="([^"#][^"]*)"/g)].map(m => m[1]).filter(h => !h.startsWith('data:')))) {
    const u = new URL(h, base).toString();
    if (!ebenen.has(u)) ebenen.set(u, get(u).then(async r => `data:${r.headers.get('content-type') ?? 'image/png'};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`));
    svg = svg.split(`"${h}"`).join(`"${await ebenen.get(u)}"`);
  }
  return svg;
}

// Viele Sammlungen nutzen ein Bild für alle NFTs (z. B. 4pa74: 180 NFTs, eine GIF mit 5,9 MB): je Adresse nur einmal rechnen.
// ponytail: Speicher wächst mit der Zahl verschiedener Adressen einer Sammlung, wird je Sammlung geleert.
const fertig = new Map<string, Promise<Buffer>>();
const webp = (url: string) => { if (!fertig.has(url)) fertig.set(url, rechnen(url)); return fertig.get(url)!; };
async function rechnen(url: string) {
  const r = await get(url), ct = r.headers.get('content-type') ?? '';
  if (/video|mp4|html/.test(ct)) throw new Error('kein Bild: ' + ct);
  let buf = Buffer.from(await r.arrayBuffer());
  if (ct.includes('svg') || buf.subarray(0, 200).toString().includes('<svg')) {
    const svg = buf.toString();
    // SVG, das sein Bild per <script>fetch("...") nachlädt (Pineapple Punks): im <img> läuft kein Script, also das Ziel direkt nehmen.
    const geholt = svg.match(/<script[\s\S]*?fetch\(\s*["'](https:\/\/[^"']+)["']/)?.[1];
    if (geholt) return rechnen(geholt.replace('.raw.ic0.app', '.raw.icp0.io'));
    // Hülle mit genau einem eingebetteten Rasterbild (Personal DAO OG Pass: 1 px große SVG): das Bild selbst verkleinern.
    const data = [...svg.matchAll(/href="data:image\/(?:png|jpeg|webp|gif);base64,([^"]+)"/g)];
    buf = data.length === 1 ? Buffer.from(data[0][1], 'base64') : Buffer.from(await inline(svg, r.url));
  }
  const pages = (await sharp(buf, { animated: true }).metadata()).pages ?? 1;
  return sharp(buf, { animated: pages > 1 }).resize(256, 256, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 70, effort: 4 }).toBuffer();
}

const srcKey = (src: string) => createHash('sha256').update(src).digest('hex').slice(0, 32);
async function eins(c: any, n: any) {
  // Mit Bildadresse aus dem Abzug: einmal je Adresse ablegen (u=...), der Worker leitet jedes NFT dorthin.
  const src = n.thumb ?? n.media, ziel = src ? `u=${srcKey(src)}` : `cid=${c.id}&token=${n.token}`;
  // Netzfehler hier nicht durchschlagen lassen: dann eben neu rechnen, die Ablage überschreibt.
  if ((await fetch(src ? `${api}/thumb/u/${srcKey(src)}` : `${api}/thumb/${c.id}/${n.token}`, { method: 'HEAD' }).catch(() => null))?.ok) return 'da';
  const ext = c.interface === 'EXT' ? `https://${c.id}.raw.icp0.io/?tokenid=${tid(c.id, n.token)}` : null;
  const media = n.media && !/\.(glb|mp4|webm|mov)(\?|$)/i.test(n.media) ? n.media : null;
  // Gleiche Reihenfolge wie im Frontend, zuletzt unser Worker-Rückfall (Streaming über zweiten Canister).
  for (const u of [n.thumb, ext && ext + '&type=thumbnail', media, ext, ext && `${api}/img/${c.id}/${n.token}`].filter(Boolean)) {
    try {
      const body = await webp(u);
      const p = await fetch(`${api}/admin/thumb?${ziel}`, { method: 'POST', body, headers: { authorization: `Bearer ${TOKEN}` } });
      if (!p.ok) throw new Error('Ablage ' + p.status);
      return 'neu';
    } catch {}
  }
  return 'fehlt';
}

const alle: any[] = await (await get(`${api}/collections`)).json();
const ids = ziele.flatMap(z => z.startsWith('top:') ? [...alle].sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0)).slice(0, Number(z.slice(4))).map(c => c.id) : [z]);
for (const id of [...new Set(ids)]) {
  const c = alle.find(x => x.id === id);
  if (!c) { console.log(id, 'unbekannt'); continue; }
  fertig.clear();
  const nfts: any[] | null = await get(`${api}/collection/${id}/nfts?limit=50000`).then(r => r.json()).catch(e => (console.log(id, 'Liste nicht ladbar:', String(e).slice(0, 80)), null));
  if (!nfts) continue;
  const z: Record<string, number> = { da: 0, neu: 0, fehlt: 0 }, t0 = Date.now();
  for (let i = 0; i < nfts.length; i += PARALLEL) for (const s of await Promise.all(nfts.slice(i, i + PARALLEL).map(n => eins(c, n)))) z[s]++;
  console.log(`${c.name} (${id}): ${nfts.length} NFTs, neu ${z.neu}, schon da ${z.da}, ohne Bild ${z.fehlt}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
