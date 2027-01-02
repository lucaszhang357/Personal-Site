/**
 * STAGE 0 TEMP bag: a gray stand bag at true size (Titleist Players 4
 * proportions: ~0.88 m body, 0.23 m 4-way top) built from simple shapes so the
 * home view, anchors and every click target can be laid out and tested now.
 * Every mesh is named TEMP_*. Stage 1 replaces this with a real licensed model
 * (rebuilt in Blender to the Players 4), Stage 2 with Lucas's phone scan; both
 * must expose the same anchors, and items attach to anchors, not to meshes:
 *
 *   towel_ring, handle, valuables_pocket, side_pocket, strap, club_1 … club_14
 *
 * Bag space: origin on the ground under the bag, +y up, +z toward the camera
 * (the front panel and the valuables pocket), metres.
 */
import {
  Box3, Vector3, BoxGeometry, CapsuleGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, Object3D, SphereGeometry, TorusGeometry,
  type Material,
} from 'three';
import { bag as clubs } from '../../data/bag';

export type ItemId =
  | 'coins' | 'cover-3wood' | 'cover-putter' | 'speaker' | 'name-tag' | 'yardage-book' | 'clubs' | 'yeti-photo' | 'cover-driver';

const M = (color: string, roughness = 0.85, metalness = 0) => new MeshStandardMaterial({ color, roughness, metalness });
const mat = {
  fabric: M('#8e9194', 0.9), trim: M('#2b2d30', 0.8), zip: M('#1c1d1f', 0.5, 0.2), velour: M('#151417', 1),
  pink: M('#e7a2b2', 0.95), pinkDark: M('#c97f91', 0.95), ycGray: M('#8c8f92', 0.9), ycWhite: M('#e6e4dd', 0.9), ycGreen: M('#2f5d3a', 0.9),
  leather: M('#121212', 0.42), gold: M('#b08d48', 0.35, 1), silver: M('#c9c9c6', 0.3, 1), bronze: M('#9a6a3e', 0.38, 1),
  rubber: M('#232427', 0.75), tag: M('#7a5436', 0.6), book: M('#2d3a52', 0.85), paper: M('#efece4', 0.9), shaft: M('#b9bcbf', 0.25, 1),
  head: M('#3b3e42', 0.35, 1), chrome: M('#c4c7ca', 0.32, 1), photo: M('#8a8f96', 0.6), towel: M('#f2f1ec', 1),
};

function mesh(name: string, geo: ConstructorParameters<typeof Mesh>[0], m: Material, at: [number, number, number] = [0, 0, 0], rot: [number, number, number] = [0, 0, 0]) {
  const o = new Mesh(geo, m);
  o.name = `TEMP_${name}`;
  o.position.set(...at);
  o.rotation.set(...rot);
  o.receiveShadow = true;
  o.castShadow = /^(body|base|leg|pig_|ycc_|odyssey|towel$|speaker_body|shaft_)/.test(name);
  return o;
}

export interface BagTemp {
  root: Group;           // stands on the ground; yaw this to turn the bag
  body: Group;           // leaned back onto the stand legs
  anchors: Record<string, Object3D>;
  items: Record<ItemId, Group>;
  /** Things that swing in the wind: [pivot, rest rotation x, rest z, amplitude]. */
  swingers: [Object3D, number, number, number][];
  proxies: Mesh[];
}

