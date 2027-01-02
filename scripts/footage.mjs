#!/usr/bin/env node
/**
 * Footage pipeline. Lists what is in reference/footage/, encodes what exists
 * to public/footage/, finds the contact frame in 04 and 08, writes
 * src/data/footage.json, and checks the byte budgets.
 *
 *   npm run footage              # inventory + encode
 *   npm run footage -- --list    # inventory only
 *   FOOTAGE_SRC=/path npm run footage
 *
 * Never generates stand-ins: a missing clip falls back to its still, and a
 * missing still means that state stays live 3D.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs';
import { join, extname, basename } from 'node:path';
import ffmpegPath from 'ffmpeg-static';

const ROOT = new URL('..', import.meta.url).pathname;
const SRC = process.env.FOOTAGE_SRC || join(ROOT, 'reference/footage');
const OUT = join(ROOT, 'public/footage');
const MANIFEST = join(ROOT, 'src/data/footage.json');
const listOnly = process.argv.includes('--list');

const IDS = ['01-tee', '02-yeti', '03-bag', '04-strike', '05-landing', '06-fairway', '07-corner', '08-pitch', '09-green', '10-porch'];
const KIND = { '01-tee': 'loop', '02-yeti': 'loop', '03-bag': 'scrub', '04-strike': 'once', '05-landing': 'once', '06-fairway': 'scrub', '07-corner': 'loop', '08-pitch': 'once', '09-green': 'scrub', '10-porch': 'loop' };
const VIDEO = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv']);
const STILL = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff']);
// Where the ball sits at address in 04 and 08, percent of frame (from the brief).
const BALL_AT = { '04-strike': [36.8, 93.1], '08-pitch': [50, 60] };

const BUDGET = { firstStill: 250e3, beforeSecond: 8e6, desktop: 45e6, mobile: 15e6 };

function ff(args, opts = {}) {
  const r = spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 30, ...opts });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')}\n${r.stderr}`);
  return r;
}
function probe(file) {
  const r = spawnSync(ffmpegPath, ['-hide_banner', '-i', file], { encoding: 'utf8' });
  const s = r.stderr;
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(s);
  const v = /Video: .*?(\d{2,5})x(\d{2,5})/.exec(s);
  const f = /(\d+(?:\.\d+)?) fps/.exec(s);
  return {
    duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : null,
    width: v ? +v[1] : 0,
    height: v ? +v[2] : 0,
    fps: f ? +f[1] : 30,
  };
}
const size = (f) => (existsSync(f) ? statSync(f).size : 0);
const mb = (n) => `${(n / 1e6).toFixed(2)} MB`;

// ---------- inventory ----------
const files = existsSync(SRC) ? readdirSync(SRC).filter((f) => !f.startsWith('.')) : [];
const inv = IDS.map((id) => {
  const mine = files.filter((f) => f.startsWith(id));
  return {
    id,
    clip: mine.find((f) => VIDEO.has(extname(f).toLowerCase()) && !f.includes('mask')),
    still: mine.find((f) => STILL.has(extname(f).toLowerCase()) && !f.includes('mask')),
    mask: mine.find((f) => f.includes('mask')),
  };
});

console.log(`\nFootage in ${SRC}${existsSync(SRC) ? '' : ' (folder does not exist yet)'}\n`);
console.log('  state        clip                     still                    status');
for (const r of inv) {
  const status = r.clip ? 'clip' : r.still ? 'still only (clip missing)' : 'MISSING: stays live 3D';
  console.log(`  ${r.id.padEnd(12)} ${(r.clip ?? '-').padEnd(24)} ${(r.still ?? '-').padEnd(24)} ${status}`);
}
const unknown = files.filter((f) => !IDS.some((id) => f.startsWith(id)));
if (unknown.length) console.log(`\n  Not used (names must start with a state id): ${unknown.join(', ')}`);
if (listOnly) process.exit(0);

// ---------- encode ----------
const manifest = {};
for (const r of inv) {
  const dir = join(OUT, r.id);
  rmSync(dir, { recursive: true, force: true });
  if (!r.clip && !r.still) continue;
  mkdirSync(dir, { recursive: true });
  const kind = KIND[r.id];
  const clip = r.clip && join(SRC, r.clip);
  const info = clip ? probe(clip) : probe(join(SRC, r.still));
  console.log(`\n${r.id}: ${r.clip ?? r.still} ${info.width}x${info.height}${info.duration ? ` ${info.duration.toFixed(2)} s @ ${info.fps} fps` : ''}`);

  // Stills: the supplied still wins; otherwise the first frame of the clip.
  const stillSrc = r.still ? join(SRC, r.still) : clip;
  const firstStill = r.id === '01-tee';
  for (const [tier, w] of [['desktop', 1920], ['mobile', 1280]]) {
    const out = join(dir, `still-${tier}.webp`);
    for (let q = 78; q >= 30; q -= 8) {
      ff(['-i', stillSrc, '-frames:v', '1', '-vf', `scale=${w}:-2:flags=lanczos`, '-c:v', 'libwebp', '-q:v', String(q), out]);
      if (!firstStill || size(out) < BUDGET.firstStill) break;
    }
  }
  const entry = {
    width: info.width,
    height: info.height,
    duration: clip ? info.duration : null,
    still: { desktop: `/footage/${r.id}/still-desktop.webp`, mobile: `/footage/${r.id}/still-mobile.webp` },
  };

  if (clip && kind === 'scrub') {
    // Camera moves are drawn from frames, never by scrubbing a <video>.
    const frames = {};
    for (const [tier, w, max] of [['desktop', 1920, 120], ['mobile', 900, 60]]) {
      const fps = Math.min(info.fps, max / Math.max(info.duration ?? 1, 0.1));
      ff(['-i', clip, '-vf', `fps=${fps.toFixed(4)},scale=${w}:-2:flags=lanczos`, '-frames:v', String(max), '-c:v', 'libwebp', '-q:v', '62', join(dir, `${tier[0]}-%03d.webp`)]);
      const count = readdirSync(dir).filter((f) => f.startsWith(`${tier[0]}-`)).length;
      frames[tier] = { pattern: `/footage/${r.id}/${tier[0]}-{n}.webp`, count };
    }
    entry.frames = frames;
  } else if (clip) {
    const crf = { desktop: 23, mobile: 27 };
    for (const [tier, w] of [['desktop', 1920], ['mobile', 1280]]) {
      ff(['-i', clip, '-an', '-vf', `scale=${w}:-2:flags=lanczos`, '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf[tier]),
        '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(dir, `${tier}.mp4`)]);
    }
    entry.video = { desktop: `/footage/${r.id}/desktop.mp4`, mobile: `/footage/${r.id}/mobile.mp4` };
  }

  if (clip && BALL_AT[r.id]) {
    entry.detectedImpact = findImpact(clip, info, BALL_AT[r.id]);
    console.log(`  contact frame at ${entry.detectedImpact?.toFixed(3)} s (set impactTime in src/data/footage.ts to override)`);
  }
  if (r.mask) {
    copyFileSync(join(SRC, r.mask), join(dir, 'mask.png'));
    entry.mask = `/footage/${r.id}/mask.png`;
  }

  const tierBytes = (t) => readdirSync(dir).filter((f) => f.includes(t) || f.startsWith(`${t[0]}-`) || f === 'mask.png').reduce((a, f) => a + size(join(dir, f)), 0);
  entry.bytes = { desktop: tierBytes('desktop'), mobile: tierBytes('mobile') };
  console.log(`  desktop ${mb(entry.bytes.desktop)}, mobile ${mb(entry.bytes.mobile)}`);
  manifest[r.id] = entry;
}

/**
 * Contact frame: watch a small window around the ball at address. The ball
 * vanishing and the clubhead passing make the biggest frame-to-frame change.
 */
