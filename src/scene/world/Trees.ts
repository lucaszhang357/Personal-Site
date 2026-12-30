/**
 * Trees, procedurally grown (no downloaded assets). Six unique species meshes:
 * two oaks, a maple and a tulip poplar (left and behind), and two tall,
 * drooping spruces (right). Each is a real branch structure (tapered tubes)
 * carrying leaf or bough cards, with normals bent out from the crown centre
 * so the crown shades as a volume. Instances vary by scale, yaw and tint.
 * Near trees use the full mesh; far trees a sparser card crown. Leaves sway
 * at 0.2, 0.8 and 3 Hz, all scaled by the shared gust field, and transmit
 * the low sun: pow(saturate(dot(V, -(L + N*0.35))), 4) * thickness * sunColor.
 */
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide, Group, InstancedMesh,
  Matrix4, Mesh, MeshStandardMaterial, Quaternion, SRGBColorSpace, Vector3, BoxGeometry, Object3D,
} from 'three';
import { YD } from '../../data/hole';
import { airPatch, type ShaderLike } from './Atmosphere';
import { corridorDistance, heightAt, surfaceAt } from './Terrain';
import { fbm, rng } from './noise';
import { WIND_GLSL } from './Wind';

type Kind = 'oak' | 'oakB' | 'maple' | 'poplar' | 'spruce' | 'spruceB';
interface Spot { x: number; d: number; s: number; kind: Kind }
interface Parts { wood: BufferGeometry; leaf: BufferGeometry }

// ---------- geometry builder ----------
class Builder {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; sway: number[] = []; idx: number[] = [];
  vert(p: Vector3, n: Vector3, u: number, v: number, c: number, sw: [number, number, number]) {
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.uv.push(u, v); this.col.push(c, c, c); this.sway.push(...sw);
    return this.pos.length / 3 - 1;
  }
  build() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('aSway', new BufferAttribute(new Float32Array(this.sway), 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}
const tmpA = new Vector3(), tmpB = new Vector3(), tmpC = new Vector3();

/** A tapered tube through points. sway: [height 0..1, distance from trunk 0..1, 0]. */
function tube(b: Builder, pts: Vector3[], r0: number, r1: number, radial: number, H: number, R: number) {
  const base = b.pos.length / 3;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const t = tmpA.copy(pts[Math.min(i + 1, pts.length - 1)]!).sub(pts[Math.max(i - 1, 0)]!).normalize();
    const ref = Math.abs(t.y) < 0.95 ? tmpB.set(0, 1, 0) : tmpB.set(1, 0, 0);
    const u = new Vector3().crossVectors(t, ref).normalize();
    const v = new Vector3().crossVectors(t, u).normalize();
    const r = r0 + (r1 - r0) * (i / (pts.length - 1));
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const n = tmpC.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
      const q = p.clone().addScaledVector(n, r);
      b.vert(q, n, j / radial, i * 0.5, 0.75 + 0.25 * Math.random(), [Math.min(p.y / H, 1), Math.min(Math.hypot(p.x, p.z) / R, 1), 0]);
    }
  }
  for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < radial; j++) {
    const a = base + i * (radial + 1) + j, c = a + radial + 1;
    b.idx.push(a, a + 1, c, a + 1, c + 1, c); // outward-facing
  }
}

/** A leaf card with bent normals. Atlas: 2x2 variants. */
function card(b: Builder, c: Vector3, right: Vector3, up: Vector3, bent: Vector3, shade: number, cell: number, sway: [number, number, number]) {
  const u0 = (cell % 2) * 0.5, v0 = Math.floor(cell / 2) * 0.5;
  const i0 = b.vert(tmpA.copy(c).sub(right).sub(up), bent, u0, v0, shade * 0.8, sway);
  const i1 = b.vert(tmpA.copy(c).add(right).sub(up), bent, u0 + 0.5, v0, shade * 0.8, sway);
  const i2 = b.vert(tmpA.copy(c).add(right).add(up), bent, u0 + 0.5, v0 + 0.5, shade, sway);
  const i3 = b.vert(tmpA.copy(c).sub(right).add(up), bent, u0, v0 + 0.5, shade, sway);
  b.idx.push(i0, i1, i2, i0, i2, i3);
}

