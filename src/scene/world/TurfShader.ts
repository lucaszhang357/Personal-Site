/**
 * The hole's surfaces as analytic, soft-edged masks in GLSL, generated from
 * the same layout table the physics uses (Terrain.ts). The terrain fragment
 * shader and the grass blades both call turf(), so the blades grow exactly
 * where the mown surfaces are, and edges are smooth at any distance.
 */
import { YD } from '../../data/hole';
import { BUNKERS, CL, FWD_TEE, GREEN, PATH, TEE } from './Terrain';

const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);
const rad = (deg = 0) => ((deg * Math.PI) / 180).toFixed(5);
/** sRGB hex to a linear GLSL vec3. */
export function lin(hex: string) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return `vec3(${v.map((c) => c.toFixed(4)).join(', ')})`;
}

/** Built on first use: Terrain.ts and this module import each other. */
export const turfGLSL = () => /* glsl */ `
#define YD ${YD}
const vec3 CLN[${CL.length}] = vec3[${CL.length}](${CL.map(([x, d, w]) => `vec3(${f(x)}, ${f(d)}, ${f(w)})`).join(', ')});
const vec4 BK[${BUNKERS.length}] = vec4[${BUNKERS.length}](${BUNKERS.map((b) => `vec4(${f(b.x)}, ${f(b.d)}, ${f(b.rx)}, ${f(b.rd)})`).join(', ')});
const float BKR[${BUNKERS.length}] = float[${BUNKERS.length}](${BUNKERS.map((b) => rad(b.rot)).join(', ')});
const vec2 PT[${PATH.length}] = vec2[${PATH.length}](${PATH.map(([x, d]) => `vec2(${f(x)}, ${f(d)})`).join(', ')});

float ellR(vec2 p, vec4 e, float r) {
  vec2 q = p - e.xy;
  float u = q.x * cos(r) - q.y * sin(r);
  float v = q.x * sin(r) + q.y * cos(r);
  return length(vec2(u / e.z, v / e.w));
}
float rectD(vec2 p, vec4 r) { vec2 e = max(max(r.xz - p, p - r.yw), 0.0); return length(e); }
float band(float v, float a, float b, float s) { return smoothstep(a - s, a + s, v) * (1.0 - smoothstep(b - s, b + s, v)); }

struct Turf {
  vec3 albedo; float bladeH; float rough; float sand; float green; float mown; float stripe; vec2 lean; float forest; float lip;
};

Turf turf(vec3 w) {
  vec2 p = vec2(w.x, -w.z) / YD;
  float j = wNoise(w.xz * 0.8) - 0.5;
  float j2 = wNoise(w.xz * 3.1 + 7.0) - 0.5;

  // Fairway polyline: distance, half-width, arc length, tangent.
  float dist = 1e9, hw = 15.0, arc = 0.0, acc = 0.0; vec2 tang = vec2(0.0, 1.0);
  for (int i = 0; i < ${CL.length - 1}; i++) {
    vec3 a = CLN[i], b = CLN[i + 1];
    vec2 e = b.xy - a.xy; float len = length(e);
    float t = clamp(dot(p - a.xy, e) / (len * len), 0.0, 1.0);
    float dd = length(p - (a.xy + e * t));
    if (dd < dist) { dist = dd; hw = mix(a.z, b.z, t); arc = acc + len * t; tang = e / len; }
    acc += len;
  }
  float pathD = 1e9;
  for (int i = 0; i < ${PATH.length - 1}; i++) {
    vec2 a = PT[i], e = PT[i + 1] - a;
    float t = clamp(dot(p - a, e) / dot(e, e), 0.0, 1.0);
    pathD = min(pathD, length(p - (a + e * t)));
  }
  float sandR = 9.0;
  for (int i = 0; i < ${BUNKERS.length}; i++) sandR = min(sandR, ellR(p, BK[i], BKR[i]));
  float gR = ellR(p, vec4(${f(GREEN.x)}, ${f(GREEN.d)}, ${f(GREEN.rx)}, ${f(GREEN.rd)}), ${rad(GREEN.rot)});

  float d = p.y;
  float teeD = min(rectD(p, vec4(${f(TEE.x0)}, ${f(TEE.x1)}, ${f(TEE.d0)}, ${f(TEE.d1)})), rectD(p, vec4(${f(FWD_TEE.x0)}, ${f(FWD_TEE.x1)}, ${f(FWD_TEE.d0)}, ${f(FWD_TEE.d1)})));
  float tee = 1.0 - smoothstep(0.0, 0.25, teeD);
  float rough = max(1.0 - smoothstep(hw + 28.0, hw + 40.0, dist + j * 8.0), max(1.0 - smoothstep(2.4, 2.9, gR + j * 0.2), band(d, -22.0, 70.0, 6.0) * (1.0 - smoothstep(36.0, 44.0, abs(p.x + 10.0) + j * 6.0))));
  float cut = max(band(d, 55.0, 290.0, 2.0) * (1.0 - smoothstep(hw + 3.3, hw + 3.7, dist + j * 0.35)), 1.0 - smoothstep(1.46, 1.54, gR));
  float fair = band(d, 60.0, 285.0, 2.5) * (1.0 - smoothstep(hw - 0.12, hw + 0.12, dist + j * 0.25));
  float fringe = 1.0 - smoothstep(1.17, 1.19, gR);
  float green = 1.0 - smoothstep(0.995, 1.005, gR);
  float path = 1.0 - smoothstep(1.15, 1.35, pathD);
  float sr = sandR + j2 * 0.012;
  float sand = 1.0 - smoothstep(0.988, 1.0, sr);
  float lip = smoothstep(0.98, 1.0, sr) * (1.0 - smoothstep(1.0, 1.05, sr));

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
  o.albedo = cForest; o.bladeH = 0.05; o.rough = 0.95; o.forest = 1.0;
  o.albedo = mix(o.albedo, cRough, rough); o.bladeH = mix(o.bladeH, 0.0775, rough); o.forest *= 1.0 - rough;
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
  o.stripe = mix(o.stripe, sg, green);
  o.lean = mix(o.lean, normalize(vec2(ca + sa, ca - sa)), green);
  o.stripe = mix(o.stripe, st, tee); o.lean = mix(o.lean, vec2(0.0, 1.0), tee);
  o.mown = max(max(fair, green), tee);
  return o;
}
`;