function findImpact(clip, info, [bx, by]) {
  const W = 32, H = 32;
  const cx = bx / 100, cy = by / 100;
  const vf = `crop=iw*0.10:ih*0.12:iw*${Math.max(0, cx - 0.05)}:ih*${Math.max(0, Math.min(0.88, cy - 0.09))},scale=${W}:${H},format=gray`;
  const r = ff(['-i', clip, '-vf', vf, '-f', 'rawvideo', '-'], { encoding: 'buffer' });
  const buf = r.stdout, n = Math.floor(buf.length / (W * H));
  let best = -1, bestI = 0;
  const skip = Math.round(info.fps * 0.5);
  for (let i = Math.max(1, skip); i < n; i++) {
    let d = 0;
    for (let k = 0; k < W * H; k++) d += Math.abs(buf[i * W * H + k] - buf[(i - 1) * W * H + k]);
    if (d > best) { best = d; bestI = i; }
  }
  return n ? bestI / info.fps : null;
}

writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');

// ---------- budget ----------
const ids = Object.keys(manifest);
const sum = (t) => ids.reduce((a, id) => a + manifest[id].bytes[t], 0);
const first = manifest['01-tee'];
const checks = [
  ['First still under 250 KB (01, mobile)', first ? size(join(OUT, '01-tee/still-mobile.webp')) : 0, BUDGET.firstStill],
  ['First still under 250 KB (01, desktop)', first ? size(join(OUT, '01-tee/still-desktop.webp')) : 0, BUDGET.firstStill],
  ['Under 8 MB before the second state', first ? first.bytes.desktop : 0, BUDGET.beforeSecond],
  ['Full desktop walk under 45 MB', sum('desktop'), BUDGET.desktop],
  ['Full mobile walk under 15 MB', sum('mobile'), BUDGET.mobile],
];
console.log('\nBudget');
let ok = true;
for (const [label, v, max] of checks) {
  const pass = v <= max;
  ok &&= pass;
  console.log(`  ${pass ? 'pass' : 'FAIL'}  ${label}: ${mb(v)}`);
}
console.log(`\nWrote ${MANIFEST.replace(ROOT, '')} (${ids.length} of ${IDS.length} states have footage).`);
if (!ok && process.argv.includes('--strict')) process.exit(1);
