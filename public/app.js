// Quokka Scout Frontend: Hash-Routing, Tabellen mit Sortierung und CSV, Bilder direkt aus den Sammlungs-Canistern.
import { t, lang, setLang, locale, SPRACHEN } from './i18n.js';
import { nr } from './nummer.js';
import { handeln } from './markt.js';
const API = window.SCOUT_API ?? '/api'; // im Asset-Canister später auf die Worker-Adresse setzen
const app = document.getElementById('app');
const get = async p => { const r = await fetch(API + p); if (!r.ok) throw new Error(`${r.status} ${p}`); return r.json(); };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// --- Principal-Text <-> Bytes, für EXT-Token-IDs (Bild-URLs) ---
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = b => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function fromText(t) {
  let bits = 0, val = 0; const out = [];
  for (const ch of t.replace(/-/g, '')) { val = (val << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { bits -= 8; out.push((val >> bits) & 0xff); } }
  return out.slice(4);
}
function toText(bytes) {
  const c = crc32(bytes), all = [c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255, c & 255, ...bytes];
  let bits = 0, val = 0, s = '';
  for (const b of all) { val = (val << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; s += B32[(val >> bits) & 31]; } }
  if (bits) s += B32[(val << (5 - bits)) & 31];
  return s.match(/.{1,5}/g).join('-');
}
const tid = (cid, i) => toText([10, 116, 105, 100, ...fromText(cid), i >>> 24, (i >>> 16) & 255, (i >>> 8) & 255, i & 255]);
const VIDEO = /\.(mp4|webm|mov)(\?|#|$)/i;
const leer = '<img alt="" src="logo.png" class="leer">';
// Canister ohne Code (Cycles aus), gestoppt oder eingefroren: Logo mit roter Schrift statt Bild. Füllt route() aus /collections.
let ZUSTAND = new Map();
const tot = cid => { const x = t(ZUSTAND.get(cid) === "gestoppt" ? "Canister gestoppt" : "Canister out of cycles"); return `<span class="tot" title="${x}"><img alt="" src="logo.png"><b>${x}</b></span>`; };
const T_CYC = 1e12;
const cyclesText = (c) => c.status && c.status !== 'ok' ? `<span class="ab">${t(c.status === 'gestoppt' ? 'Canister gestoppt' : 'Canister out of cycles')}</span>`
  : c.cycles == null ? '–' : `<span class="${c.cycles < 0.5 * T_CYC ? 'ab' : c.cycles < T_CYC ? 'warn' : ''}">${(c.cycles / T_CYC).toLocaleString(locale(), { maximumFractionDigits: 2 })} T</span>`;
const video = (src, big) => `<video src="${esc(src)}${big ? '' : '#t=0.1'}" muted loop playsinline preload="metadata" ${big ? 'autoplay controls' : ''}></video>`;
// ponytail: feste Liste. Diese Canister liefern ein SVG, das seine Ebenen (PNG) aus einem zweiten Canister nachlädt.
// In <img> lädt der Browser keine externen Ebenen, als <object> schon (mit Animation). Neue Fälle hier ergänzen.
const SVG_DOC = new Set(['pk6rk-6aaaa-aaaae-qaazq-cai', 'dhiaa-ryaaa-aaaae-qabva-cai', '4ggk4-mqaaa-aaaae-qad6q-cai', 'u2kyg-aaaaa-aaaag-qc5ja-cai']);
// Bild oder Video eines Tokens. row trägt thumb/media aus der Archiv-Zuordnung, sonst fragen wir den EXT-Canister.
function pic(c, token, row = {}, alt = '', big = false) {
  if (ZUSTAND.has(c.id)) return tot(c.id);
  // Klein: zuerst das vorberechnete WebP (thumbs.ts), bei 404 das bisherige Bild aus data-fb.
  const orig = quelle(c, token, row, alt, big);
  return big || token == null ? orig : `<img loading="lazy" alt="${esc(alt)}" src="${API}/thumb/${c.id}/${token}" data-fb="${esc(orig)}">`;
}
function quelle(c, token, row, alt, big) {
  const ext = c.interface === 'EXT' && token != null ? `https://${c.id}.raw.icp0.io/?tokenid=${tid(c.id, token)}` : null;
  const m = row.media && !/\.glb(\?|$)/i.test(row.media) ? row.media : null;
  // Keine Bild-Adresse in der Datenbank (Sammlung ohne Medien-Einträge): direkt über unseren Worker, der das Bild vom Canister holt.
  if (!m && !row.thumb && token != null && !SVG_DOC.has(c.id)) return `<img loading="lazy" alt="${esc(alt)}" src="${API}/img/${c.id}/${token}" data-cid="${c.id}" data-token="${token}">`;
  const src = big ? (m ?? row.thumb ?? ext) : (row.thumb ?? (ext && ext + '&type=thumbnail') ?? m);
  if (!src) return leer;
  if (SVG_DOC.has(c.id) && ext) return `<object type="image/svg+xml" data="${esc(ext)}" aria-label="${esc(alt)}"></object>`;
  if (VIDEO.test(src)) return video(src, big);
  return `<img loading="lazy" alt="${esc(alt)}" src="${esc(src)}"${ext ? ` data-cid="${c.id}" data-token="${token}"` : ''}${big ? ' data-big="1"' : ''}>`;
}
// Rückfall, wenn ein Bild nicht lädt: ohne Thumbnail, dann über unseren Worker (Streaming-Canister), dann als Video, dann Platzhalter.
document.addEventListener('error', e => {
  const el = e.target;
  if (el.tagName === 'VIDEO') { el.outerHTML = leer; return; }
  if (el.tagName !== 'IMG' || el.classList.contains('leer')) return;
  if (el.dataset.fb) { el.outerHTML = el.dataset.fb; return; }
  const proxy = el.dataset.cid && `${API}/img/${el.dataset.cid}/${el.dataset.token}`;
  // Ohne Thumbnail gleich über den Worker: der löst SVG-Hüllen mit externem Bild auf (im <img> bliebe sonst alles leer).
  if (el.src.includes('&type=thumbnail')) el.src = proxy || el.src.replace('&type=thumbnail', '');
  else if (proxy && !el.src.includes('/img/')) el.src = proxy;
  else if (proxy && !el.dataset.vid) el.outerHTML = video(proxy, !!el.dataset.big);
  else el.outerHTML = leer;
}, true);
const cover = c => c.cover ? `<img loading="lazy" alt="" src="${esc(c.cover)}">` : pic(c, c.first_token ?? 0);

// --- Formatierung ---
const icp = e8s => e8s == null ? '–' : (e8s / 1e8).toLocaleString(locale(), { maximumFractionDigits: e8s >= 1e11 ? 0 : 2 });
const usd = v => v == null ? '–' : '$' + (v / 1e4).toLocaleString(locale(), { maximumFractionDigits: Math.abs(v) < 1e6 ? 2 : 0 });
// Aktueller ICP/USD-Kurs (vom Worker, Coinbase/Kraken), einmal beim ersten Seitenaufruf geladen.
let KURS;
const dollar = e8s => KURS && e8s != null ? ` <span class="dim">≈ ${usd(Math.round(e8s / 1e8 * KURS * 1e4))}</span>` : '';
const num = v => v == null ? '–' : Number(v).toLocaleString(locale());
const datum = ms => ms ? new Date(ms).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }) : '–';
const kurz = s => !s ? '–' : s.length > 20 ? s.slice(0, 8) + '…' + s.slice(-6) : s;
const wallet = s => s ? `<a class="mono" href="#/w/${esc(s.split('.')[0])}" title="${esc(s)}">${esc(kurz(s))}</a>` : '–';
// Ledger-Betrag (Nat als Text) mit Nachkommastellen.
const betrag = (a, d) => { const v = BigInt(a ?? 0), f = 10n ** BigInt(d ?? 8); return (Number(v / f) + Number(v % f) / Number(f)).toLocaleString(locale(), { maximumFractionDigits: 4 }); };

