/**
 * One world-space gust field for the whole hole. Two octaves of value noise
 * advected at 2.5 m/s from the golfer's left (toward +x), so a gust is seen
 * crossing the hole: grass sheen, tree sway and the flag all read it.
 * The GLSL and the JS twin use the same hash, so the flag agrees with the turf.
 */
export const WIND_SPEED = 2.5; // m/s, toward +x

export const windUniforms = { uTime: { value: 0 } };

export const WIND_GLSL = /* glsl */ `
uniform float uTime;
float wHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float wNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
/** 0 (lull) .. 1 (gust) at a world xz. */
float gustAt(vec2 xz) {
  vec2 q = xz - vec2(${WIND_SPEED.toFixed(2)}, 0.0) * uTime;
  float n = 0.65 * wNoise(q * 0.03) + 0.35 * wNoise(q * 0.085 + 17.0);
  return smoothstep(0.38, 0.78, n);
}
`;

const fract = (v: number) => v - Math.floor(v);
function wHash(x: number, y: number) {
  let px = fract(x * 0.1031), py = fract(y * 0.103);
  const d = px * (py + 33.33) + py * (px + 33.33);
  px += d; py += d;
  return fract((px + py) * px);
}
function wNoise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = wHash(ix, iy), b = wHash(ix + 1, iy), c = wHash(ix, iy + 1), d = wHash(ix + 1, iy + 1);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}
const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** JS twin of gustAt(), for the flag. */
export function gustAt(x: number, z: number, t: number) {
  const qx = x - WIND_SPEED * t, qz = z;
  const n = 0.65 * wNoise(qx * 0.03, qz * 0.03) + 0.35 * wNoise(qx * 0.085 + 17, qz * 0.085 + 17);
  return smooth(0.38, 0.78, n);
}