interface Broad { H: number; trunkTop: number; crownBase: number; R: number; Ry: number; primaries: number; lean: number; cards: number; size: number; seed: number }
const BROAD: Record<'oak' | 'oakB' | 'maple' | 'poplar', Broad> = {
  oak: { H: 15, trunkTop: 7, crownBase: 4.2, R: 6.8, Ry: 5.2, primaries: 9, lean: 0.55, cards: 760, size: 1.75, seed: 11 },
  oakB: { H: 13.5, trunkTop: 6, crownBase: 3.6, R: 6.0, Ry: 4.8, primaries: 8, lean: 0.62, cards: 700, size: 1.7, seed: 23 },
  maple: { H: 14, trunkTop: 8, crownBase: 3.8, R: 5.0, Ry: 5.6, primaries: 10, lean: 0.4, cards: 720, size: 1.55, seed: 37 },
  poplar: { H: 22, trunkTop: 17, crownBase: 9.5, R: 3.9, Ry: 6.6, primaries: 11, lean: 0.3, cards: 640, size: 1.5, seed: 53 },
};

function broadleaf(p: Broad, far: boolean): Parts {
  const r = rng(p.seed + (far ? 0 : 0));
  const wood = new Builder(), leaf = new Builder();
  const cy = p.crownBase + p.Ry; // crown centre height
  const centre = new Vector3(0, cy, 0);
  const radial = far ? 4 : 7;
  // Trunk, with a slight wander.
  const trunk: Vector3[] = [];
  const steps = far ? 3 : 6;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    trunk.push(new Vector3(Math.sin(t * 2.1 + p.seed) * 0.25 * t, t * p.trunkTop, Math.cos(t * 1.7 + p.seed) * 0.2 * t));
  }
  tube(wood, trunk, 0.42 * (p.H / 15), 0.16, radial, p.H, p.R);
  const tips: Vector3[] = [];
  for (let i = 0; i < p.primaries; i++) {
    const a = i * 2.39996 + r() * 0.4;
    const h0 = p.crownBase * 0.9 + (p.trunkTop - p.crownBase * 0.9) * (i / p.primaries) + r() * 0.6;
    const start = new Vector3(Math.sin(trunk[steps]!.x) * 0, h0, 0);
    const el = p.lean * (0.6 + r() * 0.8);
    const dir = new Vector3(Math.cos(a) * Math.cos(el), Math.sin(el) + 0.25, Math.sin(a) * Math.cos(el)).normalize();
    const len = Math.max(p.R, p.Ry) * (0.75 + r() * 0.3);
    const pts: Vector3[] = [];
    const segs = far ? 2 : 4;
    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      pts.push(start.clone().addScaledVector(dir, len * t).add(new Vector3(0, Math.sin(t * Math.PI) * 0.6 - t * t * 0.4, 0)));
    }
    tube(wood, pts, 0.17 * (p.H / 15), 0.04, far ? 3 : 5, p.H, p.R);
    tips.push(pts[segs]!);
    if (far) continue;
    for (let k = 0; k < 3; k++) {
      const from = pts[1 + (k % (segs - 1))]!;
      const a2 = a + (r() - 0.5) * 2.2;
      const d2 = new Vector3(Math.cos(a2), 0.5 + r() * 0.5, Math.sin(a2)).normalize();
      const l2 = len * (0.35 + r() * 0.25);
      const q = [from.clone(), from.clone().addScaledVector(d2, l2 * 0.5), from.clone().addScaledVector(d2, l2).add(new Vector3(0, -0.2, 0))];
      tube(wood, q, 0.06, 0.02, 3, p.H, p.R);
      tips.push(q[2]!);
    }
  }
  // Leaf cards: clustered on branch tips, filling the crown shell.
  const n = far ? Math.round(p.cards * 0.16) : p.cards;
  const size = far ? p.size * 2.3 : p.size;
  for (let i = 0; i < n; i++) {
    let c: Vector3;
    if (i % 3 !== 2 && tips.length) {
      const t = tips[Math.floor(r() * tips.length)]!;
      c = t.clone().add(new Vector3((r() - 0.5) * 2.4, (r() - 0.4) * 1.8, (r() - 0.5) * 2.4));
    } else {
      const th = r() * Math.PI * 2, ph = Math.acos(1 - 2 * r()), rr = 0.55 + 0.45 * Math.cbrt(r());
      c = new Vector3(Math.sin(ph) * Math.cos(th) * p.R * rr, Math.cos(ph) * p.Ry * rr, Math.sin(ph) * Math.sin(th) * p.R * rr).add(centre);
    }
    const out = c.clone().sub(centre);
    const shellR = Math.hypot(out.x / p.R, out.y / p.Ry, out.z / p.R);
    if (c.y < p.crownBase * 0.85) continue;
    const bent = out.clone().normalize().multiplyScalar(0.85).add(new Vector3(0, 0.25, 0)).normalize();
    const nrm = new Vector3(r() - 0.5, r() - 0.3, r() - 0.5).normalize();
    const right = new Vector3().crossVectors(nrm, Math.abs(nrm.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)).normalize();
    const up = new Vector3().crossVectors(right, nrm).normalize();
    const s = size * (0.75 + r() * 0.5);
    const shade = 0.3 + 0.7 * Math.pow(Math.min(1, shellR), 1.5) * (0.65 + 0.35 * (out.y / p.Ry + 1) / 2);
    card(leaf, c, right.multiplyScalar(s / 2), up.multiplyScalar(s / 2), bent, shade, Math.floor(r() * 4), [Math.min(c.y / p.H, 1), Math.min(shellR, 1), r()]);
  }
  return { wood: wood.build(), leaf: leaf.build() };
}