// --- CSV im Browser ---
function csv(name, cols, rows) {
  const cell = v => { const s = String(v ?? ''); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const text = [cols.map(c => cell(t(c.label))).join(','), ...rows.map(r => cols.map(c => cell(c.csv ? c.csv(r) : r[c.key])).join(','))].join('\n');
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: name + '.csv' });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// --- Tabelle: sortierbar, seitenweise, CSV über alle Zeilen (loadAll holt bei Bedarf alles vom Server) ---
function tabelle(el, { cols, rows, name, loadAll, filter }) {
  let sort = null, dir = -1, shown = 100, q = '';
  const draw = () => {
    let r = q && filter ? rows.filter(x => filter(x).toLowerCase().includes(q)) : rows;
    if (sort) r = [...r].sort((a, b) => { const x = sort.sort ? sort.sort(a) : a[sort.key], y = sort.sort ? sort.sort(b) : b[sort.key]; return (x ?? -Infinity) > (y ?? -Infinity) ? dir : (x ?? -Infinity) < (y ?? -Infinity) ? -dir : 0; });
    el.querySelector('tbody').innerHTML = r.slice(0, shown).map(x => `<tr>${cols.map(c => `<td class="${c.num ? 'zahl-sp' : ''}">${c.html ? c.html(x) : esc(x[c.key] ?? '–')}</td>`).join('')}</tr>`).join('')
      || `<tr><td colspan="${cols.length}" class="dim">${t('Keine Einträge')}</td></tr>`;
    el.querySelector('.mehr').hidden = r.length <= shown;
    el.querySelector('.anzahl').textContent = t('{0} Zeilen', num(r.length));
  };
  el.innerHTML = `<div class="leiste">${filter ? `<input type="search" placeholder="${t('Filtern')}" aria-label="${t('Filtern')}">` : ''}<span class="anzahl dim"></span>
    <button class="csv">CSV</button></div><div class="tabelle"><table><thead><tr>${cols.map((c, i) => `<th data-i="${i}" class="${c.num ? 'zahl-sp' : ''}" scope="col">${esc(t(c.label))}</th>`).join('')}</tr></thead><tbody></tbody></table></div>
    <button class="mehr">${t('Mehr zeigen')}</button>`;
  el.querySelector('thead').onclick = e => { const c = cols[e.target.dataset.i]; if (!c) return; dir = sort === c ? -dir : -1; sort = c; draw(); };
  el.querySelector('.mehr').onclick = () => { shown += 200; draw(); };
  el.querySelector('input')?.addEventListener('input', e => { q = e.target.value.toLowerCase(); shown = 100; draw(); });
  el.querySelector('.csv').onclick = async e => { e.target.disabled = true; try { csv(name, cols, loadAll ? await loadAll() : rows); } finally { e.target.disabled = false; } };
  draw();
}

// --- Floor-Verlauf als SVG ---
function chart(el, pts, fmt = v => icp(v) + ' ICP') {
  if (!el) return; // Seite schon gewechselt, bevor die Daten kamen
  const tage = { '30 T': 30, '1 J': 365, 'Alles': 1e9 };
  const draw = d => {
    const ab = Date.now() - d * 864e5, p = pts.filter(x => x[0] >= ab && x[1] > 0);
    el.querySelectorAll('button').forEach(b => b.setAttribute('aria-selected', tage[b.dataset.k] === d));
    const svg = el.querySelector('svg');
    if (p.length < 2) { svg.innerHTML = ''; el.querySelector('.achse').textContent = t('Zu wenig Daten in diesem Zeitraum'); return; }
    const step = Math.ceil(p.length / 600), s = p.filter((_, i) => i % step === 0 || i === p.length - 1);
    const t0 = s[0][0], t1 = s.at(-1)[0], ys = s.map(x => x[1]), lo = Math.min(...ys), hi = Math.max(...ys);
    const X = t => ((t - t0) / (t1 - t0 || 1)) * 1000, Y = v => 190 - ((v - lo) / (hi - lo || 1)) * 170;
    const line = s.map((x, i) => `${i ? 'L' : 'M'}${X(x[0]).toFixed(1)},${Y(x[1]).toFixed(1)}`).join('');
    svg.innerHTML = `<path class="flaeche" d="${line}L1000,200L0,200Z"/><path class="linie" d="${line}"/>`;
    el.querySelector('.achse').textContent = t('{0} bis {1} · {2} bis {3}', fmt(lo), fmt(hi), new Date(t0).toLocaleDateString(locale()), new Date(t1).toLocaleDateString(locale()));
  };
  el.innerHTML = `<div class="leiste">${Object.keys(tage).map(k => `<button data-k="${k}">${t(k)}</button>`).join('')}</div>
    <div class="achse dim"></div><svg class="chart" viewBox="0 0 1000 200" preserveAspectRatio="none" role="img" aria-label="${t('Floor-Verlauf')}"></svg>`;
  el.querySelectorAll('button').forEach(b => b.onclick = () => draw(tage[b.dataset.k]));
  draw(365);
}

// --- Seiten ---
let liste = null;
const sammlungen = async () => (liste ??= await get('/collections'));

async function sammlungsliste() {
  const rows = await sammlungen();
  document.title = t('Sammlungen') + ' | Quokka Scout';
  app.innerHTML = `<h1>${t('NFT-Sammlungen auf ICP')}</h1><p class="dim">${t('{0} Sammlungen. Preise in ICP, Floor ist das billigste aktive Listing.', num(rows.length))}</p><div id="t"></div>`;
  tabelle(app.querySelector('#t'), {
    rows, name: 'sammlungen', filter: r => r.name + ' ' + r.id,
    cols: [
      { label: 'Sammlung', key: 'name', html: r => `${stern(r.id)}<a class="name" href="#/c/${r.id}">${cover(r)}${esc(r.name)}</a>` },
      { label: 'Floor', key: 'floor', num: 1, html: r => icp(r.floor), csv: r => r.floor == null ? '' : r.floor / 1e8 },
      { label: 'Volumen', key: 'volume', num: 1, html: r => icp(r.volume), csv: r => r.volume == null ? '' : r.volume / 1e8 },
      { label: 'Verkäufe', key: 'sales', num: 1, html: r => num(r.sales) },
      { label: 'Halter', key: 'holders', num: 1, html: r => num(r.holders) },
      { label: 'Gelistet', key: 'listed', num: 1, html: r => num(r.listed) },
      { label: 'Marktwert', key: 'cap', num: 1, sort: r => r.floor * r.supply || null, html: r => icp(r.floor * r.supply || null), csv: r => r.floor && r.supply ? r.floor * r.supply / 1e8 : '' },
      { label: 'Stück', key: 'supply', num: 1, html: r => num(r.supply) },
      { label: 'Cycles', key: 'cycles', num: 1, sort: r => r.status && r.status !== 'ok' ? -1 : r.cycles, html: r => cyclesText(r) + (r.bild_tot ? ` <span class="ab klein">${t('+{0} von {1} Bild-Canistern tot', r.bild_tot, r.bild_n)}</span>` : ''), csv: r => r.status && r.status !== 'ok' ? r.status : r.cycles == null ? '' : r.cycles / T_CYC },
      { label: 'Letzter Verkauf', key: 'last_sale', html: r => datum(r.last_sale) },
      { label: 'Canister', key: 'id', html: r => `<span class="mono">${r.id}</span>` },
    ],
  });
}

