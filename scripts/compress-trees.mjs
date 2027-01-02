// Tree assets for the web: reference/assets-out/<name>/ -> public/models/trees/.
//   node scripts/compress-trees.mjs [name ...]      (default: every finished tree)
//
// Per tree and per variant (desktop, _mobile):
//   <name>[_mobile].glb   LOD0 + LOD1, one wood and one card primitive per LOD.
//                         Geometry: quantized + EXT_meshopt_compression.
//                         Textures: KHR_texture_basisu (KTX2). ETC1S for colour,
//                         UASTC (RDO + zstd) for normals. The scan's several bark
//                         materials are merged into one atlas so wood is one draw.
//   <name>_imp_albedo[_mobile].ktx2   8x8 hemi-octahedral impostor, ETC1S, Y-flipped
//                                     so v runs bottom-up like the Blender layout.
//                                     2048 px desktop / 1024 mobile (from the 4096 bake).
//                                     Mips are built here, not by basisu: every mip's
//                                     alpha is rescaled per view so the share of texels
//                                     passing the 0.5 alpha test matches mip 0 (far
//                                     crowns keep their coverage instead of thinning).
//   <name>_imp_normal[_mobile].ktx2   view-space normal (rgb) + depth bulge (alpha,
//                                     derived from the silhouette: 1 = nearest), UASTC.
// trees.json collects the per-tree numbers Trees.ts needs (y-up, metres).
//
// IMPOSTOR_ONLY=1 rewrites only the impostor KTX2s and the impostor fields of trees.json;
// the shipped .glb files and their bytes/tris entries are left as they are (needs only
// <name>.json + <name>_impostor_*.png in reference/assets-out/<name>/).
// The basis transcoder is copied to public/basis/ for KTX2Loader.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, meshopt, prune } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { encodeToKTX2 } from 'ktx2-encoder';
import { read as readKTX2, write as writeKTX2 } from 'ktx-parse';
import sharp from 'sharp';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';

const SRC = 'reference/assets-out';
const OUT = 'public/models/trees';
const ALL = ['tree_small_02', 'fir_a', 'fir_b', 'fir_c', 'pine_a'];
const IMPOSTOR_ONLY = !!process.env.IMPOSTOR_ONLY;
const VARIANTS = {
  desktop: { suffix: '', atlas: 2048, atlasN: 512, bark: 512, barkN: 256, imp: 2048, impN: 512 },
  mobile: { suffix: '_mobile', atlas: 1024, atlasN: 256, bark: 256, barkN: 128, imp: 1024, impN: 256 },
};

mkdirSync(OUT, { recursive: true });
mkdirSync('public/basis', { recursive: true });
for (const f of ['basis_transcoder.js', 'basis_transcoder.wasm']) copyFileSync(`node_modules/three/examples/jsm/libs/basis/${f}`, `public/basis/${f}`);

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

const finished = (n) => (IMPOSTOR_ONLY ? ['json'] : ['glb', 'json']).every((e) => existsSync(`${SRC}/${n}/${n}.${e}`)) && existsSync(`${SRC}/${n}/${n}_impostor_albedo.png`) && existsSync(`${SRC}/${n}/${n}_impostor_normal.png`)
  && !readdirSync(`${SRC}/${n}`).some((f) => f.startsWith('_cell_') || f.startsWith('_imp_'));
const names = (process.argv.slice(2).length ? process.argv.slice(2) : ALL).filter((n) => {
  if (finished(n)) return true;
  console.warn(`skip ${n}: not finished in ${SRC}/${n}`);
  return false;
});

