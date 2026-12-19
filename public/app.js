// Quokka Scout Frontend: Hash-Routing, Tabellen mit Sortierung und CSV, Bilder direkt aus den Sammlungs-Canistern.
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
const video = (src, big) => `<video src="${esc(src)}${big ? '' : '#t=0.1'}" muted loop playsinline preload="metadata" ${big ? 'autoplay controls' : ''}></video>`;
// Bild oder Video eines Tokens. row trägt thumb/media aus der Archiv-Zuordnung, sonst fragen wir den EXT-Canister.
function pic(c, token, row = {}, alt = '', big = false) {
  const ext = c.interface === 'EXT' && token != null ? `https://${c.id}.raw.icp0.io/?tokenid=${tid(c.id, token)}` : null;
  const m = row.media && !/\.glb(\?|$)/i.test(row.media) ? row.media : null;
  const src = big ? (m ?? row.thumb ?? ext) : (row.thumb ?? (ext && ext + '&type=thumbnail') ?? m);
  if (!src) return leer;
  if (VIDEO.test(src)) return video(src, big);
  return `<img loading="lazy" alt="${esc(alt)}" src="${esc(src)}"${ext ? ` data-cid="${c.id}" data-token="${token}"` : ''}${big ? ' data-big="1"' : ''}>`;
}
// Rückfall, wenn ein Bild nicht lädt: ohne Thumbnail, dann über unseren Worker (Streaming-Canister), dann als Video, dann Platzhalter.
document.addEventListener('error', e => {
  const el = e.target;
  if (el.tagName === 'VIDEO') { el.outerHTML = leer; return; }
  if (el.tagName !== 'IMG' || el.classList.contains('leer')) return;
  const proxy = el.dataset.cid && `${API}/img/${el.dataset.cid}/${el.dataset.token}`;
  if (el.src.includes('&type=thumbnail')) el.src = el.src.replace('&type=thumbnail', '');
  else if (proxy && !el.src.includes('/img/')) el.src = proxy;
  else if (proxy && !el.dataset.vid) el.outerHTML = video(proxy, !!el.dataset.big);
  else el.outerHTML = leer;
}, true);
const cover = c => c.cover ? `<img loading="lazy" alt="" src="${esc(c.cover)}">` : pic(c, c.first_token ?? 0);

// --- Formatierung ---
const icp = e8s => e8s == null ? '–' : (e8s / 1e8).toLocaleString('de-DE', { maximumFractionDigits: e8s >= 1e11 ? 0 : 2 });
const usd = v => v == null ? '–' : '$' + (v / 1e4).toLocaleString('de-DE', { maximumFractionDigits: 0 });
const num = v => v == null ? '–' : Number(v).toLocaleString('de-DE');
const datum = ms => ms ? new Date(ms).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–';
const kurz = s => !s ? '–' : s.length > 20 ? s.slice(0, 8) + '…' + s.slice(-6) : s;
const wallet = s => s ? `<a class="mono" href="#/w/${esc(s)}" title="${esc(s)}">${esc(kurz(s))}</a>` : '–';

// --- CSV im Browser ---
function csv(name, cols, rows) {
  const cell = v => { const s = String(v ?? ''); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const text = [cols.map(c => cell(c.label)).join(','), ...rows.map(r => cols.map(c => cell(c.csv ? c.csv(r) : r[c.key])).join(','))].join('\n');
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
      || `<tr><td colspan="${cols.length}" class="dim">Keine Einträge</td></tr>`;
    el.querySelector('.mehr').hidden = r.length <= shown;
    el.querySelector('.anzahl').textContent = `${num(r.length)} Zeilen`;
  };
  el.innerHTML = `<div class="leiste">${filter ? '<input type="search" placeholder="Filtern" aria-label="Tabelle filtern">' : ''}<span class="anzahl dim"></span>
    <button class="csv">CSV</button></div><div class="tabelle"><table><thead><tr>${cols.map((c, i) => `<th data-i="${i}" class="${c.num ? 'zahl-sp' : ''}" scope="col">${esc(c.label)}</th>`).join('')}</tr></thead><tbody></tbody></table></div>
    <button class="mehr">Mehr zeigen</button>`;
  el.querySelector('thead').onclick = e => { const c = cols[e.target.dataset.i]; if (!c) return; dir = sort === c ? -dir : -1; sort = c; draw(); };
  el.querySelector('.mehr').onclick = () => { shown += 200; draw(); };
  el.querySelector('input')?.addEventListener('input', e => { q = e.target.value.toLowerCase(); shown = 100; draw(); });
  el.querySelector('.csv').onclick = async e => { e.target.disabled = true; try { csv(name, cols, loadAll ? await loadAll() : rows); } finally { e.target.disabled = false; } };
  draw();
}

