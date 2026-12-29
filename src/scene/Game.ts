/**
 * Play No. 1. Choose a tee club from the bag (driver or 3i), aim, hit it,
 * watch it fly with real aerodynamics, then play the 60 and putt out.
 * Everything on the hole can be clicked: clubs, signs, coins, the flag.
 */
import {
  AdditiveBlending, AgXToneMapping, BufferAttribute, BufferGeometry, Timer, Color, Line, LineBasicMaterial,
  LineDashedMaterial, MathUtils, Mesh, MeshStandardMaterial, Object3D, PerspectiveCamera, Raycaster,
  RingGeometry, Scene, SphereGeometry, SRGBColorSpace, Vector2, Vector3, WebGLRenderer, PCFShadowMap,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { YD } from '../data/hole';
import { bag } from '../data/bag';
import { teeShots, pitch, type TeeKey } from '../data/shots';
import { simulate, type Shot } from './physics/ballFlight';
import { buildTerrain, heightAt, surfaceAt, type Surface } from './world/Terrain';
import { buildTrees } from './world/Trees';
import { buildAtmosphere } from './world/Atmosphere';
import { buildBag, type BagClub } from './actors/Bag';
import { buildFlag, buildTeePeg, buildSign, buildCoin, pinWorld } from './world/Props';

export interface GameData {
  projects: { slug: string; title: string; status: string; target: { x: number; d: number } }[];
  markers: { title: string; story: string; coin: string; position: { x: number; d: number } }[];
}

type Phase = 'choose' | 'address' | 'flight' | 'rest' | 'holed';
type View = 'play' | 'look' | 'map';

const BALL_R = 0.02135;
const fovFor = (mm: number) => MathUtils.radToDeg(2 * Math.atan(12 / mm));
const yd = (m: number) => m / YD;

interface Track { t: number[]; p: Vector3[]; flightEnd: number }

export class Game {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(fovFor(50), 1, 0.05, 6000);
  private clock = new Timer();
  private chaseOffset = new Vector3();
  private chasing = false;
  private controls: OrbitControls;
  private ray = new Raycaster();
  private pointer = new Vector2();
  private interactive: Object3D[] = [];
  private atmos: ReturnType<typeof buildAtmosphere>;
  private bagClubs: BagClub[];
  private flag: ReturnType<typeof buildFlag>;
  private ball: Mesh;
  private tracer: Line;
  private tracerPos: Float32Array;
  private tracerCol: Float32Array;
  private aimLine: Line;
  private landRing: Mesh;

  private phase: Phase = 'choose';
  private view: View = 'play';
  private tee: TeeKey | null = null;
  private aimDeg = 0;
  private strokes = 0;
  private ballPos = new Vector3();
  private track: Track | null = null;
  private trackT = 0;
  private trackStart = new Vector3();
  private hovered: Object3D | null = null;
  private hoverClub: string | null = null;
  private running = true;
  private wantsRender = true;
  /** Set by the page when photoreal footage covers the drive (shot 04). */
  onDrive: ((shot: Shot, settle: () => Promise<void>) => Promise<void>) | null = null;
  private trackPaused = false;
  private snap = false;

  // Camera springs (critically damped).
  private camPos = new Vector3();
  private camVel = new Vector3();
  private lookPos = new Vector3();
  private lookVel = new Vector3();
  private goalPos = new Vector3();
  private goalLook = new Vector3();
  private goalFov = fovFor(50);
  private omega = 3.2;

  constructor(private canvas: HTMLCanvasElement, private hud: HTMLElement, private data: GameData) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, matchMedia('(max-width: 720px)').matches ? 1.25 : 1.75));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = AgXToneMapping; // until the post chain lands
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;

    this.atmos = buildAtmosphere(this.scene, this.renderer);
    this.scene.add(buildTerrain(), buildTrees());

    // Ball on its tee.
    const teeGround = new Vector3(0, heightAt(0, 0), 0);
    this.ballPos.copy(teeGround).add(new Vector3(0, BALL_R + 0.02, 0));
    this.ball = new Mesh(new SphereGeometry(BALL_R, 24, 16), new MeshStandardMaterial({ color: '#f4f2ec', roughness: 0.35 }));
    this.ball.castShadow = true;
    this.ball.position.copy(this.ballPos);
    this.scene.add(this.ball, buildTeePeg(teeGround.clone().add(new Vector3(0, 0.02, 0))));

    // The bag, on its legs beside the ball.
    const b = buildBag();
    this.bagClubs = b.clubs;
    const bagAt = new Vector3(-1.25, 0, 0.7);
    b.root.position.set(bagAt.x, heightAt(bagAt.x, bagAt.z), bagAt.z);
    b.root.rotation.y = 0.5;
    this.scene.add(b.root);
    b.clubs.forEach((c) => c.root.traverse((o) => this.interactive.push(o)));

    this.flag = buildFlag();
    this.scene.add(this.flag.group);
    this.flag.group.traverse((o) => this.interactive.push(o));

    for (const p of data.projects) {
      const s = buildSign(p.target.x + 5, p.target.d - 3, p.title, `${Math.round(Math.hypot(p.target.x, p.target.d))} yd · project`, `/projects/${p.slug}`);
      this.scene.add(s);
      s.traverse((o) => this.interactive.push(o));
    }
    const card = buildSign(-46, 252, 'The card so far', 'Experience', '/experience');
    this.scene.add(card);
    card.traverse((o) => this.interactive.push(o));
    data.markers.forEach((m, i) => {
      const c = buildCoin(m.position.x, m.position.d, i);
      this.scene.add(c);
      this.interactive.push(c);
    });

    // Tracer: warm white, additive, tail fades over 1.2 s.
    const N = 4096;
    this.tracerPos = new Float32Array(N * 3);
    this.tracerCol = new Float32Array(N * 3);
    const tg = new BufferGeometry();
    tg.setAttribute('position', new BufferAttribute(this.tracerPos, 3));
    tg.setAttribute('color', new BufferAttribute(this.tracerCol, 3));
    tg.setDrawRange(0, 0);
    this.tracer = new Line(tg, new LineBasicMaterial({ vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, fog: false }));
    this.tracer.frustumCulled = false;
    this.scene.add(this.tracer);

    // Aim preview: dashed line to the predicted landing spot, and a ring there.
    const ag = new BufferGeometry().setFromPoints([new Vector3(), new Vector3()]);
    this.aimLine = new Line(ag, new LineDashedMaterial({ color: '#f6f1e7', dashSize: 2, gapSize: 1.5, transparent: true, opacity: 0.8, depthWrite: false, fog: false }));
    this.aimLine.frustumCulled = false;
    this.landRing = new Mesh(new RingGeometry(2.2, 2.6, 40).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: '#f6f1e7', emissive: new Color('#f6f1e7'), emissiveIntensity: 0.6, transparent: true, opacity: 0.85, depthWrite: false }));
    this.aimLine.visible = this.landRing.visible = false;
    this.scene.add(this.aimLine, this.landRing);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enabled = false;
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.49;

    this.setGoalChoose();
    this.camPos.copy(this.goalPos);
    this.lookPos.copy(this.goalLook);
    this.bindInput();
    this.resize();
    addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => (this.running = !document.hidden));
    document.addEventListener('panel-change', (e) => (this.wantsRender = !(e as CustomEvent<{ open: boolean }>).detail.open));
    this.updateHud();
    this.loop();
  }

  async warm() {
    await this.renderer.compileAsync(this.scene, this.camera);
  }

  // ---------- camera goals ----------
  private setGoalChoose() {
    const g = this.ballPos;
    if (this.camera.aspect < 1) {
      // Portrait: step back so the bag and the ball share the frame.
      this.goalPos.set(g.x + 0.1, g.y + 2.3, g.z + 8.2);
      this.goalLook.set(g.x - 0.62, g.y + 0.35, g.z + 0.35);
    } else {
      this.goalPos.set(g.x + 1.5, g.y + 1.35, g.z + 3.6);
      this.goalLook.set(g.x - 0.55, g.y + 0.45, g.z - 0.6);
    }
    this.goalFov = fovFor(35);
  }
  private aimDir() {
    const base = this.tee ? teeShots[this.tee].shot.startDeg : 0;
    const a = MathUtils.degToRad(base + this.aimDeg + 4); // look a touch right of the start line
    return new Vector3(Math.sin(a), 0, -Math.cos(a));
  }
  private setGoalAddress() {
    const dir = this.aimDir();
    const right = new Vector3(-dir.z, 0, dir.x);
    this.goalPos.copy(this.ballPos).addScaledVector(dir, -4.2).addScaledVector(right, 0.35).add(new Vector3(0, 1.4, 0));
    this.goalLook.copy(this.ballPos).addScaledVector(dir, 60).add(new Vector3(0, this.camera.aspect < 1 ? -1.5 : 4, 0));
    this.goalFov = fovFor(35);
  }
  private setGoalRest() {
    const pinP = pinWorld();
    const to = pinP.clone().sub(this.ballPos).setY(0).normalize();
    const dist = this.ballPos.distanceTo(pinP);
    this.goalPos.copy(this.ballPos).addScaledVector(to, -Math.min(5, 3.2 + dist * 0.05)).add(new Vector3(0, 1.1 + Math.min(dist * 0.02, 1), 0));
    if (dist < 14) this.goalLook.copy(pinP).add(new Vector3(0, 0.4, 0));
    else this.goalLook.copy(this.ballPos).addScaledVector(to, 14).add(new Vector3(0, 0.3, 0));
    this.goalFov = fovFor(35);
  }
  private setGoalMap() {
    // Frame the whole hole, tee to the house beyond the green.
    const cx = -28, cz = -158, len = 400, wid = 200;
    const fov = fovFor(30);
    const v = Math.tan(MathUtils.degToRad(fov / 2));
    const landscape = this.camera.aspect > 1;
    const along = landscape ? v * this.camera.aspect : v; // the hole runs along the long screen axis
    const across = landscape ? v : v * this.camera.aspect;
    const h = Math.max(len / 2 / along, wid / 2 / across);
    this.goalPos.set(cx, h, cz);
    this.goalLook.set(cx, 0, cz - 0.01);
    this.goalFov = fov;
  }

  // ---------- shots ----------
  private flight(shot: Shot, from: Vector3) {
    const ground = new Vector3(from.x, heightAt(from.x, from.z), from.z);
    const path = simulate(shot, (x, z) => heightAt(x + ground.x, z + ground.z) - ground.y);
    return { path, ground };
  }

  private predict() {
    if (!this.tee) return;
    const s = { ...teeShots[this.tee].shot, startDeg: teeShots[this.tee].shot.startDeg + this.aimDeg };
    const { path, ground } = this.flight(s, this.ballPos);
    const land = path[path.length - 1]!.p.clone().add(ground);
    const pos = this.aimLine.geometry.attributes['position'] as BufferAttribute;
    pos.setXYZ(0, this.ballPos.x, this.ballPos.y + 0.05, this.ballPos.z);
    pos.setXYZ(1, land.x, land.y + 0.15, land.z);
    pos.needsUpdate = true;
    this.aimLine.computeLineDistances();
    this.landRing.position.copy(land).add(new Vector3(0, 0.12, 0));
    const surf = surfaceAt(yd(land.x), yd(-land.z));
    this.say(`${teeShots[this.tee].label}: carries about ${Math.round(yd(Math.hypot(land.x, land.z)))} yd, lands ${surfLabel(surf)}.`);
  }

  /** Flight, then two bounces and a release (restitution 0.35, 0.2; rolling friction 0.18). */
  private buildTrack(shot: Shot, from: Vector3, check = false): Track {
    const { path, ground } = this.flight(shot, from);
    const t: number[] = [], p: Vector3[] = [];
    for (const s of path) { t.push(s.t); p.push(s.p.clone().add(ground)); }
    const flightEnd = t[t.length - 1]!;
    const pos = p[p.length - 1]!.clone();
    const v = path[path.length - 1]!.v.clone();
    const dt = 1 / 120, g = 9.81;
    let time = flightEnd, bounces = 0, rolling = false;
    const rest = [0.35, 0.2];
    for (let i = 0; i < 120 * 20; i++) {
      const surf = surfaceAt(yd(pos.x), yd(-pos.z));
      const gy = heightAt(pos.x, pos.z) + BALL_R;
      if (!rolling) {
        if (pos.y <= gy + 1e-3 && v.y <= 0) {
          if (surf === 'sand') break; // plugs
          if (bounces < 2 && Math.abs(v.y) > 0.8) {
            v.y = -v.y * rest[bounces]!;
            const keep = check && bounces === 0 ? 0.15 : surf === 'rough' || surf === 'forest' ? 0.2 : bounces === 0 ? 0.3 : 0.5;
            v.x *= keep; v.z *= keep;
            bounces++;
          } else { rolling = true; v.y = 0; }
        }
        if (!rolling) { v.y -= g * dt; pos.addScaledVector(v, dt); pos.y = Math.max(pos.y, gy); }
      }
      if (rolling) {
        const mu = surf === 'green' || surf === 'fringe' ? 0.13 : surf === 'fairway' || surf === 'tee' ? 0.18 : surf === 'cut' ? 0.3 : 0.6;
        const sp = Math.hypot(v.x, v.z);
        const ns = sp - mu * g * dt;
        if (ns <= 0.03 || surf === 'sand') break;
        v.x *= ns / sp; v.z *= ns / sp;
        pos.x += v.x * dt; pos.z += v.z * dt;
        pos.y = heightAt(pos.x, pos.z) + BALL_R;
      }
      time += dt;
      t.push(time);
      p.push(pos.clone());
    }
    return { t, p, flightEnd };
  }

  private startTrack(track: Track) {
    this.track = track;
    this.trackT = 0;
    this.trackStart.copy(this.ballPos);
    this.phase = 'flight';
    this.aimLine.visible = this.landRing.visible = false;
    (this.tracer.geometry as BufferGeometry).setDrawRange(0, 0);
    this.updateHud();
  }

  hit() {
    if (this.phase === 'address' && this.tee) {
      const s = { ...teeShots[this.tee].shot, startDeg: teeShots[this.tee].shot.startDeg + this.aimDeg };
      this.strokes = 1;
      this.startTrack(this.buildTrack(s, this.ballPos));
      this.say('');
      if (this.tee === 'driver' && this.onDrive) {
        // The footage plays the swing and flight; the live ball waits, then
        // lands at rest under the fog before the dissolve back.
        this.trackPaused = true;
        const settle = async () => { this.settleFlight(); await this.nextFrame(); };
        this.onDrive(s, settle).catch(() => undefined).finally(() => this.settleFlight());
      }
    } else if (this.phase === 'rest') {
      this.next();
    }
  }

  /** The next shot from wherever the ball lies: a wedge, or the putter on the green. */
  next() {
    if (this.phase !== 'rest') return;
    const pinP = pinWorld();
    const dx = pinP.x - this.ballPos.x, dz = pinP.z - this.ballPos.z;
    const dist = Math.hypot(dx, dz);
    const surf = surfaceAt(yd(this.ballPos.x), yd(-this.ballPos.z));
    this.strokes++;
    if (surf === 'green' || (surf === 'fringe' && dist < 12)) {
      // Putt: a smooth roll toward the cup. Short ones drop; long ones lag close.
      const holes = dist < 4.5;
      const end = holes ? pinP.clone() : pinP.clone().addScaledVector(new Vector3(-dx, 0, -dz).normalize(), 0.5 + Math.min(dist * 0.04, 0.6));
      const dur = 1.2 + dist * 0.18;
      const t: number[] = [], p: Vector3[] = [];
      for (let i = 0; i <= 120 * dur; i++) {
        const u = i / (120 * dur);
        const e = 1 - (1 - u) * (1 - u);
        const q = this.ballPos.clone().lerp(end, e);
        q.y = heightAt(q.x, q.z) + BALL_R - (holes && u > 0.97 ? 0.05 : 0);
        t.push(i / 120); p.push(q);
      }
      this.startTrack({ t, p, flightEnd: 0 });
      return;
    }
    // Wedge: aim at the pin and choose speed so it lands a few yards short and checks.
    const startDeg = MathUtils.radToDeg(Math.atan2(dx, -dz));
    const want = dist - 3 * YD;
    let lo = 20, hi = 120, best = pitch.mph;
    const launch = yd(dist) > 70 ? 32 : 50;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      const { path } = this.flight({ ...pitch, mph: mid, launchDeg: launch, startDeg }, this.ballPos);
      const l = path[path.length - 1]!.p;
      const carry = Math.hypot(l.x, l.z);
      best = mid;
      if (carry < want) lo = mid; else hi = mid;
    }
    this.startTrack(this.buildTrack({ ...pitch, mph: best, launchDeg: launch, startDeg }, this.ballPos, true));
  }

  /** Jump the current flight to rest and cut the camera there. */
  settleFlight() {
    this.trackPaused = false;
    if (this.phase !== 'flight' || !this.track) return;
    this.trackT = this.track.t[this.track.t.length - 1]! + 0.4;
    this.snap = true;
  }

  /** Resolves after the next rendered frame. */
  nextFrame() {
    return new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  }

  retee() {
    this.ballPos.set(0, heightAt(0, 0) + BALL_R + 0.02, 0);
    this.ball.position.copy(this.ballPos);
    this.track = null;
    this.strokes = 0;
    this.aimDeg = 0;
    (this.tracer.geometry as BufferGeometry).setDrawRange(0, 0);
    this.phase = this.tee ? 'address' : 'choose';
    if (this.tee) { this.setGoalAddress(); this.aimLine.visible = this.landRing.visible = true; this.predict(); }
    else this.setGoalChoose();
    this.setView('play');
    this.updateHud();
  }

  selectTee(k: TeeKey) {
    if (this.phase !== 'choose' && this.phase !== 'address') return;
    this.tee = k;
    this.phase = 'address';
    this.aimDeg = 0;
    this.setGoalAddress();
    this.aimLine.visible = this.landRing.visible = true;
    this.predict();
    this.updateHud();
  }

  aim(deltaDeg: number) {
    if (this.phase !== 'address') return;
    this.aimDeg = MathUtils.clamp(this.aimDeg + deltaDeg, -12, 12);
    this.setGoalAddress();
    this.predict();
    this.updateHud();
  }

  backToBag() {
    if (this.phase !== 'address') return;
    this.phase = 'choose';
    this.aimLine.visible = this.landRing.visible = false;
    this.setGoalChoose();
    this.updateHud();
  }

  setView(v: View) {
    this.view = this.view === v && v !== 'play' ? 'play' : v;
    this.controls.enabled = this.view === 'look';
    if (this.view === 'look') {
      this.controls.target.copy(this.phase === 'choose' ? this.goalLook : this.ballPos);
      this.camera.up.set(0, 1, 0);
    }
    if (this.view === 'map') this.setGoalMap();
    const fog = this.scene.fog as { density: number } | null;
    if (fog) fog.density = this.view === 'map' ? 0 : 0.0045;
    if (this.view === 'play') this.restoreGoal();
    this.updateHud();
  }
  private restoreGoal() {
    this.camera.up.set(0, 1, 0);
    if (this.phase === 'choose') this.setGoalChoose();
    else if (this.phase === 'address') this.setGoalAddress();
    else if (this.phase === 'rest' || this.phase === 'holed') this.setGoalRest();
  }

  // ---------- input ----------
  private bindInput() {
    const el = this.canvas;
    let downAt = { x: 0, y: 0 };
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.pick(e.clientX, e.clientY);
    });
    el.addEventListener('pointerdown', (e) => (downAt = { x: e.clientX, y: e.clientY }));
    el.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) return; // a drag, not a click
      const r = el.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.pick(e.clientX, e.clientY);
      this.activate();
    });
    el.addEventListener('pointerleave', () => this.setHover(null, 0, 0));

    addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, dialog[open]')) return;
      const onButton = t.closest('button, a');
      switch (e.key) {
        case '1': this.selectTee('driver'); break;
        case '2': this.selectTee('dhy'); break;
        case 'ArrowLeft': if (this.phase === 'address') { e.preventDefault(); this.aim(-1); } break;
        case 'ArrowRight': if (this.phase === 'address') { e.preventDefault(); this.aim(1); } break;
        case ' ': if (!onButton) { e.preventDefault(); this.hit(); } break;
        case 'm': case 'M': this.setView('map'); break;
        case 'l': case 'L': this.setView('look'); break;
        case 'r': case 'R': this.retee(); break;
        case 'Escape': if (this.view !== 'play') this.setView('play'); break;
      }
    });

    this.hud.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!b) return;
      const act = b.dataset['act'];
      if (act === 'driver' || act === 'dhy') this.selectTee(act);
      else if (act === 'aim-left') this.aim(-1);
      else if (act === 'aim-right') this.aim(1);
      else if (act === 'hit') this.hit();
      else if (act === 'retee') this.retee();
      else if (act === 'bag') this.backToBag();
      else if (act === 'look') this.setView('look');
      else if (act === 'map') this.setView('map');
      else if (act === 'play') this.setView('play');
    });
  }

  private pick(cx: number, cy: number) {
    this.ray.setFromCamera(this.pointer, this.camera);
    const hit = this.ray.intersectObjects(this.interactive, false)[0];
    this.setHover(hit ? hit.object : null, cx, cy);
  }

  private setHover(o: Object3D | null, cx: number, cy: number) {
    this.hovered = o;
    const tip = this.hud.querySelector<HTMLElement>('[data-tip]');
    const club = o?.userData['club'] as string | undefined;
    this.hoverClub = club ?? null;
    this.canvas.style.cursor = o ? 'pointer' : this.view === 'look' ? 'grab' : 'default';
    if (!tip) return;
    let label = '';
    if (club) {
      const c = bag.find((b) => b.slug === club)!;
      const teeable = club === 'driver' || club === 'super-dhy';
      label = `${c.name}${teeable && (this.phase === 'choose' || this.phase === 'address') ? ' · click to tee off with it' : ''}`;
    } else if (o?.userData['href']) label = `${o.userData['label']} · open`;
    else if (o?.userData['kind'] === 'flag') label = 'The pin · No. 1';
    else if (o?.userData['marker'] !== undefined) label = this.data.markers[o.userData['marker'] as number]?.title ?? '';
    tip.textContent = label;
    tip.hidden = !label;
    tip.style.transform = `translate(${cx + 14}px, ${cy + 14}px)`;
  }

  private activate() {
    const o = this.hovered;
    if (!o) return;
    const club = o.userData['club'] as string | undefined;
    if (club) {
      const c = bag.find((b) => b.slug === club)!;
      if (club === 'driver') this.selectTee('driver');
      else if (club === 'super-dhy') this.selectTee('dhy');
      this.caption(c.name, [c.setup, c.visual].filter(Boolean).join(' · '), c.why);
      return;
    }
    const href = o.userData['href'] as string | undefined;
    if (href) {
      document.dispatchEvent(new CustomEvent('open-panel', { detail: { href } }));
      return;
    }
    if (o.userData['kind'] === 'flag') {
      const d = yd(this.ballPos.distanceTo(pinWorld()));
      this.caption('No. 1', `Par 4 · 328 yards from the blues · dogleg right`, `${Math.round(d)} yards from your ball.`);
      return;
    }
    const mi = o.userData['marker'] as number | undefined;
    if (mi !== undefined) {
      const m = this.data.markers[mi]!;
      this.caption(m.title, m.coin, m.story);
    }
  }

  // ---------- HUD ----------
  private say(msg: string) {
    const el = this.hud.querySelector('[data-msg]');
    if (el) el.textContent = msg;
  }
  private caption(title: string, spec: string, line: string) {
    const el = this.hud.querySelector<HTMLElement>('[data-caption]');
    if (!el) return;
    el.hidden = false;
    el.querySelector('[data-cap-title]')!.textContent = title;
    el.querySelector('[data-cap-spec]')!.textContent = spec;
    el.querySelector('[data-cap-line]')!.textContent = line;
  }
  private updateHud() {
    const h = this.hud;
    h.dataset['phase'] = this.phase;
    h.dataset['view'] = this.view;
    const toPin = Math.round(yd(this.ballPos.distanceTo(pinWorld())));
    const set = (sel: string, txt: string) => { const e = h.querySelector(sel); if (e) e.textContent = txt; };
    set('[data-to-pin]', `${toPin}`);
    set('[data-strokes]', `${this.strokes}`);
    set('[data-club]', this.tee && this.phase === 'address' ? `${teeShots[this.tee].label} · ${teeShots[this.tee].club}` : this.phase === 'choose' ? 'Choose a club from the bag' : '');
    set('[data-aim]', this.aimDeg === 0 ? 'Straight' : `${Math.abs(this.aimDeg)}° ${this.aimDeg < 0 ? 'left' : 'right'}`);
    h.querySelectorAll<HTMLButtonElement>('[data-act="driver"],[data-act="dhy"]').forEach((b) => b.setAttribute('aria-pressed', String(this.tee === b.dataset['act'])));
    const next = h.querySelector<HTMLElement>('[data-act="hit"]');
    if (next) {
      const surf = surfaceAt(yd(this.ballPos.x), yd(-this.ballPos.z));
      next.textContent = this.phase === 'address' ? 'Hit it' : this.phase === 'rest' ? (surf === 'green' || surf === 'fringe' ? 'Putt' : toPin <= 60 ? `${toPin} yards. The 60.` : `${toPin} yards. Wedge.`) : 'Hit it';
      (next as HTMLButtonElement).disabled = !(this.phase === 'address' || this.phase === 'rest');
    }
    if (this.phase === 'holed') {
      const names: Record<number, string> = { 1: 'Ace', 2: 'Eagle', 3: 'Birdie', 4: 'Par', 5: 'Bogey' };
      this.say(`In the hole in ${this.strokes}. ${names[this.strokes] ?? `${this.strokes - 4} over`}.`);
    } else if (this.phase === 'rest') {
      const surf = surfaceAt(yd(this.ballPos.x), yd(-this.ballPos.z));
      this.say(`${cap(surfLabel(surf))}, ${toPin} ${toPin === 1 ? 'yard' : 'yards'} to the pin.`);
    } else if (this.phase === 'choose') {
      this.say('Your bag is on the tee. Pick the driver or the 3i.');
    }
  }

  // ---------- frame loop ----------
  private resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
    if (this.view === 'map') this.setGoalMap();
    else if (this.view === 'play' && this.phase !== 'flight') this.restoreGoal();
  }

  private loop = (now?: number) => {
    requestAnimationFrame(this.loop);
    this.clock.update(now);
    const dt = Math.min(this.clock.getDelta(), 1 / 20);
    if (!this.running || !this.wantsRender) return;
    const time = this.clock.getElapsed();
    this.stepTrack(dt);

    // Hovered club lifts 12 cm out of the bag.
    for (const c of this.bagClubs) {
      const lift = this.hoverClub === c.club.slug || (this.tee && teeShots[this.tee].slug === c.club.slug && this.phase !== 'choose') ? 0.12 : 0;
      c.root.position.y += (c.rest.y + lift - c.root.position.y) * Math.min(1, dt * 10);
    }

    const gust = 0.5 + 0.5 * Math.sin(time * 0.7) * Math.sin(time * 0.23 + 1);
    this.flag.wave(time, gust);

    // Camera.
    if (this.view === 'look') {
      this.controls.update();
    } else {
      if (this.phase === 'flight') this.flightCamera(dt);
      const w = this.omega;
      const spring = (x: Vector3, v: Vector3, goal: Vector3) => {
        const ax = (goal.x - x.x) * w * w - 2 * w * v.x;
        const ay = (goal.y - x.y) * w * w - 2 * w * v.y;
        const az = (goal.z - x.z) * w * w - 2 * w * v.z;
        v.x += ax * dt; v.y += ay * dt; v.z += az * dt;
        x.addScaledVector(v, dt);
      };
      spring(this.camPos, this.camVel, this.goalPos);
      spring(this.lookPos, this.lookVel, this.goalLook);
      // Never let the camera go under the ground.
      this.camPos.y = Math.max(this.camPos.y, heightAt(this.camPos.x, this.camPos.z) + 0.5);
      this.camera.position.copy(this.camPos);
      if (this.view === 'map') this.camera.up.set(this.camera.aspect > 1 ? -1 : 0, 0, this.camera.aspect > 1 ? 0 : -1);
      this.camera.lookAt(this.lookPos);
      this.camera.fov += (this.goalFov - this.camera.fov) * Math.min(1, dt * 3);
      this.camera.updateProjectionMatrix();
    }

    // Ball never draws smaller than 2.5 px across.
    const dist = this.camera.position.distanceTo(this.ball.position);
    const pxPerM = this.renderer.domElement.height / (2 * Math.tan(MathUtils.degToRad(this.camera.fov / 2)) * dist);
    this.ball.scale.setScalar(Math.max(1, 1.25 / (BALL_R * pxPerM)));

    this.atmos.follow(this.view === 'map' ? new Vector3(-20, 0, -150) : this.ball.position);
    this.renderer.render(this.scene, this.camera);
  };

  private flightCamera(dt: number) {
    if (!this.track) return;
    const t = this.trackT, b = this.ball.position;
    const land = this.track.p[this.track.p.length - 1]!;
    const fe = this.track.flightEnd;
    const vel = this.velocityAt(t);
    const dirH = vel.clone().setY(0);
    if (dirH.lengthSq() < 1e-4) dirH.copy(this.aimDir()); else dirH.normalize();
    if (fe === 0) {
      // Putt: low and behind the ball.
      this.goalPos.copy(b).addScaledVector(dirH, -3).add(new Vector3(0, 1.1, 0));
      this.goalLook.copy(b);
      this.chasing = false;
      return;
    }
    const long = fe > 4;
    if (long && t < 1.3) {
      // B: hold the address position and tilt up with the ball.
      this.goalLook.copy(b);
      this.lookPos.copy(b);
      this.goalFov = fovFor(35);
      this.chasing = false;
    } else if (long && t < fe - 1.6) {
      // C: trail ~9 m behind and 3 m below the ball, 28 mm. The camera rides
      // with the ball (no spring lag at 70 m/s); only the offset is smoothed.
      const want = dirH.clone().multiplyScalar(-9).add(new Vector3(0, -3, 0));
      if (!this.chasing) { this.chaseOffset.copy(this.camPos).sub(b); this.chasing = true; }
      this.chaseOffset.lerp(want, 1 - Math.exp(-dt * 3.5));
      this.camPos.copy(b).add(this.chaseOffset);
      this.camPos.y = Math.max(this.camPos.y, heightAt(this.camPos.x, this.camPos.z) + 2);
      this.camVel.set(0, 0, 0);
      this.goalPos.copy(this.camPos);
      this.goalLook.copy(b);
      this.lookPos.copy(b);
      this.goalFov = fovFor(28);
    } else {
      // D: settle ahead of the landing area, low, 40 mm. The ball drops into
      // frame and releases toward the lens.
      if (this.chasing) { this.camVel.copy(vel).multiplyScalar(0.6); this.chasing = false; }
      const ahead = land.clone().addScaledVector(dirH, 34);
      this.goalPos.set(ahead.x + dirH.z * 6, heightAt(ahead.x, ahead.z) + 3, ahead.z - dirH.x * 6);
      this.goalLook.copy(land).lerp(b, 0.12);
      this.goalFov = fovFor(40);
    }
  }

  private velocityAt(t: number) {
    const tr = this.track!;
    const i = this.indexAt(t);
    const j = Math.min(i + 1, tr.p.length - 1);
    const dt = Math.max(tr.t[j]! - tr.t[i]!, 1e-4);
    return tr.p[j]!.clone().sub(tr.p[i]!).divideScalar(dt);
  }
  private indexAt(t: number) {
    const tr = this.track!.t;
    let lo = 0, hi = tr.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (tr[m]! <= t) lo = m; else hi = m - 1; }
    return lo;
  }

  private stepTrack(dt: number) {
    if (this.phase !== 'flight' || !this.track || this.trackPaused) return;
    this.trackT += dt; // real time, never scrubbed
    const tr = this.track;
    const end = tr.t[tr.t.length - 1]!;
    const i = this.indexAt(Math.min(this.trackT, end));
    const j = Math.min(i + 1, tr.p.length - 1);
    const f = tr.t[j]! > tr.t[i]! ? (this.trackT - tr.t[i]!) / (tr.t[j]! - tr.t[i]!) : 0;
    this.ball.position.lerpVectors(tr.p[i]!, tr.p[j]!, MathUtils.clamp(f, 0, 1));

    // Tracer over the airborne part only, fading over 1.2 s.
    if (tr.flightEnd > 0) {
      const step = 4;
      const n = Math.min(Math.floor(i / step), this.tracerPos.length / 3 - 1);
      for (let k = 0; k <= n; k++) {
        const s = Math.min(k * step, i);
        const q = tr.p[s]!;
        this.tracerPos.set([q.x, q.y, q.z], k * 3);
        const age = this.trackT - tr.t[s]!;
        const a = tr.t[s]! <= tr.flightEnd ? Math.max(0.1, 1 - age / 1.2) * 0.9 : 0;
        this.tracerCol.set([a, a * 0.93, a * 0.82], k * 3);
      }
      const g = this.tracer.geometry as BufferGeometry;
      g.setDrawRange(0, n + 1);
      g.attributes['position']!.needsUpdate = true;
      g.attributes['color']!.needsUpdate = true;
    }

    if (this.trackT >= end + 0.4) {
      this.ballPos.copy(tr.p[tr.p.length - 1]!);
      this.ball.position.copy(this.ballPos);
      const holed = this.ballPos.distanceTo(pinWorld()) < 0.1;
      this.phase = holed ? 'holed' : 'rest';
      this.setGoalRest();
      if (this.snap) {
        this.snap = false;
        this.camPos.copy(this.goalPos);
        this.lookPos.copy(this.goalLook);
        this.camVel.set(0, 0, 0);
        this.lookVel.set(0, 0, 0);
        this.camera.fov = this.goalFov;
      }
      this.updateHud();
    }
  }
}

function surfLabel(s: Surface) {
  return ({ tee: 'on the tee box', fairway: 'on the fairway', cut: 'in the first cut', rough: 'in the rough', green: 'on the green', fringe: 'on the fringe', sand: 'in a bunker', path: 'on the cart path', forest: 'in the trees' } as const)[s];
}

const cap = (t: string) => t[0]!.toUpperCase() + t.slice(1);

/** WebGL2 available? */
export function canPlay() {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}
