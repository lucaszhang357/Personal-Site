// Developer tool: play No. 1 in Chrome and capture the six realism frames at
// 1440x900 and 390x844, with frame time, draw calls, triangles and tier.
//   node scripts/capture.mjs <url> <outDir> [label] [--gust]
// Needs a running server (npm run dev or npm run preview) and Google Chrome.
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';

const url = process.argv[2] ?? 'http://localhost:4321/';
const out = process.argv[3] ?? 'docs/screenshots/realism';
const label = process.argv[4] ?? 'after';
const gust = process.argv.includes('--gust');
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader=false', '--disable-frame-rate-limit=false'],
});
const sizes = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'mobile', width: 390, height: 844, mobile: true },
];
const report = {};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

for (const s of sizes) {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text().slice(0, 1500)}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.setViewport({ width: s.width, height: s.height, deviceScaleFactor: s.mobile ? 3 : 2, isMobile: s.mobile, hasTouch: s.mobile });
  await page.goto(url, { waitUntil: 'load', timeout: 90000 });
  await page.waitForFunction(() => window.game, { timeout: 60000 });
  const hero = await page.$('[data-hero-go]');
  if (hero) { await hero.click(); await wait(1500); }

  // Frame time over 120 frames plus the last frame's renderer.info.
  const measure = () => page.evaluate(() => new Promise((res) => {
    const g = window.game; const ts = [];
    const step = (t) => { ts.push(t); if (ts.length < 121) requestAnimationFrame(step); else {
      const d = ts.slice(1).map((v, i) => v - ts[i]).sort((a, b) => a - b);
      const info = (g.stats ? g.stats() : { calls: g.renderer.info.render.calls, triangles: g.renderer.info.render.triangles });
      res({ medianMs: +d[60].toFixed(2), p95Ms: +d[114].toFixed(2), ...info });
    } };
    requestAnimationFrame(step);
  }));
  const shot = async (name, settle = 3000) => {
    await wait(settle);
    const m = await measure();
    await page.screenshot({ path: `${out}/${label}-${s.name}-${name}.png` });
    report[`${s.name}/${name}`] = m;
    console.log(s.name, name, JSON.stringify(m));
  };

  await shot('1-bag', 4000);
  await page.evaluate(() => window.game.selectTee('driver'));
  await shot('2-address');
  if (gust && !s.mobile) {
    // A gust crossing the hole: 24 frames, 0.2 s apart, encoded to MP4 afterwards.
    mkdirSync(`${out}/gust-frames`, { recursive: true });
    for (let i = 0; i < 24; i++) { await page.screenshot({ path: `${out}/gust-frames/${String(i).padStart(2, '0')}.jpg`, type: 'jpeg', quality: 85 }); await wait(200); }
  }
  await page.evaluate(() => window.game.hit());
  await wait(2600);
  await shot('3-flight', 0);
  await page.waitForFunction(() => window.game.phase === 'rest', { timeout: 30000 });
  await shot('4-rest');
  await page.evaluate(() => window.game.hit());
  await page.waitForFunction(() => window.game.phase === 'rest' || window.game.phase === 'holed', { timeout: 30000 });
  await shot('5-green');
  let n = 0;
  while ((await page.evaluate(() => window.game.phase)) === 'rest' && n++ < 4) {
    await page.evaluate(() => window.game.hit());
    await page.waitForFunction(() => window.game.phase !== 'flight', { timeout: 30000 });
  }
  const holed = await page.evaluate(() => ({ phase: window.game.phase, strokes: window.game.strokes }));
  await page.evaluate(() => window.game.setView('map'));
  await shot('6-map');
  report[`${s.name}/result`] = { ...holed, errors };
  console.log(s.name, 'result', JSON.stringify(holed), 'errors', errors.length, errors.slice(0, 3).map((e) => e.slice(0, 600)));
  await page.close();
}
writeFileSync(`${out}/${label}-metrics.json`, JSON.stringify(report, null, 2));
await browser.close();