interface Conifer { H: number; R: number; base: number; droop: number; seed: number }
const CONIFER: Record<'spruce' | 'spruceB', Conifer> = {
  spruce: { H: 21, R: 3.4, base: 1.4, droop: 0.9, seed: 71 },
  spruceB: { H: 24, R: 3.8, base: 2.0, droop: 1.15, seed: 89 },
};
function conifer(p: Conifer, far: boolean): Parts {
  const r = rng(p.seed);
  const wood = new Builder(), leaf = new Builder();
  tube(wood, [new Vector3(0, 0, 0), new Vector3(0.05, p.H * 0.5, 0.03), new Vector3(0, p.H, 0)], 0.34 * (p.H / 21), 0.03, far ? 4 : 6, p.H, p.R);
  const gap = far ? 0.72 : 0.5;
  let w = 0;
  for (let h = p.base; h < p.H - 0.4; h += gap * (0.85 + r() * 0.3), w++) {
    const t = (h - p.base) / (p.H - p.base);
    const R = p.R * Math.pow(1 - t, 0.85) + 0.35;
    const count = far ? 4 : 6 + Math.floor(r() * 2);
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + w * 0.9 + r() * 0.4;
      const out = new Vector3(Math.cos(a), 0, Math.sin(a));
      const side = new Vector3(-out.z, 0, out.x);
      const L = R * (0.8 + r() * 0.35);
      const segs = far ? 1 : 3;
      const pts: Vector3[] = [];
      for (let i = 0; i <= segs; i++) {
        const s = i / segs;
        // Out, then down: the drooping boughs of an old Norway spruce.
        pts.push(new Vector3(out.x * L * s, h + 0.25 * s - p.droop * s * s * (0.6 + t * 0.4) * (L / 3), out.z * L * s));
      }
      const width = (far ? 1.5 : 0.95) * (0.7 + 0.6 * (1 - t));
      const cell = Math.floor(r() * 4);
      const u0 = (cell % 2) * 0.5, v0 = Math.floor(cell / 2) * 0.5;
      for (const pass of [0, 1]) {
        const base = leaf.pos.length / 3;
        for (let i = 0; i <= segs; i++) {
          const q = pts[i]!;
          const s = i / segs;
          const wv = pass === 0 ? side.clone().multiplyScalar(width / 2) : new Vector3(0, width * (far ? 0.5 : 0.38), 0);
          const bent = new Vector3(out.x, 0.45, out.z).normalize();
          const shade = 0.5 + 0.5 * (0.4 + 0.6 * s) * (0.6 + 0.4 * t);
          const sw: [number, number, number] = [Math.min(q.y / p.H, 1), s, r()];
          leaf.vert(q.clone().sub(wv), bent, u0, v0 + 0.5 * s, shade, sw);
          leaf.vert(q.clone().add(wv), bent, u0 + 0.5, v0 + 0.5 * s, shade, sw);
        }
        for (let i = 0; i < segs; i++) { const a0 = base + i * 2; leaf.idx.push(a0, a0 + 1, a0 + 3, a0, a0 + 3, a0 + 2); }
      }
    }
  }
  return { wood: wood.build(), leaf: leaf.build() };
}