// --- Floor-Verlauf als SVG ---
function chart(el, pts) {
  const tage = { '30 T': 30, '1 J': 365, 'Alles': 1e9 };
  const draw = d => {
    const ab = Date.now() - d * 864e5, p = pts.filter(x => x[0] >= ab && x[1] > 0);
    el.querySelectorAll('button').forEach(b => b.setAttribute('aria-selected', tage[b.textContent] === d));
    const svg = el.querySelector('svg');
    if (p.length < 2) { svg.innerHTML = ''; el.querySelector('.achse').textContent = 'Zu wenig Daten in diesem Zeitraum'; return; }
    const step = Math.ceil(p.length / 600), s = p.filter((_, i) => i % step === 0 || i === p.length - 1);
    const t0 = s[0][0], t1 = s.at(-1)[0], ys = s.map(x => x[1]), lo = Math.min(...ys), hi = Math.max(...ys);
    const X = t => ((t - t0) / (t1 - t0 || 1)) * 1000, Y = v => 190 - ((v - lo) / (hi - lo || 1)) * 170;
    const line = s.map((x, i) => `${i ? 'L' : 'M'}${X(x[0]).toFixed(1)},${Y(x[1]).toFixed(1)}`).join('');
    svg.innerHTML = `<path class="flaeche" d="${line}L1000,200L0,200Z"/><path class="linie" d="${line}"/>`;
    el.querySelector('.achse').textContent = `${icp(lo)} bis ${icp(hi)} ICP · ${new Date(t0).toLocaleDateString('de-DE')} bis ${new Date(t1).toLocaleDateString('de-DE')}`;
  };
  el.innerHTML = `<div class="leiste">${Object.keys(tage).map(k => `<button>${k}</button>`).join('')}</div>
    <div class="achse dim"></div><svg class="chart" viewBox="0 0 1000 200" preserveAspectRatio="none" role="img" aria-label="Floor-Verlauf"></svg>`;
  el.querySelectorAll('button').forEach(b => b.onclick = () => draw(tage[b.textContent]));
  draw(365);
}

// --- Seiten ---
let liste = null;
const sammlungen = async () => (liste ??= await get('/collections'));

async function sammlungsliste() {
  const rows = await sammlungen();
  document.title = 'Sammlungen | Quokka Scout';
  app.innerHTML = `<h1>NFT-Sammlungen auf ICP</h1><p class="dim">${num(rows.length)} Sammlungen. Preise in ICP, Floor ist das billigste aktive Listing.</p><div id="t"></div>`;
  tabelle(app.querySelector('#t'), {
    rows, name: 'sammlungen', filter: r => r.name + ' ' + r.id,
    cols: [
      { label: 'Sammlung', key: 'name', html: r => `<a class="name" href="#/c/${r.id}">${cover(r)}${esc(r.name)}</a>` },
      { label: 'Floor', key: 'floor', num: 1, html: r => icp(r.floor), csv: r => r.floor == null ? '' : r.floor / 1e8 },
      { label: 'Volumen', key: 'volume', num: 1, html: r => icp(r.volume), csv: r => r.volume == null ? '' : r.volume / 1e8 },
      { label: 'Verkäufe', key: 'sales', num: 1, html: r => num(r.sales) },
      { label: 'Halter', key: 'holders', num: 1, html: r => num(r.holders) },
      { label: 'Gelistet', key: 'listed', num: 1, html: r => num(r.listed) },
      { label: 'Marktwert', key: 'cap', num: 1, sort: r => r.floor * r.supply || null, html: r => icp(r.floor * r.supply || null), csv: r => r.floor && r.supply ? r.floor * r.supply / 1e8 : '' },
      { label: 'Stück', key: 'supply', num: 1, html: r => num(r.supply) },
      { label: 'Letzter Verkauf', key: 'last_sale', html: r => datum(r.last_sale) },
      { label: 'Canister', key: 'id', html: r => `<span class="mono">${r.id}</span>` },
    ],
  });
}

