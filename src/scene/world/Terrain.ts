/**
 * No. 1 as a heightfield. Plan layout from src/data/hole.ts (yards),
 * relief exaggerated ~1.8x per the brief: tee 4 m above the fairway start,
 * a broad swale at d = 130, a gentle climb to the green, crossfall right to left.
 * Three.js: position = (x * YD, y, -d * YD).
 */
import { BufferAttribute, Color, Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';
import { YD } from '../../data/hole';
import { fbm } from './noise';

export type Surface = 'tee' | 'fairway' | 'cut' | 'rough' | 'green' | 'fringe' | 'sand' | 'path' | 'forest';

// Fairway centreline in yards [x, d] and half-width in yards at each point.
const CL: ReadonlyArray<readonly [number, number, number]> = [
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
const TEE: { x0: number; x1: number; d0: number; d1: number } = { x0: -6, x1: 6, d0: -6, d1: 9 };
const FWD_TEE = { x0: -9, x1: -1, d0: 47, d1: 55 };
export const BUNKERS: Ellipse[] = [
  { x: -70, d: 252, rx: 3.5, rd: 8, rot: 10 }, // tall and narrow
  { x: -55, d: 264, rx: 8, rd: 4.5, rot: -10 }, // flat and wide
  { x: 13, d: 269, rx: 6, rd: 4, rot: 20 }, // front-right greenside
  { x: -3, d: 290, rx: 4.5, rd: 7, rot: -10 }, // front-left greenside, the pitch carries this
  { x: 20, d: 318, rx: 5, rd: 3, rot: 0 }, // back
  { x: 33, d: 312, rx: 4, rd: 3, rot: 25 }, // back
];
const PATH: ReadonlyArray<readonly [number, number]> = [[22, 190], [8, 212], [-4, 232], [-20, 255], [-14, 270]];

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

const C = {
  tee: new Color('#5f8f3a'),
  fairway: new Color('#5e8c37'),
  cut: new Color('#527c30'),
  rough: new Color('#476a2b'),
  green: new Color('#6c9e40'),
  fringe: new Color('#5d8f37'),
  sand: new Color('#cdb38c'),
  path: new Color('#8c8d87'),
  forest: new Color('#3a4527'),
} satisfies Record<Surface, Color>;

export function buildTerrain() {
  const SIZE = 420, SEG = 384;
  const geo = new PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  geo.translate(-25, 0, -150);
  const pos = geo.attributes['position'] as BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const col = new Color();
  for (let i = 0; i < pos.count; i++) {
    const xm = pos.getX(i), zm = pos.getZ(i);
    pos.setY(i, heightAt(xm, zm));
    const x = xm / YD, d = -zm / YD;
    const s = surfaceAt(x, d);
    col.copy(C[s]);
    const n = fbm(xm * 0.08 + 7, zm * 0.08 - 3);
    if (s === 'fairway') {
      // Mow stripes ~5 m wide that follow the dogleg (arc-length bands).
      const { arc } = toLine(x, d);
      const stripe = Math.floor((arc * YD) / 5) % 2 === 0 ? 1.06 : 0.94;
      col.multiplyScalar(stripe);
    } else if (s === 'green') {
      const cx = Math.floor((xm) / 2.5), cz = Math.floor((zm) / 2.5);
      col.multiplyScalar((cx + cz) % 2 === 0 ? 1.03 : 0.97);
    } else if (s === 'tee') {
      col.multiplyScalar(Math.floor(zm / 2) % 2 === 0 ? 1.04 : 0.96);
    }
    col.multiplyScalar(1 + n * (s === 'sand' ? 0.04 : 0.1));
    colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const mesh = new Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}