// ---------- textures (drawn, not downloaded) ----------
function leafTexture(kind: 'broad' | 'needle') {
  const S = 512, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const r = rng(kind === 'broad' ? 3 : 4);
  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell % 2) * 256, oy = Math.floor(cell / 2) * 256;
    g.save();
    g.beginPath(); g.rect(ox + 4, oy + 4, 248, 248); g.clip();
    if (kind === 'broad') {
      g.strokeStyle = '#3b3326'; g.lineWidth = 2;
      for (let k = 0; k < 4; k++) { g.beginPath(); g.moveTo(ox + 128, oy + 250); g.quadraticCurveTo(ox + 60 + r() * 136, oy + 140, ox + 30 + r() * 196, oy + 30 + r() * 80); g.stroke(); }
      for (let i = 0; i < 150; i++) {
        const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 112;
        const x = ox + 128 + Math.cos(a) * d, y = oy + 120 + Math.sin(a) * d * 0.95;
        g.save(); g.translate(x, y); g.rotate(r() * Math.PI * 2);
        const L = 13 + r() * 9, W = 7 + r() * 5;
        g.fillStyle = `hsl(${78 + r() * 26}, ${28 + r() * 22}%, ${20 + r() * 26}%)`;
        g.beginPath(); g.ellipse(0, 0, L, W, 0, 0, Math.PI * 2); g.fill();
        g.strokeStyle = 'rgba(30,35,20,0.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(-L, 0); g.lineTo(L, 0); g.stroke();
        g.restore();
      }
    } else {
      // A frond, trunk end at the top (v = 0), drooping tip at the bottom.
      const cx = ox + 128;
      g.strokeStyle = '#3a2f25'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(cx, oy); g.quadraticCurveTo(cx + 6, oy + 128, cx - 4, oy + 250); g.stroke();
      for (let y = 4; y < 248; y += 5) {
        const span = 112 * (1 - (y / 256) * 0.55) * (0.8 + r() * 0.3);
        for (const sd of [-1, 1]) {
          const x0 = cx, y0 = oy + y;
          const x1 = cx + sd * span, y1 = oy + y + span * 0.55;
          g.strokeStyle = '#2f2a20'; g.lineWidth = 1.2;
          g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
          for (let k = 0; k < 9; k++) {
            const t = (k + 1) / 10, nx = x0 + (x1 - x0) * t, ny = y0 + (y1 - y0) * t;
            g.strokeStyle = `hsl(${140 + r() * 30}, ${18 + r() * 16}%, ${12 + r() * 16}%)`;
            g.lineWidth = 3;
            g.beginPath(); g.moveTo(nx, ny); g.lineTo(nx + sd * (5 + r() * 6), ny + 9 + r() * 5); g.stroke();
            g.beginPath(); g.moveTo(nx, ny); g.lineTo(nx - sd * (2 + r() * 4), ny + 9 + r() * 5); g.stroke();
          }
        }
      }
    }
    g.restore();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ---------- shading ----------
