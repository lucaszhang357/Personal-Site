/**
 * Trees: real scanned models only (Poly Haven CC0, processed into LODs by
 * scripts/blender/process_tree.py). The procedural species, the dead tree, the
 * hedge and the ridgelines were deleted by the realism brief: no procedural
 * stand-ins for anything organic. Until Lucas approves the Gate 1 sheet, no
 * tree is placed and the spots stay empty.
 *
 * `spots()` keeps the layout: hardwoods on the left and behind, conifers on
 * the right, clumps along the fairway. Each spot will take a real model.
 */
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, Object3D, type Vector3 } from 'three';
import { YD } from '../../data/hole';
import { corridorDistance, heightAt, surfaceAt } from './Terrain';
import { rng } from './noise';

type Kind = 'broad' | 'conifer';
export interface Spot { x: number; d: number; s: number; kind: Kind }

// ---------- placement ----------
export function spots(limit: number): Spot[] {
  const out: Spot[] = [];
  const r = rng(7);
  const hard = (): Kind => 'broad';
  const soft = (): Kind => 'conifer';
  [[-36, 32], [-44, 55], [-47, 78]].forEach(([x, d]) => out.push({ x: x!, d: d!, s: 0.9, kind: hard() }));
  out.push({ x: -77, d: 137, s: 1.45, kind: 'broad' }); // biggest crown on the hole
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
    const right = x > -30 + d * 0.05;
    out.push({ x, d, s: 0.75 + r() * 0.5, kind: right ? (r() < 0.78 ? soft() : hard()) : r() < 0.2 ? soft() : hard() });
  }
  return out;
}

export const TREE_TIERS = { high: { count: 720, near: 40 }, medium: { count: 560, near: 40 }, low: { count: 260, near: 30 } } as const;

export function buildTrees(_tier: keyof typeof TREE_TIERS) {
  const group = new Group();
  group.name = 'trees';
  group.add(buildings());
  const update = (_cam: Vector3, _force = false) => undefined;
  const lite = (_on: boolean) => undefined;
  return { group, update, lite, setNear(_r: number) { /* LOD0 radius, used once real trees are placed */ } };
}

/** Clubhouse gable and the white house: silhouettes only (not organic, kept). */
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
  return g;
}

