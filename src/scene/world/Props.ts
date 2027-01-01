/** Flag, cup, tee peg, project signs and ball-marker coins. */
import {
  BoxGeometry, CanvasTexture, CircleGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial,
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

/**
 * Sign face: painted dark-green board, cream lettering and a thin cream rule,
 * like a course's hole or yardage board. No pure white anywhere, so under the
 * sun it reads as paint on wood rather than a blank light panel.
 */
function boardTexture(title: string, sub: string) {
  const W = 1024, H = 512;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#22382a';
  g.fillRect(0, 0, W, H);
  // Faint vertical grain and weathering so the paint isn't a flat swatch.
  for (let i = 0; i < 220; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '10,20,14' : '70,90,70'},${0.04 + Math.random() * 0.06})`;
    g.fillRect(Math.random() * W, 0, 1 + Math.random() * 3, H);
  }
  g.strokeStyle = '#d9cfb2';
  g.lineWidth = 6;
  g.strokeRect(22, 22, W - 44, H - 44);
  g.fillStyle = '#ddd3b6';
  // Title wraps to at most three lines; the block (kicker + title) sits centred.
  let size = 104, lines: string[] = [];
  for (; size >= 64; size -= 8) {
    g.font = `${size}px "Sorts Mill Goudy", Georgia, serif`;
    lines = [];
    let line = '';
    for (const w of title.split(' ')) {
      const next = line ? `${line} ${w}` : w;
      if (line && g.measureText(next).width > W - 120) { lines.push(line); line = w; } else line = next;
    }
    lines.push(line);
    if (lines.length <= 3) break;
  }
  const lead = size * 1.08, kick = 46;
  let y = (H - (kick + 24 + lines.length * lead)) / 2 + kick;
  g.font = `600 ${kick}px "Libre Franklin", sans-serif`;
  g.fillText(sub.toUpperCase(), 60, y);
  g.font = `${size}px "Sorts Mill Goudy", Georgia, serif`;
  y += 24;
  for (const l of lines.slice(0, 3)) { y += lead; g.fillText(l, 60, y - size * 0.22); }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * A modest course sign: a painted board between two weathered wood posts.
 * Physically lit, no glow. Every part carries the link, so clicking any of it
 * opens the linked panel.
 */
export function buildSign(x: number, d: number, title: string, sub: string, href: string) {
  const g = new Group();
  const xm = x * YD, zm = -d * YD;
  g.position.set(xm, heightAt(xm, zm), zm);
  const wood = new MeshStandardMaterial({ color: '#5a4a3a', roughness: 0.9 });
  const paint = new MeshStandardMaterial({ color: '#22382a', roughness: 0.8 });
  const face = new MeshStandardMaterial({ map: boardTexture(title, sub), roughness: 0.8 });
  const bw = 1.4, bh = 0.7, top = 1.55;
  const postGeo = new BoxGeometry(0.09, top + 0.05, 0.09).translate(0, (top + 0.05) / 2, 0);
  const posts = [-1, 1].map((s) => {
    const p = new Mesh(postGeo, wood);
    p.position.set(s * (bw / 2 - 0.12), 0, -0.07);
    return p;
  });
  // Box faces: +x, -x, +y, -y, +z (front, toward the tee), -z.
  const board = new Mesh(new BoxGeometry(bw, bh, 0.05), [wood, wood, wood, wood, face, paint]);
  board.position.y = top - bh / 2;
  g.add(...posts, board);
  g.traverse((o) => {
    o.castShadow = o instanceof Mesh;
    o.userData['href'] = href;
    o.userData['label'] = title;
  });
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