const SWAY_VERT = /* glsl */ `
  #ifdef USE_INSTANCING
    vec3 twP = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
    mat3 twM = mat3(instanceMatrix);
  #else
    vec3 twP = vec3(modelMatrix[3][0], modelMatrix[3][1], modelMatrix[3][2]);
    mat3 twM = mat3(1.0);
  #endif
  float twG = gustAt(twP.xz);
  float twH = aSway.x * aSway.x;
  float twPh = twP.x * 0.37 + twP.z * 0.21;
  vec3 wOff = vec3(1.0, 0.0, 0.25) * twH * (0.10 + 0.55 * twG);                                   // steady lean into the gust
  wOff.x += sin(uTime * 1.2566 + twPh) * twH * 0.10 * (0.4 + twG);                                  // 0.2 Hz trunk
  wOff += vec3(sin(uTime * 5.0265 + twPh * 3.0 + aSway.y * 2.0), 0.0, cos(uTime * 4.6 + twPh)) * aSway.y * 0.07 * (0.3 + twG); // 0.8 Hz branches
  #ifdef LEAF
    wOff += vec3(sin(uTime * 18.85 + aSway.z * 40.0), cos(uTime * 17.2 + aSway.z * 31.0), 0.0) * 0.035 * (0.25 + twG);   // 3 Hz leaves
  #endif
  transformed += transpose(twM) * wOff / max(dot(twM[0], twM[0]), 1e-4);
`;

function treeMaterial(leafy: boolean, map: CanvasTexture | null, thickness: number, key: string) {
  const mat = new MeshStandardMaterial({
    color: '#ffffff', roughness: leafy ? 0.8 : 0.95, vertexColors: true, map, alphaTest: leafy ? 0.4 : 0, side: leafy ? DoubleSide : 0,
  });
  if (!leafy) mat.color.set('#4a4036');
  if (leafy) mat.defines = { LEAF: '' };
  airPatch(mat, key, (s: ShaderLike) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 aSway;\n${WIND_GLSL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${SWAY_VERT}`);
    s.fragmentShader = s.fragmentShader.replace('#include <aomap_fragment>', 'reflectedLight.indirectSpecular *= 0.3; reflectedLight.directSpecular *= 0.5;\n#include <aomap_fragment>');
    if (leafy) {
      // Keep alpha coverage through the mip chain, so distant crowns stay full.
      s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec2 tdx = dFdx(vMapUv * 512.0), tdy = dFdy(vMapUv * 512.0);
          float lod = max(0.0, 0.5 * log2(max(dot(tdx, tdx), dot(tdy, tdy))));
          diffuseColor.a *= 1.0 + lod * 0.28;
        }`);
      s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `{
          vec3 Vv = normalize(vViewPosition);
          float tr = pow(clamp(dot(Vv, -(directLight.direction + normal * 0.35)), 0.0, 1.0), 4.0);
          outgoingLight += diffuseColor.rgb * directLight.color * tr * ${thickness.toFixed(2)};
        }
        #include <opaque_fragment>`);
    }
  });
  return mat;
}