// Alle Canister einer Sammlung: der Sammlungs-Canister und die Bild-Canister, die der Wochenlauf in den Bildern gefunden hat.
const zustandText = st => !st ? '–' : st === 'ok' ? `<span class="auf">${t('läuft')}</span>` : `<span class="ab">${t(st === 'gestoppt' ? 'Canister gestoppt' : 'Canister out of cycles')}</span>`;
const canisterTabelle = c => {
  const rows = [{ canister: c.id, rolle: 'Sammlung', status: c.status, cycles: c.cycles }, ...(c.canister ?? []).map(k => ({ ...k, rolle: 'Bilder' }))];
  return `<details class="canister" ${rows.some(r => r.status && r.status !== 'ok') ? 'open' : ''}><summary>${t('Canister ({0})', rows.length)}${rows.some(r => r.status && r.status !== 'ok') ? ` · <span class="ab">${t('{0} out of cycles', rows.filter(r => r.status && r.status !== 'ok').length)}</span>` : ''}</summary>
    <table><thead><tr><th>Canister</th><th>${t('Rolle')}</th><th>Status</th><th class="zahl-sp">Cycles</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td class="mono">${r.canister}</td><td>${t(r.rolle)}</td><td>${zustandText(r.status)}</td><td class="zahl-sp">${r.status === 'ok' ? cyclesText(r) : '–'}</td></tr>`).join('')}
    </tbody></table>${c.canister?.length ? '' : `<p class="dim klein">${t('Bild-Canister werden einmal pro Woche gesucht und geprüft.')}</p>`}</details>`;
};
async function sammlung(id, reiter = 'uebersicht') {
  const c = await get('/collection/' + id);
  document.title = c.name + ' | Quokka Scout';
  app.innerHTML = `<div class="kopf">${cover(c)}<div><h1>${esc(c.name)} ${stern(c.id)}</h1>
    <div class="mono dim">${c.id} · ${esc(c.interface)}</div>
    <div class="dim">${c.indexed_at ? t('Zuletzt abgefragt {0}', datum(c.indexed_at)) : t('Stand nftGeek-Abzug')}</div>${handeln(c.id)}</div></div>
    <div class="zahlen">
      ${[['Floor', icp(c.floor) + ' ICP' + dollar(c.floor)], ['Volumen', icp(c.volume) + ' ICP'], ['Volumen USD', usd(c.volume_usd)], ['Verkäufe', num(c.sales)],
        ['Halter', num(c.holders)], ['Gelistet', num(c.listed)], ['Stück', num(c.supply)], ['Erstverkäufe', num(c.primary?.n)],
        ['Erster Verkauf', datum(c.first_sale)], ['Letzter Verkauf', datum(c.last_sale)], ['Cycles', cyclesText(c)]].map(([k, v]) => `<div class="zahl"><span>${t(k)}</span><b>${v}</b></div>`).join('')}
    </div>
    ${canisterTabelle(c)}
    <div class="reiter" role="tablist">${['uebersicht', 'halter', 'verkaeufe', 'listings', 'nfts', 'erstverkaeufe', 'snapshot'].map(r => `<button role="tab" aria-selected="${r === reiter}" data-r="${r}">${t({ uebersicht: 'Übersicht', halter: 'Halter', verkaeufe: 'Verkäufe', listings: 'Listings', nfts: 'NFTs', erstverkaeufe: 'Erstverkäufe', snapshot: 'Halter-Snapshot' }[r])}</button>`).join('')}</div>
    <div id="t"></div>`;
  app.querySelector('.reiter').onclick = e => { const r = e.target.dataset.r; if (r) location.hash = `#/c/${id}/${r}`; };
  const tb = app.querySelector('#t');
  if (reiter === 'uebersicht') {
    tb.innerHTML = `<h2>${t('Floor-Verlauf')}</h2><div id="chart"></div>
      <div class="zwei"><div id="b1"></div><div id="b2"></div></div>
      <div class="zwei"><section><h2>${t('Halter-Verlauf')}</h2><div id="c-holders"></div></section><section><h2>${t('Listings-Verlauf')}</h2><div id="c-listed"></div></section></div>
      <h2>${t('Teuerste Verkäufe')}</h2><div class="raster" id="top"></div>
      <h2>${t('Günstigste Verkäufe')}</h2><div class="raster" id="low"></div>`;
    get(`/collection/${id}/floor`).then(p => chart(app.querySelector('#chart'), p));
    const st = await get(`/collection/${id}/stats`);
    const k = r => karte({ ...r, cid: c.id, name: c.name, interface: c.interface });
    app.querySelector('#top').innerHTML = st.top.map(k).join('') || '<p class="dim">–</p>';
    app.querySelector('#low').innerHTML = st.low.map(k).join('') || '<p class="dim">–</p>';
    const jahr = st.daily.filter(d => d[0] >= Date.now() - 365 * 864e5);
    balken(app.querySelector('#b1'), jahr, 2, 'Volumen je Tag in ICP', v => icp(v));
    balken(app.querySelector('#b2'), jahr, 1, 'Verkäufe je Tag', num);
    chart(app.querySelector('#c-holders'), st.holders, num);
    chart(app.querySelector('#c-listed'), st.listed, num);
    return;
  }
  const alles = sub => () => get(`/collection/${id}/${sub}?limit=50000`);
  const token = r => `<a class="name" href="#/t/${c.id}/${r.token}">${pic(c, r.token, r)}#${nr(c.id, r.token)}</a>`;
  if (reiter === 'halter') {
    const rows = await get(`/collection/${id}/holders?limit=50000`);
    tabelle(tb, { rows, name: `${c.alias ?? id}-halter`, filter: r => r.account + ' ' + (r.principal ?? ''), cols: [
      { label: 'Account-ID', key: 'account', html: r => wallet(r.account) },
      { label: 'Principal', key: 'principal', html: r => wallet(r.principal) },
      { label: 'Token', key: 'tokens', num: 1 },
      { label: 'Anteil', key: 'tokens', num: 1, html: r => (100 * r.tokens / (c.supply || 1)).toFixed(2) + ' %', csv: r => (100 * r.tokens / (c.supply || 1)).toFixed(4) },
    ] });
  } else if (reiter === 'verkaeufe') {
    const rows = await get(`/collection/${id}/sales?limit=2000`);
    tabelle(tb, { rows, name: `${c.alias ?? id}-verkaeufe`, loadAll: alles('sales'), filter: r => `${nr(id, r.token)} ${r.buyer} ${r.seller}`, cols: [
      { label: 'Token', key: 'token', html: token },
      { label: 'Preis ICP', key: 'price', num: 1, html: r => icp(r.price), csv: r => r.price / 1e8 },
      { label: 'Preis USD', key: 'price_usd', num: 1, html: r => usd(r.price_usd), csv: r => r.price_usd == null ? '' : r.price_usd / 1e4 },
      { label: 'Zeit', key: 't', html: r => datum(r.t), csv: r => new Date(r.t).toISOString() },
      { label: 'Käufer', key: 'buyer', html: r => wallet(r.buyer) },
      { label: 'Verkäufer', key: 'seller', html: r => wallet(r.seller) },
    ] });
  } else if (reiter === 'listings') {
    const rows = await get(`/collection/${id}/listings?limit=50000`);
    tabelle(tb, { rows, name: `${c.alias ?? id}-listings`, filter: r => `${nr(id, r.token)} ${r.seller}`, cols: [
      { label: 'Token', key: 'token', html: token },
      { label: 'Preis ICP', key: 'price', num: 1, html: r => icp(r.price), csv: r => r.price / 1e8 },
      { label: 'Verkäufer', key: 'seller', html: r => wallet(r.seller) },
    ] });
  } else if (reiter === 'nfts') {
    const rows = await get(`/collection/${id}/nfts?limit=50000`);
    let n = 120;
    const draw = () => { tb.innerHTML = `<div class="raster">${rows.slice(0, n).map(r => `<a class="karte" href="#/t/${c.id}/${r.token}">${pic(c, r.token, r, `${c.name} #${nr(c.id, r.token)}`)}
      <div>#${nr(c.id, r.token)}${r.price ? ` · <b>${icp(r.price)} ICP</b>` : ''}</div></a>`).join('')}</div>${rows.length > n ? `<button class="mehr">${t('Mehr zeigen')}</button>` : ''}`;
      tb.querySelector('.mehr')?.addEventListener('click', () => { n += 240; draw(); }); };
    draw();
  } else if (reiter === 'erstverkaeufe') {
    const rows = await get(`/collection/${id}/primary?limit=50000`);
    tabelle(tb, { rows, name: `${c.alias ?? id}-erstverkaeufe`, filter: r => `${r.buyer} ${r.tokens}`, cols: [
      { label: 'Zeit', key: 't', html: r => datum(r.t), csv: r => new Date(r.t).toISOString() },
      { label: 'Token', key: 'tokens', html: r => JSON.parse(r.tokens || '[]').map(x => `<a href="#/t/${c.id}/${x}">#${nr(c.id, x)}</a>`).join(' ') },
      { label: 'Preis ICP', key: 'price', num: 1, html: r => icp(r.price), csv: r => r.price == null ? '' : r.price / 1e8 },
      { label: 'Preis USD', key: 'price_usd', num: 1, html: r => usd(r.price_usd), csv: r => r.price_usd == null ? '' : r.price_usd / 1e4 },
      { label: 'Käufer', key: 'buyer', html: r => wallet(r.buyer) },
    ] });
  } else {
    const rows = await get(`/collection/${id}/snapshot?limit=50000`);
    tb.insertAdjacentHTML('beforebegin', `<p class="dim">${t('Besitzer jedes Tokens, Stand {0}.', datum(c.indexed_at) === '–' ? t('nftGeek-Abzug 19.12.2026') : datum(c.indexed_at))}</p>`);
    tabelle(tb, { rows, name: `${c.alias ?? id}-snapshot-${new Date().toISOString().slice(0, 10)}`, filter: r => `${nr(id, r.token)} ${r.account} ${r.principal ?? ''}`, cols: [
      { label: 'Token', key: 'token', html: token },
      { label: 'Account-ID', key: 'account', html: r => wallet(r.account) },
      { label: 'Principal', key: 'principal', html: r => wallet(r.principal) },
    ] });
  }
}

