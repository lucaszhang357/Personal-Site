/**
 * No. 1 from the 2024 USGS 3DEP lidar scan (tools/yardley_scan.py, then
 * tools/course_build.py), at true scale. public/course/:
 *   terrain.bin  uint16 bare-ground heights on a 1 m grid in the game frame
 *                (tee = origin, y relative to the tee), y = v * scale + offset
 *   course.json  grid description, traced outlines (dense spline polylines,
 *                game metres), trees (position, height, crown radius), buildings
 * Both load once at module evaluation (top-level await), so heightAt() and
 * surfaceAt() stay synchronous for the physics, the camera and placement.
 * Three.js: position = (x * YD, y, -d * YD) for plan yards (x, d).
 */
import { BufferAttribute, DataTexture, FloatType, Mesh, MeshStandardMaterial, NearestFilter, PlaneGeometry, RedFormat } from 'three';
import { airPatch } from './Atmosphere';
import { lin, turfGLSL, turfTexGLSL, canopyUniforms } from './TurfShader';
import { loadTurfTextures, turfUniforms } from './turf/textures';
import { WIND_GLSL } from './Wind';
import { YD } from '../../data/hole';

export type Surface = 'tee' | 'fairway' | 'cut' | 'rough' | 'green' | 'fringe' | 'sand' | 'path' | 'forest';

type P2 = [number, number];
export interface CourseData {
  tee: { utm: P2; latlon: P2; height: number };
  green: { utm: P2; latlon: P2; game: P2 };
  bearing: number;
  bearingTeeGreen: number;
  grid: { x0: number; z0: number; step: number; n: number; scale: number; offset: number; file: string };
  outlines: { tees: P2[][]; fairway: P2[]; green: P2[]; bunkers: P2[][]; paths: P2[][]; centre: [number, number, number][] };
  /** x, z, height, crown radius, conifer (0/1), ground: metres, game frame, ordered nearest the line of play first. */
  trees: [number, number, number, number, number, number][];
  /** Lidar footprints: minimum-area rectangle (rot = angle of its w side from +x), eave/ridge heights above ground;
   *  irregular ones also carry blocks [x, z, w, d, roof height] at the same rotation. */
  buildings: { x: number; z: number; w: number; d: number; rot: number; ground: number; eave: number; ridge: number; area: number; fill: number; blocks?: [number, number, number, number, number][] }[];
}

async function loadFile(name: string): Promise<ArrayBuffer> {
  if (typeof window === 'undefined') {
    // Node (tests, probes): read the same files from public/.
    const fs = process.getBuiltinModule('node:fs');
    const b = fs.readFileSync(new URL(`../../../public/course/${name}`, import.meta.url));
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  }
  const r = await fetch(`/course/${name}`);
  if (!r.ok) throw new Error(`course: ${name} ${r.status}`);
  return r.arrayBuffer();
}

export const course: CourseData = JSON.parse(new TextDecoder().decode(await loadFile('course.json')));
const G = course.grid;
const Q = new Uint16Array(await loadFile(G.file));
const H = Float32Array.from(Q, (v) => v * G.scale + G.offset);

/** Terrain height in metres at a Three.js position (x, z in metres): bilinear on the 1 m scan grid. */
export function heightAt(xm: number, zm: number): number {
  const n = G.n;
  const gx = Math.min(Math.max((xm - G.x0) / G.step, 0), n - 1.0001);
  const gz = Math.min(Math.max((zm - G.z0) / G.step, 0), n - 1.0001);
  const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
  const k = j * n + i;
  const a = H[k]!, b = H[k + 1]!, c = H[k + n]!, d = H[k + n + 1]!;
  return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
}

// ---------- outlines (metres) ----------
const O = course.outlines;
/** Distance to a polyline and, for a closed one, the sign (negative inside). */
export function sdPoly(P: readonly P2[], x: number, z: number, closed = true): number {
  let best = Infinity, inside = false;
  const n = P.length, m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = P[i]!, b = P[(i + 1) % n]!;
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / (ex * ex + ez * ez || 1e-9)));
    best = Math.min(best, Math.hypot(x - a[0] - ex * t, z - a[1] - ez * t));
    if (closed && (a[1] > z) !== (b[1] > z) && x < a[0] + ((z - a[1]) * ex) / ez) inside = !inside;
  }
  return inside ? -best : best;
}
const minSd = (S: readonly P2[][], x: number, z: number, closed = true) => S.reduce((m, P) => Math.min(m, sdPoly(P, x, z, closed)), Infinity);

/** Band widths (m), shared with the shader. */
export const BANDS = { fringe: 1.5, cut: 3.2, greenCut: 4.5, path: 1.2, rough: 30 } as const;