// ---------- placement ----------
function spots(limit: number): Spot[] {
  const out: Spot[] = [];
  const r = rng(7);
  const hard = (): Kind => { const v = r(); return v < 0.32 ? 'oak' : v < 0.55 ? 'oakB' : v < 0.8 ? 'maple' : 'poplar'; };
  const soft = (): Kind => (r() < 0.55 ? 'spruce' : 'spruceB');
  [[-36, 32], [-44, 55], [-47, 78]].forEach(([x, d]) => out.push({ x: x!, d: d!, s: 0.9, kind: hard() }));
  out.push({ x: -77, d: 137, s: 1.45, kind: 'oak' }); // biggest crown on the hole
  for (let i = 0; i < 9; i++) out.push({ x: -10 + (i % 2) * 8 + (i % 3), d: 108 + i * 9.5, s: 0.95 + (i % 3) * 0.08, kind: soft() });
  for (let i = 0; i < 12; i++) {
    const a = i * 2.4;
    out.push({ x: 24 + Math.cos(a) * (3 + i * 0.9), d: 241 + Math.sin(a) * (3 + i * 0.9), s: 1.05 + (i % 4) * 0.07, kind: soft() });
  }
  let tries = 0;
  while (out.length < limit && tries++ < 40000) {
    const x = -200 + r() * 290, d = -40 + r() * 460;
    const cd = corridorDistance(x, d);
    if (cd < 10 || cd > 150) continue;
    if (surfaceAt(x, d) !== 'forest') continue;
    if (x > 18 && x < 50 && d > 10 && d < 45) continue; // clubhouse
    if (d > 322 && d < 334 && x > -14 && x < 49) continue; // hedge line
    if (x > -20 && x < 20 && d > 335 && d < 365) continue; // white house
    if (x > 30 && x < 58 && d > 296 && d < 316) continue; // keep the dead tree against the sky
    const right = x > -30 + d * 0.05;
    out.push({ x, d, s: 0.75 + r() * 0.5, kind: right ? (r() < 0.78 ? soft() : hard()) : r() < 0.2 ? soft() : hard() });
  }
  return out;
}

export const TREE_TIERS = { high: { count: 720, near: 80 }, medium: { count: 560, near: 60 }, low: { count: 260, near: 34 } } as const;

