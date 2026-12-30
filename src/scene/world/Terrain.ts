/**
 * No. 1 as a heightfield. Plan layout from src/data/hole.ts (yards),
 * relief exaggerated ~1.8x per the brief: tee 4 m above the fairway start,
 * a broad swale at d = 130, a gentle climb to the green, crossfall right to left.
 * Three.js: position = (x * YD, y, -d * YD).
 */
import { BufferAttribute, DataTexture, FloatType, Mesh, MeshStandardMaterial, NearestFilter, PlaneGeometry, RedFormat } from 'three';
import { airPatch } from './Atmosphere';
import { lin, turfGLSL, turfTexGLSL } from './TurfShader';
import { loadTurfTextures, turfUniforms } from './turf/textures';
import { WIND_GLSL } from './Wind';
import { YD } from '../../data/hole';
import { fbm } from './noise';

export type Surface = 'tee' | 'fairway' | 'cut' | 'rough' | 'green' | 'fringe' | 'sand' | 'path' | 'forest';

// Fairway centreline in yards [x, d] and half-width in yards at each point.
export const CL: ReadonlyArray<readonly [number, number, number]> = [
  [-22, 72, 15],
  [-31, 95, 18],
  [-44, 140, 21],
  [-55, 185, 23],
  [-57, 212, 24],
  [-48, 240, 22],
  [-30, 264, 19],
  [-12, 276, 14],
];

// Ellipses in yards: centre, half-axes, rotation (deg).
interface Ellipse { x: number; d: number; rx: number; rd: number; rot?: number }
export const GREEN: Ellipse = { x: 15, d: 294, rx: 10.5, rd: 14.5, rot: -15 };
export const TEE: { x0: number; x1: number; d0: number; d1: number } = { x0: -6, x1: 6, d0: -6, d1: 9 };
export const FWD_TEE = { x0: -9, x1: -1, d0: 47, d1: 55 };
export const BUNKERS: Ellipse[] = [
  { x: -70, d: 252, rx: 3.5, rd: 8, rot: 10 }, // tall and narrow
  { x: -55, d: 264, rx: 8, rd: 4.5, rot: -10 }, // flat and wide
  { x: 13, d: 269, rx: 6, rd: 4, rot: 20 }, // front-right greenside
  { x: -3, d: 290, rx: 4.5, rd: 7, rot: -10 }, // front-left greenside, the pitch carries this
  { x: 20, d: 318, rx: 5, rd: 3, rot: 0 }, // back
  { x: 33, d: 312, rx: 4, rd: 3, rot: 25 }, // back
];
export const PATH: ReadonlyArray<readonly [number, number]> = [[22, 190], [8, 212], [-4, 232], [-20, 255], [-14, 270]];

function ellipseR(e: Ellipse, x: number, d: number) {
  const r = ((e.rot ?? 0) * Math.PI) / 180;
  const dx = x - e.x, dd = d - e.d;
  const u = dx * Math.cos(r) - dd * Math.sin(r);
  const v = dx * Math.sin(r) + dd * Math.cos(r);
  return Math.sqrt((u / e.rx) ** 2 + (v / e.rd) ** 2); // <1 inside
}

/** Distance (yd) to a polyline, the interpolated half-width, and arc length. */
function toLine(x: number, d: number) {
  let best = Infinity, hw = 15, arc = 0, acc = 0;
  for (let i = 0; i < CL.length - 1; i++) {
    const [ax, ad, aw] = CL[i]!, [bx, bd, bw] = CL[i + 1]!;
    const ex = bx - ax, ed = bd - ad, len2 = ex * ex + ed * ed, len = Math.sqrt(len2);
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (d - ad) * ed) / len2));
    const px = ax + ex * t, pd = ad + ed * t;
    const dist = Math.hypot(x - px, d - pd);
    if (dist < best) { best = dist; hw = aw + (bw - aw) * t; arc = acc + len * t; }
    acc += len;
  }
  return { dist: best, hw, arc };
}
function toPath(x: number, d: number) {
  let best = Infinity;
  for (let i = 0; i < PATH.length - 1; i++) {
    const [ax, ad] = PATH[i]!, [bx, bd] = PATH[i + 1]!;
    const ex = bx - ax, ed = bd - ad, len2 = ex * ex + ed * ed;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (d - ad) * ed) / len2));
    best = Math.min(best, Math.hypot(x - (ax + ex * t), d - (ad + ed * t)));
  }
  return best;
}