async function portfolio(id, reiter = 'wert') {
  const w = await get('/wallet/' + encodeURIComponent(id));
  const wert = w.tokens.reduce((s, t) => s + (t.floor ?? 0), 0);
  const gruppen = [...w.tokens.reduce((m, t) => m.set(t.cid, [...(m.get(t.cid) ?? []), t]), new Map()).values()];
  const gv = (w.sold.volume ?? 0) + wert - (w.bought.volume ?? 0);
  document.title = 'Wallet ' + kurz(id) + ' | Quokka Scout';
  const R = { wert: t('Wert'), nfts: `NFTs (${num(w.tokens.length)})`, aktivitaet: t('Käufe und Verkäufe ({0})', num(w.activity.length)), listings: t('Gelistet ({0})', num(w.listed.length)), erstkaeufe: t('Erstkäufe ({0})', num(w.primary.length)), tokens: 'Tokens', tokentx: t('Token-Transaktionen') };
  app.innerHTML = `<div class="kopf"><div><h1>Wallet <button id="merken" class="klein">${meine().includes(id) ? t('Im Portfolio') : t('Zum Portfolio')}</button></h1>
      ${w.name ? `<div class="pille">${esc(w.name)}</div>` : ''}<form class="leiste" id="namen"><input id="nname" placeholder="${t('Name, z. B. hank')}" value="${esc(nameZu(id) ?? '')}" maxlength="24" autocomplete="off"><button>${nameZu(id) ? t('Umbenennen') : t('Merken als')}</button>${nameZu(id) ? `<button type="button" id="namenweg" class="klein">${t('Entfernen')}</button>` : ''}</form>${w.principal ? `<div class="mono dim">Principal ${esc(w.principal)}</div>` : ''}<div class="mono dim">Account-ID ${esc(w.account)}</div></div></div>
    ${zahlen([['NFTs', num(w.tokens.length)], ['Sammlungen', num(gruppen.length)], ['Wert nach Floor', icp(wert) + ' ICP' + dollar(wert)],
      ['Gekauft', `${num(w.bought.n)} · ${icp(w.bought.volume)} ICP`], ['Verkauft', `${num(w.sold.n)} · ${icp(w.sold.volume)} ICP`],
      ['Gewinn/Verlust', `<span class="${gv >= 0 ? 'auf' : 'ab'}">${gv >= 0 ? '+' : ''}${icp(gv)} ICP</span>`]])}
    <p class="dim klein">${t('Gewinn/Verlust = Verkäufe + heutiger Floor-Wert − Käufe, nur Zweitmarkt.')}</p>
    <div class="reiter" role="tablist">${Object.entries(R).map(([k, v]) => `<button role="tab" data-r="${k}" aria-selected="${k === reiter}">${v}</button>`).join('')}</div>
    <div id="inhalt"></div>`;
  app.querySelector('.reiter').onclick = e => { const r = e.target.dataset.r; if (r) location.hash = `#/w/${encodeURIComponent(id)}/${r}`; };
  app.querySelector('#namen').onsubmit = e => { e.preventDefault();
    const n = app.querySelector('#nname').value.trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,24}$/.test(n)) return alert(t('Nur Buchstaben, Ziffern, - und _ (2 bis 24 Zeichen)'));
    if (namen()[n] && namen()[n] !== id) return alert(t('Dieser Name ist schon vergeben'));
    namenAendern(id, n); route(); };
  app.querySelector('#namenweg')?.addEventListener('click', () => { namenAendern(id, null); route(); });
  app.querySelector('#merken').onclick = e => { if (!meine().includes(id)) localStorage.setItem('wallets', JSON.stringify([...meine(), id])); e.target.textContent = t('Im Portfolio'); };
  const el = app.querySelector('#inhalt');
  const inUsd = e8s => KURS && e8s != null ? Math.round(e8s / 1e8 * KURS * 1e4) : null;
  if (reiter === 'wert') {
    // Wie nftGeek: je Sammlung Anzahl, Floor und Wert (Floor mal Anzahl) in ICP und USD. NFTs ohne Floor zählen mit 0.
    const rows = gruppen.map(g => ({ cid: g[0].cid, interface: g[0].interface, name: g[0].name, n: g.length, erstes: g[0],
      floor: g[0].floor ?? null, wert: g[0].floor == null ? null : g[0].floor * g.length })).sort((a, b) => (b.wert ?? -1) - (a.wert ?? -1));
    el.innerHTML = zahlen([['NFTs', num(w.tokens.length)], ['Floor-Wert ICP', icp(wert) + ' ICP'], ['Floor-Wert USD', usd(inUsd(wert))]]) + '<div id="wt"></div>';
    tabelle(el.querySelector('#wt'), { rows, name: 'wert-' + kurz(id), filter: r => r.name, cols: [
      { label: 'Sammlung', key: 'name', html: r => `<a class="name" href="#/c/${r.cid}">${esc(r.name)}</a>` },
      { label: 'NFTs', key: 'erstes', sort: r => r.n, html: r => `<a class="stapel" href="#/c/${r.cid}">${pic({ id: r.cid, interface: r.interface }, r.erstes.token, r.erstes)}${r.n > 1 ? `<span>+${r.n - 1}</span>` : ''}</a>`, csv: r => r.n },
      { label: 'Anzahl', key: 'n', num: 1 },
      { label: 'Floor ICP', key: 'floor', num: 1, html: r => icp(r.floor), csv: r => r.floor == null ? '' : r.floor / 1e8 },
      { label: 'Floor USD', key: 'floor', num: 1, html: r => usd(inUsd(r.floor)), csv: r => r.floor == null ? '' : inUsd(r.floor) / 1e4 },
      { label: 'Wert ICP', key: 'wert', num: 1, html: r => `<b>${icp(r.wert)}</b>`, csv: r => r.wert == null ? '' : r.wert / 1e8 },
      { label: 'Wert USD', key: 'wert', num: 1, html: r => usd(inUsd(r.wert)), csv: r => r.wert == null ? '' : inUsd(r.wert) / 1e4 },
    ] });
  } else if (reiter === 'nfts') {
    // Nach Sammlung gruppiert, teuerste Sammlung (Floor mal Anzahl) zuerst.
    gruppen.sort((a, b) => (b[0].floor ?? 0) * b.length - (a[0].floor ?? 0) * a.length);
    el.innerHTML = `<div class="leiste"><button id="pcsv">CSV</button></div>` + (gruppen.map(g => { const c = { id: g[0].cid, interface: g[0].interface };
      return `<section class="gruppe"><h2><a href="#/c/${c.id}">${esc(g[0].name)}</a> <span class="dim">${t('{0} Stück · Floor {1} · {2} ICP', num(g.length), icp(g[0].floor), icp((g[0].floor ?? 0) * g.length))}</span></h2>
        <div class="raster">${g.slice(0, 60).map(t => `<a class="karte" href="#/t/${t.cid}/${t.token}">${pic(c, t.token, t, `${t.name} #${nr(t.cid, t.token)}`)}<div>#${nr(t.cid, t.token)}</div></a>`).join('')}</div>
        ${g.length > 60 ? `<p class="dim">${t('{0} weitere im CSV und auf der {1}.', num(g.length - 60), `<a href="#/c/${c.id}/snapshot">${t('Sammlungsseite')}</a>`)}</p>` : ''}</section>`; }).join('') || `<p class="dim">${t('Keine NFTs gefunden.')}</p>`);
    el.querySelector('#pcsv').onclick = () => csv('portfolio-' + kurz(id), [{ label: 'Sammlung', key: 'name' }, { label: 'Canister', key: 'cid' }, { label: 'Token', key: 'token' }, { label: 'Floor ICP', key: 'floor', csv: r => r.floor == null ? '' : r.floor / 1e8 }], w.tokens);
  } else if (reiter === 'aktivitaet') {
    tabelle(el, { rows: w.activity, name: 'aktivitaet-' + kurz(id), filter: r => r.name, cols: [
      { label: 'Art', key: 'kind', html: r => `<span class="${r.kind === 'Kauf' ? 'ab' : 'auf'}">${t(r.kind)}</span>` },
      { label: 'NFT', key: 'name', html: r => `<a class="name" href="#/t/${r.cid}/${r.token}">${pic({ id: r.cid, interface: r.interface }, r.token, r)}${esc(r.name)} #${nr(r.cid, r.token)}</a>` },
      { label: 'Preis ICP', key: 'price', num: 1, html: r => icp(r.price), csv: r => r.price / 1e8 },
      { label: 'Zeit', key: 't', html: r => datum(r.t), csv: r => new Date(r.t).toISOString() },
      { label: 'Gegenseite', key: 'seller', html: r => wallet(r.kind === 'Kauf' ? r.seller : r.buyer) },
    ] });
  } else if (reiter === 'listings') {
    tabelle(el, { rows: w.listed, name: 'listings-' + kurz(id), cols: [
      { label: 'NFT', key: 'name', html: r => `<a class="name" href="#/t/${r.cid}/${r.token}">${pic({ id: r.cid, interface: r.interface }, r.token, r)}${esc(r.name)} #${nr(r.cid, r.token)}</a>` },
      { label: 'Preis ICP', key: 'price', num: 1, html: r => icp(r.price), csv: r => r.price / 1e8 },
      { label: 'Floor', key: 'floor', num: 1, html: r => icp(r.floor), csv: r => r.floor == null ? '' : r.floor / 1e8 },
    ] });
  } else if (reiter === 'tokentx') {
    el.innerHTML = `<p class="dim">${t('Frage die Index-Canister der Token-Ledger ab, das dauert einige Sekunden …')}</p>`;
    const rows = await get(`/wallet/${encodeURIComponent(id)}/tokentx`);
    const ich = new Set([w.principal, w.account].filter(Boolean)), rein = r => ich.has((r.to ?? '').split('.')[0]);
    el.innerHTML = `<p class="dim">${t('Die letzten 100 Transaktionen je Token, direkt aus den Index-Canistern der Ledger.')}${w.principal ? '' : ' ' + t('Mit einer Account-ID nur ICP.')}</p><div id="tt"></div>`;
    tabelle(el.querySelector('#tt'), { rows, name: 'token-transaktionen-' + kurz(id), filter: r => `${r.symbol} ${r.from} ${r.to}`, cols: [
      { label: 'Zeit', key: 't', html: r => datum(r.t), csv: r => new Date(r.t).toISOString() },
      { label: 'Token', key: 'symbol', html: r => `<a href="#/token/${r.ledger}"><b>${esc(r.symbol)}</b></a>` },
      { label: 'Art', key: 'op', html: r => `<span class="${r.op === 'transfer' ? (rein(r) ? 'auf' : 'ab') : 'dim'}">${t(r.op === 'transfer' ? (rein(r) ? 'Eingang' : 'Ausgang') : r.op)}</span>`, csv: r => r.op },
      { label: 'Menge', key: 'amount', num: 1, sort: r => Number(r.amount) / 10 ** r.decimals, html: r => betrag(r.amount, r.decimals), csv: r => betrag(r.amount, r.decimals) },
      { label: 'Von', key: 'from', html: r => wallet(r.from) },
      { label: 'An', key: 'to', html: r => wallet(r.to) },
      { label: 'Block', key: 'id', num: 1 },
    ] });
  } else if (reiter === 'erstkaeufe') {
    tabelle(el, { rows: w.primary, name: 'erstkaeufe-' + kurz(id), filter: r => r.name, cols: [
      { label: 'Sammlung', key: 'name', html: r => `<a href="#/c/${r.cid}">${esc(r.name)}</a>` },
      { label: 'Token', key: 'tokens', html: r => JSON.parse(r.tokens || '[]').map(x => `<a href="#/t/${r.cid}/${x}">#${nr(r.cid, x)}</a>`).join(' ') },
      { label: 'Preis ICP', key: 'price', num: 1, html: r => icp(r.price), csv: r => r.price == null ? '' : r.price / 1e8 },
      { label: 'Zeit', key: 't', html: r => datum(r.t), csv: r => new Date(r.t).toISOString() },
    ] });
  } else {
    el.innerHTML = `<p class="dim">${t('Frage die Token-Ledger ab, das dauert einige Sekunden …')}</p>`;
    const tk = await get(`/wallet/${encodeURIComponent(id)}/tokens`);
    const menge = r => (Number(BigInt(r.balance)) / 10 ** r.decimals).toLocaleString(locale(), { maximumFractionDigits: 4 });
    el.innerHTML = `${w.principal ? '' : `<p class="dim">${t('Mit einer Account-ID lässt sich nur der ICP-Saldo abfragen. Für alle Tokens den Principal eingeben.')}</p>`}<div id="tt"></div>`;
    tabelle(el.querySelector('#tt'), { rows: tk, name: 'tokens-' + kurz(id), cols: [
      { label: 'Token', key: 'symbol', html: r => `<b>${esc(r.symbol)}</b> <span class="dim">${esc(r.name)}</span>` },
      { label: 'Menge', key: 'balance', num: 1, sort: r => Number(BigInt(r.balance)) / 10 ** r.decimals, html: menge, csv: menge },
      { label: 'Ledger', key: 'id', html: r => `<span class="mono dim">${r.id}</span>` },
    ] });
  }
}

