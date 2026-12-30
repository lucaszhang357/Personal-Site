// Developer-machine tool: convert the CC0 source scans in reference/assets-src/tex/
// into the turf texture arrays in public/textures/turf/.
//   node src/scene/world/turf/build-textures.mjs
// Each output is one vertical strip, layer i at rows [i*S, (i+1)*S), uploaded as a
// texture array slice by slice (WebGL2 texImage3D slices a tall image by height).
//   turf-color-{S}.webp  sRGB albedo, low-frequency luminance flattened (de-blotched) so
//                        the hex-tiling cannot reveal photo-scale light/dark patches.
//   turf-normal-{S}.webp OpenGL normal, renormalised (only R,G are stored; z is rebuilt).
//   turf-orm-{S}.webp    R = AO, G = roughness, B = height (displacement).
// Also writes means.json: per-layer mean linear albedo, used to retint each photo
// toward the art-directed surface colour without changing its detail.
import sharp from 'sharp';
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const src = resolve(root, 'reference/assets-src/tex');
const out = resolve(root, 'public/textures/turf');
mkdirSync(out, { recursive: true });

// Order is the layer index used by TurfShader.ts (TL_*).
const LAYERS = [
  { name: 'Grass004', color: 'Grass004/Grass004_2K-JPG_Color.jpg', normal: 'Grass004/Grass004_2K-JPG_NormalGL.jpg', ao: 'Grass004/Grass004_2K-JPG_AmbientOcclusion.jpg', rough: 'Grass004/Grass004_2K-JPG_Roughness.jpg', height: 'Grass004/Grass004_2K-JPG_Displacement.jpg', flatten: 0.6 },
  { name: 'Grass005', color: 'Grass005/Grass005_2K-JPG_Color.jpg', normal: 'Grass005/Grass005_2K-JPG_NormalGL.jpg', ao: 'Grass005/Grass005_2K-JPG_AmbientOcclusion.jpg', rough: 'Grass005/Grass005_2K-JPG_Roughness.jpg', height: 'Grass005/Grass005_2K-JPG_Displacement.jpg', flatten: 0.6 },
  { name: 'Grass001', color: 'Grass001/Grass001_2K-JPG_Color.jpg', normal: 'Grass001/Grass001_2K-JPG_NormalGL.jpg', ao: 'Grass001/Grass001_2K-JPG_AmbientOcclusion.jpg', rough: 'Grass001/Grass001_2K-JPG_Roughness.jpg', height: 'Grass001/Grass001_2K-JPG_Displacement.jpg', flatten: 0.6 },
  { name: 'leafy_grass', color: 'leafy_grass/leafy_grass_Diffuse_2k.jpg', normal: 'leafy_grass/leafy_grass_nor_gl_2k.jpg', ao: 'leafy_grass/leafy_grass_AO_2k.jpg', rough: 'leafy_grass/leafy_grass_Rough_2k.jpg', height: 'leafy_grass/leafy_grass_Displacement_2k.jpg', flatten: 0.7 },
  { name: 'sparse_grass', color: 'sparse_grass/sparse_grass_Diffuse_2k.jpg', normal: 'sparse_grass/sparse_grass_nor_gl_2k.jpg', ao: 'sparse_grass/sparse_grass_AO_2k.jpg', rough: 'sparse_grass/sparse_grass_Rough_2k.jpg', height: 'sparse_grass/sparse_grass_Displacement_2k.jpg', flatten: 0.7 },
  { name: 'coast_sand_01', color: 'coast_sand_01/coast_sand_01_Diffuse_2k.jpg', normal: 'coast_sand_01/coast_sand_01_nor_gl_2k.jpg', ao: 'coast_sand_01/coast_sand_01_AO_2k.jpg', rough: 'coast_sand_01/coast_sand_01_Rough_2k.jpg', height: 'coast_sand_01/coast_sand_01_Displacement_2k.jpg', flatten: 0.85 },
  { name: 'forest_leaves_02', color: 'forest_leaves_02/forest_leaves_02_Diffuse_2k.jpg', normal: 'forest_leaves_02/forest_leaves_02_nor_gl_2k.jpg', ao: 'forest_leaves_02/forest_leaves_02_AO_2k.jpg', rough: 'forest_leaves_02/forest_leaves_02_Rough_2k.jpg', height: 'forest_leaves_02/forest_leaves_02_Displacement_2k.jpg', flatten: 0.6 },
];

const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

