/**
 * The hole's surfaces as analytic, soft-edged masks in GLSL, generated from
 * the same layout table the physics uses (Terrain.ts). The terrain fragment
 * shader and the grass blades both call turf(), so the blades grow exactly
 * where the mown surfaces are, and edges are smooth at any distance.
 *
 * turf() also returns per-layer weights (wA, wB) into the photographic PBR
 * sets (turf/textures.ts). turfSample() reads those sets with hex-tiling
 * (Mikkelsen 2022: three randomly offset and rotated taps per lookup on a
 * triangle grid, contrast-weighted), retints each photo toward its surface's
 * hand-picked colour, and adds a ~20 m macro variation. The ground and the
 * grass blades (at their roots) call the same function, so they agree.
 */
import { DataTexture, LinearFilter, RedFormat, UnsignedByteType, Vector3 } from 'three';
import { YD } from '../../data/hole';
import { BANDS, CL, course } from './Terrain';
import means from './turf/means.json';

const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);
/** sRGB hex to a linear GLSL vec3. */
export function lin(hex: string) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return `vec3(${v.map((c) => c.toFixed(4)).join(', ')})`;
}

/**
 * The traced outlines (dense spline polylines, metres) as GLSL constants, cut
 * into chunks of 16 segments with bounding boxes. sdChunks() skips a chunk when
 * it can neither be nearer than the distance wanted nor cross the +x ray used
 * for the inside test, so a fragment touches only the few chunks near it.
 */
function shapes() {
  type P2 = readonly [number, number];
  const verts: P2[] = [];
  const chunks: { bb: [number, number, number, number]; s: number; e: number }[] = [];
  const add = (list: ReadonlyArray<ReadonlyArray<P2>>, closed: boolean): [number, number] => {
    const c0 = chunks.length;
    for (const P of list) {
      if (P.length < 2) continue;
      const pts = closed ? [...P, P[0]!] : [...P];
      const base = verts.length;
      verts.push(...pts);
      for (let i = 0; i < pts.length - 1; i += 16) {
        const e = Math.min(i + 16, pts.length - 1);
        const seg = pts.slice(i, e + 1);
        const xs = seg.map((q) => q[0]), zs = seg.map((q) => q[1]);
        chunks.push({ bb: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)], s: base + i, e: base + e });
      }
    }
    return [c0, chunks.length];
  };
  const O = course.outlines;
  const r = { fair: add([O.fairway], true), green: add([O.green], true), sand: add(O.bunkers, true), tee: add(O.tees, true), path: add(O.paths, false) };
  const v2 = (q: P2) => `vec2(${q[0].toFixed(2)}, ${q[1].toFixed(2)})`;
  const glsl = `
const vec2 PV[${verts.length}] = vec2[${verts.length}](${verts.map(v2).join(', ')});
const vec4 CKB[${chunks.length}] = vec4[${chunks.length}](${chunks.map((c) => `vec4(${c.bb.map((v) => v.toFixed(2)).join(', ')})`).join(', ')});
const ivec2 CKR[${chunks.length}] = ivec2[${chunks.length}](${chunks.map((c) => `ivec2(${c.s}, ${c.e})`).join(', ')});
// Signed distance (m, negative inside) to the shapes in chunks [c0, c1), clamped to +-cut.
float sdChunks(vec2 p, int c0, int c1, bool closed, float cut) {
  float best = cut; bool inside = false;
  for (int c = c0; c < c1; c++) {
    vec4 bb = CKB[c];
    vec2 q = max(max(bb.xy - p, p - bb.zw), 0.0);
    bool nd = dot(q, q) < best * best;
    bool nc = closed && p.y >= bb.y && p.y <= bb.w && p.x <= bb.z;
    if (!nd && !nc) continue;
    ivec2 rg = CKR[c];
    for (int i = rg.x; i < rg.y; i++) {
      vec2 a = PV[i], b = PV[i + 1], e = b - a;
      if (nd) best = min(best, length(p - a - e * clamp(dot(p - a, e) / dot(e, e), 0.0, 1.0)));
      if (nc && ((a.y > p.y) != (b.y > p.y)) && p.x < a.x + (p.y - a.y) * e.x / e.y) inside = !inside;
    }
  }
  return inside ? -best : best;
}
`;
  const call = (k: keyof typeof r, closed: boolean, cut: number) => `sdChunks(p, ${r[k][0]}, ${r[k][1]}, ${closed}, ${f(cut)})`;
  return { glsl, call };
}