async function nft(cid, token) {
  const d = await get(`/token/${cid}/${token}`), c = d.collection;
  document.title = `${c.name} #${nr(c.id, token)} | Quokka Scout`;
  const owner = d.owner?.principal ?? d.owner?.account;
  app.innerHTML = `<div class="nft"><div class="gross">${pic(c, Number(token), d, `${c.name} #${nr(c.id, token)}`, true)}</div>
    <div><p><a href="#/c/${c.id}">${esc(c.name)}</a></p><h1>#${nr(c.id, token)}</h1>${handeln(c.id, false, token)}
      ${zahlen([['Besitzer', owner ? wallet(owner) : '–'], ['Gelistet für', d.listing ? icp(d.listing.price) + ' ICP' + dollar(d.listing.price) : t('nicht gelistet')],
        ['Floor der Sammlung', icp(c.floor) + ' ICP' + dollar(c.floor)], ['Letzter Verkauf', d.history[0] ? icp(d.history[0].price) + ' ICP' : '–'], ['Verkäufe', num(d.history.length)]])}
      ${c.interface === 'EXT' ? `<p class="dim mono">${t('Token-ID {0}', tid(c.id, Number(token)))}</p>` : ''}
      ${d.media ? `<p><a href="${esc(d.media)}" target="_blank" rel="noopener">${t('Original öffnen')}</a></p>` : ''}</div></div>
    <h2>${t('Verkaufshistorie')}</h2><div id="t"></div>`;
  tabelle(app.querySelector('#t'), { rows: d.history, name: `${c.name}-${token}-verkaeufe`, cols: [
    { label: 'Zeit', key: 't', html: r => datum(r.t), csv: r => new Date(r.t).toISOString() },
    { label: 'Preis ICP', key: 'price', num: 1, html: r => icp(r.price), csv: r => r.price / 1e8 },
    { label: 'Preis USD', key: 'price_usd', num: 1, html: r => usd(r.price_usd), csv: r => r.price_usd == null ? '' : r.price_usd / 1e4 },
    { label: 'Käufer', key: 'buyer', html: r => wallet(r.buyer) },
    { label: 'Verkäufer', key: 'seller', html: r => wallet(r.seller) },
  ] });
}

// --- Markt-Dashboard ---
const zeit = ms => { const s = (Date.now() - ms) / 1000; return s < 3600 ? t('vor {0} min', Math.max(1, Math.round(s / 60))) : s < 86400 ? t('vor {0} h', Math.round(s / 3600)) : s < 86400 * 30 ? t('vor {0} T', Math.round(s / 86400)) : datum(ms); };
const zahlen = list => `<div class="zahlen">${list.map(([k, v]) => `<div class="zahl"><span>${t(k)}</span><b>${v}</b></div>`).join('')}</div>`;
const karte = r => `<a class="karte" href="#/t/${r.cid}/${r.token}">${pic({ id: r.cid, interface: r.interface }, r.token, r, `${r.name} #${nr(r.cid, r.token)}`)}
  <div><b>${icp(r.price)} ICP</b> <span class="dim">${usd(r.price_usd)}</span><br>${esc(r.name)} #${nr(r.cid, r.token)}<br><span class="dim">${zeit(r.t)}</span></div></a>`;
// Live-Feed: ein Ereignis je Zeile, Texte wie bei nftGeek.
const uhr = ms => new Date(ms).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
const was = r => r.kind === 'sold' ? `<span class="auf">●</span> ${t('Verkauft für {0} ICP', icp(r.price))}${dollar(r.price)}`
  : r.kind === 'listed' ? `<span class="neu">●</span> ${t('Gelistet für {0} ICP', icp(r.price))}${dollar(r.price)}`
  : r.kind === 'down' ? `<span class="ab">↓</span> ${t('Preis runter von {0} auf {1} ICP', icp(r.old), icp(r.price))}${dollar(r.price)}`
  : r.kind === 'up' ? `<span class="auf">↑</span> ${t('Preis rauf von {0} auf {1} ICP', icp(r.old), icp(r.price))}`
  : r.kind === 'removed' ? `<span class="dim">✕</span> ${t('Listing zurückgezogen')}`
  : `<span class="${r.price < r.old ? 'ab' : 'auf'}">${r.price < r.old ? '↓' : '↑'}</span> ${t(r.price < r.old ? 'Floor runter! Neuer Floor: {0} ICP' : 'Floor rauf! Neuer Floor: {0} ICP', icp(r.price))} ${prozent(r.price, r.old)}`;
const ereignis = r => `<li data-t="${r.t}"><a href="#/t/${r.cid}/${r.token}">${pic({ id: r.cid, interface: r.interface }, r.token, r)}</a>
  <div><span class="dim">${Date.now() - r.t < 864e5 ? uhr(r.t) : zeit(r.t)}</span> <a href="#/c/${r.cid}">${esc(r.name)}</a> #${nr(r.cid, r.token)}<br>${was(r)}</div>${handeln(r.cid, true, r.token)}</li>`;
// Läuft nur, solange die Seite offen ist, die das Element enthält.
// Neue Einträge oben einfügen statt alles neu zu zeichnen, so laden die vorhandenen Bilder nicht nochmal. max kürzt die Liste.
function liveNeu(el, url, filter = () => true, max = 0) {
  let oben = Math.max(0, ...[...el.querySelectorAll('li[data-t]')].map(li => +li.dataset.t));
  const id = setInterval(async () => {
    if (!el.isConnected) return clearInterval(id);
    const neu = (await get(url)).filter(r => filter(r) && r.t > oben);
    if (!neu.length) return;
    oben = Math.max(oben, ...neu.map(r => r.t));
    el.insertAdjacentHTML('afterbegin', neu.map(ereignis).join(''));
    while (max && el.querySelectorAll('li:not([hidden])').length > max) el.querySelector('li:not([hidden]):last-of-type')?.remove();
  }, 30_000);
}
// Wartet, bis alle Bilder in els geladen oder fehlgeschlagen sind, höchstens 15 s.
// Wartet, bis alle Bilder in els fertig sind (auch Ersatzbilder nach einem 404 der Vorschau), höchstens 15 s.
async function bilderFertig(els) {
  const bis = Date.now() + 15_000;
  while (Date.now() < bis) {
    const offen = els.flatMap(e => [...e.querySelectorAll('img')]).filter(i => !i.complete);
    if (!offen.length) return;
    await Promise.race([new Promise(r => setTimeout(r, 500)), ...offen.map(i => new Promise(r => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }))]);
  }
}
const prozent = (a, b) => !b ? (a ? `<span class="neu">${t('neu')}</span>` : '–') : `<span class="${a >= b ? 'auf' : 'ab'}">${a >= b ? '+' : ''}${Math.round(100 * (a - b) / b)} %</span>`;