async function sammlung(id, reiter = 'halter') {
  const c = await get('/collection/' + id);
  document.title = c.name + ' | Quokka Scout';
  app.innerHTML = `<div class="kopf">${cover(c)}<div><h1>${esc(c.name)}</h1>
    <div class="mono dim">${c.id} · ${esc(c.interface)}</div>
    <div class="dim">${c.indexed_at ? 'Zuletzt abgefragt ' + datum(c.indexed_at) : 'Stand nftGeek-Abzug'}</div></div></div>
    <div class="zahlen">
      ${[['Floor', icp(c.floor) + ' ICP'], ['Volumen', icp(c.volume) + ' ICP'], ['Volumen USD (bis Abzug)', usd(c.volume_usd)], ['Verkäufe', num(c.sales)],
        ['Halter', num(c.holders)], ['Gelistet', num(c.listed)], ['Stück', num(c.supply)], ['Erstverkäufe', num(c.primary?.n)],
        ['Erster Verkauf', datum(c.first_sale)], ['Letzter Verkauf', datum(c.last_sale)]].map(([k, v]) => `<div class="zahl"><span>${k}</span><b>${v}</b></div>`).join('')}
    </div>
    <h2>Floor-Verlauf</h2><div id="chart"></div>
    <div class="reiter" role="tablist">${['halter', 'verkaeufe', 'listings', 'snapshot'].map(r => `<button role="tab" aria-selected="${r === reiter}" data-r="${r}">${{ halter: 'Halter', verkaeufe: 'Verkäufe', listings: 'Listings', snapshot: 'Halter-Snapshot' }[r]}</button>`).join('')}</div>
    <div id="t"></div>`;
  app.querySelector('.reiter').onclick = e => { const r = e.target.dataset.r; if (r) location.hash = `#/c/${id}/${r}`; };
  get(`/collection/${id}/floor`).then(p => chart(app.querySelector('#chart'), p));
  const t = app.querySelector('#t');
  const alles = sub => () => get(`/collection/${id}/${sub}?limit=50000`);
  const token = r => `<span class="name">${pic(c, r.token, r)}#${r.token}</span>`;
  if (reiter === 'halter') {
    const rows = await get(`/collection/${id}/holders?limit=50000`);
    tabelle(t, { rows, name: `${c.alias ?? id}-halter`, filter: r => r.account + ' ' + (r.principal ?? ''), cols: [
      { label: 'Account-ID', key: 'account', html: r => wallet(r.account) },
      { label: 'Principal', key: 'principal', html: r => wallet(r.principal) },
      { label: 'Token', key: 'tokens', num: 1 },
      { label: 'Anteil', key: 'tokens', num: 1, html: r => (100 * r.tokens / (c.supply || 1)).toFixed(2) + ' %', csv: r => (100 * r.tokens / (c.supply || 1)).toFixed(4) },
    ] });
  } else if (reiter === 'verkaeufe') {
    const rows = await get(`/collection/${id}/sales?limit=2000`);
    tabelle(t, { rows, name: `${c.alias ?? id}-verkaeufe`, loadAll: alles('sales'), filter: r => `${r.token} ${r.buyer} ${r.seller}`, cols: [
      { label: 'Token', key: 'token', html: token },
      { label: 'Preis ICP', key: 'price', num: 1, html: r => icp(r.price), csv: r => r.price / 1e8 },
      { label: 'Preis USD', key: 'price_usd', num: 1, html: r => usd(r.price_usd), csv: r => r.price_usd == null ? '' : r.price_usd / 1e4 },
      { label: 'Zeit', key: 't', html: r => datum(r.t), csv: r => new Date(r.t).toISOString() },
      { label: 'Käufer', key: 'buyer', html: r => wallet(r.buyer) },
      { label: 'Verkäufer', key: 'seller', html: r => wallet(r.seller) },
    ] });
  } else if (reiter === 'listings') {
    const rows = await get(`/collection/${id}/listings?limit=50000`);
    tabelle(t, { rows, name: `${c.alias ?? id}-listings`, filter: r => `${r.token} ${r.seller}`, cols: [
      { label: 'Token', key: 'token', html: token },
      { label: 'Preis ICP', key: 'price', num: 1, html: r => icp(r.price), csv: r => r.price / 1e8 },
      { label: 'Verkäufer', key: 'seller', html: r => wallet(r.seller) },
    ] });
  } else {
    const rows = await get(`/collection/${id}/snapshot?limit=50000`);
    t.insertAdjacentHTML('beforebegin', `<p class="dim">Besitzer jedes Tokens, Stand ${datum(c.indexed_at) === '–' ? 'nftGeek-Abzug 19.12.2026' : datum(c.indexed_at)}.</p>`);
    tabelle(t, { rows, name: `${c.alias ?? id}-snapshot-${new Date().toISOString().slice(0, 10)}`, filter: r => `${r.token} ${r.account} ${r.principal ?? ''}`, cols: [
      { label: 'Token', key: 'token', html: token },
      { label: 'Account-ID', key: 'account', html: r => wallet(r.account) },
      { label: 'Principal', key: 'principal', html: r => wallet(r.principal) },
    ] });
  }
}

