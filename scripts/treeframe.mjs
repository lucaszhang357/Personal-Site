// Developer tool: tree preview stills + budget numbers. Adapted from teeframe.mjs.
//   node scripts/treeframe.mjs [baseUrl] [outDir] [label] [--only=desktop|mobile] [--notrees] [--views]
// Loads <baseUrl>?trees=preview (or without, with --notrees), driver at address, waits for
// the trees, then prints window.game.stats() for the tee frame at 1440x900 and 390x844.
// --views also frames one tree at ~30 m (LOD0), ~80 m (LOD1) and ~200 m (impostor).
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';

const pos = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const base = pos[0] ?? 'http://localhost:4321/';
const out = pos[1] ?? 'docs/screenshots/trees';
const notrees = process.argv.includes('--notrees');
const views = process.argv.includes('--views');
const label = pos[2] ?? (notrees ? 'notrees' : 'trees');
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7);
const url = notrees ? base : `${base}${base.includes('?') ? '&' : '?'}trees=preview`;
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const sizes = [
  { name: 'desktop', width: 1440, height: 900, mobile: false, dsf: 1 },
  { name: 'mobile', width: 390, height: 844, mobile: true, dsf: 3 },
].filter((s) => !only || s.name === only);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const measure = (page) => page.evaluate(() => new Promise((res) => {
  const ts = [];
  const step = (t) => { ts.push(t); if (ts.length < 121) requestAnimationFrame(step); else {
    const d = ts.slice(1).map((v, i) => v - ts[i]).sort((a, b) => a - b);
    res({ medianMs: +d[60].toFixed(2), p95Ms: +d[114].toFixed(2), ...window.game.stats() });
  } };
  requestAnimationFrame(step);
}));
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
  const t0 = Date.now();
  await page.evaluate(() => window.game.trees.ready);
  const loadS = (Date.now() - t0) / 1000;
  await wait(6000);
  const m = await measure(page);
  await page.screenshot({ path: `${out}/${label}-tee-${s.name}.png` });
  report[s.name] = { tee: { ...m, treesReadyS: loadS }, errors };
  console.log(s.name, 'tee', JSON.stringify({ ...m, treesReadyS: loadS }));
  if (views && !notrees) {
    // [label, target spot (yards x, d), camera spot (yards x, d)]: tree at ~30, ~80, ~200 m from a fairway stance.
    for (const [vl, tx, td, cx, cd] of [['30m', -36, 32, -4, 36], ['80m', -47, 78, 18, 112], ['200m', 24, 241, -2, 25]]) {
      const info = await page.evaluate((tx, td, cx, cd) => {
        const g = window.game, YD = 0.9144;
        const want = { x: tx * YD, z: -td * YD };
        let best = null, bd = 1e9;
        g.scene.traverse((o) => {
          if (!o.isInstancedMesh || !/_(lod0_wood|lod1_wood|impostor)$/.test(o.name)) return;
          const a = o.instanceMatrix.array;
          for (let i = 0; i < o.count; i++) {
            const x = a[i * 16 + 12], y = a[i * 16 + 13], z = a[i * 16 + 14], sc = Math.hypot(a[i * 16], a[i * 16 + 1], a[i * 16 + 2]);
            const d = Math.hypot(x - want.x, z - want.z);
            if (d < bd) { bd = d; best = { x, y, z, sc, name: o.name.replace(/_(lod\d_wood|impostor)$/, '') }; }
          }
        });
        // Ground under the stance, by ray (terrain only: skip the trees group).
        const o = g.camera.position.clone().set(cx * YD, 500, -cd * YD), down = o.clone().set(0, -1, 0);
        g.ray.set(o, down);
        const hit = g.ray.intersectObjects(g.scene.children.filter((c) => c.name !== 'trees' && c.name !== 'sky'), true).find((h) => h.object.isMesh && !h.object.isInstancedMesh);
        const gy = hit ? hit.point.y : best.y;
        if (g.view !== 'look') g.setView('look');
        g.controls.enableDamping = false;
        g.camera.position.set(cx * YD, gy + 1.7, -cd * YD);
        g.controls.target.set(best.x, best.y + 5, best.z);
        g.camera.fov = 38; // the tee camera's 35 mm
        g.camera.updateProjectionMatrix();
        g.controls.update();
        return { ...best, dist: +Math.hypot(best.x - cx * YD, best.z + cd * YD).toFixed(1) };
      }, tx, td, cx, cd);
      await wait(2500);
      const mv = await measure(page);
      await page.screenshot({ path: `${out}/${label}-${vl}-${s.name}.png` });
      // Centre crop (half size) for a closer look at the framed tree.
      await page.screenshot({ path: `${out}/${label}-${vl}-${s.name}-crop.png`, clip: { x: s.width / 4, y: s.height / 4, width: s.width / 2, height: s.height / 2 } });
      report[s.name][vl] = { ...mv, tree: info };
      console.log(s.name, vl, info.name, JSON.stringify(mv));
    }
  }
  if (errors.length) console.log('  ' + errors.join('\n  '));
  await page.close();
}
writeFileSync(`${out}/${label}-stats.json`, JSON.stringify(report, null, 2));
await browser.close();