// ---------- texture helpers ----------
const raw = async (img, w, h) => {
  const { data, info } = await sharp(img).resize(w, h, { fit: 'fill', kernel: 'lanczos3' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
};
async function ktx2(px, kind, yflip = false) {
  const decoder = async () => px;
  const common = { imageDecoder: decoder, generateMipmap: true, isKTX2File: true, isYFlip: yflip };
  const opts = kind === 'color'
    ? { ...common, isUASTC: false, qualityLevel: 96, compressionLevel: 1, isPerceptual: true, isSetKTX2SRGBTransferFunc: true }
    : { ...common, isUASTC: true, uastcLDRQualityLevel: 1, enableRDO: true, rdoQualityLevel: 2.0, needSupercompression: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, isNormalMap: kind === 'normal' };
  return encodeToKTX2(new Uint8Array(1), opts);
}

// ---------- ETC1S KTX2 with our own mip chain ----------
/**
 * basisu's JS encoder only builds mips itself. To ship our own, encode the levels as the
 * slices of one .basis file (one shared ETC1S codebook) and repack them as the mip levels
 * of a KTX2 (BasisLZ global data = the same codebooks + one image desc per level). The
 * container header/DFD come from a plain encode of level 0 so the conventions match.
 */
function basisToLevels(b) {
  const u = (o, n) => { let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + b[o + i]; return v; };
  if (u(0, 2) !== 0x4273) throw new Error('not a .basis file');
  const headerSize = u(4, 2);
  if (headerSize !== 77) throw new Error(`unexpected .basis header size ${headerSize}`);
  const totalSlices = u(14, 3), totalImages = u(17, 3), texFormat = u(20, 1);
  if (texFormat !== 0) throw new Error(`expected ETC1S .basis, got tex format ${texFormat}`);
  const slice = (o, n) => b.slice(o, o + n);
  const g = {
    endpointCount: u(39, 2), endpointsData: slice(u(41, 4), u(45, 3)),
    selectorCount: u(48, 2), selectorsData: slice(u(50, 4), u(54, 3)),
    tablesData: slice(u(57, 4), u(61, 4)), // .basis extended data is its own header extension, not KTX2's
    extendedData: new Uint8Array(0),
  };
  const sd = u(65, 4), imgs = Array.from({ length: totalImages }, () => ({}));
  for (let i = 0; i < totalSlices; i++) {
    const o = sd + i * 23, img = u(o, 3), lvl = u(o + 3, 1), alpha = u(o + 4, 1) & 1;
    if (lvl !== 0) throw new Error('expected one level per .basis image');
    imgs[img][alpha ? 'a' : 'rgb'] = slice(u(o + 13, 4), u(o + 17, 4));
    imgs[img].w = u(o + 5, 2); imgs[img].h = u(o + 7, 2);
  }
  return { g, imgs };
}
async function ktx2ColorMips(levels, yflip) {
  const common = { generateMipmap: false, isYFlip: yflip, isUASTC: false, qualityLevel: 96, compressionLevel: 1, isPerceptual: true, isSetKTX2SRGBTransferFunc: true };
  const basis = await encodeToKTX2(levels.map((_, i) => new Uint8Array([i])), { ...common, isKTX2File: false, imageDecoder: async (k) => levels[k[0]] });
  const { g, imgs } = basisToLevels(basis);
  if (imgs.length !== levels.length || imgs.some((im, i) => im.w !== levels[i].width || !im.rgb || !im.a)) throw new Error('.basis slices do not match the mip chain');
  const tpl = readKTX2(await encodeToKTX2(new Uint8Array(1), { ...common, isKTX2File: true, imageDecoder: async () => levels[0] }));
  tpl.levelCount = levels.length;
  tpl.levels = imgs.map((im) => {
    const d = new Uint8Array(im.rgb.length + im.a.length); d.set(im.rgb, 0); d.set(im.a, im.rgb.length);
    return { levelData: d, uncompressedByteLength: 0 };
  });
  tpl.globalData = { ...g, imageDescs: imgs.map((im) => ({ imageFlags: 0, rgbSliceByteOffset: 0, rgbSliceByteLength: im.rgb.length, alphaSliceByteOffset: im.rgb.length, alphaSliceByteLength: im.a.length })) };
  return writeKTX2(tpl);
}

/**
 * Full mip chain of an RGBA8 (sRGB colour) grid atlas. Colour: alpha-weighted box filter in
 * linear light. Alpha: box filter of the unscaled chain, then per grid cell (whole image once
 * cells are under a texel) scaled so the count of texels >= 128 matches mip 0's share.
 */
const S2L = new Float32Array(256).map((_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const L2S = (l) => { const c = l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055; return Math.max(0, Math.min(255, Math.round(c * 255))); };
function coverageMips(px, grid) {
  const W = px.width, out = [px];
  // Mip-0 coverage per cell.
  const cov0 = (cells) => {
    const c = W / cells, res = new Float64Array(cells * cells);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) if (px.data[(y * W + x) * 4 + 3] >= 128) res[Math.floor(y / c) * cells + Math.floor(x / c)]++;
    return res.map((v) => v / (c * c));
  };
  const target = { [grid]: cov0(grid), 1: cov0(1) };
  let lin = new Float32Array(W * W * 4); // linear rgb premultiplied by alpha, alpha 0..1 (unscaled chain)
  for (let i = 0; i < W * W; i++) { const a = px.data[i * 4 + 3] / 255; for (let k = 0; k < 3; k++) lin[i * 4 + k] = S2L[px.data[i * 4 + k]] * a; lin[i * 4 + 3] = a; }
  const rgbLin = new Float32Array(W * W * 3); // plain average as the fallback for empty texels
  for (let i = 0; i < W * W; i++) for (let k = 0; k < 3; k++) rgbLin[i * 3 + k] = S2L[px.data[i * 4 + k]];
  let w = W, plain = rgbLin;
  const stats = [];
  while (w > 1) {
    const n = w >> 1, nl = new Float32Array(n * n * 4), np = new Float32Array(n * n * 3);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const o = (y * n + x);
      for (const [dy, dx] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
        const s = (2 * y + dy) * w + 2 * x + dx;
        for (let k = 0; k < 4; k++) nl[o * 4 + k] += lin[s * 4 + k] * 0.25;
        for (let k = 0; k < 3; k++) np[o * 3 + k] += plain[s * 3 + k] * 0.25;
      }
    }
    lin = nl; plain = np; w = n;
    const data = new Uint8Array(n * n * 4);
    for (let i = 0; i < n * n; i++) {
      const a = lin[i * 4 + 3];
      for (let k = 0; k < 3; k++) data[i * 4 + k] = L2S(a > 1e-4 ? lin[i * 4 + k] / a : plain[i * 3 + k]);
    }
    // Alpha: scale per cell so coverage at the 0.5 test matches mip 0.
    const cells = n >= grid ? grid : 1, c = n / cells;
    let before = 0, after = 0, want = 0;
    for (let cy = 0; cy < cells; cy++) for (let cx = 0; cx < cells; cx++) {
      const idx = [];
      for (let y = cy * c; y < (cy + 1) * c; y++) for (let x = cx * c; x < (cx + 1) * c; x++) idx.push(y * n + x);
      const al = idx.map((i) => lin[i * 4 + 3]), m = idx.length;
      const k = Math.round(target[cells][cy * cells + cx] * m);
      const count = (s) => al.reduce((t, v) => t + (Math.min(255, Math.round(v * s * 255)) >= 128 ? 1 : 0), 0);
      // count(s) is monotone in s: bisect for the scale whose count is closest to k.
      let lo = 0, hi = 64, best = 1, bestErr = Math.abs(count(1) - k);
      for (let it = 0; it < 40 && bestErr; it++) {
        const mid = (lo + hi) / 2, cm = count(mid), e = Math.abs(cm - k);
        if (e < bestErr || (e === bestErr && Math.abs(mid - 1) < Math.abs(best - 1))) { best = mid; bestErr = e; }
        if (cm < k) lo = mid; else hi = mid;
      }
      before += count(1); after += count(best); want += k;
      for (const i of idx) data[i * 4 + 3] = Math.min(255, Math.round(lin[i * 4 + 3] * best * 255));
    }
    stats.push({ size: n, want: want / (n * n), unscaled: before / (n * n), scaled: after / (n * n) });
    out.push({ width: n, height: n, data });
  }
  return { levels: out, stats };
}

/** Horizontal atlas of K images, each tile tw x th. */
async function strip(imgs, tw, th) {
  const out = new Uint8Array(tw * imgs.length * th * 4);
  for (let k = 0; k < imgs.length; k++) {
    const t = await raw(imgs[k], tw, th);
    for (let y = 0; y < th; y++) out.set(t.data.subarray(y * tw * 4, (y + 1) * tw * 4), (y * tw * imgs.length + k * tw) * 4);
  }
  return { width: tw * imgs.length, height: th, data: out };
}

// ---------- leaf atlas: black fringe ----------
/**
 * The scan's leaf texture is black outside its alpha, and the Cycles atlas cells
 * keep that as a dark rim (6-8 px at 2048) round every leaf, which reads as a
 * grey net on the crown at distance. Within 12 px of the cut-out edge, dark
 * texels take the colour of the nearest clean leaf texel; alpha is untouched.
 */
function defringe(px) {
  const { width: w, height: h, data } = px, n = w * h;
  const D = new Float32Array(n), INF = 1e9;
  for (let i = 0; i < n; i++) D[i] = data[i * 4 + 3] > 127 ? INF : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!D[i]) continue; let d = D[i]; if (x) d = Math.min(d, D[i - 1] + 1); if (y) d = Math.min(d, D[i - w] + 1); D[i] = d; }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (!D[i]) continue; let d = D[i]; if (x < w - 1) d = Math.min(d, D[i + 1] + 1); if (y < h - 1) d = Math.min(d, D[i + w] + 1); D[i] = d; }
  const lum = (i) => 0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2];
  const bad = new Uint8Array(n);
  let nb = 0;
  for (let i = 0; i < n; i++) if (D[i] > 0 && D[i] <= 12 && lum(i) < 48) { bad[i] = 1; nb++; }
  // Grow clean colour into the bad texels, a ring per pass.
  for (let pass = 0; pass < 16 && nb; pass++) {
    const fill = [];
    for (let i = 0; i < n; i++) {
      if (!bad[i]) continue;
      const x = i % w; let r = 0, g = 0, b = 0, c = 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= n || bad[j] || D[j] === 0) continue;
        r += data[j * 4]; g += data[j * 4 + 1]; b += data[j * 4 + 2]; c++;
      }
      if (c) fill.push(i, r / c, g / c, b / c);
    }
    for (let k = 0; k < fill.length; k += 4) { const i = fill[k]; data[i * 4] = fill[k + 1]; data[i * 4 + 1] = fill[k + 2]; data[i * 4 + 2] = fill[k + 3]; bad[i] = 0; nb--; }
    if (!fill.length) break;
  }
  // Re-bleed into the transparent texels so mips don't pull the old black back in.
  for (let pass = 0; pass < 8; pass++) {
    const fill = [];
    for (let i = 0; i < n; i++) {
      if (D[i] !== 0) continue;
      const x = i % w; let r = 0, g = 0, b = 0, c = 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= n || D[j] === 0) continue;
        r += data[j * 4]; g += data[j * 4 + 1]; b += data[j * 4 + 2]; c++;
      }
      if (c) fill.push(i, r / c, g / c, b / c);
    }
    for (let k = 0; k < fill.length; k += 4) { const i = fill[k]; data[i * 4] = fill[k + 1]; data[i * 4 + 1] = fill[k + 2]; data[i * 4 + 2] = fill[k + 3]; D[i] = -1; }
  }
  return px;
}

