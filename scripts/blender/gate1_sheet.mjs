// Gate 1 contact sheet: per tree, the full-resolution scan beside the processed LOD0 and LOD1,
// each rendered alone on 18% gray in the play light, plus a species photo where one applies.
//   node scripts/blender/gate1_sheet.mjs <gate1Dir> <assetsOutDir> <out.jpg>
import sharp from 'sharp';
import { existsSync, readFileSync } from 'node:fs';

const [dir = 'reference/gate1', outDir = 'reference/assets-out', out = 'reference/gate1/gate1_sheet.jpg'] = process.argv.slice(2);
const W = 384, H = 512, PAD = 8, HEAD = 34;
const trees = [
  { n: 'fir_a', label: 'Fir A (Poly Haven fir_tree_01)', photo: 'abies_balsamea_pd.jpg', photoLabel: 'Balsam fir, photo (public domain)' },
  { n: 'fir_b', label: 'Fir B', photo: 'abies_balsamea_pd.jpg', photoLabel: 'Balsam fir, photo (public domain)' },
  { n: 'fir_c', label: 'Fir C', photo: 'abies_balsamea_pd.jpg', photoLabel: 'Balsam fir, photo (public domain)' },
  { n: 'pine_a', label: 'Pine (Poly Haven pine_tree_01)', photo: 'pinus_strobus_usfws_pd.jpg', photoLabel: 'Eastern white pine, photo (USFWS, public domain)' },
  { n: 'tree_small_02', label: 'Small broadleaf (tree_small_02)' },
  { n: 'island_tree_01', label: 'Island tree 01' },
  { n: 'island_tree_02', label: 'Island tree 02' },
  { n: 'island_tree_03', label: 'Island tree 03' },
].filter((t) => existsSync(`${dir}/${t.n}_lod0.png`));

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const text = (s, w, h = HEAD, size = 15) => Buffer.from(
  `<svg width="${w}" height="${h}"><rect width="100%" height="100%" fill="#1b1b1b"/><text x="8" y="${h - 11}" font-family="Helvetica, Arial" font-size="${size}" fill="#eee">${esc(s)}</text></svg>`);
const tile = async (p) => (existsSync(p)
  ? sharp(p).resize(W, H, { fit: 'cover', position: 'centre' }).toBuffer()
  : sharp({ create: { width: W, height: H, channels: 3, background: '#2e2e2e' } }).png().toBuffer());

const cols = 4, rowH = HEAD + H + PAD, sheetW = cols * (W + PAD) + PAD;
const layers = [];
for (const [i, t] of trees.entries()) {
  const y = PAD + i * rowH;
  const st = existsSync(`${outDir}/${t.n}/${t.n}.json`) ? JSON.parse(readFileSync(`${outDir}/${t.n}/${t.n}.json`, 'utf8')) : {};
  const k = (v) => (v ? `${(v / 1000).toFixed(v >= 1e6 ? 0 : 1)}k` : '?');
  const heads = [
    `${t.label}: scan, ${st.source_tris ? (st.source_tris / 1e6).toFixed(2) + 'M' : '?'} tris`,
    `LOD0 (< 40 m), ${k(st.lod0_tris)} tris`,
    `LOD1 (40-90 m), ${k(st.lod1_tris)} tris`,
    t.photo ? t.photoLabel : 'Species not stated by source',
  ];
  const imgs = [`${dir}/${t.n}_scan.png`, `${dir}/${t.n}_lod0.png`, `${dir}/${t.n}_lod1.png`, t.photo ? `${dir}/species/${t.photo}` : ''];
  for (let c = 0; c < cols; c++) {
    const x = PAD + c * (W + PAD);
    layers.push({ input: text(heads[c], W), left: x, top: y });
    layers.push({ input: await tile(imgs[c]), left: x, top: y + HEAD });
  }
}
await sharp({ create: { width: sheetW, height: PAD + trees.length * rowH, channels: 3, background: '#111' } })
  .composite(layers).jpeg({ quality: 88 }).toFile(out);
console.log('sheet', out, trees.length, 'trees');
