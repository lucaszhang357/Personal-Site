/**
 * The home view: the bag on the first tee. The course (frozen, reused as it
 * is) is the soft backdrop; the bag is the site.
 *
 * - 85 mm look (16.1° vertical FOV), shallow focus on the bag, course soft behind.
 * - Key: the course's own sun, behind the camera's left shoulder. Rim: a
 *   warm light from behind right. Crisp contact shadow from the first cascade.
 * - Drag turns the bag up to 60° each way, with weight and settle.
 * - Scroll, arrow keys or swipes step through the items (src/data/bagItems.ts).
 * - Click an item: the camera moves in over 0.9 s (one ease), the item fills at
 *   least half the frame height, the words sit beside it as real HTML.
 *   Escape, the back button or a click outside returns. Each item has a URL.
 */
import {
  Box3, Color, DirectionalLight, MathUtils, NoToneMapping, Object3D, PCFShadowMap, PerspectiveCamera, Raycaster, Scene,
  SRGBColorSpace, Timer, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { buildTerrain, heightAt } from '../world/Terrain';
import { buildTrees } from '../world/Trees';
import { airAll, buildAtmosphere } from '../world/Atmosphere';
import { buildGrass } from '../world/Grass';
import { gustAt, windUniforms } from '../world/Wind';
import { Post, type Tier } from '../post/Post';
import { look, onLook } from '../look';
import { buildBagTemp, type ItemId } from './BagTemp';
import { bagItems } from '../../data/bagItems';

const FOV85 = MathUtils.radToDeg(2 * Math.atan(12 / 85));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export class Home {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(FOV85, 1, 0.1, 4000);
  private clock = new Timer();
  private post: Post;
  private atmos: ReturnType<typeof buildAtmosphere>;
  private trees: ReturnType<typeof buildTrees>;
  private grass: ReturnType<typeof buildGrass>;
  private bag = buildBagTemp();
  private ray = new Raycaster();
  private ptr = new Vector2();
  private hovered: ItemId | null = null;
  private open: ItemId | null = null;
  private running = true;
  private raf = 0;
  private small: boolean;
  private tier: Tier;
  // camera: home framing, and the tween between framings
  private homePos = new Vector3();
  private homeLook = new Vector3();
  private from = { pos: new Vector3(), look: new Vector3(), shift: 0, focus: 5 };
  private to = { pos: new Vector3(), look: new Vector3(), shift: 0, focus: 5 };
  private t = 1;
  private shift = 0;
  private focusD = 5;
  // bag yaw: drag with weight and settle
  private yaw = 0;
  private yawVel = 0;
  private yawGoal = 0;
  private dragging = false;
  private lastX = 0;
  private downAt = { x: 0, y: 0, t: 0 };
  private overlay: HTMLElement;
  private panel: HTMLElement;
  private tip: HTMLElement;
  private frameMs = new Float32Array(120);
  private frameI = 0;
  /** Set by the page: pull the pig cover, take it to the tee. */
  onPlay: (() => void) | null = null;

  constructor(private host: HTMLElement) {
    this.small = matchMedia('(max-width: 720px), (pointer: coarse)').matches;
    this.tier = this.small ? 'low' : 'high';
    const canvas = document.createElement('canvas');
    canvas.className = 'home-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    host.prepend(canvas);
    this.renderer = new WebGLRenderer({ canvas, antialias: false, stencil: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.small ? 1.5 : 1.5));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.info.autoReset = false;

    // The course as it is now (frozen modules, used unchanged).
    this.atmos = buildAtmosphere(this.scene, this.renderer, this.camera, { small: this.small });
    const terrain = buildTerrain(this.small ? 160 : 256);
    this.grass = buildGrass(terrain.field, this.tier, this.renderer);
    this.trees = buildTrees(this.tier);
    this.scene.add(terrain.mesh, ...this.grass.meshes, this.trees.group);

    // The bag stands on the tee, a pace left of the ball's spot, facing the camera.
    const q = new URLSearchParams(location.search); // ?bagx=&bagz= (dev): try other spots on the tee
    const bx = Number(q.get('bagx') ?? 4), bz = Number(q.get('bagz') ?? -3); // in full sun, tree shadows off the bag
    this.bag.root.position.set(bx, heightAt(bx, bz), bz);
    this.scene.add(this.bag.root);

    // Rim from behind right (warm, no shadow); the key is the sun.
    const rim = new DirectionalLight(new Color(1.0, 0.9, 0.78), 1.6);
    rim.position.set(bx + 3, this.bag.root.position.y + 2.2, bz - 4);
    rim.target = this.bag.root;
    this.scene.add(rim);

    airAll(this.scene);
    this.atmos.setupAll(this.scene);
    this.post = new Post(this.renderer, this.scene, this.camera, this.tier, { dof: { focus: 5, range: 0.9, bokeh: this.small ? 2 : 3.5 } });
    onLook((l) => { this.atmos.applyLook(l); this.post.applyLook(l); this.grass.applyLook(l.grass); this.trees.applyLook(l.trees); });

    // DOM: title, item panel, hover name, and a keyboard / screen-reader list of every item.
    this.overlay = document.createElement('div');
    this.overlay.className = 'home-ui';
    this.overlay.innerHTML = `
      <header class="home-title"><h1>Lucas Zhang</h1><p>Student and builder from Bucks County, PA. Everything is in the bag.</p></header>
      <nav class="home-items" aria-label="On the bag">
        <ul>${bagItems.map((b) => `<li><button type="button" data-item="${b.id}">${b.name}</button></li>`).join('')}</ul>
      </nav>
      <aside class="home-panel" hidden aria-live="polite" tabindex="-1"></aside>
      <div class="home-tip" hidden></div>
      <p class="home-hint">Drag to turn the bag · scroll or arrows to step through · click anything</p>`;
    host.append(this.overlay);
    this.panel = this.overlay.querySelector('.home-panel')!;
    this.tip = this.overlay.querySelector('.home-tip')!;

    this.frameHome();
    this.camera.position.copy(this.homePos);
    this.from.pos.copy(this.homePos); this.from.look.copy(this.homeLook);
    this.to.pos.copy(this.homePos); this.to.look.copy(this.homeLook);
    this.bind();
    this.resize();
    const first = new URLSearchParams(location.search).get('item') as ItemId | null;
    if (first && bagItems.some((b) => b.id === first)) this.openItem(first, false, true);
    this.loop();
  }

  async warm() {
    await this.atmos.ready;
    await this.renderer.compileAsync(this.scene, this.camera);
  }

  stats() {
    const ms = Array.from(this.frameMs).filter((v) => v > 0).sort((a, b) => a - b);
    const i = this.renderer.info.render;
    return { calls: i.calls, triangles: i.triangles, tier: this.tier, frameMedianMs: +(ms[ms.length >> 1] ?? 0).toFixed(2), open: this.open };
  }

  /** Screen position (CSS px) of an item's centre: for tests and recordings. */
  screenOf(id: ItemId) {
    const px = this.bag.proxies.find((m) => m.userData['item'] === id)!;
    const v = px.getWorldPosition(new Vector3()).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
  }

  // ---------- framing ----------
  /** The bag, clubs included, fills 75% of the frame height (phones: the width), a little right of centre. */
  private frameHome() {
    const box = new Box3().setFromObject(this.bag.root);
    const c = box.getCenter(new Vector3()), s = box.getSize(new Vector3());
    const v = Math.tan(MathUtils.degToRad(FOV85 / 2));
    const portrait = this.camera.aspect < 1;
    const d = portrait ? (Math.max(s.x, s.z) / 0.92) / 2 / (v * this.camera.aspect) : (s.y / 0.88) / 2 / v; // the box includes legs and hit proxies: this puts the visible bag at ~75%
    this.homeLook.copy(c);
    this.homePos.set(c.x + d * 0.08, c.y + 0.05, c.z + d); // level with the bag, a touch right
    // Slightly right of centre: shift the frame so the bag sits at ~56% of the width.
    this.homeShift = portrait ? 0 : -0.06;
  }
  private homeShift = 0;

  /** Close-up: the item fills ~55% of the frame height, seen from the home side (the pocket from above). */
  private frameItem(id: ItemId) {
    const g = this.bag.items[id];
    g.updateWorldMatrix(true, true);
    const box = new Box3().setFromObject(g);
    const c = box.getCenter(new Vector3()), s = box.getSize(new Vector3());
    const size = Math.max(s.y, id === 'clubs' ? s.x : Math.max(s.x, s.z) * 0.8, 0.04);
    const v = Math.tan(MathUtils.degToRad(FOV85 / 2));
    const portrait = this.camera.aspect < 1;
    const d = (size / (portrait ? 0.45 : 0.55)) / 2 / (portrait ? Math.min(v, v * this.camera.aspect * 1.6) : v);
    const dir = this.homePos.clone().sub(this.homeLook).setY(0).normalize();
    if (id === 'coins') dir.y = 1.1; // look down into the pocket
    else if (id === 'clubs' || id.startsWith('cover')) dir.y = 0.25;
    dir.normalize();
    return { pos: c.clone().addScaledVector(dir, d), look: c, shift: portrait ? 0 : 0.2, focus: d };
  }

  private tween(goal: { pos: Vector3; look: Vector3; shift: number; focus: number }, instant = false) {
    this.from.pos.copy(this.camera.position);
    this.from.look.copy(this.currentLook);
    this.from.shift = this.shift; this.from.focus = this.focusD;
    this.to.pos.copy(goal.pos); this.to.look.copy(goal.look); this.to.shift = goal.shift; this.to.focus = goal.focus;
    this.t = instant ? 1 : 0;
  }
  private currentLook = new Vector3();

  // ---------- items ----------
  openItem(id: ItemId, push = true, instant = false) {
    const item = bagItems.find((b) => b.id === id);
    if (!item) return;
    this.open = id;
    this.setHover(null, 0, 0);
    this.yawGoal = 0; // turn the bag back to face the camera
    this.tween(this.frameItem(id), instant);
    const links = item.links.map((l) => `<a href="${l.href}">${l.label}</a>`).join(' ');
    const play = id === 'cover-driver' ? '<button type="button" class="home-play" data-play>Take it to the tee</button>' : '';
    this.panel.innerHTML = `
      <p class="home-opens">${item.opens}</p>
      <h2>${item.name}</h2>
      <p>${item.body.replace(/\[([^\]]+)\]/g, '<span class="draft">[$1]</span>')}</p>
      ${links || play ? `<p class="home-links">${links}${play}</p>` : ''}
      <button type="button" class="home-back" data-back>Back to the bag <kbd>Esc</kbd></button>`;
    this.panel.hidden = false;
    this.overlay.classList.add('is-open');
    this.panel.focus({ preventScroll: true });
    if (push) history.pushState({ item: id }, '', `?item=${id}`);
  }

  closeItem(push = true) {
    if (!this.open) return;
    const was = this.open;
    this.open = null;
    this.panel.hidden = true;
    this.overlay.classList.remove('is-open');
    this.tween({ pos: this.homePos, look: this.homeLook, shift: this.homeShift, focus: this.homePos.distanceTo(this.homeLook) });
    if (push) history.pushState({}, '', location.pathname);
    this.overlay.querySelector<HTMLButtonElement>(`[data-item="${was}"]`)?.focus({ preventScroll: true });
  }

  private step(dir: 1 | -1) {
    const i = this.open ? bagItems.findIndex((b) => b.id === this.open) : dir > 0 ? -1 : bagItems.length;
    const j = i + dir;
    if (j < 0 || j >= bagItems.length) { this.closeItem(); return; }
    this.openItem(bagItems[j]!.id);
  }

  private pick(cx: number, cy: number): ItemId | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ptr.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ptr, this.camera);
    // The real meshes first (precise); the enlarged proxies only when the pointer misses everything.
    const real = this.ray.intersectObject(this.bag.root, true).filter((h) => !h.object.name.startsWith('hit_'));
    let o: Object3D | null = real[0]?.object ?? null;
    while (o && !o.userData['item']) o = o.parent;
    if (o) return o.userData['item'] as ItemId;
    const hits = this.ray.intersectObjects(this.bag.proxies, false);
    hits.sort((a, b) => (a.object.userData['volume'] as number) - (b.object.userData['volume'] as number));
    o = hits[0]?.object ?? null;
    return (o?.userData['item'] as ItemId | undefined) ?? null;
  }

  // ---------- input ----------
  private bind() {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      this.dragging = true; this.lastX = e.clientX; this.downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (this.dragging && !this.open) {
        const dx = e.clientX - this.lastX; this.lastX = e.clientX;
        this.yawGoal = MathUtils.clamp(this.yawGoal + dx * 0.006, -Math.PI / 3, Math.PI / 3);
      }
      if (e.pointerType === 'mouse') {
        const id = this.dragging ? null : this.pick(e.clientX, e.clientY);
        this.setHover(id, e.clientX, e.clientY);
      }
    });
    el.addEventListener('pointerup', (e) => {
      this.dragging = false;
      const dx = e.clientX - this.downAt.x, dy = e.clientY - this.downAt.y;
      const quick = performance.now() - this.downAt.t < 500;
      if (e.pointerType !== 'mouse' && quick && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { this.step(dx < 0 ? 1 : -1); return; } // swipe
      if (Math.hypot(dx, dy) > 6) return; // a drag, not a click
      const id = this.pick(e.clientX, e.clientY);
      if (id) this.openItem(id);
      else if (this.open) this.closeItem(); // click outside
    });
    el.addEventListener('pointerleave', () => this.setHover(null, 0, 0));
    let wheelAt = 0;
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const now = performance.now();
      if (now - wheelAt < 650 || Math.abs(e.deltaY) < 8) return;
      wheelAt = now;
      this.step(e.deltaY > 0 ? 1 : -1);
    }, { passive: false });
    this.keyHandler = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, dialog[open]')) return;
      if (e.key === 'Escape' && this.open) { e.preventDefault(); this.closeItem(); }
      else if ((e.key === 'ArrowRight' || e.key === 'ArrowDown') && !t.closest('a')) { e.preventDefault(); this.step(1); }
      else if ((e.key === 'ArrowLeft' || e.key === 'ArrowUp') && !t.closest('a')) { e.preventDefault(); this.step(-1); }
    };
    addEventListener('keydown', this.keyHandler);
    this.popHandler = () => {
      const id = new URLSearchParams(location.search).get('item') as ItemId | null;
      if (id && bagItems.some((b) => b.id === id)) this.openItem(id, false);
      else this.closeItem(false);
    };
    addEventListener('popstate', this.popHandler);
    this.overlay.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-item], [data-back], [data-play]');
      if (!b) return;
      if (b.dataset['item']) this.openItem(b.dataset['item'] as ItemId);
      else if (b.hasAttribute('data-back')) this.closeItem();
      else if (b.hasAttribute('data-play')) this.onPlay?.();
    });
    this.resizeHandler = () => this.resize();
    addEventListener('resize', this.resizeHandler);
    this.visHandler = () => (this.running = !document.hidden);
    document.addEventListener('visibilitychange', this.visHandler);
  }
  private keyHandler: (e: KeyboardEvent) => void = () => undefined;
  private popHandler: () => void = () => undefined;
  private resizeHandler: () => void = () => undefined;
  private visHandler: () => void = () => undefined;

  private setHover(id: ItemId | null, cx: number, cy: number) {
    if (id !== this.hovered) {
      if (this.hovered) this.bag.items[this.hovered].position.y -= 0.008;
      if (id) this.bag.items[id].position.y += 0.008; // lifts slightly
      this.hovered = id;
    }
    this.renderer.domElement.style.cursor = id ? 'pointer' : this.open ? 'default' : 'grab';
    const name = id ? bagItems.find((b) => b.id === id)?.name ?? '' : '';
    this.tip.textContent = name;
    this.tip.hidden = !name;
    this.tip.style.transform = `translate(${cx + 14}px, ${cy + 14}px)`;
  }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.renderer.setSize(w, h, false);
    this.post.setSize(w, h);
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
    this.grass.setView(this.camera.fov, h * this.renderer.getPixelRatio());
    this.frameHome();
    this.tween(this.open ? this.frameItem(this.open) : { pos: this.homePos, look: this.homeLook, shift: this.homeShift, focus: this.homePos.distanceTo(this.homeLook) }, true);
    this.atmos.refit();
  }

  // ---------- frame loop ----------
  private loop = (now?: number) => {
    this.raf = requestAnimationFrame(this.loop);
    this.clock.update(now);
    const raw = this.clock.getDelta();
    const dt = Math.min(raw, 1 / 20);
    if (!this.running) return;
    const time = this.clock.getElapsed();
    this.frameMs[this.frameI++ % 120] = raw * 1000;
    windUniforms.uTime.value = time;

    // Camera tween (0.9 s, one ease) between framings; focus follows.
    if (this.t < 1) this.t = Math.min(1, this.t + dt / 0.9);
    const k = ease(this.t);
    this.camera.position.lerpVectors(this.from.pos, this.to.pos, k);
    this.currentLook.lerpVectors(this.from.look, this.to.look, k);
    this.shift = MathUtils.lerp(this.from.shift, this.to.shift, k);
    this.focusD = MathUtils.lerp(this.from.focus, this.to.focus, k);
    this.camera.lookAt(this.currentLook);
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.camera.setViewOffset(w, h, this.shift * w, 0, w, h);
    this.post.focus(this.focusD, Math.max(0.25, this.focusD * 0.16));

    // Bag yaw: a heavy bag follows the drag with a little overshoot, then settles.
    this.yawVel += ((this.yawGoal - this.yaw) * 30 - this.yawVel * 7) * dt;
    this.yaw += this.yawVel * dt;
    this.bag.root.rotation.y = this.yaw;

    // Idle life: speaker, tag and towel sway in the same gust field as the course.
    const p = this.bag.root.position;
    const g = gustAt(p.x, p.z, time);
    for (const [o, rx, rz, amp] of this.bag.swingers) {
      o.rotation.z = rz + amp * (0.35 * Math.sin(time * 1.7 + amp * 40) + 0.65 * g * Math.sin(time * 0.9));
      o.rotation.x = rx + amp * 0.4 * Math.sin(time * 1.3 + amp * 17);
    }
    // The pig wobbles when the bag turns.
    const pig = this.bag.items['cover-driver'];
    pig.rotation.z = MathUtils.clamp(-this.yawVel * 0.06, -0.15, 0.15);

    this.camera.updateMatrixWorld();
    this.atmos.update(this.camera);
    this.post.grade(look.exposure, look.saturation);
    this.trees.update(this.camera.position);
    this.renderer.info.reset();
    this.post.render(dt);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    removeEventListener('keydown', this.keyHandler);
    removeEventListener('popstate', this.popHandler);
    removeEventListener('resize', this.resizeHandler);
    document.removeEventListener('visibilitychange', this.visHandler);
    this.post.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.overlay.remove();
  }
}