// ---------- impostor depth from the silhouette ----------
/** Per cell, chamfer distance to the nearest empty texel -> a dome (1 at the thickest point). */
function depthFromAlpha(alpha, size, grid) {
  const cell = size / grid, D = new Float32Array(size * size), out = new Uint8Array(size * size);
  const INF = 1e9, a = 1, b = Math.SQRT2;
  for (let cy = 0; cy < grid; cy++) for (let cx = 0; cx < grid; cx++) {
    const x0 = cx * cell, y0 = cy * cell, at = (x, y) => (y0 + y) * size + x0 + x;
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) D[at(x, y)] = alpha[at(x, y)] > 127 ? INF : 0;
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      let d = D[at(x, y)]; if (!d) continue;
      if (x > 0) d = Math.min(d, D[at(x - 1, y)] + a);
      if (y > 0) d = Math.min(d, D[at(x, y - 1)] + a, x > 0 ? D[at(x - 1, y - 1)] + b : INF, x < cell - 1 ? D[at(x + 1, y - 1)] + b : INF);
      D[at(x, y)] = d;
    }
    for (let y = cell - 1; y >= 0; y--) for (let x = cell - 1; x >= 0; x--) {
      let d = D[at(x, y)]; if (!d) continue;
      if (x < cell - 1) d = Math.min(d, D[at(x + 1, y)] + a);
      if (y < cell - 1) d = Math.min(d, D[at(x, y + 1)] + a, x < cell - 1 ? D[at(x + 1, y + 1)] + b : INF, x > 0 ? D[at(x - 1, y + 1)] + b : INF);
      D[at(x, y)] = d;
    }
    // Crowns are lumpy, not a disc: the dome saturates at ~1/6 of the cell.
    const R = cell / 6;
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const t = Math.min(1, D[at(x, y)] / R);
      out[at(x, y)] = Math.round(Math.sqrt(t * (2 - t)) * 255);
    }
  }
  return out;
}