// ---------- derived plan shapes in yards (the HUD mini-map and older callers) ----------
interface Ellipse { x: number; d: number; rx: number; rd: number; rot?: number }
const toYd = (P: readonly P2[]) => P.map(([x, z]) => [x / YD, -z / YD] as const);
/** Ellipse with the same area and second moments as a polygon (plan yards). */
function ellipseOf(P: readonly P2[]): Ellipse {
  const Q = toYd(P);
  let A = 0, cx = 0, cy = 0;
  for (let i = 0; i < Q.length; i++) {
    const [x0, y0] = Q[i]!, [x1, y1] = Q[(i + 1) % Q.length]!;
    const c = x0 * y1 - x1 * y0;
    A += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
  }
  A /= 2; cx /= 6 * A; cy /= 6 * A;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of Q) { sxx += (x - cx) ** 2; syy += (y - cy) ** 2; sxy += (x - cx) * (y - cy); }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let su = 0, sv = 0;
  for (const [x, y] of Q) {
    const u = (x - cx) * Math.cos(th) + (y - cy) * Math.sin(th), v = -(x - cx) * Math.sin(th) + (y - cy) * Math.cos(th);
    su += u * u; sv += v * v;
  }
  const k = Math.sqrt(Math.abs(A) / (Math.PI * Math.sqrt(su * sv) || 1));
  return { x: cx, d: cy, rx: Math.sqrt(su) * k, rd: Math.sqrt(sv) * k, rot: (-th * 180) / Math.PI };
}
function rectOf(P: readonly P2[]) {
  const Q = toYd(P);
  return { x0: Math.min(...Q.map((q) => q[0])), x1: Math.max(...Q.map((q) => q[0])), d0: Math.min(...Q.map((q) => q[1])), d1: Math.max(...Q.map((q) => q[1])) };
}
/** Fairway centreline in yards [x, d, half-width]. */
export const CL: ReadonlyArray<readonly [number, number, number]> = O.centre.map(([x, z, w]) => [x / YD, -z / YD, w / YD] as const);
export const GREEN: Ellipse = ellipseOf(O.green);
export const TEE = rectOf(O.tees[0]!);
export const FWD_TEE = rectOf(O.tees[O.tees.length - 1]!);
export const BUNKERS: Ellipse[] = O.bunkers.map(ellipseOf);
export const PATH: ReadonlyArray<readonly [number, number]> = toYd(O.paths[0] ?? []);

/** Distance (m) to the centreline polyline and the interpolated half-width. */
function toLine(xm: number, zm: number) {
  let best = Infinity, hw = 15;
  const C = O.centre;
  for (let i = 0; i < C.length - 1; i++) {
    const [ax, az, aw] = C[i]!, [bx, bz, bw] = C[i + 1]!;
    const ex = bx - ax, ez = bz - az;
    const t = Math.max(0, Math.min(1, ((xm - ax) * ex + (zm - az) * ez) / (ex * ex + ez * ez)));
    const dd = Math.hypot(xm - ax - ex * t, zm - az - ez * t);
    if (dd < best) { best = dd; hw = aw + (bw - aw) * t; }
  }
  return { dist: best, hw };
}

/** Surface type at a plan point (yards). */
export function surfaceAt(x: number, d: number): Surface {
  const xm = x * YD, zm = -d * YD;
  if (minSd(O.tees, xm, zm) < 0) return 'tee';
  if (minSd(O.bunkers, xm, zm) < 0) return 'sand';
  const g = sdPoly(O.green, xm, zm);
  if (g < 0) return 'green';
  if (g < BANDS.fringe) return 'fringe';
  if (minSd(O.paths, xm, zm, false) < BANDS.path) return 'path';
  const f = sdPoly(O.fairway, xm, zm);
  if (f < 0) return 'fairway';
  if (f < BANDS.cut || g < BANDS.greenCut) return 'cut';
  return corridorDistance(x, d) < BANDS.rough / YD ? 'rough' : 'forest';
}

/** How far a plan point is from the playing corridor (yd). */
export function corridorDistance(x: number, d: number) {
  const xm = x * YD, zm = -d * YD;
  const { dist, hw } = toLine(xm, zm);
  const g = sdPoly(O.green, xm, zm);
  const t = Math.hypot(xm, zm) - 25;
  return Math.min(dist - hw, g - 8, t) / YD;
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

/** The scan grid as a mesh. seg was tuned for the old 420 m square; the spacing is kept. */
export function buildTerrain(seg = 384) {
  const SIZE = G.step * (G.n - 1), SEG = Math.round((seg * SIZE) / 420);
  const cx = G.x0 + SIZE / 2, cz = G.z0 + SIZE / 2;
  const geo = new PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  geo.translate(cx, 0, cz);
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
  const field: HeightField = { tex, origin: [G.x0, G.z0], step: SIZE / SEG, n };

  const mat = new MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  loadTurfTextures();
  airPatch(mat, 'turf', (s) => {
    Object.assign(s.uniforms, turfUniforms, canopyUniforms());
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
