import { mkdirSync } from 'node:fs';
// Browser-Prüfung gegen den laufenden `npm run dev` (Port 8790). Aufruf: node test/browser.ts [ausgabeordner]
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const B = 'http://localhost:8790/', out = process.argv[2] ?? '.test-out'; mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, acceptDownloads: true });
const errors: string[] = [];
page.on('pageerror', e => errors.push(String(e)));
const waitImg = () => page.waitForFunction(() => [...document.querySelectorAll('main img')].some((i: any) => i.complete && i.naturalWidth > 0 && !i.src.endsWith('logo.png')), null, { timeout: 60000 }).then(() => page.waitForTimeout(3000));
const imgsOk = () => page.evaluate(() => [...document.querySelectorAll('main img')].slice(0, 8).filter((i: any) => i.complete && i.naturalWidth > 0 && !i.src.endsWith('logo.png')).length);

// Markt-Dashboard: Zeitraum wechseln, Karten der teuersten Verkäufe
await page.goto(B);
await page.waitForSelector('.zahl b');
await page.click('button[data-b="30d"]');
await page.waitForSelector('button[data-b="30d"][aria-selected="true"]');
console.log('Dashboard 30 Tage: Karten', await page.locator('.raster .karte').count(), 'Feed-Zeilen', await page.locator('.liste li').count());
await page.screenshot({ path: `${out}/0-markt.png` });

await page.goto(B + '#/sammlungen');
await page.waitForSelector('tbody tr td a');
assert.ok(Number((await page.textContent('.anzahl'))!.replace(/\D/g, '')) >= 1054);
await waitImg();
console.log('Startseite: Bilder geladen', await imgsOk());
await page.screenshot({ path: `${out}/1-start.png` });

// EXT-Token-ID im Browser gleich wie im Worker (Poked Bots #2104)
await page.goto(B + '#/c/bzsui-sqaaa-aaaah-qce2a-cai');
await page.waitForSelector('svg.chart path.linie');
await page.waitForSelector('#top .karte');
await page.locator('#chart').screenshot({ path: `${out}/2b-chart.png` });
await page.goto(B + '#/c/bzsui-sqaaa-aaaah-qce2a-cai/verkaeufe');
await page.waitForSelector('tbody tr td img');
const src = await page.evaluate(() => [...document.querySelectorAll('tbody img')].map((i: any) => (i.getAttribute('src') ?? '') + ' ' + (i.dataset.fb ?? '')).find(s => s.includes('ej3pw')));
assert.ok(src?.includes('tokenid=ej3pw-sqkor-uwiaa-aaaaa-b4arg-qaqca-aaba4-a'), 'tid im Browser');
await waitImg();
console.log('Sammlung: Bilder geladen', await imgsOk());
await page.screenshot({ path: `${out}/2-sammlung.png`, fullPage: false });
await page.evaluate(() => document.querySelector('#t')!.scrollIntoView());
await page.screenshot({ path: `${out}/3-verkaeufe.png` });

const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#t .csv')]);
const text = await (await dl.createReadStream()).toArray().then(b => Buffer.concat(b).toString());
const lines = text.trim().split('\n');
console.log('CSV', dl.suggestedFilename(), lines.length - 1, 'Zeilen;', lines[0], '|', lines[1]);
assert.ok(lines.length - 1 >= 12417);

await page.goto(B + '#/c/bzsui-sqaaa-aaaah-qce2a-cai/halter');
await page.waitForSelector('tbody tr td a');
const holder = await page.evaluate(() => (document.querySelector('tbody tr td a') as any).title);
await page.goto(B + '#/w/' + holder);
await page.waitForSelector('.karte img');
await waitImg();
console.log('Wallet', holder.slice(0, 12), 'Karten', await page.locator('.karte').count(), 'Bilder', await imgsOk());
await page.screenshot({ path: `${out}/4-wallet.png` });

// Portfolio per Principal: findet auch die Account-ID des Standard-Subaccounts
await page.goto(B + '#/w/swzv3-ndtn7-mttwa-3i3x5-7hb2g-tsy63-cjsue-6kfc5-xfoet-xy4fz-7ae');
await page.waitForSelector('.zahl b');
console.log('Principal-Suche NFTs:', await page.locator('.zahl b').first().textContent());
// Wallet-Profil: Reiter und Tokens, NFT-Detail mit Video
await page.goto(B + '#/w/7m2fh-4mvfk-kczqq-pvvbm-xxuvk-r74s5-pbmwq-6ghlb-fc7wj-cl2mg-zqe/tokens');
await page.waitForSelector('#tt tbody tr td b', { timeout: 60000 });
console.log('Wallet-Tokens:', await page.locator('#tt tbody tr').count(), 'Gruppen-Reiter', await page.locator('.reiter button').count());
await page.goto(B + '#/t/qekxn-6yaaa-aaaap-aa5bq-cai/1');
await page.waitForSelector('.gross video');
console.log('NFT-Detail mit Video: ok');

// Streaming-Canister (Gateway 503): Bild kommt über /api/img
await page.goto(B + '#/c/jv55j-riaaa-aaaal-abvnq-cai/listings');
await page.waitForFunction(() => [...document.querySelectorAll('main img')].some((i: any) => i.src.includes('/api/img/') && i.naturalWidth > 0), null, { timeout: 60000 });
console.log('Mutant Army über Proxy: ok');
assert.deepEqual(errors, []);
await browser.close();
console.log('OK');
