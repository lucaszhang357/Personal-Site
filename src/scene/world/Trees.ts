/**
 * Graybox trees: instanced conifers and hardwoods, varied by scale, yaw and
 * tint. Feature trees come from the hole table; the woods fill the ground
 * outside the corridor. Real tree meshes replace these in the trees phase.
 */
import {
  BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, Group, IcosahedronGeometry,
  InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Object3D, Quaternion, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { YD } from '../../data/hole';
import { corridorDistance, heightAt, surfaceAt } from './Terrain';
import { rng } from './noise';

interface Spot { x: number; d: number; s: number; kind: 'conifer' | 'hardwood' }

function coniferGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const tiers = [
    [3.2, 5.5, 3.2],
    [2.6, 4.8, 6.0],
    [2.0, 4.2, 8.6],
    [1.3, 3.4, 11.0],
    [0.7, 2.4, 13.0],
  ] as const;
  for (const [r, h, y] of tiers) parts.push(new ConeGeometry(r, h, 9, 1).translate(0, y, 0));
  return mergeGeometries(parts)!;
}
function hardwoodGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [
    new IcosahedronGeometry(4.6, 1).scale(1.15, 0.85, 1.1).translate(0, 9.5, 0),
    new IcosahedronGeometry(3.4, 1).translate(2.8, 8.2, 1.2),
    new IcosahedronGeometry(3.2, 1).translate(-2.6, 8.6, -1.4),
    new IcosahedronGeometry(2.8, 1).translate(0.6, 12, -0.8),
  ];
  return mergeGeometries(parts)!;
}

function spots(): Spot[] {
  const out: Spot[] = [];
  // Feature trees from the hole table (yards).
  [[-36, 32], [-44, 55], [-47, 78]].forEach(([x, d]) => out.push({ x: x!, d: d!, s: 0.9, kind: 'hardwood' }));
  out.push({ x: -77, d: 137, s: 1.6, kind: 'hardwood' }); // biggest crown on the hole
  for (let i = 0; i < 9; i++) {
    out.push({ x: -10 + (i % 2) * 8 + (i % 3), d: 108 + i * 9.5, s: 0.95 + (i % 3) * 0.1, kind: 'conifer' });
  }
  for (let i = 0; i < 12; i++) {
    const a = i * 2.4;
    out.push({ x: 24 + Math.cos(a) * (3 + i * 0.9), d: 241 + Math.sin(a) * (3 + i * 0.9), s: 1.15 + (i % 4) * 0.08, kind: 'conifer' });
  }
  // The woods.
  const r = rng(7);
  let tries = 0;
  while (out.length < 720 && tries++ < 30000) {
    const x = -200 + r() * 290, d = -40 + r() * 460;
    const cd = corridorDistance(x, d);
    if (cd < 10 || cd > 150) continue;
    if (surfaceAt(x, d) !== 'forest') continue;
    if (x > 18 && x < 50 && d > 10 && d < 45) continue; // clubhouse
    if (d > 322 && d < 334 && x > -14 && x < 49) continue; // hedge line
    if (x > -20 && x < 20 && d > 335 && d < 365) continue; // white house
    const right = x > -30 + d * 0.05;
    const kind = right ? (r() < 0.75 ? 'conifer' : 'hardwood') : r() < 0.25 ? 'conifer' : 'hardwood';
    out.push({ x, d, s: 0.75 + r() * 0.6, kind });
  }
  return out;
}

export function buildTrees() {
  const group = new Group();
  group.name = 'trees';
  const all = spots();
  const r = rng(99);
  const make = (kind: Spot['kind'], geo: BufferGeometry, color: string, trunkH: number) => {
    const list = all.filter((s) => s.kind === kind);
    const crown = new InstancedMesh(geo, new MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 }), list.length);
    const trunk = new InstancedMesh(
      new CylinderGeometry(0.22, 0.38, trunkH, 6).translate(0, trunkH / 2, 0),
      new MeshStandardMaterial({ color: '#4a3b2e', roughness: 1 }),
      list.length,
    );
    const m = new Matrix4(), q = new Quaternion(), p = new Vector3(), sc = new Vector3(), up = new Vector3(0, 1, 0);
    const base = new Color(color), c = new Color();
    list.forEach((s, i) => {
      const xm = s.x * YD, zm = -s.d * YD;
      p.set(xm, heightAt(xm, zm) - 0.2, zm);
      q.setFromAxisAngle(up, r() * Math.PI * 2);
      const k = s.s * (0.9 + r() * 0.2);
      sc.set(k * (0.9 + r() * 0.2), k, k * (0.9 + r() * 0.2));
      m.compose(p, q, sc);
      crown.setMatrixAt(i, m);
      trunk.setMatrixAt(i, m);
      c.copy(base).offsetHSL((r() - 0.5) * 0.04, (r() - 0.5) * 0.1, (r() - 0.5) * 0.08);
      crown.setColorAt(i, c);
    });
    for (const im of [crown, trunk]) {
      im.castShadow = true;
      im.receiveShadow = true;
      group.add(im);
    }
  };
  make('conifer', coniferGeo(), '#2c4128', 4);
  make('hardwood', hardwoodGeo(), '#4d6b2f', 8);

  // One bare dead tree near the green, against the sky.
  const dead = new Group();
  const bark = new MeshStandardMaterial({ color: '#5b5249', roughness: 1 });
  const limb = (len: number, r0: number, at: Vector3, dir: Vector3) => {
    const g = new CylinderGeometry(r0 * 0.4, r0, len, 5).translate(0, len / 2, 0);
    const mesh = new Mesh(g, bark);
    mesh.position.copy(at);
    mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize());
    mesh.castShadow = true;
    dead.add(mesh);
  };
  limb(13, 0.45, new Vector3(0, 0, 0), new Vector3(0.05, 1, 0));
  limb(6, 0.22, new Vector3(0.2, 6, 0), new Vector3(0.9, 1, 0.2));
  limb(5, 0.18, new Vector3(0.3, 8.5, 0), new Vector3(-0.8, 1, -0.3));
  limb(4, 0.14, new Vector3(0.4, 10.5, 0), new Vector3(0.5, 1, 0.6));
  limb(3, 0.1, new Vector3(0.5, 12, 0), new Vector3(-0.4, 1, 0.5));
  const dx = 44 * YD, dz = -306 * YD;
  dead.position.set(dx, heightAt(dx, dz) - 0.2, dz);
  group.add(dead);

  group.add(buildings());
  return group;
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
    const r = new Mesh(new CylinderGeometry(0.01, w * 0.62, h * 0.55, 4, 1).rotateY(Math.PI / 4).scale(1, 1, dd / w), roof);
    r.position.y = h + h * 0.27;
    body.castShadow = r.castShadow = true;
    o.add(body, r);
    return o;
  };
  at(gable(16, 12, 7), 36, 30).rotation.y = 0.3;
  at(gable(11, 9, 6.5), 2, 352).rotation.y = -0.1;
  const hedge = new Mesh(new BoxGeometry(55 * YD, 1.6, 2.2), new MeshStandardMaterial({ color: '#25361f', roughness: 1 }));
  hedge.castShadow = true;
  at(hedge, 17.5, 328, 0.6);
  return g;
}