export function buildTrees(tier: keyof typeof TREE_TIERS) {
  const group = new Group();
  group.name = 'trees';
  const cfg = TREE_TIERS[tier];
  const all = spots(cfg.count);
  const broadTex = leafTexture('broad'), needleTex = leafTexture('needle');
  const tint: Record<Kind, string> = { oak: '#cfd7b4', oakB: '#c4cfa8', maple: '#d8e0b0', poplar: '#e0e2ae', spruce: '#b9c6b6', spruceB: '#aebdad' };
  const kinds: Kind[] = ['oak', 'oakB', 'maple', 'poplar', 'spruce', 'spruceB'];
  const r = rng(99);
  interface Set { near: [InstancedMesh, InstancedMesh]; far: [InstancedMesh, InstancedMesh]; list: { m: Matrix4; p: Vector3; c: Color }[] }
  const sets: Set[] = [];
  const woodMat = treeMaterial(false, null, 0, 'tree-wood');
  const mats = {
    broad: treeMaterial(true, broadTex, 0.85, 'tree-leaf-broad'),
    needle: treeMaterial(true, needleTex, 0.5, 'tree-leaf-needle'),
  };
  const q = new Quaternion(), sc = new Vector3(), up = new Vector3(0, 1, 0);
  for (const k of kinds) {
    const list = all.filter((s) => s.kind === k);
    if (!list.length) continue;
    const isCon = k === 'spruce' || k === 'spruceB';
    const nearParts = isCon ? conifer(CONIFER[k as 'spruce'], false) : broadleaf(BROAD[k as 'oak'], false);
    const farParts = isCon ? conifer(CONIFER[k as 'spruce'], true) : broadleaf(BROAD[k as 'oak'], true);
    const lm = isCon ? mats.needle : mats.broad;
    const mk = (g: BufferGeometry, m: MeshStandardMaterial, shadow: boolean) => {
      const im = new InstancedMesh(g, m, list.length);
      im.count = 0; im.frustumCulled = false; im.castShadow = shadow; im.receiveShadow = true;
      group.add(im);
      return im;
    };
    const set: Set = {
      near: [mk(nearParts.wood, woodMat, true), mk(nearParts.leaf, lm, true)],
      far: [mk(farParts.wood, woodMat, false), mk(farParts.leaf, lm, false)],
      list: [],
    };
    const base = new Color(tint[k]);
    for (const s of list) {
      const xm = s.x * YD, zm = -s.d * YD;
      const p = new Vector3(xm, heightAt(xm, zm) - 0.15, zm);
      q.setFromAxisAngle(up, r() * Math.PI * 2);
      const kk = s.s * (0.9 + r() * 0.2);
      sc.set(kk * (0.92 + r() * 0.16), kk * (0.92 + r() * 0.16), kk * (0.92 + r() * 0.16));
      const c = base.clone().offsetHSL((r() - 0.5) * 0.05, (r() - 0.5) * 0.12, (r() - 0.5) * 0.1 + fbm(xm * 0.01, zm * 0.01) * 0.04);
      set.list.push({ m: new Matrix4().compose(p, q, sc), p, c });
    }
    sets.push(set);
  }

  let nearR: number = cfg.near;
  const last = new Vector3(1e9, 0, 0);
  /** Re-split near and far when the camera has moved. No allocations. */
  const update = (cam: Vector3, force = false) => {
    if (!force && cam.distanceToSquared(last) < 36) return;
    last.copy(cam);
    const r2 = nearR * nearR;
    for (const s of sets) {
      let n = 0, f = 0;
      for (const t of s.list) {
        const dx = t.p.x - cam.x, dz = t.p.z - cam.z;
        const near = dx * dx + dz * dz < r2;
        const [w, l] = near ? s.near : s.far;
        const i = near ? n++ : f++;
        w.setMatrixAt(i, t.m); l.setMatrixAt(i, t.m); l.setColorAt(i, t.c);
      }
      s.near[0].count = s.near[1].count = n;
      s.far[0].count = s.far[1].count = f;
      for (let k = 0; k < 4; k++) {
        const im = k < 2 ? s.near[k]! : s.far[k - 2]!;
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
      }
    }
  };

  group.add(deadTree(), buildings(), ridges());
  /** Low tier: far trunks are hidden behind their crowns anyway; skip those draws. */
  const lite = (on: boolean) => { for (const s of sets) s.far[0].visible = !on; };
  lite(tier === 'low');
  return { group, update, lite, setNear(r: number) { nearR = r; last.set(1e9, 0, 0); } };
}

/** The one bare dead tree near the green, against the sky. */
function deadTree() {
  const b = new Builder();
  const r = rng(5);
  const grow = (from: Vector3, dir: Vector3, len: number, rad: number, depth: number) => {
    const pts: Vector3[] = [];
    for (let i = 0; i <= 4; i++) pts.push(from.clone().addScaledVector(dir, len * (i / 4)).add(new Vector3(Math.sin(i * 1.3) * 0.08 * len * 0.1, 0, 0)));
    tube(b, pts, rad, rad * 0.55, 6, 14, 6);
    if (depth === 0) return;
    const end = pts[4]!;
    for (let k = 0; k < 2 + (depth > 1 ? 1 : 0); k++) {
      const d2 = dir.clone().add(new Vector3((r() - 0.5) * 1.6, 0.2 + r() * 0.5, (r() - 0.5) * 1.6)).normalize();
      grow(pts[2 + (k % 3 === 0 ? 0 : 2)]!.clone().lerp(end, 0.5), d2, len * (0.5 + r() * 0.2), rad * 0.5, depth - 1);
    }
  };
  grow(new Vector3(0, 0, 0), new Vector3(0.05, 1, 0).normalize(), 8, 0.42, 3);
  const g = b.build();
  const mat = new MeshStandardMaterial({ color: '#7a7067', roughness: 1, vertexColors: true });
  airPatch(mat, 'dead');
  const m = new Mesh(g, mat);
  m.castShadow = true;
  const dx = 44 * YD, dz = -306 * YD;
  m.position.set(dx, heightAt(dx, dz) - 0.2, dz);
  return m;
}