export function buildBagTemp(): BagTemp {
  const root = new Group(); root.name = 'bag';
  const body = new Group(); body.name = 'bag_body';
  body.rotation.x = -0.3; // leans back ~17° onto its legs
  root.add(body);

  const H = 0.86, rTop = 0.118, rBot = 0.1;
  body.add(mesh('body', new CylinderGeometry(rTop, rBot, H, 40, 1, true), mat.fabric, [0, H / 2 + 0.04, 0]));
  body.add(mesh('base', new CylinderGeometry(rBot + 0.006, rBot + 0.01, 0.07, 40), mat.trim, [0, 0.055, 0]));
  body.add(mesh('top_rim', new TorusGeometry(rTop, 0.012, 10, 48), mat.trim, [0, H + 0.04, 0], [Math.PI / 2, 0, 0]));
  body.add(mesh('top_floor', new CylinderGeometry(rTop - 0.004, rTop - 0.004, 0.01, 40), mat.trim, [0, H + 0.02, 0]));
  for (const a of [0, Math.PI / 2]) body.add(mesh('divider', new BoxGeometry(2 * rTop - 0.01, 0.05, 0.008), mat.trim, [0, H + 0.05, 0], [0, a, 0]));
  body.add(mesh('piping_front', new BoxGeometry(0.006, H * 0.92, 0.006), mat.trim, [0, H / 2 + 0.04, rTop - 0.005], [0.024, 0, 0]));

  // Stand legs, splayed behind; foot bar under the base.
  const legLen = 0.98;
  for (const s of [-1, 1]) {
    const leg = mesh('leg', new CylinderGeometry(0.006, 0.006, legLen, 8), mat.trim);
    leg.geometry.translate(0, -legLen / 2, 0);
    leg.position.set(s * 0.05, H - 0.02, -rTop + 0.01);
    leg.rotation.set(0.62, 0, s * 0.2);
    body.add(leg);
  }

  // ---- anchors (same names on the Stage 1 model and the Stage 2 scan) ----
  const anchors: Record<string, Object3D> = {};
  const anchor = (name: string, at: [number, number, number], parent: Object3D = body) => {
    const o = new Object3D(); o.name = name; o.position.set(...at); parent.add(o); anchors[name] = o; return o;
  };
  anchor('valuables_pocket', [0, 0.66, rTop - 0.002]);
  anchor('towel_ring', [-0.1, 0.78, 0.05]);
  anchor('handle', [0.118, 0.52, 0.0]);
  anchor('side_pocket', [-0.095, 0.3, 0.06]); // front-left, so the book shows from the tee
  anchor('strap', [-0.07, 0.46, 0.085]); // the shoulder strap crosses the front-left
  // 4-way top: woods at the back, irons either side, wedges and putter at the front.
  const slots: [number, number][] = [
    [-0.045, -0.07], [0.0, -0.08], [0.045, -0.07],       // driver, 3 wood, DHy
    [-0.08, -0.02], [-0.08, 0.02], [-0.06, 0.055], [0.08, -0.02], [0.08, 0.02], [0.06, 0.055], [-0.035, 0.0], // 4-PW
    [-0.025, 0.075], [0.01, 0.085], [0.045, 0.075], [0.035, 0.0], // 50, 55, 60, putter
  ];
  // Order the club list into slots: driver, 3w, hybrid, irons 4..PW, wedges, putter.
  const order = [...clubs].sort((a, b) => a.n - b.n);
  order.forEach((_, i) => anchor(`club_${i + 1}`, [slots[i]![0], H + 0.04, slots[i]![1]]));

  const items = {} as Record<ItemId, Group>;
  const item = (id: ItemId, parent: Object3D) => { const g = new Group(); g.name = `item_${id}`; g.userData['item'] = id; parent.add(g); items[id] = g; return g; };
  const swingers: BagTemp['swingers'] = [];

  // ---- clubs in the top (shafts + heads); the three covered ones get their covers ----
  const clubsG = item('clubs', body);
  order.forEach((c, i) => {
    const a = anchors[`club_${i + 1}`]!;
    const up = c.kind === 'driver' ? 0.5 : c.kind === 'wood' ? 0.46 : c.kind === 'hybrid' ? 0.42 : c.kind === 'putter' ? 0.36 : c.kind === 'wedge' ? 0.3 : 0.32 + (11 - c.n) * 0.008;
    const g = new Group(); g.position.copy(a.position); g.rotation.set(0.05 * (a.position.z > 0 ? 1 : -1), 0, -a.position.x * 0.6);
    const covered = i === 0 || i === 1 || c.kind === 'putter';
    g.add(mesh(`grip_${c.slug}`, new CylinderGeometry(0.0075, 0.0075, 0.03, 8), mat.rubber, [0, -0.01, 0]));
    g.add(mesh(`shaft_${c.slug}`, new CylinderGeometry(0.0055, 0.0045, up, 8), mat.shaft, [0, up / 2, 0]));
    if (!covered) {
      const iron = c.kind === 'iron' || c.kind === 'wedge';
      // Satin-chrome ZX7s and Vokeys, a dark hybrid; heads turned to all sorts, as a bag is.
      g.add(mesh(`head_${c.slug}`, new BoxGeometry(iron ? 0.07 : 0.09, iron ? 0.04 : 0.045, iron ? 0.01 : 0.045), iron ? mat.chrome : mat.head, [iron ? 0.022 : 0.03, up + 0.018, 0], [0, i * 1.37, 0.15]));
    }
    clubsG.add(g);
    if (i === 0) { const d = item('cover-driver', g); d.position.set(0, up, 0); }
    if (i === 1) { const d = item('cover-3wood', g); d.position.set(0, up, 0); }
    if (c.kind === 'putter') { const d = item('cover-putter', g); d.position.set(0, up, 0); }
  });

  // Driver: the Daphne's pig (TEMP: pink head, ears, snout, long sock).
  {
    const g = items['cover-driver'];
    g.add(mesh('pig_sock', new CylinderGeometry(0.03, 0.034, 0.26, 20), mat.pinkDark, [0, -0.1, 0]));
    g.add(mesh('pig_head', new SphereGeometry(0.068, 24, 18), mat.pink, [0.0, 0.07, 0.01]));
    g.add(mesh('pig_snout', new CylinderGeometry(0.026, 0.028, 0.03, 20), mat.pinkDark, [0, 0.07, 0.078], [Math.PI / 2, 0, 0]));
    for (const s of [-1, 1]) g.add(mesh('pig_ear', new SphereGeometry(0.025, 12, 8).scale(1, 1.3, 0.35), mat.pinkDark, [s * 0.045, 0.13, 0.0], [0.3, 0, s * 0.5]));
  }
  // 3 wood: gray / white / green panels, no crest.
  {
    const g = items['cover-3wood'];
    g.add(mesh('ycc_sock', new CylinderGeometry(0.028, 0.03, 0.2, 20), mat.ycGray, [0, -0.08, 0]));
    g.add(mesh('ycc_band', new CylinderGeometry(0.031, 0.031, 0.03, 20), mat.ycWhite, [0, -0.02, 0]));
    g.add(mesh('ycc_head', new SphereGeometry(0.055, 20, 14).scale(1, 0.85, 1), mat.ycGreen, [0, 0.045, 0.01]));
  }
  // Putter: vintage Odyssey blade cover, black leather (TEMP box).
  {
    const g = items['cover-putter'];
    g.add(mesh('odyssey_cover', new CapsuleGeometry(0.022, 0.1, 6, 12).rotateZ(Math.PI / 2).scale(1, 1, 0.55), mat.leather, [0.03, 0.03, 0]));
  }

  // ---- valuables pocket: velour inside, half unzipped, three coins showing ----
  {
    const g = item('coins', anchors['valuables_pocket']!);
    g.add(mesh('pocket_panel', new BoxGeometry(0.15, 0.2, 0.025), mat.fabric, [0, -0.02, 0.008]));
    g.add(mesh('pocket_mouth', new BoxGeometry(0.11, 0.022, 0.02), mat.velour, [-0.015, 0.075, 0.014]));
    g.add(mesh('pocket_zip', new BoxGeometry(0.15, 0.006, 0.004), mat.zip, [0, 0.088, 0.022]));
    g.add(mesh('zip_pull', new BoxGeometry(0.008, 0.022, 0.004), mat.silver, [0.045, 0.078, 0.025]));
    const coin = (m: Material, r: number, at: [number, number, number], rot: [number, number, number]) => g.add(mesh('coin', new CylinderGeometry(r, r, 0.0025, 32), m, at, rot));
    coin(mat.gold, 0.0125, [-0.04, 0.082, 0.02], [1.2, 0.2, 0.3]);
    coin(mat.silver, 0.0135, [-0.015, 0.084, 0.018], [1.0, -0.3, -0.2]);
    coin(mat.bronze, 0.012, [0.012, 0.081, 0.021], [1.3, 0.1, 0.5]);
  }

  // ---- towel ring: speaker on a carabiner, and the towel ----
  {
    const ring = anchors['towel_ring']!;
    ring.add(mesh('towel_ring', new TorusGeometry(0.018, 0.0035, 8, 24), mat.silver, [0, 0, 0], [0, Math.PI / 2, 0]));
    const sp = new Group(); sp.position.set(0, -0.012, 0.01); ring.add(sp);
    const g = item('speaker', sp);
    g.add(mesh('carabiner', new TorusGeometry(0.012, 0.003, 6, 20).scale(0.6, 1.2, 1), mat.silver, [0, -0.015, 0]));
    g.add(mesh('speaker_body', new CylinderGeometry(0.036, 0.036, 0.042, 28), mat.rubber, [0, -0.07, 0], [Math.PI / 2, 0, 0]));
    g.add(mesh('speaker_grille', new CylinderGeometry(0.03, 0.03, 0.002, 28), mat.head, [0, -0.07, 0.022], [Math.PI / 2, 0, 0]));
    swingers.push([sp, 0, 0, 0.09]);
    const tw = new Group(); tw.position.set(0, -0.012, -0.02); ring.add(tw);
    tw.add(mesh('towel', new BoxGeometry(0.11, 0.3, 0.012), mat.towel, [-0.01, -0.15, 0]));
    swingers.push([tw, 0, 0, 0.05]);
  }
  // ---- name tag on the handle ----
  {
    const h = anchors['handle']!;
    h.add(mesh('handle', new BoxGeometry(0.02, 0.16, 0.035), mat.trim, [0.01, 0, 0]));
    const p = new Group(); p.position.set(0.025, -0.02, 0.0); h.add(p);
    const g = item('name-tag', p);
    g.add(mesh('tag_strap', new BoxGeometry(0.004, 0.04, 0.012), mat.tag, [0, -0.02, 0]));
    g.add(mesh('tag', new BoxGeometry(0.006, 0.07, 0.1), mat.tag, [0.002, -0.075, 0]));
    swingers.push([p, 0, 0, 0.07]);
  }
  // ---- yardage book half out of the side pocket ----
  {
    const sp = anchors['side_pocket']!;
    sp.add(mesh('side_pocket', new BoxGeometry(0.025, 0.24, 0.12), mat.fabric, [-0.008, 0, 0]));
    const g = item('yardage-book', sp);
    g.add(mesh('yardage_book', new BoxGeometry(0.012, 0.14, 0.085), mat.book, [-0.016, 0.11, 0.005], [0, 0, 0.08]));
  }
  // ---- photo of Yeti tucked behind the strap ----
  {
    const st = anchors['strap']!;
    st.add(mesh('strap', new BoxGeometry(0.04, 0.5, 0.008), mat.trim, [0, 0, 0], [0, 0.6, 0]));
    const g = item('yeti-photo', st);
    g.add(mesh('photo_border', new BoxGeometry(0.068, 0.092, 0.002), mat.paper, [0.012, 0.07, 0.008], [0, 0.6, 0.12]));
    g.add(mesh('photo', new BoxGeometry(0.058, 0.07, 0.0022), mat.photo, [0.012, 0.073, 0.0085], [0, 0.6, 0.12]));
  }

  // Hit proxies: at home size a coin is ~17 px, so each item gets one invisible,
  // slightly enlarged box (the whole pocket is one target). Picking takes the
  // smallest proxy under the pointer, so a cover wins over the clubs around it.
  const proxies: Mesh[] = [];
  const hidden = new MeshStandardMaterial({ visible: false });
  root.updateWorldMatrix(true, true);
  for (const [id, g] of Object.entries(items) as [ItemId, Group][]) {
    const inv = g.matrixWorld.clone().invert();
    const box = new Box3();
    g.traverse((o) => { const m = o as Mesh; if (!m.isMesh) return; m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld.clone().premultiply(inv))); });
    if (id === 'cover-driver' || id === 'cover-3wood' || id === 'cover-putter') box.min.y = Math.max(box.min.y, -0.03); // the visible part above the clubs
    const size = box.getSize(new Vector3()).max(new Vector3(0.05, 0.05, 0.05)).multiplyScalar(1.25);
    const px = new Mesh(new BoxGeometry(size.x, size.y, size.z), hidden);
    px.name = `hit_${id}`; px.userData['item'] = id; px.userData['volume'] = size.x * size.y * size.z;
    box.getCenter(px.position);
    g.add(px); proxies.push(px);
  }

  return { root, body, anchors, items, swingers, proxies };
}