function balken(el, pts, i, label, fmt) {
  const max = Math.max(...pts.map(p => p[i]), 1), w = 1000 / Math.max(pts.length, 1);
  el.innerHTML = `<div class="achse dim">${t('{0}, höchster Tag {1}', t(label), fmt(max))}</div>
    <svg class="chart klein" viewBox="0 0 1000 160" preserveAspectRatio="none" role="img" aria-label="${t(label)}">${pts.map((p, k) =>
      `<rect x="${(k * w).toFixed(1)}" width="${Math.max(w - 0.5, 0.5).toFixed(1)}" y="${(160 - 150 * p[i] / max).toFixed(1)}" height="${(150 * p[i] / max).toFixed(1)}"><title>${new Date(p[0]).toLocaleDateString(locale())}: ${fmt(p[i])}</title></rect>`).join('')}</svg>`;
}

let bereich = '24h';
async function startseite() {
  document.title = 'Quokka Scout: ICP NFT Index with Telegram Alerts';
  const [m, daily, feed] = await Promise.all([get('/market?range=' + bereich), get('/daily'), get('/live?limit=10')]);
  const B = { '24h': t('24 Stunden'), '7d': t('7 Tage'), '30d': t('30 Tage'), all: t('Allzeit') };
  app.innerHTML = `<h1>${t('NFT-Markt auf ICP')}</h1>
    <div class="hinweis-box"><b>${t('Deine Sammlung fehlt?')}</b> ${t('Trag sie in')} <a href="https://github.com/hankolious/quokka-scout/blob/main/sammlungen.csv" target="_blank" rel="noopener">sammlungen.csv</a> ${t('auf GitHub ein: Canister-ID, Name, EXT oder ICRC7. Dann einen Pull Request öffnen.')}</div>
    ${zahlen([['Verkäufe gesamt', num(m.totals.sales)], ['Volumen gesamt', icp(m.totals.volume) + ' ICP'], ['Volumen USD', usd(m.totals.volume_usd)], ['Sammlungen', num((await sammlungen()).length)]])}
    <h2>${t('Live-Feed')} <a class="klein-link" href="#/feed">${t('alle')}</a></h2><ul class="liste live-raster" id="live">${feed.map(ereignis).join('')}</ul>
    <div class="reiter" role="tablist">${Object.entries(B).map(([k, v]) => `<button role="tab" data-b="${k}" aria-selected="${k === bereich}">${v}</button>`).join('')}</div>
    ${zahlen([['Verkäufe', num(m.period.sales)], ['Volumen', icp(m.period.volume) + ' ICP'], ['Käufer', num(m.period.buyers)], ['Verkäufer', num(m.period.sellers)]])}
    <h2>${t('Teuerste Verkäufe')} · ${B[bereich]}</h2>
    <div class="raster">${m.top.map(karte).join('') || `<p class="dim">${t('Keine Verkäufe in diesem Zeitraum.')}</p>`}</div>
    <section><h2 class="mit-leiste">${t('Sammlungen')} · ${B[bereich]}</h2><div id="trend"></div></section>
    <div class="zwei">
      <section><h2>${t('Top-Käufer')}</h2><ol class="rang">${m.buyers.map(b => `<li>${wallet(b.who)}<span class="dim">${t('{0} Käufe', num(b.n))}</span><b>${icp(b.volume)} ICP</b></li>`).join('') || '<li class="dim">–</li>'}</ol></section>
      <section><h2>${t('Top-Verkäufer')}</h2><ol class="rang">${m.sellers.map(b => `<li>${wallet(b.who)}<span class="dim">${t('{0} Verkäufe', num(b.n))}</span><b>${icp(b.volume)} ICP</b></li>`).join('') || '<li class="dim">–</li>'}</ol></section>
    </div>
    <h2>${t('Günstigste Verkäufe')} · ${B[bereich]}</h2>
    <div class="raster">${m.low.map(karte).join('') || '<p class="dim">–</p>'}</div>
    <h2>${t('Verlauf, letzte 2 Jahre')}</h2>
    <div class="zwei"><div id="b1"></div><div id="b2"></div></div>
    <p><a class="knopf" href="#/sammlungen">${t('Alle {0} Sammlungen', num((await sammlungen()).length))}</a></p>`;
  app.querySelector('.reiter').onclick = e => { if (e.target.dataset.b) { bereich = e.target.dataset.b; route(); } };
  tabelle(app.querySelector('#trend'), { rows: m.collections, name: 'sammlungen-' + bereich, cols: [
    { label: 'Sammlung', key: 'name', html: r => `<a class="name" href="#/c/${r.id}">${cover(r)}${esc(r.name)}</a>` },
    { label: 'Volumen', key: 'volume', num: 1, html: r => icp(r.volume), csv: r => r.volume / 1e8 },
    { label: 'Änderung', key: 'prev_volume', num: 1, sort: r => r.prev_volume ? r.volume / r.prev_volume : Infinity, html: r => bereich === 'all' ? '–' : prozent(r.volume, r.prev_volume), csv: r => r.prev_volume ? ((r.volume - r.prev_volume) / r.prev_volume).toFixed(3) : '' },
    { label: 'Verkäufe', key: 'sales', num: 1 },
    { label: 'Floor', key: 'floor', num: 1, html: r => icp(r.floor), csv: r => r.floor == null ? '' : r.floor / 1e8 },
  ] });
  // CSV-Leiste in die Überschrift, damit beide Spalten oben gleich hoch anfangen.
  app.querySelector('h2.mit-leiste').append(app.querySelector('#trend .leiste'));
  liveNeu(app.querySelector('#live'), '/live?limit=10', undefined, 10);
  balken(app.querySelector('#b1'), daily, 2, 'Volumen je Tag in ICP', v => icp(v));
  balken(app.querySelector('#b2'), daily, 1, 'Verkäufe je Tag', num);
}

let feedArt = '';
const SEITE = 20;
async function feedseite() {
  document.title = t('Live-Feed') + ' | Quokka Scout';
  const A = { '': 'Alle', merk: 'Merkliste', sold: 'Verkäufe', listed: 'Gelistet', preis: 'Preisänderungen', removed: 'Zurückgezogen', floor: 'Floor' };
  const passt = r => !feedArt || feedArt === 'merk' || r.kind === feedArt || (feedArt === 'preis' && (r.kind === 'up' || r.kind === 'down'));
  const merkUrl = `&cids=${gemerkt().join(',')}&wallets=${meine().map(encodeURIComponent).join(',')}`;
  const quelle = '/live?limit=100' + (feedArt === 'merk' ? merkUrl : '');
  const rows = (await get(quelle)).filter(passt);
  app.innerHTML = `<h1>${t('Live-Feed')}</h1><p class="dim">${t('Die letzten 100 Verkäufe und Listing-Änderungen über alle Sammlungen, aktualisiert alle 30 Sekunden.')}</p>
    <div class="reiter" role="tablist">${Object.entries(A).map(([k, v]) => `<button role="tab" data-a="${k}" aria-selected="${k === feedArt}">${t(v)}</button>`).join('')}</div>
    <ul class="liste" id="live">${rows.slice(0, SEITE).map(ereignis).join('').replaceAll('loading="lazy"', 'loading="eager"') || `<li class="dim">${t(feedArt === 'merk' ? 'Noch nichts gemerkt. Sammlungen mit ☆ merken, Wallets unter Portfolio hinzufügen.' : 'Keine Einträge')}</li>`}</ul>
    <button class="knopf mehr" ${rows.length > SEITE ? '' : 'hidden'}>${t('Mehr zeigen')}</button>`;
  app.querySelector('.reiter').onclick = e => { if (e.target.dataset.a != null) { feedArt = e.target.dataset.a; route(); } };
  const ul = app.querySelector('#live'), mehr = app.querySelector('.mehr');
  let gezeigt = SEITE, geladen = SEITE;
  mehr.onclick = () => {
    gezeigt += SEITE;
    for (const li of [...ul.querySelectorAll('li[hidden]')].slice(0, SEITE)) li.hidden = false;
    // Noch nicht vorgeladen: direkt anhängen, der Hintergrund macht danach weiter.
    if (geladen < Math.min(gezeigt, rows.length)) { ul.insertAdjacentHTML('beforeend', rows.slice(geladen, gezeigt).map(ereignis).join('')); geladen = Math.min(gezeigt, rows.length); }
    mehr.hidden = gezeigt >= rows.length;
  };
  // Erst die sichtbaren 20 Bilder, dann im Hintergrund je 20 weitere vorladen (versteckt, eager), damit „Mehr zeigen“ sofort da ist.
  (async () => {
    await bilderFertig([ul]);
    while (geladen < rows.length && ul.isConnected) {
      const tmp = document.createElement('ul');
      tmp.innerHTML = rows.slice(geladen, geladen + SEITE).map(ereignis).join('').replaceAll('loading="lazy"', 'loading="eager"');
      const neu = [...tmp.children];
      for (const li of neu) { li.hidden = geladen >= gezeigt; ul.append(li); geladen++; }
      await bilderFertig(neu);
    }
  })();
  liveNeu(ul, quelle.replace('limit=100', 'limit=' + SEITE), passt);
}

