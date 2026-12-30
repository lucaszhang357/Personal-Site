/**
 * The photographic turf sets as three texture arrays (one sampler each):
 * colour (sRGB), normal (RG, OpenGL convention) and ORM (AO, roughness, height).
 * Each file is a vertical strip of 7 layers built by build-textures.mjs; WebGL2
 * texImage3D slices a tall ImageBitmap into array layers, so nothing is decoded
 * on the CPU beyond the browser's own image decode.
 *
 * The uniforms start as 1x1 layers filled with each surface's mean colour, so
 * the hole renders straight away and the photo sets drop in when they arrive
 * (the uniform's texture is swapped; no shader recompile).
 */
import {
  DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat, RGFormat,
  SRGBColorSpace, UnsignedByteType,
} from 'three';
import means from './means.json';

export const TURF_LAYERS = means.layers.length;

function placeholder(fill: (l: number) => [number, number, number, number], srgb: boolean) {
  const n = TURF_LAYERS, d = new Uint8Array(4 * n);
  for (let l = 0; l < n; l++) d.set(fill(l), l * 4);
  const t = new DataArrayTexture(d, 1, 1, n);
  t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  t.needsUpdate = true;
  return t;
}
const srgb8 = (c: number) => Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));

export const turfUniforms = {
  uTurfCol: { value: placeholder((l) => { const m = means.means[l]!; return [srgb8(m[0]!), srgb8(m[1]!), srgb8(m[2]!), 255]; }, true) },
  uTurfNrm: { value: placeholder(() => [128, 128, 255, 255], false) },
  uTurfOrm: { value: placeholder(() => [230, 215, 128, 255], false) },
  /** 0 while the placeholders are bound, 1 once the photo sets are live. */
  uTurfLive: { value: 0 },
};

/** Desktop gets the 1K set (7.7 MB), small or touch screens the 512 set (1.7 MB). */
function pickSize() {
  const small = typeof matchMedia === 'function' && matchMedia('(max-width: 720px), (pointer: coarse)').matches;
  return small ? 512 : 1024;
}

async function loadArray(url: string, S: number, srgb: boolean, rg: boolean, aniso: number) {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none', imageOrientation: 'none' });
  const t = new DataArrayTexture(null, S, S, TURF_LAYERS);
  // texSubImage3D accepts a TexImageSource: the bitmap (S x 7S) is cut into 7 slices of height S.
  (t.image as unknown as { data: unknown }).data = bmp;
  t.format = rg ? RGFormat : RGBAFormat;
  t.type = UnsignedByteType;
  t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

let pending: Promise<void> | null = null;
/** Start (once) loading the photo sets; resolves when they are bound. Never rejects: on failure the mean colours stay. */
export function loadTurfTextures(): Promise<void> {
  if (pending) return pending;
  const S = pickSize();
  const aniso = 8; // three clamps to the device maximum
  const base = `/textures/turf/turf-`;
  pending = Promise.all([
    loadArray(`${base}color-${S}.webp`, S, true, false, aniso),
    loadArray(`${base}normal-${S}.webp`, S, false, true, aniso),
    loadArray(`${base}orm-${S}.webp`, S, false, false, aniso),
  ]).then(([c, n, o]) => {
    for (const [u, t] of [[turfUniforms.uTurfCol, c], [turfUniforms.uTurfNrm, n], [turfUniforms.uTurfOrm, o]] as const) {
      const old = u.value; u.value = t; old.dispose();
    }
    turfUniforms.uTurfLive.value = 1;
  }).catch((e: unknown) => { console.warn('turf textures unavailable, using mean colours', e); });
  return pending;
}