const smooth = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Longitudinal profile (metres) keyed on d (yards).
const PROFILE: ReadonlyArray<readonly [number, number]> = [
  [-60, 4.6], [12, 4.0], [40, 2.2], [83, 0], [130, -1.6], [190, -0.4], [250, 1.0], [294, 2.2], [340, 3.0], [420, 6],
];
function profile(d: number) {
  if (d <= PROFILE[0]![0]) return PROFILE[0]![1];
  for (let i = 0; i < PROFILE.length - 1; i++) {
    const [d0, h0] = PROFILE[i]!, [d1, h1] = PROFILE[i + 1]!;
    if (d <= d1) return h0 + (h1 - h0) * smooth(d0, d1, d);
  }
  return PROFILE[PROFILE.length - 1]![1];
}

/** Surface type at a plan point (yards). */
export function surfaceAt(x: number, d: number): Surface {
  if (x >= TEE.x0 && x <= TEE.x1 && d >= TEE.d0 && d <= TEE.d1) return 'tee';
  if (x >= FWD_TEE.x0 && x <= FWD_TEE.x1 && d >= FWD_TEE.d0 && d <= FWD_TEE.d1) return 'tee';
  for (const b of BUNKERS) if (ellipseR(b, x, d) < 1) return 'sand';
  const g = ellipseR(GREEN, x, d);
  if (g < 1) return 'green';
  if (g < 1.18) return 'fringe';
  if (toPath(x, d) < 1.3) return 'path';
  const { dist, hw } = toLine(x, d);
  if (d > 60 && d < 285 && dist < hw) return 'fairway';
  if ((d > 55 && d < 290 && dist < hw + 3.5) || g < 1.5) return 'cut';
  if (dist < hw + 34 || g < 2.6 || (d > -22 && d < 70 && Math.abs(x + 10) < 40)) return 'rough';
  return 'forest';
}

/** How far a plan point is from the playing corridor (yd); trees live out here. */
export function corridorDistance(x: number, d: number) {
  const { dist, hw } = toLine(x, d);
  const g = ellipseR(GREEN, x, d);
  const teeD = Math.hypot(x / 1.6, d - 25) - 35;
  return Math.min(dist - hw, (g - 1) * 14, teeD);
}

/** Terrain height in metres at a Three.js position (x, z in metres). */
export function heightAt(xm: number, zm: number): number {
  const x = xm / YD, d = -zm / YD;
  let h = profile(d) + xm * 0.03; // crossfall, right to left
  const { dist, hw } = toLine(x, d);
  const onCourse = 1 - smooth(hw, hw + 25, dist);
  h += fbm(xm * 0.012, zm * 0.012) * 1.2 * (1 - 0.55 * onCourse);
  // Wooded ground climbs away from the corridor toward the ridgelines.
  h += smooth(40, 150, corridorDistance(x, d)) * 9;

  // Tee: flatten with crisp edges, a raised pad.
  const teeIn = (r: typeof TEE, pad: number) => {
    const ex = Math.max(r.x0 - x, x - r.x1, 0), ed = Math.max(r.d0 - d, d - r.d1, 0);
    return 1 - smooth(0, pad, Math.hypot(ex, ed));
  };
  const tMain = teeIn(TEE, 6);
  if (tMain > 0) h = h * (1 - tMain) + (4.35 + xm * 0.03 * 0.0) * tMain;
  const tFwd = teeIn(FWD_TEE, 4);
  if (tFwd > 0) h = h * (1 - tFwd) + (profile(51) + 0.4) * tFwd;

  // Green: natural grade, back-to-front tilt ~2%, low humps on the shoulders.
  const g = ellipseR(GREEN, x, d);
  const gIn = 1 - smooth(1.0, 1.9, g);
  if (gIn > 0) {
    const tilt = (d - GREEN.d) * YD * 0.02;
    const shoulders = smooth(0.7, 1.25, g) * (1 - smooth(1.25, 1.9, g)) * 0.45;
    const gh = profile(GREEN.d) + 15 * YD * 0.03 + tilt + shoulders;
    h = h * (1 - gIn) + gh * gIn;
  }

  // Bunkers tucked under raised turf brows: flat floor, soft lip on the far side.
  for (const b of BUNKERS) {
    const r = ellipseR(b, x, d);
    if (r < 2.2) {
      h -= (1 - smooth(0.75, 1.05, r)) * 0.55;
      const far = d > b.d ? 1 : 0.35; // brow rolls up behind, seen from the fairway
      h += smooth(0.9, 1.25, r) * (1 - smooth(1.25, 2.2, r)) * 0.7 * far;
    }
  }
  return h;
}

/** Terrain heights as a float texture for the GPU (grass roots). Same grid as the mesh. */
export interface HeightField { tex: DataTexture; origin: [number, number]; step: number; n: number }

