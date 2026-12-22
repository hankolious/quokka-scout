// Telegram-Alarme: Bot-Befehle (Webhook) und Abgleich neuer Ereignisse gegen die gespeicherten Alarme (Cron).
// Ein Alarm gehört zu einem Chat. Arten: floor (Floor fällt, optional unter Preis), listing (Listing oder Preissenkung
// bis Preis), wallet (Kauf, Verkauf, Transfer einer Wallet). Links: DGDG zum Kaufen, Scout zum Ansehen.
import { dgdgLink } from '../public/dgdg.js';
import { nr } from '../public/nummer.js';

export type Alert = { id: number; chat: number; kind: 'floor' | 'listing' | 'wallet' | 'feed'; cid: string | null; account: string | null; principal: string | null; max: number | null; lang: string; thread?: number | null };
export type Item = {
  src: 'event' | 'sale' | 'transfer'; cid: string; name: string; token: number | null; t: number;
  kind?: string; price?: number | null; old?: number | null; buyer?: string | null; seller?: string | null; from_acc?: string | null; to_acc?: string | null;
};
type Lang = 'de' | 'en' | 'es';
// Der Bot schreibt immer Englisch (Hank, 22.12.2026), egal welche Sprache der Absender in Telegram hat.
export const sprache = (_code?: string): Lang => 'en';
const icp = (e8s: number) => (e8s / 1e8).toLocaleString('en-US', { maximumFractionDigits: e8s >= 1e10 ? 0 : 2 });
const kurz = (s: string) => (s.length > 16 ? `${s.slice(0, 7)}…${s.slice(-5)}` : s);