async function portfolio(id) {
  const w = await get('/wallet/' + encodeURIComponent(id));
  const cs = new Map((await sammlungen()).map(c => [c.id, c]));
  const wert = w.tokens.reduce((s, t) => s + (t.floor ?? 0), 0);
  const anzahl = new Set(w.tokens.map(t => t.cid)).size;
  document.title = 'Wallet ' + kurz(id) + ' | Quokka Scout';
  app.innerHTML = `<h1>Wallet</h1><div class="mono dim">${esc(id)}${w.account !== id ? `<br>Account-ID ${esc(w.account)}` : ''}</div>
    <div class="zahlen">${[['NFTs', num(w.tokens.length)], ['Sammlungen', num(anzahl)], ['Wert nach Floor', icp(wert) + ' ICP'], ['Käufe und Verkäufe', num(w.activity.length)]]
      .map(([k, v]) => `<div class="zahl"><span>${k}</span><b>${v}</b></div>`).join('')}</div>
    <h2>NFTs</h2><div class="leiste"><button id="pcsv">CSV</button></div>
    <div class="raster">${w.tokens.slice(0, 300).map(t => { const c = cs.get(t.cid) ?? { id: t.cid, interface: 'EXT' }; return `<a class="karte" href="#/c/${t.cid}">${pic(c, t.token, t, `${t.name} #${t.token}`)}<div>${esc(t.name)} #${t.token}<br><span class="dim">Floor ${icp(t.floor)}</span></div></a>`; }).join('') || '<p class="dim">Keine NFTs gefunden.</p>'}</div>
    ${w.tokens.length > 300 ? `<p class="dim">Erste 300 von ${num(w.tokens.length)} gezeigt, alle im CSV.</p>` : ''}
    <h2>Käufe und Verkäufe</h2><div id="t"></div>`;
  app.querySelector('#pcsv').onclick = () => csv('portfolio-' + kurz(id), [{ label: 'Sammlung', key: 'name' }, { label: 'Canister', key: 'cid' }, { label: 'Token', key: 'token' }, { label: 'Floor ICP', key: 'floor', csv: r => r.floor == null ? '' : r.floor / 1e8 }], w.tokens);
  tabelle(app.querySelector('#t'), { rows: w.activity, name: 'aktivitaet-' + kurz(id), cols: [
    { label: 'Art', key: 'kind' },
    { label: 'Sammlung', key: 'name', html: r => `<a href="#/c/${r.cid}">${esc(r.name)}</a>` },
    { label: 'Token', key: 'token', num: 1 },
    { label: 'Preis ICP', key: 'price', num: 1, html: r => icp(r.price), csv: r => r.price / 1e8 },
    { label: 'Zeit', key: 't', html: r => datum(r.t), csv: r => new Date(r.t).toISOString() },
  ] });
}

// --- Markt-Dashboard ---
const zeit = ms => { const s = (Date.now() - ms) / 1000; return s < 3600 ? `vor ${Math.max(1, Math.round(s / 60))} min` : s < 86400 ? `vor ${Math.round(s / 3600)} h` : s < 86400 * 30 ? `vor ${Math.round(s / 86400)} T` : datum(ms); };
const zahlen = list => `<div class="zahlen">${list.map(([k, v]) => `<div class="zahl"><span>${k}</span><b>${v}</b></div>`).join('')}</div>`;
const karte = r => `<a class="karte" href="#/t/${r.cid}/${r.token}">${pic({ id: r.cid, interface: r.interface }, r.token, r, `${r.name} #${r.token}`)}
  <div><b>${icp(r.price)} ICP</b> <span class="dim">${usd(r.price_usd)}</span><br>${esc(r.name)} #${r.token}<br><span class="dim">${zeit(r.t)}</span></div></a>`;
const zeile = r => `<li><a href="#/t/${r.cid}/${r.token}">${pic({ id: r.cid, interface: r.interface }, r.token, r)}</a>
  <div><a href="#/c/${r.cid}">${esc(r.name)}</a> #${r.token}<br><span class="dim">${zeit(r.t)} · ${wallet(r.buyer)}</span></div><b>${icp(r.price)} ICP</b></li>`;
const prozent = (a, b) => !b ? (a ? '<span class="neu">neu</span>' : '–') : `<span class="${a >= b ? 'auf' : 'ab'}">${a >= b ? '+' : ''}${Math.round(100 * (a - b) / b)} %</span>`;

function balken(el, pts, i, label, fmt) {
  const max = Math.max(...pts.map(p => p[i]), 1), w = 1000 / Math.max(pts.length, 1);
  el.innerHTML = `<div class="achse dim">${label}, höchster Tag ${fmt(max)}</div>
    <svg class="chart klein" viewBox="0 0 1000 160" preserveAspectRatio="none" role="img" aria-label="${label}">${pts.map((p, k) =>
      `<rect x="${(k * w).toFixed(1)}" width="${Math.max(w - 0.5, 0.5).toFixed(1)}" y="${(160 - 150 * p[i] / max).toFixed(1)}" height="${(150 * p[i] / max).toFixed(1)}"><title>${new Date(p[0]).toLocaleDateString('de-DE')}: ${fmt(p[i])}</title></rect>`).join('')}</svg>`;
}

let bereich = '24h';
async function startseite() {
  document.title = 'Markt | Quokka Scout';
  const [m, daily, feed] = await Promise.all([get('/market?range=' + bereich), get('/daily'), get('/feed?limit=12')]);
  const B = { '24h': '24 Stunden', '7d': '7 Tage', '30d': '30 Tage', all: 'Allzeit' };
  app.innerHTML = `<h1>NFT-Markt auf ICP</h1>
    ${zahlen([['Verkäufe gesamt', num(m.totals.sales)], ['Volumen gesamt', icp(m.totals.volume) + ' ICP'], ['Volumen USD (bis Abzug)', usd(m.totals.volume_usd)], ['Sammlungen', num((await sammlungen()).length)]])}
    <div class="reiter" role="tablist">${Object.entries(B).map(([k, v]) => `<button role="tab" data-b="${k}" aria-selected="${k === bereich}">${v}</button>`).join('')}</div>
    ${zahlen([['Verkäufe', num(m.period.sales)], ['Volumen', icp(m.period.volume) + ' ICP'], ['Käufer', num(m.period.buyers)], ['Verkäufer', num(m.period.sellers)]])}
    <h2>Teuerste Verkäufe · ${B[bereich]}</h2>
    <div class="raster">${m.top.map(karte).join('') || '<p class="dim">Keine Verkäufe in diesem Zeitraum.</p>'}</div>
    <div class="zwei">
      <section><h2>Sammlungen · ${B[bereich]}</h2><div id="trend"></div></section>
      <section><h2>Letzte Verkäufe <a class="klein-link" href="#/feed">alle</a></h2><ul class="liste">${feed.map(zeile).join('')}</ul></section>
    </div>
    <div class="zwei">
      <section><h2>Top-Käufer</h2><ol class="rang">${m.buyers.map(b => `<li>${wallet(b.who)}<span class="dim">${num(b.n)} Käufe</span><b>${icp(b.volume)} ICP</b></li>`).join('') || '<li class="dim">–</li>'}</ol></section>
      <section><h2>Top-Verkäufer</h2><ol class="rang">${m.sellers.map(b => `<li>${wallet(b.who)}<span class="dim">${num(b.n)} Verkäufe</span><b>${icp(b.volume)} ICP</b></li>`).join('') || '<li class="dim">–</li>'}</ol></section>
    </div>
    <h2>Günstigste Verkäufe · ${B[bereich]}</h2>
    <div class="raster">${m.low.map(karte).join('') || '<p class="dim">–</p>'}</div>
    <h2>Verlauf, letzte 2 Jahre</h2>
    <div class="zwei"><div id="b1"></div><div id="b2"></div></div>
    <p><a class="knopf" href="#/sammlungen">Alle ${num((await sammlungen()).length)} Sammlungen</a></p>`;
  app.querySelector('.reiter').onclick = e => { if (e.target.dataset.b) { bereich = e.target.dataset.b; route(); } };
  tabelle(app.querySelector('#trend'), { rows: m.collections, name: 'sammlungen-' + bereich, cols: [
    { label: 'Sammlung', key: 'name', html: r => `<a class="name" href="#/c/${r.id}">${cover(r)}${esc(r.name)}</a>` },
    { label: 'Volumen', key: 'volume', num: 1, html: r => icp(r.volume), csv: r => r.volume / 1e8 },
    { label: 'Änderung', key: 'prev_volume', num: 1, sort: r => r.prev_volume ? r.volume / r.prev_volume : Infinity, html: r => bereich === 'all' ? '–' : prozent(r.volume, r.prev_volume), csv: r => r.prev_volume ? ((r.volume - r.prev_volume) / r.prev_volume).toFixed(3) : '' },
    { label: 'Verkäufe', key: 'sales', num: 1 },
    { label: 'Floor', key: 'floor', num: 1, html: r => icp(r.floor), csv: r => r.floor == null ? '' : r.floor / 1e8 },
  ] });
  balken(app.querySelector('#b1'), daily, 2, 'Volumen je Tag in ICP', v => icp(v));
  balken(app.querySelector('#b2'), daily, 1, 'Verkäufe je Tag', num);
}

async function feedseite() {
  document.title = 'Feed | Quokka Scout';
  const rows = await get('/feed?limit=1000');
  app.innerHTML = `<h1>Letzte Verkäufe</h1><p class="dim">Die letzten ${num(rows.length)} Verkäufe über alle Sammlungen.</p><div id="t"></div>`;
  tabelle(app.querySelector('#t'), { rows, name: 'feed', filter: r => `${r.name} ${r.buyer} ${r.seller}`, cols: [
    { label: 'NFT', key: 'name', html: r => `<a class="name" href="#/t/${r.cid}/${r.token}">${pic({ id: r.cid, interface: r.interface }, r.token, r)}${esc(r.name)} #${r.token}</a>` },
    { label: 'Preis ICP', key: 'price', num: 1, html: r => icp(r.price), csv: r => r.price / 1e8 },
    { label: 'Zeit', key: 't', html: r => zeit(r.t), csv: r => new Date(r.t).toISOString() },
    { label: 'Käufer', key: 'buyer', html: r => wallet(r.buyer) },
    { label: 'Verkäufer', key: 'seller', html: r => wallet(r.seller) },
  ] });
}

async function route() {
  const [, seite, id, sub] = location.hash.split('/');
  app.innerHTML = '<p class="dim">Lade …</p>';
  try {
    if (seite === 'c' && id) await sammlung(id, sub);
    else if (seite === 'w' && id) await portfolio(decodeURIComponent(id));
    else if (seite === 'sammlungen') await sammlungsliste();
    else if (seite === 'feed') await feedseite();
    else await startseite();
  } catch (e) { app.innerHTML = `<div class="fehler">Konnte nicht laden: ${esc(e.message)}</div>`; }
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
  const c = (await sammlungen()).find(c => c.id === v) ?? (await sammlungen()).find(c => c.name.toLowerCase().includes(v.toLowerCase()));
  location.hash = c ? '#/c/' + c.id : '#/';
};