// --- Halter-Snapshot über mehrere Sammlungen (z. B. für Airdrops) ---
async function snapshotseite() {
  document.title = t('Halter-Snapshot') + ' | Quokka Scout';
  const alle = await sammlungen(), gew = (location.hash.split('?ids=')[1] ?? '').split(',').filter(Boolean);
  const name = id => alle.find(c => c.id === id)?.name ?? id;
  app.innerHTML = `<h1>${t('Halter-Snapshot')}</h1><p class="dim">${t('Besitzer aller Token aus bis zu 20 Sammlungen, mit Anzahl je Sammlung. Zum Beispiel für Airdrops.')}</p>
    <form class="leiste" id="add"><input list="sl" id="neu" placeholder="${t('Sammlung hinzufügen')}"><datalist id="sl">${alle.slice(0, 1500).map(c => `<option value="${esc(c.name)}">`).join('')}</datalist>
    <button>${t('Hinzufügen')}</button></form>
    <p>${gew.map(id => `<span class="pille">${esc(name(id))} <a href="#/snapshot?ids=${gew.filter(x => x !== id).join(',')}" aria-label="${t('Entfernen')}">×</a></span>`).join(' ')}</p><div id="t"></div>`;
  app.querySelector('#add').onsubmit = e => { e.preventDefault(); const v = app.querySelector('#neu').value.trim().toLowerCase();
    const c = alle.find(c => c.name.toLowerCase() === v || c.id === v) ?? alle.find(c => c.name.toLowerCase().includes(v));
    if (c && !gew.includes(c.id)) location.hash = '#/snapshot?ids=' + [...gew, c.id].join(','); };
  if (!gew.length) return;
  const rows = await get('/snapshot?ids=' + gew.join(','));
  tabelle(app.querySelector('#t'), { rows, name: 'snapshot-' + new Date().toISOString().slice(0, 10), filter: r => r.account + ' ' + (r.principal ?? ''), cols: [
    { label: 'Account-ID', key: 'account', html: r => wallet(r.account) },
    { label: 'Principal', key: 'principal', html: r => wallet(r.principal) },
    { label: 'Gesamt', key: 'total', num: 1 },
    ...gew.map(id => ({ label: name(id), key: id, num: 1, sort: r => r.per[id] ?? 0, html: r => num(r.per[id] ?? 0), csv: r => r.per[id] ?? 0 })),
  ] });
}

// --- Portfolio über mehrere Wallets, gespeichert nur im Browser ---
const meine = () => JSON.parse(localStorage.getItem('wallets') ?? '[]');
// Merkliste der Sammlungen, nur in diesem Browser. Stern-Knopf überall gleich, ein Klick-Handler für alle.
const gemerkt = () => JSON.parse(localStorage.getItem('merkliste') ?? '[]');
// Gemerkte Namen für Wallets, nur in diesem Browser: { name: principal oder account }.
const namen = () => JSON.parse(localStorage.getItem('wallet-namen') ?? '{}');
const nameZu = id => Object.keys(namen()).find(n => namen()[n] === id);
const namenAendern = (id, neu) => { const m = namen(); for (const k of Object.keys(m)) if (m[k] === id) delete m[k]; if (neu) m[neu] = id; localStorage.setItem('wallet-namen', JSON.stringify(m)); };
const stern = cid => `<button class="stern" data-stern="${cid}" aria-pressed="${gemerkt().includes(cid)}" title="${t('Merken')}">${gemerkt().includes(cid) ? '★' : '☆'}</button>`;
document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-stern]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const id = b.dataset.stern, m = gemerkt(), an = !m.includes(id);
  localStorage.setItem('merkliste', JSON.stringify(an ? [...m, id] : m.filter(x => x !== id)));
  document.querySelectorAll(`[data-stern="${id}"]`).forEach(x => { x.textContent = an ? '★' : '☆'; x.setAttribute('aria-pressed', an); });
});
async function portfolioseite() {
  document.title = 'Portfolio | Quokka Scout';
  const ws = meine();
  app.innerHTML = `<h1>Portfolio</h1><p class="dim">${t('Mehrere Wallets zusammen. Die Liste bleibt nur in diesem Browser.')}</p>
    <h2>Wallets</h2>
    <form class="leiste" id="add"><input id="neuname" placeholder="${t('Name, z. B. hank')}" maxlength="24" autocomplete="off"><input id="neu" placeholder="${t('Principal oder Account-ID')}" autocomplete="off"><button>${t('Hinzufügen')}</button></form>
    <ul class="liste" id="wallets">${ws.map(w => `<li><a href="#/w/${esc(w)}"><b>${esc(nameZu(w) ?? t('ohne Name'))}</b></a> <span class="mono dim">${esc(kurz(w))}</span> <button class="klein" data-umb="${esc(w)}">${t('Umbenennen')}</button> <button class="klein" data-weg="${esc(w)}">${t('Entfernen')}</button></li>`).join('') || `<li class="dim">${t('Noch keine Wallet. Principal oder Account-ID eintragen, optional mit Namen.')}</li>`}</ul>
    <div id="inhalt"></div>`;
  const namenOk = n => { if (!/^[a-z0-9_-]{2,24}$/.test(n)) { alert(t('Nur Buchstaben, Ziffern, - und _ (2 bis 24 Zeichen)')); return false; } return true; };
  app.querySelector('#add').onsubmit = e => { e.preventDefault();
    const v = app.querySelector('#neu').value.trim(), n = app.querySelector('#neuname').value.trim().toLowerCase();
    if (!v) return;
    if (n && (!namenOk(n) || (namen()[n] && namen()[n] !== v))) return alert(t('Dieser Name ist schon vergeben'));
    if (!ws.includes(v)) localStorage.setItem('wallets', JSON.stringify([...ws, v]));
    if (n) namenAendern(v, n);
    route(); };
  app.querySelectorAll('[data-weg]').forEach(a => a.onclick = () => { const w = a.dataset.weg; localStorage.setItem('wallets', JSON.stringify(ws.filter(x => x !== w))); namenAendern(w, null); route(); });
  app.querySelectorAll('[data-umb]').forEach(a => a.onclick = () => { const w = a.dataset.umb, n = (prompt(t('Name, z. B. hank'), nameZu(w) ?? '') ?? '').trim().toLowerCase();
    if (!n) return; if (!namenOk(n)) return; if (namen()[n] && namen()[n] !== w) return alert(t('Dieser Name ist schon vergeben'));
    namenAendern(w, n); route(); });
  if (!ws.length) return;
  const list = await Promise.all(ws.map(w => get('/wallet/' + encodeURIComponent(w))));
  const tokens = list.flatMap(w => w.tokens), wert = tokens.reduce((s, x) => s + (x.floor ?? 0), 0);
  const b = list.reduce((s, w) => s + (w.bought.volume ?? 0), 0), v = list.reduce((s, w) => s + (w.sold.volume ?? 0), 0), gv = v + wert - b;
  const el = app.querySelector('#inhalt');
  el.innerHTML = zahlen([['Wallets', num(ws.length)], ['NFTs', num(tokens.length)], ['Wert nach Floor', icp(wert) + ' ICP'], ['Gekauft', icp(b) + ' ICP'], ['Verkauft', icp(v) + ' ICP'],
    ['Gewinn/Verlust', `<span class="${gv >= 0 ? 'auf' : 'ab'}">${gv >= 0 ? '+' : ''}${icp(gv)} ICP</span>`]]) + '<div id="t"></div>';
  const g = [...tokens.reduce((m, x) => m.set(x.cid, [...(m.get(x.cid) ?? []), x]), new Map()).values()];
  tabelle(el.querySelector('#t'), { rows: g.map(x => ({ cid: x[0].cid, name: x[0].name, interface: x[0].interface, n: x.length, floor: x[0].floor, wert: (x[0].floor ?? 0) * x.length, first_token: x[0].token, thumb: x[0].thumb })),
    name: 'portfolio', filter: r => r.name, cols: [
      { label: 'Sammlung', key: 'name', html: r => `<a class="name" href="#/c/${r.cid}">${pic({ id: r.cid, interface: r.interface }, r.first_token, r)}${esc(r.name)}</a>` },
      { label: 'Stück', key: 'n', num: 1 },
      { label: 'Floor', key: 'floor', num: 1, html: r => icp(r.floor), csv: r => r.floor == null ? '' : r.floor / 1e8 },
      { label: 'Wert nach Floor', key: 'wert', num: 1, html: r => icp(r.wert), csv: r => r.wert / 1e8 },
    ] });
}