export const HEIGHT_GLSL = /* glsl */ `
uniform sampler2D uHeight;
uniform vec3 uHeightInfo; // origin x, origin z, step
float groundAt(vec2 xz) {
  ivec2 n = textureSize(uHeight, 0);
  vec2 g = (xz - uHeightInfo.xy) / uHeightInfo.z;
  vec2 i = clamp(floor(g), vec2(0.0), vec2(n) - 2.0);
  vec2 f = clamp(g - i, 0.0, 1.0);
  ivec2 c = ivec2(i);
  float a = texelFetch(uHeight, c, 0).r, b = texelFetch(uHeight, c + ivec2(1, 0), 0).r;
  float d = texelFetch(uHeight, c + ivec2(0, 1), 0).r, e = texelFetch(uHeight, c + ivec2(1, 1), 0).r;
  return mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
}
`;

export function buildTerrain(seg = 384) {
  const SIZE = 420, SEG = seg;
  const geo = new PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  geo.translate(-25, 0, -150);
  const pos = geo.attributes['position'] as BufferAttribute;
  const n = SEG + 1;
  const heights = new Float32Array(n * n);
  for (let i = 0; i < pos.count; i++) {
    const h = heightAt(pos.getX(i), pos.getZ(i));
    pos.setY(i, h);
    heights[i] = h;
  }
  geo.computeVertexNormals();
  const tex = new DataTexture(heights, n, n, RedFormat, FloatType);
  tex.minFilter = tex.magFilter = NearestFilter;
  tex.needsUpdate = true;
  const field: HeightField = { tex, origin: [-25 - SIZE / 2, -150 - SIZE / 2], step: SIZE / SEG, n };

  const mat = new MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  loadTurfTextures();
  airPatch(mat, 'turf', (s) => {
    Object.assign(s.uniforms, turfUniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTurfW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvTurfW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uDew;\nvarying vec3 vTurfW;\n${WIND_GLSL}\n${turfGLSL()}\n${turfTexGLSL()}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        Turf tf = turf(vTurfW);
        float dCam = distance(cameraPosition, vTurfW);
        vec2 txz = vTurfW.xz;
        vec3 alb; vec2 tNrm; vec3 tOrm;
        turfSample(txz, tf.wA, tf.wB, dFdx(txz), dFdy(txz), true, alb, tNrm, tOrm);
        alb *= turfMacro(txz, tf.mown);
        alb = mix(alb, ${lin('#6b5b40')}, tf.lip * 0.6); // turf brow over the sand: thin, earthy
        // Mow stripes: blades leaning toward the eye look darker, away lighter (~8% contrast).
        vec2 vh = normalize(cameraPosition.xz - txz + 1e-4);
        alb *= 1.0 + 0.08 * tf.stripe * dot(vh, tf.lean);
        float gu = gustAt(txz);
        alb *= 1.0 + mix(0.12, 0.05, tf.mown) * gu * (1.0 - tf.sand) * (1.0 - 0.7 * tf.green); // bent blades show their pale undersides
        diffuseColor.rgb = alb;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.82, clamp(0.75 + 0.15 * tOrm.g, 0.75, 0.9), uTurfLive);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // Photo detail normal in world space, fading out by 25 m (it would only alias beyond).
          float k = (1.0 - smoothstep(8.0, 25.0, dCam)) * uTurfLive * mix(0.9, 1.3, tf.sand);
          vec3 ng = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          vec2 t = tNrm * k;
          vec3 nw = normalize(ng * sqrt(max(1.0 - dot(t, t), 0.05)) + vec3(t.x, 0.0, t.y));
          normal = normalize((viewMatrix * vec4(nw, 0.0)).xyz);
        }`)
      .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse *= mix(1.0, tOrm.r, 0.7 * uTurfLive);
        reflectedLight.indirectSpecular *= mix(0.5, 1.0, tf.sand) * mix(1.0, tOrm.r, uTurfLive);
        #include <aomap_fragment>`)
      .replace('#include <opaque_fragment>', `{
          vec2 cell = floor(vTurfW.xz * 30.0);
          float h = wHash(cell), hb = wHash(cell + 19.3);
          vec3 Vw = normalize(cameraPosition - vTurfW);
          vec3 Hw = normalize(Vw + uSunDir);
          vec3 Nc = normalize(vec3(h - 0.5, 1.4, hb - 0.5));
          float sp = pow(max(dot(Nc, Hw), 0.0), 700.0) * step(0.9, fract(h * 13.7));
          float fadeD = 1.0 - smoothstep(3.0, 24.0, dCam);
          outgoingLight += uSunCol * sp * 40.0 * uDew * fadeD * (1.0 - tf.sand) * (1.0 - tf.forest) * (1.0 - tf.green * 0.5);
        }
        #include <opaque_fragment>`);
  });
  const mesh = new Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return { mesh, field };
}