/**
 * Canopy mask from the lidar trees: 1 under a crown, fading out at its edge.
 * Leaf litter and thinner grass sit under every tree, so no trunk meets mown lawn.
 * 512² over the terrain grid (~0.94 m texels), built once.
 */
let canopyTex: DataTexture | null = null;
function canopy() {
  if (canopyTex) return canopyTex;
  const N = 512, G = course.grid, size = G.step * (G.n - 1);
  const a = new Uint8Array(N * N);
  const px = N / size;
  for (const [x, z, , cr] of course.trees) {
    const R = Math.max(1.2, cr * 1.05) * px, cx = (x - G.x0) * px, cz = (z - G.z0) * px;
    const r0 = Math.floor(cz - R), r1 = Math.ceil(cz + R), c0 = Math.floor(cx - R), c1 = Math.ceil(cx + R);
    for (let r = Math.max(0, r0); r <= Math.min(N - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(N - 1, c1); c++) {
      const d = Math.hypot(c + 0.5 - cx, r + 0.5 - cz) / R;
      if (d >= 1) continue;
      const v = Math.round(255 * (1 - d * d) ** 0.7);
      if (v > a[r * N + c]!) a[r * N + c] = v;
    }
  }
  canopyTex = new DataTexture(a, N, N, RedFormat, UnsignedByteType);
  canopyTex.minFilter = canopyTex.magFilter = LinearFilter;
  canopyTex.needsUpdate = true;
  return canopyTex;
}
/** Uniforms for every shader that runs turf(): the terrain and the grass bake. */
export const canopyUniforms = () => {
  const G = course.grid;
  return { uCanopy: { value: canopy() }, uCanopyInfo: { value: new Vector3(G.x0, G.z0, G.step * (G.n - 1)) } };
};

/** Built on first use: Terrain.ts and this module import each other. */
export const turfGLSL = () => {
  const S = shapes();
  return /* glsl */ `
#define YD ${YD}
uniform sampler2D uCanopy;
uniform vec3 uCanopyInfo; // grid origin x, z, size (m)
float canopyAt(vec2 p) { return texture(uCanopy, (p - uCanopyInfo.xy) / uCanopyInfo.z).r; }
const vec3 CLN[${CL.length}] = vec3[${CL.length}](${CL.map(([x, d, w]) => `vec3(${x.toFixed(2)}, ${d.toFixed(2)}, ${w.toFixed(2)})`).join(', ')});
${S.glsl}

struct Turf {
  vec3 albedo; float bladeH; float rough; float sand; float green; float mown; float stripe; vec2 lean; float forest; float lip;
  // Photo-set weights. wA: fairway/tee (Grass004), green (Grass005), first cut + fringe (Grass001), rough (leafy_grass).
  // wB: dry rough (sparse_grass), sand (coast_sand_01), forest floor (forest_leaves_02), cart path (sand set, grey).
  vec4 wA; vec4 wB;
};
// Lay surface t over everything below it (same order as the albedo mixes).
void lay(inout Turf o, vec4 a, vec4 b, float t) { o.wA = o.wA * (1.0 - t) + a * t; o.wB = o.wB * (1.0 - t) + b * t; }

Turf turf(vec3 w) {
  vec2 p = w.xz;                       // metres, for the traced outlines
  vec2 py = vec2(w.x, -w.z) / YD;      // plan yards, for the centreline
  float j = wNoise(w.xz * 0.8) - 0.5;
  float j2 = wNoise(w.xz * 3.1 + 7.0) - 0.5;

  // Centreline (yards): distance, half-width, arc length, tangent. Mow stripes and the rough's reach.
  float dist = 1e9, hw = 15.0, arc = 0.0, acc = 0.0; vec2 tang = vec2(0.0, 1.0);
  for (int i = 0; i < ${CL.length - 1}; i++) {
    vec3 a = CLN[i], b = CLN[i + 1];
    vec2 e = b.xy - a.xy; float len = length(e);
    float t = clamp(dot(py - a.xy, e) / (len * len), 0.0, 1.0);
    float dd = length(py - (a.xy + e * t));
    if (dd < dist) { dist = dd; hw = mix(a.z, b.z, t); arc = acc + len * t; tang = e / len; }
    acc += len;
  }
  float fD = ${S.call('fair', true, 8)};
  float gD = ${S.call('green', true, 8)};
  float sD = ${S.call('sand', true, 2.5)};
  float tD = ${S.call('tee', true, 2)};
  float pD = ${S.call('path', false, 3)};

  // Rough: the corridor (centreline, green surrounds, around the tee), a ragged line into the trees.
  float corr = min(min((dist - hw) * YD, gD - 8.0), length(p) - 25.0);
  float tee = 1.0 - smoothstep(-0.05, 0.05, tD + j2 * 0.14 + j * 0.06); // mown edge against the rough, not a ruler line
  float rough = 1.0 - smoothstep(${f(BANDS.rough)} - 6.0, ${f(BANDS.rough)} + 6.0, corr + j * 8.0);
  float cut = max(1.0 - smoothstep(${f(BANDS.cut)} - 0.2, ${f(BANDS.cut)} + 0.2, fD + j * 0.3), 1.0 - smoothstep(${f(BANDS.greenCut)} - 0.1, ${f(BANDS.greenCut)} + 0.1, gD + j * 0.2));
  float fair = 1.0 - smoothstep(-0.1, 0.1, fD + j * 0.22);
  float fringe = 1.0 - smoothstep(${f(BANDS.fringe)} - 0.02, ${f(BANDS.fringe)} + 0.02, gD);
  float green = 1.0 - smoothstep(-0.03, 0.03, gD);
  float path = 1.0 - smoothstep(${f(BANDS.path)} - 0.12, ${f(BANDS.path)} + 0.12, pD);
  float sr = sD + j2 * 0.08;
  float sand = 1.0 - smoothstep(-0.08, 0.0, sr);
  float lip = smoothstep(-0.12, 0.0, sr) * (1.0 - smoothstep(0.0, 0.32, sr));

  // Large-scale mottling, so no surface is one flat colour.
  float m1 = wNoise(w.xz * 0.045), m2 = wNoise(w.xz * 0.21 + 3.0), m3 = wNoise(w.xz * 1.3 + 11.0);

  vec3 cForest = mix(${lin('#3f3b29')}, ${lin('#4c4a2e')}, m2);
  vec3 cRough = mix(${lin('#4f6a2a')}, ${lin('#7d7a3c')}, smoothstep(0.45, 0.85, m2) * 0.65);
  cRough = mix(cRough, ${lin('#4a5f2c')}, smoothstep(0.5, 0.9, m3) * 0.4);
  vec3 cCut = mix(${lin('#527a28')}, ${lin('#618533')}, m2);
  vec3 cFair = mix(${lin('#5a8a2c')}, ${lin('#6b9334')}, m1);
  vec3 cGreen = mix(${lin('#5c9236')}, ${lin('#689b3e')}, m1);
  vec3 cTee = cFair;
  vec3 cPath = mix(${lin('#7a7a73')}, ${lin('#8a8981')}, m3);
  vec3 cSand = mix(${lin('#CDB38C')}, ${lin('#c3a983')}, m2 * 0.7 + m3 * 0.3);
  vec3 cLip = ${lin('#6b5b40')};

  Turf o;
  // Under the trees: long unmown grass with leaf litter in patches, not bare brown
  // ground (a golf course's tree line is grassed to the trunks).
  float litter = 0.22 + smoothstep(0.45, 0.8, m3) * 0.4;
  o.wA = vec4(0.0, 0.0, 0.0, 1.0 - litter); o.wB = vec4(0.0, 0.0, litter, 0.0);
  float dry = smoothstep(0.5, 0.9, m2) * 0.4 + smoothstep(0.6, 0.95, m3) * 0.15;
  lay(o, vec4(0.0, 0.0, 0.0, 1.0 - dry), vec4(dry, 0.0, 0.0, 0.0), rough);
  // Under each lidar crown (in the rough too): leaf litter through thinned grass.
  float can = smoothstep(0.05, 0.6, canopyAt(p) + j * 0.25) * rough;
  float lit2 = 0.45 + smoothstep(0.4, 0.8, m3) * 0.4;
  lay(o, vec4(0.0, 0.0, 0.0, 1.0 - lit2), vec4(0.0, 0.0, lit2, 0.0), can);
  lay(o, vec4(0.0, 0.0, 1.0, 0.0), vec4(0.0), cut);
  lay(o, vec4(1.0, 0.0, 0.0, 0.0), vec4(0.0), fair);
  lay(o, vec4(0.0, 0.0, 1.0, 0.0), vec4(0.0), fringe * (1.0 - green));
  lay(o, vec4(0.0, 1.0, 0.0, 0.0), vec4(0.0), green);
  lay(o, vec4(1.0, 0.0, 0.0, 0.0), vec4(0.0), tee);
  lay(o, vec4(0.0), vec4(0.0, 0.0, 0.0, 1.0), path);
  lay(o, vec4(0.0), vec4(0.0, 1.0, 0.0, 0.0), sand);

  o.albedo = mix(cRough * 0.82, cForest, litter); o.bladeH = 0.05; o.rough = 0.95; o.forest = 1.0;
  o.albedo = mix(o.albedo, cRough, rough); o.bladeH = mix(o.bladeH, 0.07, rough); o.forest *= 1.0 - rough;
  o.albedo = mix(o.albedo, mix(cRough * 0.82, cForest, lit2), can); o.bladeH = mix(o.bladeH, 0.045, can); o.forest = max(o.forest, can * 0.6);
  o.albedo = mix(o.albedo, cCut, cut); o.bladeH = mix(o.bladeH, 0.032, cut);
  o.albedo = mix(o.albedo, cFair, fair); o.bladeH = mix(o.bladeH, 0.012, fair);
  o.albedo = mix(o.albedo, cCut, fringe * (1.0 - green)); o.bladeH = mix(o.bladeH, 0.02, fringe);
  o.albedo = mix(o.albedo, cGreen, green); o.bladeH = mix(o.bladeH, 0.0, green);
  o.albedo = mix(o.albedo, cTee, tee); o.bladeH = mix(o.bladeH, 0.010, tee);
  o.albedo = mix(o.albedo, cPath, path); o.bladeH *= 1.0 - path; o.rough = mix(o.rough, 0.75, path);
  o.albedo = mix(o.albedo, cLip, lip * 0.75);
  o.albedo = mix(o.albedo, cSand, sand); o.bladeH *= 1.0 - max(sand, lip);
  o.rough = mix(o.rough, 0.88, green);
  o.sand = sand; o.green = green; o.lip = lip;
  o.forest *= 1.0 - max(max(cut, fair), max(fringe, tee));

  // Mow pattern: stripes ~5 m wide along the dogleg, a checkerboard on the
  // green, bands on the tee. Read through the blades' lean, so the light and
  // dark swap with the view direction.
  float sf = mod(floor(arc * YD / 5.0), 2.0) * 2.0 - 1.0;
  vec2 tw = normalize(vec2(tang.x, -tang.y));
  float ca = cos(0.26), sa = sin(0.26);
  vec2 gq = mat2(ca, -sa, sa, ca) * w.xz / 2.6;
  float sg = mod(floor(gq.x) + floor(gq.y), 2.0) * 2.0 - 1.0;
  float st = mod(floor(w.z / 2.2), 2.0) * 2.0 - 1.0;
  o.stripe = sf * fair * (1.0 - green) * (1.0 - tee);
  o.lean = tw;
  o.stripe = mix(o.stripe, sg * 0.5, green); // half strength: a full-contrast checkerboard read as a chessboard
  o.lean = mix(o.lean, normalize(vec2(ca + sa, ca - sa)), green);
  o.stripe = mix(o.stripe, st * 0.6, tee); o.lean = mix(o.lean, vec2(0.0, 1.0), tee);
  o.mown = max(max(fair, green), tee);
  return o;
}
`;
};

// ---------- photographic layers ----------
// Index = slot in the texture arrays (build-textures.mjs order); slot 7 (path) reads the sand set.
const LAYER_OF = [0, 1, 2, 3, 4, 5, 6, 5];
/** Metres per texture repeat, from each scan's real-world capture size. */
const SCALE = [1.4, 1.25, 1.6, 2.4, 2.4, 2.2, 2.8, 2.2];
/** Target surface colour (the old hand-picked albedos) and how far toward it each photo is pulled. */
const TINT: Array<[string, number]> = [
  ['#628f30', 0.6], // fairway + tee
  ['#629638', 0.55], // green
  ['#58802c', 0.55], // first cut + fringe
  ['#506b2a', 0.9], // rough
  ['#6a6d33', 0.85], // dry rough
  ['#CDB38C', 0.85], // sand
  ['#47452e', 0.85], // forest floor
  ['#86857e', 0.95], // cart path
];
const linv = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
/** Per-layer gain = mix(1, tint / photo mean, amount): keeps the photo's detail, moves its mean. */
function gains() {
  return TINT.map(([hex, amt], i) => {
    const t = linv(hex), m = means.means[LAYER_OF[i]!]!;
    return `vec3(${t.map((c, k) => (1 + (c / m[k]! - 1) * amt).toFixed(4)).join(', ')})`;
  });
}

/**
 * Sampling GLSL for the photo sets. Needs WIND_GLSL (wNoise) before it.
 * turfSample(xz, wA, wB, dx, dy, full, ...): dx/dy are the world-xz footprint
 * derivatives (dFdx/dFdy in a fragment shader, a chosen footprint in a vertex
 * shader). full = false reads colour only (grass blades).
 */
export const turfTexGLSL = () => /* glsl */ `
uniform highp sampler2DArray uTurfCol, uTurfNrm, uTurfOrm;
uniform float uTurfLive;
const float TL_SCALE[8] = float[8](${SCALE.map(f).join(', ')});
const float TL_LAYER[8] = float[8](${LAYER_OF.map(f).join(', ')});
const vec3 TL_GAIN[8] = vec3[8](${gains().join(', ')});

vec2 thHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
// Triangle grid for hex-tiling: barycentric weights and the three vertex ids.
void hexGrid(vec2 st, out vec3 w, out vec2 v1, out vec2 v2, out vec2 v3) {
  st *= 3.4641016;
  vec2 sk = vec2(st.x, -0.57735027 * st.x + 1.15470054 * st.y);
  vec2 b = floor(sk);
  vec3 t = vec3(fract(sk), 0.0); t.z = 1.0 - t.x - t.y;
  float s = step(0.0, -t.z), s2 = 2.0 * s - 1.0;
  w = vec3(-t.z * s2, s - t.y * s2, s - t.x * s2);
  v1 = b + vec2(s, s); v2 = b + vec2(s, 1.0 - s); v3 = b + vec2(1.0 - s, s);
}

/** One layer, hex-tiled. Returns colour, the world-xz tilt of its normal, and ORM. */
void hexLayer(float layer, vec2 uv, vec2 dx, vec2 dy, bool full, inout vec3 col, inout vec2 nt, inout vec3 orm) {
  vec3 w; vec2 v[3];
  hexGrid(uv * 0.55, w, v[0], v[1], v[2]);
  w = pow(w, vec3(5.0)); w /= w.x + w.y + w.z;
  for (int i = 0; i < 3; i++) {
    if (w[i] < 0.01) continue;
    vec2 h = thHash(v[i] + layer * 17.0);
    float a = h.x * 6.2831853, c = cos(a), sn = sin(a);
    mat2 rot = mat2(c, sn, -sn, c);
    vec3 p = vec3(rot * uv + h * 7.0, layer);
    vec2 gx = rot * dx, gy = rot * dy;
    col += w[i] * textureGrad(uTurfCol, p, gx, gy).rgb;
    if (full) {
      vec2 n = textureGrad(uTurfNrm, p, gx, gy).rg * 2.0 - 1.0;
      // Tangent space (u, image-up = -v) to uv, undo the tap's rotation, uv -> world xz.
      nt += w[i] * (transpose(rot) * vec2(n.x, -n.y));
      orm += w[i] * textureGrad(uTurfOrm, p, gx, gy).rgb;
    }
  }
}

/** Large-scale colour variation shared by ground and blades: ~20 m at ~12%, plus dry patches off the mown turf. */
vec3 turfMacro(vec2 xz, float mown) {
  float m = wNoise(xz / 20.0) * 0.65 + wNoise(xz / 7.0 + 5.3) * 0.35;
  vec3 k = vec3(1.0 + 0.12 * (2.0 * m - 1.0));
  float dryP = smoothstep(0.55, 0.85, wNoise(xz / 31.0 + 2.1)) * (1.0 - 0.7 * mown);
  return k * mix(vec3(1.0), vec3(1.08, 1.0, 0.8), dryP * 0.35);
}

void turfSample(vec2 xz, vec4 wA, vec4 wB, vec2 dx, vec2 dy, bool full, out vec3 col, out vec2 nt, out vec3 orm) {
  col = vec3(0.0); nt = vec2(0.0); orm = vec3(0.0);
  float wsum = 0.0;
  for (int l = 0; l < 8; l++) {
    float wl = l < 4 ? wA[l] : wB[l - 4];
    if (wl < 0.004) continue;
    float sc = 1.0 / TL_SCALE[l];
    vec3 c = vec3(0.0), o = vec3(0.0); vec2 n = vec2(0.0);
    hexLayer(TL_LAYER[l], xz * sc, dx * sc, dy * sc, full, c, n, o);
    col += wl * c * TL_GAIN[l]; nt += wl * n; orm += wl * o; wsum += wl;
  }
  col /= max(wsum, 1e-3); nt /= max(wsum, 1e-3); orm /= max(wsum, 1e-3);
}
`;
