// Captures landing-page screenshots and catalog cards from the hosted example (Sample mode).
// Serve docs/ under the Pages path first (e.g. a folder with a sfguide-real-time-payments-lakehouse -> docs link, served
// with python3 -m http.server 8124), then: node scripts/capture-screenshots.mjs
// Writes PNGs to .shots/ ; scripts/make-images.py turns them into docs/images/*.jpg and docs/catalog/*.jpg.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const base = (process.argv[2] ?? 'http://localhost:8124/sfguide-real-time-payments-lakehouse') + '/try';
mkdirSync('.shots', { recursive: true });
const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const shot = async (name) => { await page.mouse.move(1430, 890); await page.waitForTimeout(300); await page.screenshot({ path: `.shots/${name}.png` }); };

await page.goto(`${base}/`); await page.waitForTimeout(3000);
await page.getByRole('button', { name: 'Pause replay' }).click(); await shot('monitor');
await page.evaluate(() => window.scrollTo(0, 690)); await page.waitForTimeout(400); await shot('monitor-charts');

await page.goto(`${base}/pipeline/`); await page.waitForTimeout(2500); await shot('pipeline');

await page.goto(`${base}/incidents/`); await page.waitForTimeout(2000);
await page.getByRole('button', { name: /Return code spike/ }).click(); await page.waitForTimeout(1500); await shot('incidents');
await page.getByRole('button', { name: /Small-ticket burst/ }).click(); await page.waitForTimeout(1500); await shot('incident-burst');
await page.getByRole('button', { name: 'Run alert now' }).click(); await page.waitForTimeout(2500); await shot('alert-running');
await page.waitForSelector('text=Sample run', { timeout: 15000 });
await page.locator('[aria-label="Incident list"] button').first().click(); await page.waitForTimeout(1500); await shot('alert');

await page.goto(`${base}/ask/`); await page.waitForTimeout(1500);
await page.getByRole('button', { name: /under \$5 today/ }).click();
await page.waitForSelector('text=Sample AI response', { timeout: 20000 }); await page.waitForTimeout(500); await shot('ask');

await page.evaluate(() => { localStorage.setItem('rtp-theme', 'light'); });
await page.goto(`${base}/`); await page.waitForTimeout(3000);
await page.getByRole('button', { name: 'Pause replay' }).click(); await shot('monitor-light');
await page.evaluate(() => { localStorage.removeItem('rtp-theme'); });
await b.close();
console.log('Screenshots written to .shots/');
