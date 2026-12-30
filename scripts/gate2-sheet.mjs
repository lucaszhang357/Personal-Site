// Gate 2 side-by-side: before (reference/current.png), target (reference/target.png), new frame.
//   node scripts/gate2-sheet.mjs <new.png> <out.jpg>
import sharp from 'sharp';

const [frame, out = 'docs/screenshots/gate2/gate2-side-by-side.jpg'] = process.argv.slice(2);
const W = 960, H = 540, PAD = 8, HEAD = 34;
const cells = [
  ['Before (site now)', 'reference/current.png'],
  ['Target (reference game, for realism only)', 'reference/target.png'],
  ['New: tee view, 1920x1080, camera locked', frame],
];
const label = (s) => Buffer.from(`<svg width="${W}" height="${HEAD}"><rect width="100%" height="100%" fill="#1b1b1b"/><text x="10" y="23" font-family="Helvetica, Arial" font-size="17" fill="#eee">${s}</text></svg>`);
const layers = [];
for (const [i, [t, p]] of cells.entries()) {
  const x = PAD + (i % 2) * (W + PAD), y = PAD + Math.floor(i / 2) * (H + HEAD + PAD);
  layers.push({ input: label(t), left: x, top: y });
  layers.push({ input: await sharp(p).resize(W, H, { fit: 'cover' }).toBuffer(), left: x, top: y + HEAD });
}
await sharp({ create: { width: 2 * W + 3 * PAD, height: 2 * (H + HEAD) + 3 * PAD, channels: 3, background: '#111' } })
  .composite(layers).jpeg({ quality: 88 }).toFile(out);
console.log('wrote', out);