const T = {
  hilfe: {
    de: 'Quokka Scout Notifications\n\n/floor Sammlung – Floor fällt\n/floor Sammlung 5 – Floor fällt unter 5 ICP\n/listing Sammlung 5 – neues Listing bis 5 ICP\n/wallet Principal oder Account-ID – Käufe, Verkäufe, Transfers\n/feed Sammlung oder /feed all – jeder Verkauf und jedes Listing\n/test – letzter Verkauf, Listing, Rückzug\n/liste – deine Notifications\n/del 3 – Notification 3 löschen\n/stop – alle löschen',
    en: 'Quokka Scout Notifications\n\n/floor Collection – floor drops\n/floor Collection 5 – floor drops below 5 ICP\n/listing Collection 5 – new listing up to 5 ICP\n/wallet principal or account ID – buys, sales, transfers\n/feed Collection or /feed all – every sale and listing\n/test – latest sale, listing, removal\n/list – your notifications\n/del 3 – delete notification 3\n/stop – delete all',
    es: 'Quokka Scout Notifications\n\n/floor Colección – baja el floor\n/floor Colección 5 – el floor baja de 5 ICP\n/listing Colección 5 – nuevo listado hasta 5 ICP\n/wallet principal o ID de cuenta – compras, ventas, transferencias\n/feed Colección o /feed all – cada venta y listado\n/test – última venta, listado, retirada\n/list – tus notificaciones\n/del 3 – borrar notificación 3\n/stop – borrar todas',
  },
  nichtGefunden: { de: 'Sammlung nicht gefunden: {0}', en: 'Collection not found: {0}', es: 'Colección no encontrada: {0}' },
  preisFehlt: { de: 'Bitte einen Preis in ICP angeben, z. B. /listing Poked Bots 5', en: 'Please give a price in ICP, e.g. /listing Poked Bots 5', es: 'Indica un precio en ICP, p. ej. /listing Poked Bots 5' },
  walletFalsch: { de: 'Das ist weder ein Principal noch eine Account-ID.', en: 'That is neither a principal nor an account ID.', es: 'No es ni un principal ni un ID de cuenta.' },
  zuViele: { de: 'Höchstens 20 Notifications je Chat.', en: 'At most 20 notifications per chat.', es: 'Máximo 20 notificaciones por chat.' },
  angelegt: { de: 'Notification {0} aktiv: {1}', en: 'Notification {0} active: {1}', es: 'Notificación {0} activa: {1}' },
  keine: { de: 'Keine Notifications.', en: 'No notifications.', es: 'Sin notificaciones.' },
  geloescht: { de: '{0} Notification(s) gelöscht.', en: '{0} notification(s) deleted.', es: '{0} notificación(es) borrada(s).' },
  floorText: { de: 'Floor {0}{1}', en: 'Floor {0}{1}', es: 'Floor {0}{1}' },
  unter: { de: ' unter {0} ICP', en: ' below {0} ICP', es: ' bajo {0} ICP' },
  listingText: { de: 'Listings {0} bis {1} ICP', en: 'Listings {0} up to {1} ICP', es: 'Listados {0} hasta {1} ICP' },
  walletText: { de: 'Wallet {0}', en: 'Wallet {0}', es: 'Wallet {0}' },
  floorRunter: { de: '📉 Floor runter: {0} jetzt {1} ICP (vorher {2})', en: '📉 Floor down: {0} now {1} ICP (was {2})', es: '📉 Baja el floor: {0} ahora {1} ICP (antes {2})' },
  gelistet: { de: '🔔 {0} gelistet für {1} ICP', en: '🔔 {0} listed for {1} ICP', es: '🔔 {0} listado por {1} ICP' },
  gesenkt: { de: '🔔 {0} Preis runter auf {1} ICP (vorher {2})', en: '🔔 {0} price down to {1} ICP (was {2})', es: '🔔 {0} baja a {1} ICP (antes {2})' },
  gekauft: { de: '👛 {0} hat {1} gekauft für {2} ICP', en: '👛 {0} bought {1} for {2} ICP', es: '👛 {0} compró {1} por {2} ICP' },
  verkauft: { de: '👛 {0} hat {1} verkauft für {2} ICP', en: '👛 {0} sold {1} for {2} ICP', es: '👛 {0} vendió {1} por {2} ICP' },
  rein: { de: '👛 {0} hat {1} erhalten', en: '👛 {0} received {1}', es: '👛 {0} recibió {1}' },
  raus: { de: '👛 {0} hat {1} abgegeben', en: '👛 {0} sent {1}', es: '👛 {0} envió {1}' },
  verkauftFeed: { de: '💰 {0} verkauft für {1} ICP', en: '💰 {0} sold for {1} ICP', es: '💰 {0} vendido por {1} ICP' },
  zurueck: { de: '❌ {0} Listing zurückgezogen (war {1} ICP)', en: '❌ {0} listing removed (was {1} ICP)', es: '❌ {0} listado retirado (era {1} ICP)' },
  rauf: { de: '🔼 {0} Preis rauf auf {1} ICP (vorher {2})', en: '🔼 {0} price up to {1} ICP (was {2})', es: '🔼 {0} sube a {1} ICP (antes {2})' },
  floorRauf: { de: '📈 Floor rauf: {0} jetzt {1} ICP (vorher {2})', en: '📈 Floor up: {0} now {1} ICP (was {2})', es: '📈 Sube el floor: {0} ahora {1} ICP (antes {2})' },
  feedText: { de: 'Feed {0}', en: 'Feed {0}', es: 'Feed {0}' },
  alle: { de: 'alle Sammlungen', en: 'all collections', es: 'todas las colecciones' },
  willkommen: { de: 'Quokka Scout ist da. Schreib in das Thema, in das die Meldungen sollen: /feed@Quokkatmmhub_bot all (jeder Verkauf, jedes Listing, jeder Rückzug). /help@Quokkatmmhub_bot zeigt alle Befehle.',
    en: 'Quokka Scout is here. In the topic where notifications should go, send: /feed@Quokkatmmhub_bot all (every sale, listing and removal). /help@Quokkatmmhub_bot lists all commands.',
    es: 'Quokka Scout está aquí. En el tema donde deben llegar los avisos, escribe: /feed@Quokkatmmhub_bot all (cada venta, listado y retirada). /help@Quokkatmmhub_bot muestra todos los comandos.' },
  testKopf: { de: 'Test: die letzten drei aus dem Feed', en: 'Test: the latest three from the feed', es: 'Prueba: los tres últimos del feed' },
  kaufen: { de: 'Kaufen auf DGDG', en: 'Buy on DGDG', es: 'Comprar en DGDG' },
  ansehen: { de: 'Auf Scout ansehen', en: 'View on Scout', es: 'Ver en Scout' },
};
const tx = (k: keyof typeof T, l: Lang, ...a: (string | number)[]) =>
  ((T[k] as Record<Lang, string>)[l]).replace(/\{(\d)\}/g, (_, i) => String(a[+i]));

