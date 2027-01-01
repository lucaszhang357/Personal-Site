// Course check: the four ?shot= views at 1920x1080 into reference/course/, plus the
// drive outcome read back from window.game. Dev server on 4500, Chrome debugging 9555.
//   npm run dev -- --port 4500   (then)   node tools/course_shots.mjs
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = `${ROOT}reference/course`;
const BASE = 'http://localhost:4500/', DBG = 9555;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });
const up = async (u) => { try { return (await fetch(u)).ok; } catch { return false; } };
if (!(await up(`http://127.0.0.1:${DBG}/json/version`))) {
  spawn(CHROME, [`--remote-debugging-port=${DBG}`, '--headless=new', `--user-data-dir=${ROOT}reference/.chrome-course`,
    '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--mute-audio', 'about:blank'], { detached: true, stdio: 'ignore' }).unref();
  for (let i = 0; i < 60 && !(await up(`http://127.0.0.1:${DBG}/json/version`)); i++) await wait(250);
}
const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${DBG}`, defaultViewport: null });
const views = (process.argv[2] ?? 'tee,landing,approach,green').split(',');
for (const v of views) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text().slice(0, 300)); });
  await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  await page.goto(`${BASE}?shot=${v}&freeze=1`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.game, { timeout: 120000 });
  await page.evaluate(() => new Promise((res) => { let n = 0; const f = () => (++n > 60 ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
  await wait(1500);
  const info = await page.evaluate(() => {
    const g = window.game;
    const m = g.mapState();
    const hud = [...document.querySelectorAll('[data-act="hit"], [data-to-pin]')].map((e) => e.textContent?.trim()).filter(Boolean);
    return { map: m, hud, stats: g.stats(), trees: g.trees?.group?.userData?.treeDebug?.state?.() };
  });
  await page.screenshot({ path: `${OUT}/${v}.png`, type: 'png' });
  console.log(v, JSON.stringify(info), errors.length ? `errors: ${JSON.stringify(errors.slice(0, 5))}` : '');
  await page.close();
}
await browser.disconnect();
