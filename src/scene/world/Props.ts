/** Flag, cup, tee peg, project signs and ball-marker coins. */
import {
  CanvasTexture, CircleGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial,
  PlaneGeometry, SRGBColorSpace, Vector3, BufferAttribute,
} from 'three';
import { YD, pin } from '../../data/hole';
import { heightAt } from './Terrain';

export const pinWorld = () => {
  const x = pin.x * YD, z = -pin.d * YD;
  return new Vector3(x, heightAt(x, z), z);
};

function checker() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 80;
  const g = c.getContext('2d')!;
  const n = 8, m = 5;
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    g.fillStyle = (i + j) % 2 ? '#f3efe6' : '#c8322b';
    g.fillRect((i * c.width) / n, (j * c.height) / m, c.width / n + 1, c.height / m + 1);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

export function buildFlag() {
  const g = new Group();
  const at = pinWorld();
  g.position.copy(at);
  const pole = new Mesh(new CylinderGeometry(0.0125, 0.0125, 2.3, 8).translate(0, 1.15, 0), new MeshStandardMaterial({ color: '#f1efe8', roughness: 0.4 }));
  pole.castShadow = true;
  const geo = new PlaneGeometry(0.5, 0.32, 12, 4).translate(0.25, 0, 0);
  const flag = new Mesh(geo, new MeshStandardMaterial({ map: checker(), side: DoubleSide, roughness: 0.8 }));
  flag.position.y = 2.12;
  flag.castShadow = true;
  const cup = new Mesh(new CircleGeometry(0.054, 20).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: '#141513', roughness: 1 }));
  cup.position.y = 0.012;
  g.add(pole, flag, cup);
  g.traverse((o) => (o.userData['kind'] = 'flag'));
  const base = (geo.attributes['position'] as BufferAttribute).array.slice();
  /** Wave the flag on the shared gust (wind from the left, so it streams right). */
  const wave = (t: number, gust: number) => {
    const p = geo.attributes['position'] as BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = base[i * 3]!;
      const k = x / 0.5;
      p.setZ(i, Math.sin(t * 6 + x * 14) * 0.04 * k * (0.6 + gust));
      p.setY(i, base[i * 3 + 1]! - k * k * 0.05 * (1 - gust));
    }
    p.needsUpdate = true;
    geo.computeVertexNormals();
  };
  return { group: g, wave };
}

export function buildTeePeg(at: Vector3) {
  const peg = new Mesh(new CylinderGeometry(0.004, 0.0015, 0.055, 6).translate(0, -0.012, 0), new MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.5 }));
  peg.position.copy(at);
  peg.castShadow = true;
  return peg;
}

function plateTexture(title: string, sub: string) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f2ead6';
  g.fillRect(0, 0, 512, 256);
  g.strokeStyle = '#2a2a26';
  g.lineWidth = 6;
  g.strokeRect(10, 10, 492, 236);
  g.fillStyle = '#1b1f1e';
  g.font = '600 26px "Libre Franklin", sans-serif';
  g.fillText(sub.toUpperCase(), 32, 60);
  g.font = '44px "Sorts Mill Goudy", Georgia, serif';
  const words = title.split(' ');
  let line = '', y = 120;
  for (const w of words) {
    if (g.measureText(line + w).width > 440) { g.fillText(line, 32, y); line = ''; y += 50; }
    line += w + ' ';
  }
  g.fillText(line, 32, y);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** A yardage-post style sign. Clicking opens the linked panel. */
export function buildSign(x: number, d: number, title: string, sub: string, href: string) {
  const g = new Group();
  const xm = x * YD, zm = -d * YD;
  g.position.set(xm, heightAt(xm, zm), zm);
  const post = new Mesh(new CylinderGeometry(0.05, 0.06, 1.6, 8).translate(0, 0.8, 0), new MeshStandardMaterial({ color: '#3b3127', roughness: 0.9 }));
  const plate = new Mesh(new PlaneGeometry(1.6, 0.8), new MeshStandardMaterial({ map: plateTexture(title, sub), roughness: 0.7, side: DoubleSide }));
  plate.position.y = 1.9;
  post.castShadow = plate.castShadow = true;
  g.add(post, plate);
  g.traverse((o) => { o.userData['href'] = href; o.userData['label'] = title; });
  return g;
}

export function buildCoin(x: number, d: number, idx: number) {
  const xm = x * YD, zm = -d * YD;
  const coin = new Mesh(new CylinderGeometry(0.06, 0.06, 0.008, 24), new MeshStandardMaterial({ color: '#c9b98f', metalness: 0.9, roughness: 0.3 }));
  coin.position.set(xm, heightAt(xm, zm) + 0.006, zm);
  coin.userData['marker'] = idx;
  coin.castShadow = true;
  return coin;
}
