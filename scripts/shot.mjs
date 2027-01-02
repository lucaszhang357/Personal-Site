// Shot sheet and look sweeps (developer tools).
//
//   npm run shot                         four views (tee, landing, approach, green) at 1920x1080,
//                                        sheet = target.png left, new frame right
//   npm run shot -- --views tee,green    only some views
//   npm run sweep <setting> <v1,v2,...> [--view tee]
//                                        one contact sheet, one frame per value. <setting> is a
//                                        look.json path, e.g. exposure, sun.strength, trees.tint.fir_a
//
// Chrome and the dev server stay up between runs (Chrome on debugging port 9333,
// `astro dev` on 4321), so a run is a reload plus four captures. Real GPU (ANGLE/Metal).
// Output: reference/shots/ (git-ignored).
import puppeteer from 'puppeteer-core';
import sharp from 'sharp';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = `${ROOT}reference/shots`;
const TARGET = `${ROOT}reference/target.png`;
const PORT = 4321, DBG = 9333;
const BASE = `http://localhost:${PORT}/`;
const W = 1920, H = 1080;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ALL = ['tee', 'landing', 'approach', 'green'];
mkdirSync(OUT, { recursive: true });

const args = process.argv.slice(2);
const mode = args[0] === 'sweep' ? 'sweep' : 'shot';
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();

async function up(url) { try { const r = await fetch(url); return r.ok; } catch { return false; } }

async function ensureServer() {
  if (await up(BASE)) return;
  const p = spawn('npx', ['astro', 'dev', '--port', String(PORT)], { cwd: ROOT, detached: true, stdio: 'ignore' });
  p.unref();
  for (let i = 0; i < 120 && !(await up(BASE)); i++) await wait(500);
}

async function ensureChrome() {
  if (!(await up(`http://127.0.0.1:${DBG}/json/version`))) {
    const p = spawn(CHROME, [
      `--remote-debugging-port=${DBG}`, '--headless=new', `--user-data-dir=${ROOT}reference/.chrome-shot`,
      '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--mute-audio', 'about:blank',
    ], { detached: true, stdio: 'ignore' });
    p.unref();
    for (let i = 0; i < 60 && !(await up(`http://127.0.0.1:${DBG}/json/version`)); i++) await wait(250);
  }
  return puppeteer.connect({ browserURL: `http://127.0.0.1:${DBG}`, defaultViewport: null });
}

async function capture(browser, query, file) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  await page.goto(`${BASE}?${query}`, { waitUntil: 'load', timeout: 90000 });
  await page.waitForFunction(() => window.game, { timeout: 90000 });
  // Trees, textures and shaders stream in after warm(): wait for the GPU to go quiet.
  await page.evaluate(() => new Promise((res) => { let n = 0; const f = () => (++n > 45 ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
  await wait(700);
  const stats = await page.evaluate(() => window.game.stats());
  await page.screenshot({ path: file, type: 'png' });
  await page.close();
  return { stats, errors };
}

const label = (text, w) => Buffer.from(`<svg width="${w}" height="44"><rect width="100%" height="100%" fill="#151515"/><text x="14" y="30" font-family="Helvetica" font-size="24" fill="#eee">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text></svg>`);

async function tile(file, text, w, h) {
  const img = await sharp(file).resize(w, h, { fit: 'cover' }).toBuffer();
  return sharp({ create: { width: w, height: h + 44, channels: 3, background: '#151515' } })
    .composite([{ input: label(text, w), top: 0, left: 0 }, { input: img, top: 44, left: 0 }]).png().toBuffer();
}

async function grid(tiles, cols, tw, th, out) {
  const rows = Math.ceil(tiles.length / cols);
  const comp = tiles.map((b, i) => ({ input: b, left: (i % cols) * (tw + 8), top: Math.floor(i / cols) * (th + 44 + 8) }));
  await sharp({ create: { width: cols * (tw + 8) - 8, height: rows * (th + 52) - 8, channels: 3, background: '#0c0c0c' } })
    .composite(comp).jpeg({ quality: 88 }).toFile(out);
}

const flag = (v) => `shot=${v}&freeze=1`;

await ensureServer();
const browser = await ensureChrome();
const report = {};

if (mode === 'shot') {
  const views = (opt('views', ALL.join(','))).split(',');
  const extra = opt('look', '');
  const res = await Promise.all(views.map((v) => capture(browser, flag(v) + (extra ? `&look=${encodeURIComponent(extra)}` : ''), `${OUT}/${v}.png`).then((r) => [v, r])));
  const tiles = [];
  for (const [v, r] of res) {
    report[v] = r;
    if (existsSync(TARGET)) tiles.push(await tile(TARGET, 'Target (realism only)', 960, 540));
    tiles.push(await tile(`${OUT}/${v}.png`, `${v} · ${r.stats.calls} draws · ${(r.stats.triangles / 1e6).toFixed(2)}M tris`, 960, 540));
  }
  await grid(tiles, existsSync(TARGET) ? 2 : 1, 960, 540, `${OUT}/sheet.jpg`);
} else {
  const key = args[1], values = (args[2] ?? '').split(',').filter(Boolean);
  const view = opt('view', 'tee');
  if (!key || !values.length) { console.error('usage: npm run sweep <setting> <v1,v2,...> [--view tee]'); process.exit(1); }
  const nest = (path, v) => path.split('.').reverse().reduce((acc, k) => ({ [k]: acc }), v);
  const parse = (v) => (v.startsWith('[') ? JSON.parse(v) : Number.isNaN(+v) ? v : +v);
  const res = await Promise.all(values.map((v, i) => capture(browser, `${flag(view)}&look=${encodeURIComponent(JSON.stringify(nest(key, parse(v))))}`, `${OUT}/sweep-${i}.png`).then((r) => [v, i, r])));
  const tiles = [];
  for (const [v, i, r] of res) { report[v] = r; tiles.push(await tile(`${OUT}/sweep-${i}.png`, `${key} = ${v}`, 960, 540)); }
  await grid(tiles, Math.min(3, tiles.length), 960, 540, `${OUT}/sweep-${key}.jpg`);
}

await browser.disconnect();
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
for (const [k, r] of Object.entries(report)) console.log(k, JSON.stringify(r.stats), r.errors.length ? `ERRORS: ${r.errors.join(' | ')}` : '');
console.log(`${mode === 'shot' ? 'sheet.jpg' : 'sweep sheet'} in ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${OUT}`);