async function impostor(name, meta, v) {
  const base = `${SRC}/${name}/${name}_impostor_`;
  const A = await raw(readFileSync(base + 'albedo.png'), v.imp, v.imp);
  const N = await raw(readFileSync(base + 'normal.png'), v.impN, v.impN);
  // Alpha of the albedo at the normal map's size, for the depth layer.
  const Asmall = await raw(readFileSync(base + 'albedo.png'), v.impN, v.impN);
  const alpha = new Uint8Array(v.impN * v.impN);
  for (let i = 0; i < alpha.length; i++) alpha[i] = Asmall.data[i * 4 + 3];
  const depth = depthFromAlpha(alpha, v.impN, meta.impostor.grid);
  for (let i = 0; i < alpha.length; i++) N.data[i * 4 + 3] = depth[i];
  const fa = `${OUT}/${name}_imp_albedo${v.suffix}.ktx2`, fn = `${OUT}/${name}_imp_normal${v.suffix}.ktx2`;
  const mips = coverageMips(A, meta.impostor.grid);
  if (process.env.COVERAGE_LOG) console.log(name, v.suffix || 'desktop', 'coverage per mip', JSON.stringify(mips.stats.map((s) => [s.size, +s.want.toFixed(4), +s.unscaled.toFixed(4), +s.scaled.toFixed(4)])));
  writeFileSync(fa, await ktx2ColorMips(mips.levels, true));
  writeFileSync(fn, await ktx2(N, 'data', true));
  return statSync(fa).size + statSync(fn).size;
}