async function raw(file, S, channels) {
  const img = sharp(resolve(src, file)).resize(S, S, { kernel: 'lanczos3' });
  const { data } = await (channels === 1 ? img.greyscale().raw() : img.removeAlpha().toColourspace('srgb').raw()).toBuffer({ resolveWithObject: true });
  return data;
}

/** Wrap-aware low-pass of a linear luminance map: average into G x G cells, bilinear back up. */
function lowPass(L, S, G) {
  const c = S / G, cell = new Float64Array(G * G);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) cell[Math.floor(y / c) * G + Math.floor(x / c)] += L[y * S + x];
  for (let i = 0; i < G * G; i++) cell[i] /= c * c;
  const o = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const gx = (x + 0.5) / c - 0.5, gy = (y + 0.5) / c - 0.5;
    const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
    const at = (i, j) => cell[(((j % G) + G) % G) * G + (((i % G) + G) % G)];
    o[y * S + x] = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  }
  return o;
}

async function build(S) {
  const N = LAYERS.length;
  const col = Buffer.alloc(S * S * N * 3), nrm = Buffer.alloc(S * S * N * 3), orm = Buffer.alloc(S * S * N * 3);
  const means = [];
  for (let l = 0; l < N; l++) {
    const L = LAYERS[l], off = l * S * S * 3;
    const c = await raw(L.color, S, 3);
    const lin = new Float32Array(S * S * 3), lum = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++) {
      for (let k = 0; k < 3; k++) lin[i * 3 + k] = toLin(c[i * 3 + k] / 255);
      lum[i] = 0.2126 * lin[i * 3] + 0.7152 * lin[i * 3 + 1] + 0.0722 * lin[i * 3 + 2];
    }
    const lo = lowPass(lum, S, 8);
    let mean = 0; for (let i = 0; i < S * S; i++) mean += lum[i]; mean /= S * S;
    const m = [0, 0, 0];
    for (let i = 0; i < S * S; i++) {
      const g = Math.pow(mean / Math.max(lo[i], 1e-4), L.flatten);
      for (let k = 0; k < 3; k++) {
        const v = Math.min(1, lin[i * 3 + k] * g);
        m[k] += v;
        col[off + i * 3 + k] = Math.round(toSrgb(v) * 255);
      }
    }
    means.push(m.map((v) => +(v / (S * S)).toFixed(4)));

    const n = await raw(L.normal, S, 3);
    for (let i = 0; i < S * S; i++) {
      let x = n[i * 3] / 127.5 - 1, y = n[i * 3 + 1] / 127.5 - 1, z = n[i * 3 + 2] / 127.5 - 1;
      const len = Math.hypot(x, y, Math.max(z, 0.05)) || 1;
      x /= len; y /= len; z = Math.max(z, 0.05) / len;
      nrm[off + i * 3] = Math.round((x * 0.5 + 0.5) * 255);
      nrm[off + i * 3 + 1] = Math.round((y * 0.5 + 0.5) * 255);
      nrm[off + i * 3 + 2] = 128; // z is rebuilt in the shader; a flat channel compresses away
    }
    const [ao, ro, he] = await Promise.all([raw(L.ao, S, 1), raw(L.rough, S, 1), raw(L.height, S, 1)]);
    for (let i = 0; i < S * S; i++) { orm[off + i * 3] = ao[i]; orm[off + i * 3 + 1] = ro[i]; orm[off + i * 3 + 2] = he[i]; }
    console.log(S, L.name, 'mean linear', means[l]);
  }
  const enc = (buf, name, opts) => sharp(buf, { raw: { width: S, height: S * N, channels: 3 } }).webp(opts).toFile(resolve(out, `${name}-${S}.webp`));
  await enc(col, 'turf-color', { quality: 86, smartSubsample: true, effort: 6 });
  await enc(nrm, 'turf-normal', { quality: 74, smartSubsample: true, effort: 6 });
  await enc(orm, 'turf-orm', { quality: 76, effort: 6 });
  return means;
}

const means = await build(1024);
await build(512);
writeFileSync(resolve(here, 'means.json'), JSON.stringify({ layers: LAYERS.map((l) => l.name), means }, null, 2) + '\n');
let total = 0;
for (const S of [1024, 512]) for (const k of ['color', 'normal', 'orm']) {
  const b = statSync(resolve(out, `turf-${k}-${S}.webp`)).size;
  if (S === 1024) total += b;
  console.log(`turf-${k}-${S}.webp`, (b / 1e6).toFixed(2), 'MB');
}
console.log('desktop total', (total / 1e6).toFixed(2), 'MB');