/** Clubhouse gable, the clipped hedge and the white house: silhouettes only. */
function buildings() {
  const g = new Group();
  const at = (o: Object3D, x: number, d: number, lift = 0) => {
    const xm = x * YD, zm = -d * YD;
    o.position.set(xm, heightAt(xm, zm) + lift, zm);
    g.add(o);
    return o;
  };
  const wall = new MeshStandardMaterial({ color: '#d9d4c8', roughness: 0.9 });
  const roof = new MeshStandardMaterial({ color: '#6e7276', roughness: 0.8 });
  const gable = (w: number, dd: number, h: number) => {
    const o = new Group();
    const body = new Mesh(new BoxGeometry(w, h, dd), wall);
    body.position.y = h / 2;
    const rf = new Mesh(new CylinderGeometry(0.01, w * 0.62, h * 0.55, 4, 1).rotateY(Math.PI / 4).scale(1, 1, dd / w), roof);
    rf.position.y = h + h * 0.27;
    body.castShadow = rf.castShadow = true;
    o.add(body, rf);
    return o;
  };
  at(gable(16, 12, 7), 36, 30).rotation.y = 0.3;
  at(gable(11, 9, 6.5), 2, 352).rotation.y = -0.1;
  const hedge = new Mesh(new BoxGeometry(55 * YD, 1.6, 2.2, 40, 4, 2), new MeshStandardMaterial({ color: '#2a3a22', roughness: 1 }));
  const hp = hedge.geometry.attributes['position'] as BufferAttribute;
  for (let i = 0; i < hp.count; i++) {
    const x = hp.getX(i), y = hp.getY(i);
    if (y > 0.7) hp.setY(i, y + fbm(x * 0.6, 3) * 0.12);
  }
  hedge.geometry.computeVertexNormals();
  hedge.castShadow = true;
  at(hedge, 17.5, 328, 0.6);
  return g;
}

/** Three receding wooded ridgelines, separated by the height fog. */
function ridges() {
  const g = new Group();
  const cx = -28, cz = -158;
  const rows = [
    { R: 640, top: 40, amp: 16, color: '#24301f', seed: 1 },
    { R: 1000, top: 78, amp: 30, color: '#28352c', seed: 2 },
    { R: 1600, top: 130, amp: 55, color: '#303d38', seed: 3 },
  ];
  for (const row of rows) {
    const M = 700, pos: number[] = [], idx: number[] = [], col: number[] = [];
    const a0 = -2.2, a1 = 2.2; // radians either side of downrange
    for (let i = 0; i <= M; i++) {
      const a = a0 + (a1 - a0) * (i / M);
      const x = cx + Math.sin(a) * row.R, z = cz - Math.cos(a) * row.R;
      const t = i / M * 9 + row.seed * 10;
      const crowns = 0.6 + 0.5 * fbm(t * 22, row.seed) + 0.2 * fbm(t * 55, row.seed + 5);
      const top = row.top + fbm(t * 0.6, row.seed * 3) * row.amp + crowns * (8 + row.R * 0.008);
      pos.push(x, -25, z, x, top, z);
      // Crown light and shadow down the face, darker toward the silhouette.
      const v = 0.75 + 0.5 * Math.abs(fbm(t * 40, row.seed + 9));
      col.push(v * 1.15, v * 1.15, v * 1.15, v * 0.8, v * 0.8, v * 0.8);
      if (i < M) { const b = i * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new MeshStandardMaterial({ color: row.color, roughness: 1, side: DoubleSide, vertexColors: true });
    airPatch(mat, 'ridge');
    const m = new Mesh(geo, mat);
    m.frustumCulled = false;
    g.add(m);
  }
  return g;
}
