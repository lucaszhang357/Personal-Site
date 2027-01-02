// Developer tool: the Gate 2 still. Driver at address, camera locked, at
// 1920x1080 and 390x844, with frame time, draw calls, triangles and tier.
//   node scripts/teeframe.mjs <url> <outDir> [label] [--only=desktop|mobile]
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';

const url = process.argv[2] ?? 'http://localhost:4321/';
const out = process.argv[3] ?? 'docs/screenshots/gate2';
const label = process.argv[4] ?? 'tee';
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7);
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const sizes = [
  { name: 'desktop', width: 1920, height: 1080, mobile: false, dsf: 1 },
  { name: 'mobile', width: 390, height: 844, mobile: true, dsf: 3 },
].filter((s) => !only || s.name === only);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const report = {};
for (const s of sizes) {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text().slice(0, 800)}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.setViewport({ width: s.width, height: s.height, deviceScaleFactor: s.dsf, isMobile: s.mobile, hasTouch: s.mobile });
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.game, { timeout: 90000 });
  const hero = await page.$('[data-hero-go]');
  if (hero) { await hero.click(); await wait(1500); }
  await page.evaluate(() => window.game.selectTee('driver'));
  await wait(6000);
  const m = await page.evaluate(() => new Promise((res) => {
    const ts = [];
    const step = (t) => { ts.push(t); if (ts.length < 121) requestAnimationFrame(step); else {
      const d = ts.slice(1).map((v, i) => v - ts[i]).sort((a, b) => a - b);
      res({ medianMs: +d[60].toFixed(2), p95Ms: +d[114].toFixed(2), ...window.game.stats() });
    } };
    requestAnimationFrame(step);
  }));
  await page.screenshot({ path: `${out}/${label}-${s.name}.png` });
  report[s.name] = { ...m, errors };
  console.log(s.name, JSON.stringify(m), errors.length ? `\n  ${errors.join('\n  ')}` : '');
  await page.close();
}
writeFileSync(`${out}/${label}-stats.json`, JSON.stringify(report, null, 2));
await browser.close();