// Befehl zerlegen. Preis ist die letzte Zahl, der Rest ist der Name der Sammlung.
export function befehl(text: string) {
  const [kopf, ...rest] = text.trim().split(/\s+/);
  const cmd = kopf.replace(/@.*$/, '').toLowerCase();
  const letzte = rest.at(-1)?.replace(',', '.');
  const preis = letzte && /^\d+(\.\d+)?$/.test(letzte) ? Math.round(Number(letzte) * 1e8) : null;
  const name = (preis !== null ? rest.slice(0, -1) : rest).join(' ');
  return { cmd, name, preis, arg: rest.join(' ') };
}

// Welche Alarme passen auf welche neuen Einträge.
export function treffer(alerts: Alert[], items: Item[]) {
  const out: { alert: Alert; item: Item }[] = [];
  for (const it of items) for (const a of alerts) {
    if (a.kind === 'floor' && it.src === 'event' && it.kind === 'floor' && it.cid === a.cid && it.price != null && it.old != null
      && it.price < it.old && (a.max == null || it.price <= a.max)) out.push({ alert: a, item: it });
    else if (a.kind === 'listing' && it.src === 'event' && (it.kind === 'listed' || it.kind === 'down') && it.cid === a.cid
      && it.price != null && a.max != null && it.price <= a.max) out.push({ alert: a, item: it });
    else if (a.kind === 'feed' && (a.cid == null || it.cid === a.cid) && (it.src === 'sale' || (it.src === 'event' && it.kind !== 'floor'))) out.push({ alert: a, item: it });
    else if (a.kind === 'wallet') {
      const ich = (x?: string | null) => !!x && (x === a.account || x === a.principal);
      if (it.src === 'sale' && (ich(it.buyer) || ich(it.seller))) out.push({ alert: a, item: it });
      else if (it.src === 'transfer' && (ich(it.from_acc) || ich(it.to_acc))) out.push({ alert: a, item: it });
    }
  }
  return out;
}

export function nachricht(a: Alert, it: Item, scout: string) {
  const l = a.lang as Lang;
  const nft = it.token == null ? it.name : `${it.name} #${nr(it.cid, it.token)}`;
  const w = kurz(a.principal ?? a.account ?? '');
  let kopf: string;
  if (a.kind === 'feed') kopf = feedZeile(it, l, nft);
  else if (a.kind === 'floor') kopf = tx('floorRunter', l, nft, icp(it.price!), icp(it.old!));
  else if (a.kind === 'listing') kopf = it.kind === 'down' ? tx('gesenkt', l, nft, icp(it.price!), icp(it.old!)) : tx('gelistet', l, nft, icp(it.price!));
  else if (it.src === 'sale') kopf = tx(it.buyer === a.account || it.buyer === a.principal ? 'gekauft' : 'verkauft', l, w, nft, icp(it.price!));
  else kopf = tx(it.to_acc === a.account ? 'rein' : 'raus', l, w, nft);
  const kauf = dgdgLink(it.cid, it.token);
  const links = [kauf && `${tx('kaufen', l)}: ${kauf}`, `${tx('ansehen', l)}: ${scout}/#/${it.token == null ? `c/${it.cid}` : `t/${it.cid}/${it.token}`}`];
  return [kopf, ...links.filter(Boolean)].join('\n');
}

// Ein Feed-Eintrag als Zeile, wie im Live-Feed auf Scout.
function feedZeile(it: Item, l: Lang, nft: string) {
  if (it.src === 'sale') return tx('verkauftFeed', l, nft, icp(it.price!));
  if (it.kind === 'listed') return tx('gelistet', l, nft, icp(it.price!));
  if (it.kind === 'down') return tx('gesenkt', l, nft, icp(it.price!), icp(it.old!));
  if (it.kind === 'up') return tx('rauf', l, nft, icp(it.price!), icp(it.old!));
  if (it.kind === 'removed') return tx('zurueck', l, nft, icp(it.old ?? 0));
  return tx(it.price! < it.old! ? 'floorRunter' : 'floorRauf', l, nft, icp(it.price!), icp(it.old!));
}

export const beschreibung = (a: Alert, name: string) => {
  const l = a.lang as Lang;
  if (a.kind === 'feed') return tx('feedText', l, a.cid ? name : tx('alle', l));
  return a.kind === 'floor' ? tx('floorText', l, name, a.max == null ? '' : tx('unter', l, icp(a.max)))
    : a.kind === 'listing' ? tx('listingText', l, name, icp(a.max!)) : tx('walletText', l, kurz(a.principal ?? a.account ?? ''));
};

export { tx as tgText, type Lang };
