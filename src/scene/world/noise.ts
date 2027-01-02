/** Small deterministic 2D gradient noise + fBm (3 octaves, lacunarity 2.0, gain 0.45). */
const P = new Uint8Array(512);
{
  let s = 1337;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [p[i], p[j]] = [p[j]!, p[i]!];
  }
  for (let i = 0; i < 512; i++) P[i] = p[i & 255]!;
}
const grad = (h: number, x: number, y: number) => {
  const a = (h & 7) * (Math.PI / 4);
  return Math.cos(a) * x + Math.sin(a) * y;
};
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

export function noise2(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const X = xi & 255, Y = yi & 255;
  const aa = P[P[X]! + Y]!, ab = P[P[X]! + Y + 1]!, ba = P[P[X + 1]! + Y]!, bb = P[P[X + 1]! + Y + 1]!;
  const u = fade(xf), v = fade(yf);
  const x1 = grad(aa, xf, yf) + u * (grad(ba, xf - 1, yf) - grad(aa, xf, yf));
  const x2 = grad(ab, xf, yf - 1) + u * (grad(bb, xf - 1, yf - 1) - grad(ab, xf, yf - 1));
  return (x1 + v * (x2 - x1)) * 1.4; // ~[-1, 1]
}

export function fbm(x: number, y: number) {
  let a = 1, f = 1, sum = 0, norm = 0;
  for (let o = 0; o < 3; o++) {
    sum += a * noise2(x * f, y * f);
    norm += a;
    a *= 0.45;
    f *= 2.0;
  }
  return sum / norm;
}

/** Seeded PRNG for placement. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