// ---------- the model ----------
const tris = (p) => (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;

/** Merge every primitive of a node into one (positions/normals/uv), remapping uv into atlas tile `tileOf(prim)` of K. */
function mergePrims(doc, prims, tileOf, K, material) {
  let nv = 0, ni = 0;
  for (const p of prims) { nv += p.getAttribute('POSITION').getCount(); ni += p.getIndices().getCount(); }
  const P = new Float32Array(nv * 3), Nn = new Float32Array(nv * 3), U = new Float32Array(nv * 2), I = new Uint32Array(ni);
  let vo = 0, io2 = 0; const e = 2 / 1024;
  const tmp = [];
  for (const p of prims) {
    const pos = p.getAttribute('POSITION'), nor = p.getAttribute('NORMAL'), uv = p.getAttribute('TEXCOORD_0'), idx = p.getIndices();
    const k = tileOf(p), n = pos.getCount();
    for (let i = 0; i < n; i++) {
      P.set(pos.getElement(i, tmp), (vo + i) * 3);
      Nn.set(nor.getElement(i, tmp), (vo + i) * 3);
      const [u, w] = uv.getElement(i, tmp);
      const cu = Math.min(1, Math.max(0, u));
      U[(vo + i) * 2] = K > 1 ? (k + e + cu * (1 - 2 * e)) / K : u;
      U[(vo + i) * 2 + 1] = w;
    }
    for (let i = 0; i < idx.getCount(); i++) I[io2 + i] = idx.getScalar(i) + vo;
    vo += n; io2 += idx.getCount();
  }
  const buf = doc.getRoot().listBuffers()[0];
  const acc = (arr, type) => doc.createAccessor().setArray(arr).setType(type).setBuffer(buf);
  return doc.createPrimitive().setAttribute('POSITION', acc(P, 'VEC3')).setAttribute('NORMAL', acc(Nn, 'VEC3'))
    .setAttribute('TEXCOORD_0', acc(U, 'VEC2')).setIndices(acc(I, 'SCALAR')).setMaterial(material);
}

async function model(name, v) {
  const doc = await io.read(`${SRC}/${name}/${name}.glb`);
  const root = doc.getRoot();
  const stats = {};
  const imgOf = (t) => t?.getImage();
  // Wood: group the scan's materials by their base-colour image; one atlas tile per distinct set.
  const woodPrims = root.listNodes().filter((n) => /_lod\d_wood$/.test(n.getName())).flatMap((n) => n.getMesh().listPrimitives());
  const sets = [];
  for (const p of woodPrims) {
    const m = p.getMaterial(), img = imgOf(m.getBaseColorTexture());
    if (!sets.some((s) => s.img === img)) sets.push({ img, nimg: imgOf(m.getNormalTexture()), mat: m });
  }
  const K = sets.length;
  const tileOf = (p) => sets.findIndex((s) => s.img === imgOf(p.getMaterial().getBaseColorTexture()));
  const cardMat = root.listMaterials().find((m) => m.getName().endsWith('_cards'));
  const atlasA = imgOf(cardMat.getBaseColorTexture()), atlasN = imgOf(cardMat.getNormalTexture());

  // One wood material: atlas of the bark sets, no ARM (roughness is constant at this size).
  const tex = (imgPx, kind, tname) => ktx2(imgPx, kind).then((b) => doc.createTexture(tname).setImage(b).setMimeType('image/ktx2'));
  const tw = Math.max(256, Math.min(v.bark, (v.bark * 2) / K)), th = v.bark;
  const twN = Math.max(128, Math.min(v.barkN, (v.barkN * 2) / K)), thN = v.barkN;
  const barkC = await tex(await strip(sets.map((s) => Buffer.from(s.img)), tw, th), 'color', `${name}_bark_albedo`);
  const barkN = await tex(await strip(sets.map((s) => Buffer.from(s.nimg ?? s.img)), twN, thN), 'normal', `${name}_bark_normal`);
  const wood = doc.createMaterial(`${name}_wood`).setBaseColorTexture(barkC).setNormalTexture(barkN)
    .setRoughnessFactor(0.9).setMetallicFactor(0).setDoubleSided(false);
  const atlasPx = defringe(await raw(Buffer.from(atlasA), 2048, 2048));
  const atlasRGBA = v.atlas === 2048 ? atlasPx : await raw(await sharp(Buffer.from(atlasPx.data), { raw: { width: 2048, height: 2048, channels: 4 } }).png().toBuffer(), v.atlas, v.atlas);
  const cardC = await tex(atlasRGBA, 'color', `${name}_atlas_albedo`);
  const cardN = await tex(await raw(Buffer.from(atlasN), v.atlasN, v.atlasN), 'normal', `${name}_atlas_normal`);
  const cards = doc.createMaterial(`${name}_cards`).setBaseColorTexture(cardC).setNormalTexture(cardN)
    .setRoughnessFactor(0.75).setMetallicFactor(0).setDoubleSided(true).setAlphaMode('MASK').setAlphaCutoff(0.5);

  for (const node of root.listNodes()) {
    const nm = node.getName(), mm = nm.match(/_lod(\d)_(wood|cards)$/);
    if (!mm) continue;
    const mesh = node.getMesh(), prims = mesh.listPrimitives();
    const merged = mergePrims(doc, prims, mm[2] === 'wood' ? tileOf : () => 0, mm[2] === 'wood' ? K : 1, mm[2] === 'wood' ? wood : cards);
    for (const p of prims) { mesh.removePrimitive(p); p.dispose(); }
    mesh.addPrimitive(merged);
    stats[`lod${mm[1]}_${mm[2]}`] = tris(merged);
  }
  for (const t of root.listTextures()) if (t.getMimeType() !== 'image/ktx2') t.dispose();
  for (const m of root.listMaterials()) if (m !== wood && m !== cards) m.dispose();
  for (const ext of root.listExtensionsUsed()) if (['EXT_texture_webp', 'KHR_materials_ior', 'KHR_materials_specular'].includes(ext.extensionName)) ext.dispose();
  doc.createExtension(KHRTextureBasisu).setRequired(true);
  await doc.transform(prune(), dedup(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  const f = `${OUT}/${name}${v.suffix}.glb`;
  await io.write(f, doc);
  return { bytes: statSync(f).size, stats };
}

const manifestPath = `${OUT}/trees.json`;
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {};
for (const name of names) {
  const t0 = Date.now();
  const meta = JSON.parse(readFileSync(`${SRC}/${name}/${name}.json`, 'utf8'));
  const [bx, by, bz] = meta.impostor.center; // Blender z-up -> three y-up: (x, z, -y)
  const prev = manifest[name];
  if (IMPOSTOR_ONLY && !prev) throw new Error(`IMPOSTOR_ONLY: ${name} has no trees.json entry to keep its glb numbers from`);
  const entry = {
    height: IMPOSTOR_ONLY ? prev.height : meta.height_m,
    impostor: { grid: meta.impostor.grid, radius: meta.impostor.radius_m, center: [bx, bz, -by] },
    bytes: {}, tris: IMPOSTOR_ONLY ? prev.tris : {},
  };
  for (const [vk, v] of Object.entries(VARIANTS)) {
    if (IMPOSTOR_ONLY) {
      const glb = prev.bytes[vk].glb, ib = await impostor(name, meta, v);
      entry.bytes[vk] = { glb, impostor: ib, total: glb + ib };
      continue;
    }
    const m = await model(name, v);
    const ib = await impostor(name, meta, v);
    entry.bytes[vk] = { glb: m.bytes, impostor: ib, total: m.bytes + ib };
    entry.tris = { lod0: m.stats.lod0_wood + m.stats.lod0_cards, lod1: m.stats.lod1_wood + m.stats.lod1_cards, ...m.stats, impostor: 2 };
  }
  manifest[name] = entry;
  console.log(`${name}: desktop ${(entry.bytes.desktop.total / 1e6).toFixed(2)} MB (glb ${(entry.bytes.desktop.glb / 1e6).toFixed(2)}), mobile ${(entry.bytes.mobile.total / 1e6).toFixed(2)} MB, tris ${JSON.stringify(entry.tris)} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));
