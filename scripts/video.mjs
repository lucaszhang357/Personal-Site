// Record the full drive at normal speed: driver at address, hit, flight, landing, rest.
//   node scripts/video.mjs [out.mp4] [--port 4321] [--size 1920x1080]
// Needs a running dev server. Frames are captured with CDP screencast at the
// page's real frame rate, then encoded with ffmpeg-static at a constant 30 fps
// using each frame's own timestamp (so the video runs in real time).
import puppeteer from 'puppeteer-core';
import ffmpeg from 'ffmpeg-static';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const out = args[0] && !args[0].startsWith('--') ? args[0] : 'reference/shots/drive.mp4';
const port = opt('port', '4321');
const [W, H] = opt('size', '1920x1080').split('x').map(Number);
const SECONDS = 10;
const tmp = `reference/shots/_frames`;
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--mute-audio'],
});
const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
await page.goto(`http://localhost:${port}/?shot=tee`, { waitUntil: 'load', timeout: 90000 });
await page.waitForFunction(() => window.game, { timeout: 90000 });
await new Promise((r) => setTimeout(r, 4000)); // trees and textures stream in

const cdp = await page.createCDPSession();
const frames = [];
cdp.on('Page.screencastFrame', async (f) => {
  frames.push({ t: f.metadata.timestamp, data: f.data });
  await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
await new Promise((r) => setTimeout(r, 1000)); // a beat at address
await page.evaluate(() => window.game.hit());
await new Promise((r) => setTimeout(r, (SECONDS - 1) * 1000));
await cdp.send('Page.stopScreencast');
await browser.close();

// Resample to constant 30 fps by timestamp.
const t0 = frames[0].t;
let k = 0;
for (let i = 0; i < SECONDS * 30; i++) {
  const t = t0 + i / 30;
  while (k + 1 < frames.length && frames[k + 1].t <= t) k++;
  writeFileSync(`${tmp}/${String(i).padStart(4, '0')}.jpg`, Buffer.from(frames[k].data, 'base64'));
}
const r = spawnSync(ffmpeg, ['-y', '-framerate', '30', '-i', `${tmp}/%04d.jpg`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', out], { stdio: 'inherit' });
rmSync(tmp, { recursive: true, force: true });
console.log(`${frames.length} captured frames over ${(frames[frames.length - 1].t - t0).toFixed(1)} s -> ${out} (ffmpeg exit ${r.status})`);