// --- Tokens (ICRC-Ledger) ---
async function tokenliste() {
  document.title = 'Tokens | Quokka Scout';
  const rows = await get('/tokens');
  app.innerHTML = `<h1>Tokens</h1><p class="dim">${t('{0} Token-Ledger. Transaktionen live aus dem Ledger, Halter Stand nftGeek-Abzug.', num(rows.length))}</p><div id="t"></div>`;
  tabelle(app.querySelector('#t'), { rows, name: 'tokens', filter: r => `${r.symbol} ${r.name} ${r.id}`, cols: [
    { label: 'Token', key: 'symbol', html: r => `<a class="name" href="#/token/${r.id}"><b>${esc(r.symbol)}</b> <span class="dim">${esc(r.name)}</span></a>` },
    { label: 'Transaktionen', key: 'log_length', num: 1, sort: r => r.log_length ?? r.archived_tx, html: r => num(r.log_length ?? r.archived_tx) },
    { label: 'Halter', key: 'holders', num: 1, html: r => num(r.holders) },
    { label: 'Index', key: 'index_id', html: r => r.index_id ? `<span class="mono dim">${r.index_id}</span>` : '–' },
    { label: 'Ledger', key: 'id', html: r => `<span class="mono dim">${r.id}</span>` },
  ] });
}

async function tokenseite(id, reiter = 'uebersicht') {
  const l = await get('/ledger/' + id), lv = l.live ?? {};
  document.title = `${l.symbol} | Quokka Scout`;
  const R = { uebersicht: 'Übersicht', transaktionen: 'Transaktionen', halter: 'Top-Halter' };
  app.innerHTML = `<div class="kopf"><div><h1>${esc(l.symbol)}</h1><div class="dim">${esc(l.name)}</div><div class="mono dim">Ledger ${l.id}${l.index_id ? ' · Index ' + l.index_id : ''}</div></div></div>
    ${zahlen([['Transaktionen', num(lv.log_length ?? l.archived_tx)], ['Umlaufmenge', lv.supply ? betrag(lv.supply, l.decimals) : '–'], ['Halter', num(l.holders)], ['Nachkommastellen', num(l.decimals)]])}
    ${lv.error ? `<p class="dim">${t('Ledger antwortet nicht')}: ${esc(lv.error.slice(0, 120))}</p>` : ''}
    <div class="reiter" role="tablist">${Object.entries(R).map(([k, v]) => `<button role="tab" data-r="${k}" aria-selected="${k === reiter}">${t(v)}</button>`).join('')}</div><div id="t"></div>`;
  app.querySelector('.reiter').onclick = e => { const r = e.target.dataset.r; if (r) location.hash = `#/token/${id}/${r}`; };
  const tb = app.querySelector('#t'), fmt = v => (v / 10 ** l.decimals).toLocaleString(locale(), { maximumFractionDigits: 0 });
  if (reiter === 'uebersicht') {
    tb.innerHTML = `<div class="zwei"><div id="b1"></div><div id="b2"></div></div><div class="zwei"><div id="b3"></div><div id="b4"></div></div>
      <p class="dim klein">${t('Verläufe bis zum nftGeek-Abzug am 19.12.2026.')}</p>`;
    const c = l.charts, d = k => c[k].map(([x, y]) => [x, y]);
    balken(tb.querySelector('#b1'), d('tx'), 1, 'Transaktionen je Tag', num);
    balken(tb.querySelector('#b2'), d('volume'), 1, 'Volumen je Tag', fmt);
    balken(tb.querySelector('#b3'), d('uniques'), 1, 'Aktive Konten je Tag', num);
    balken(tb.querySelector('#b4'), d('accounts_new'), 1, 'Neue Konten je Tag', num);
  } else if (reiter === 'transaktionen') {
    tb.innerHTML = `<p class="dim">${t('Die letzten 100 Transaktionen, live aus dem Ledger.')}</p><div id="tt"></div>`;
    tabelle(tb.querySelector('#tt'), { rows: lv.tx ?? [], name: `${l.symbol}-transaktionen`, filter: r => `${r.from} ${r.to}`, cols: [
      { label: 'Block', key: 'id', num: 1 },
      { label: 'Zeit', key: 't', html: r => datum(r.t), csv: r => new Date(r.t).toISOString() },
      { label: 'Art', key: 'op', html: r => t(r.op) },
      { label: 'Menge', key: 'amount', num: 1, sort: r => Number(r.amount), html: r => betrag(r.amount, l.decimals), csv: r => betrag(r.amount, l.decimals) },
      { label: 'Von', key: 'from', html: r => wallet(r.from) },
      { label: 'An', key: 'to', html: r => wallet(r.to) },
    ] });
  } else {
    tb.innerHTML = `<p class="dim">${t('Stand nftGeek-Abzug 19.12.2026. Die Ledger selbst führen keine Rangliste.')}</p><div id="tt"></div>`;
    tabelle(tb.querySelector('#tt'), { rows: l.top, name: `${l.symbol}-top-halter`, filter: r => r.account, cols: [
      { label: 'Rang', key: 'rank', num: 1 },
      { label: 'Konto', key: 'account', html: r => wallet(r.account) },
      { label: 'Menge', key: 'amount', num: 1, html: r => (r.amount ?? 0).toLocaleString(locale(), { maximumFractionDigits: 2 }) },
      { label: 'Anteil', key: 'amount', num: 1, sort: r => r.amount, html: r => lv.supply ? (100 * r.amount / (Number(BigInt(lv.supply)) / 10 ** l.decimals)).toFixed(2) + ' %' : '–' },
    ] });
  }
}

async function route() {
  const [, seite, id, sub] = location.hash.split('?')[0].split('/');
  const aktiv = seite === 'c' ? '#/sammlungen' : seite === 'w' ? '#/portfolio' : seite === 'token' ? '#/tokens' : seite ? '#/' + seite : '#/';
  for (const a of document.querySelectorAll('nav a')) a.getAttribute('href') === aktiv ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  app.innerHTML = `<p class="dim">${t('Lade …')}</p>`;
  KURS ??= (await get('/rate').catch(() => ({}))).usd ?? 0;
  if (!ZUSTAND.size) ZUSTAND = new Map((await sammlungen().catch(() => [])).filter(c => c.status && c.status !== 'ok').map(c => [c.id, c.status]));
  try {
    if (seite === 'c' && id) await sammlung(id, sub);
    else if (seite === 'w' && id) await portfolio(decodeURIComponent(id), sub);
    else if (seite === 't' && id && sub) await nft(id, sub);
    else if (seite === 'sammlungen') await sammlungsliste();
    else if (seite === 'snapshot') await snapshotseite();
    else if (seite === 'tokens') await tokenliste();
    else if (seite === 'token' && id) await tokenseite(id, sub);
    else if (seite === 'portfolio') await portfolioseite();
    else if (seite === 'feed') await feedseite();
    else await startseite();
  } catch (e) { app.innerHTML = `<div class="fehler">${t('Konnte nicht laden: {0}', esc(e.message))}</div>`; }
  window.scrollTo(0, 0);
}
addEventListener('hashchange', route);
route();

// Suche: Wallet (Principal oder 64-stellige Account-ID) oder Sammlung nach Name.
document.getElementById('suche').onsubmit = async e => {
  e.preventDefault();
  const v = document.getElementById('q').value.trim();
  if (!v) return;
  if (/^[0-9a-f]{64}$/i.test(v) || /^[a-z0-9]{5}(-[a-z0-9]{1,5})+$/.test(v) && !(await sammlungen()).some(c => c.id === v)) { location.hash = '#/w/' + v; return; }
  if (namen()[v.toLowerCase()]) { location.hash = '#/w/' + namen()[v.toLowerCase()]; return; }
  // ICNaming-Name (hankolious.ic) zur Wallet. Ohne .ic erst Sammlungen, dann den Namen versuchen.
  const name = async n => (await get('/name/' + encodeURIComponent(n)).catch(() => ({}))).principal;
  if (/^[a-z0-9_-]+\.ic$/i.test(v)) { const p = await name(v); location.hash = p ? '#/w/' + p : '#/'; return; }
  const c = (await sammlungen()).find(c => c.id === v) ?? (await sammlungen()).find(c => c.name.toLowerCase().includes(v.toLowerCase()));
  if (c) { location.hash = '#/c/' + c.id; return; }
  const p = /^[a-z0-9_-]+$/i.test(v) ? await name(v) : null;
  location.hash = p ? '#/w/' + p : '#/';
};

// Hell/Dunkel wie im Launchpad: Standard dunkel, Wahl bleibt in localStorage.
const thema = t => { document.documentElement.dataset.theme = t; localStorage.setItem('thema', t); };
document.getElementById('thema').onclick = () => thema(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');

// Sprache DE/EN/ES: Knopf schaltet weiter, Wahl bleibt in localStorage. Feste Texte im HTML tragen data-t.
const statisch = () => {
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll('[data-t-ph]')) el.placeholder = el.ariaLabel = t(el.dataset.tPh);
  for (const el of document.querySelectorAll('[data-t-title]')) el.title = el.ariaLabel = t(el.dataset.tTitle);
  document.getElementById('sprache').textContent = lang.toUpperCase();
};
document.getElementById('sprache').onclick = () => { setLang(SPRACHEN[(SPRACHEN.indexOf(lang) + 1) % SPRACHEN.length]); statisch(); route(); };
setLang(lang); statisch();
