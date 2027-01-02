/**
 * Graybox carry bag on its legs on the tee, holding exactly 14 clubs,
 * heads up. Every head is interactive: hover lifts it 12 cm, click selects.
 * Branding is left blank on purpose. Real models replace these in the bag phase.
 */
import {
  BoxGeometry, CapsuleGeometry, Color, CylinderGeometry, Group, Mesh, MeshPhysicalMaterial,
  MeshStandardMaterial, Object3D, SphereGeometry, TorusGeometry, Vector3,
} from 'three';
import { bag, type Club } from '../../data/bag';

const chrome = new MeshPhysicalMaterial({ color: '#d8dade', metalness: 1, roughness: 0.22 });
const satin = new MeshPhysicalMaterial({ color: '#c3c6ca', metalness: 1, roughness: 0.32 });
const dark = new MeshPhysicalMaterial({ color: '#25272a', metalness: 0.3, roughness: 0.55, clearcoat: 0.1 });
const white = new MeshPhysicalMaterial({ color: '#e8e6e0', metalness: 0, roughness: 0.55, clearcoat: 0.1 });
const shaftMat = new MeshStandardMaterial({ color: '#b9bcc0', metalness: 1, roughness: 0.3 });
const graphite = new MeshStandardMaterial({ color: '#2a2c30', metalness: 0.2, roughness: 0.5 });

function head(c: Club): Object3D {
  const g = new Group();
  const accent = c.accent ? new MeshStandardMaterial({ color: c.accent, roughness: 0.4 }) : null;
  switch (c.kind) {
    case 'driver': {
      const m = new Mesh(new SphereGeometry(0.06, 20, 14).scale(1.25, 0.6, 1), dark);
      g.add(m);
      if (accent) {
        const s = new Mesh(new BoxGeometry(0.11, 0.006, 0.012), accent);
        s.position.set(0, -0.032, 0.03);
        g.add(s);
      }
      break;
    }
    case 'wood': {
      g.add(new Mesh(new SphereGeometry(0.048, 18, 12).scale(1.2, 0.6, 1), white));
      if (accent) {
        const s = new Mesh(new SphereGeometry(0.047, 18, 8, 0, Math.PI * 2, Math.PI * 0.6, Math.PI * 0.4).scale(1.2, 0.6, 1), accent);
        g.add(s);
      }
      break;
    }
    case 'hybrid':
      g.add(new Mesh(new BoxGeometry(0.085, 0.045, 0.03), dark));
      break;
    case 'iron':
      g.add(new Mesh(new BoxGeometry(0.075, 0.05, 0.012), satin));
      break;
    case 'wedge':
      g.add(new Mesh(new BoxGeometry(0.072, 0.058, 0.012), chrome));
      break;
    case 'putter': {
      g.add(new Mesh(new BoxGeometry(0.11, 0.025, 0.03), chrome));
      if (accent) {
        const dot = new Mesh(new SphereGeometry(0.006, 10, 8), accent);
        dot.position.set(-0.045, 0.014, 0);
        g.add(dot);
      }
      break;
    }
  }
  g.traverse((o) => {
    if (o instanceof Mesh) o.castShadow = true;
  });
  return g;
}

export interface BagClub {
  club: Club;
  root: Group; // moves on hover
  head: Object3D;
  rest: Vector3;
}

export function buildBag() {
  const root = new Group();
  root.name = 'bag';
  const lean = new Group(); // the bag leans back on its legs
  lean.rotation.x = -0.32;
  root.add(lean);

  const cloth = new MeshStandardMaterial({ color: '#8c9094', roughness: 0.82 });
  const trim = new MeshStandardMaterial({ color: '#5d6166', roughness: 0.7 });
  const body = new Mesh(new CapsuleGeometry(0.12, 0.72, 6, 18), cloth);
  body.position.y = 0.48;
  body.castShadow = body.receiveShadow = true;
  const pocket = new Mesh(new CapsuleGeometry(0.05, 0.32, 4, 10), trim);
  pocket.position.set(0, 0.38, 0.12);
  const rim = new Mesh(new TorusGeometry(0.125, 0.014, 8, 24).rotateX(Math.PI / 2), trim);
  rim.position.y = 0.93;
  const divider = new Mesh(new BoxGeometry(0.24, 0.05, 0.012), trim);
  divider.position.y = 0.93;
  const divider2 = divider.clone();
  divider2.rotation.y = Math.PI / 2;
  const strap = new Mesh(new TorusGeometry(0.16, 0.012, 6, 20, Math.PI), new MeshStandardMaterial({ color: '#3c3f44', roughness: 0.9 }));
  strap.position.set(0, 0.6, -0.12);
  strap.rotation.set(0, Math.PI / 2, 0);
  lean.add(body, pocket, rim, divider, divider2, strap);

  // Aluminium legs, splayed forward to the ground.
  const legMat = new MeshStandardMaterial({ color: '#c6c9cc', metalness: 1, roughness: 0.35 });
  for (const s of [-1, 1]) {
    const leg = new Mesh(new CylinderGeometry(0.006, 0.006, 0.78, 6), legMat);
    leg.position.set(s * 0.09, 0.38, -0.2);
    leg.rotation.set(0.5, 0, s * 0.1);
    leg.castShadow = true;
    root.add(leg);
  }

  // Clubs: 14 heads up, woods in the back row, wedges and putter in front.
  const clubs: BagClub[] = [];
  const slots: Record<number, [number, number, number]> = {};
  bag.forEach((c, i) => {
    const row = c.kind === 'driver' || c.kind === 'wood' || c.kind === 'hybrid' ? 0 : c.kind === 'iron' ? 1 : 2;
    const inRow = bag.filter((b, j) => j < i && (row === 0 ? ['driver', 'wood', 'hybrid'].includes(b.kind) : row === 1 ? b.kind === 'iron' : ['wedge', 'putter'].includes(b.kind))).length;
    const count = row === 0 ? 3 : row === 1 ? 7 : 4;
    const x = (inRow - (count - 1) / 2) * (0.2 / count) * 1.4;
    const z = row === 0 ? 0.06 : row === 1 ? 0 : -0.06;
    const len = row === 0 ? 0.42 : row === 1 ? 0.3 - inRow * 0.012 : 0.25;
    slots[i] = [x, z, len];
  });
  bag.forEach((c, i) => {
    const [x, z, len] = slots[i]!;
    const g = new Group();
    const shaft = new Mesh(new CylinderGeometry(0.0055, 0.0065, len + 0.2, 6), c.kind === 'driver' || c.kind === 'wood' || c.kind === 'hybrid' ? graphite : shaftMat);
    shaft.position.y = (len + 0.2) / 2 - 0.2;
    const h = head(c);
    h.position.y = len;
    h.rotation.y = (i * 0.7) % Math.PI;
    h.rotation.z = c.kind === 'putter' ? 0 : 0.35;
    g.add(shaft, h);
    g.position.set(x, 0.93, z);
    g.rotation.z = x * 0.6;
    g.rotation.x = z * 1.2;
    g.userData['club'] = c.slug;
    h.traverse((o) => (o.userData['club'] = c.slug));
    shaft.userData['club'] = c.slug;
    lean.add(g);
    clubs.push({ club: c, root: g, head: h, rest: g.position.clone() });
  });

  return { root, clubs };
}

export const highlight = new Color('#8fd400');
