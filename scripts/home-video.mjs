// Screen recording of the home view (bag-first, step 1): hover, click the coin
// pocket, back, step through items with the arrow keys, drag to turn the bag,
// then pull the pig cover and take it to the tee.
//   node scripts/home-video.mjs [out.mp4] [--port 4321]
import puppeteer from 'puppeteer-core';
import ffmpeg from 'ffmpeg-static';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const out = args[0] && !args[0].startsWith('--') ? args[0] : 'reference/shots/home.mp4';
const port = args.includes('--port') ? args[args.indexOf('--port') + 1] : '4321';
const W = 1440, H = 900, tmp = 'reference/shots/_hframes';
rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars'] });
const p = await b.newPage();
await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
await p.goto(`http://localhost:${port}/`, { waitUntil: 'load', timeout: 90000 });
await p.waitForFunction(() => window.homeView, { timeout: 90000 });
await wait(6000);
const cdp = await p.createCDPSession();
const frames = [];
cdp.on('Page.screencastFrame', async (f) => { frames.push({ t: f.metadata.timestamp, data: f.data }); await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: W, maxHeight: H });
// Where is each item on screen? Project its centre.
const at = (id) => p.evaluate((id) => window.homeView.screenOf(id), id);
await wait(1500);
let c = await at('coins'); await p.mouse.move(c.x, c.y, { steps: 20 }); await wait(900); // hover lifts it, name appears
await p.mouse.click(c.x, c.y); await wait(2600);                                      // close-up of the pocket
await p.keyboard.press('Escape'); await wait(1600);                                   // back to the bag
await p.keyboard.press('ArrowRight'); await wait(1800);                               // step: coins
await p.keyboard.press('ArrowRight'); await wait(1800);                               // 3 wood cover
await p.keyboard.press('ArrowRight'); await wait(1800);                               // putter cover
await p.keyboard.press('ArrowRight'); await wait(1800);                               // speaker
await p.keyboard.press('Escape'); await wait(1500);
await p.mouse.move(W * 0.62, H * 0.6); await p.mouse.down();                          // drag to turn the bag
for (let i = 0; i < 30; i++) { await p.mouse.move(W * 0.62 + i * 9, H * 0.6); await wait(16); }
await p.mouse.up(); await wait(1400);
await p.mouse.move(W * 0.7, H * 0.6); await p.mouse.down();
for (let i = 0; i < 40; i++) { await p.mouse.move(W * 0.7 - i * 11, H * 0.6); await wait(16); }
await p.mouse.up(); await wait(1600);
c = await at('cover-driver'); await p.mouse.move(c.x, c.y, { steps: 15 }); await wait(600);
await p.mouse.click(c.x, c.y); await wait(2400);                                      // the pig
await p.click('[data-play]'); await wait(7000);                                       // take it to the tee
await cdp.send('Page.stopScreencast');
await b.close();
const t0 = frames[0].t, dur = frames[frames.length - 1].t - t0;
let k = 0;
for (let i = 0; i < Math.floor(dur * 30); i++) {
  const t = t0 + i / 30; while (k + 1 < frames.length && frames[k + 1].t <= t) k++;
  writeFileSync(`${tmp}/${String(i).padStart(5, '0')}.jpg`, Buffer.from(frames[k].data, 'base64'));
}
const r = spawnSync(ffmpeg, ['-y', '-framerate', '30', '-i', `${tmp}/%05d.jpg`, '-vf', 'scale=1280:-2', '-c:v', 'libx264', '-crf', '26', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
rmSync(tmp, { recursive: true, force: true });
console.log(`${frames.length} frames over ${dur.toFixed(1)} s -> ${out} (ffmpeg ${r.status})`);
