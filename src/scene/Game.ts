/**
 * Play No. 1. Choose a tee club (driver or the DHy 18°), aim, hit it,
 * watch it fly with real aerodynamics, then play the 60 and putt out.
 * Everything on the hole can be clicked: clubs, signs, coins, the flag.
 */
import {
  AdditiveBlending, NoToneMapping, BufferAttribute, BufferGeometry, Timer, Color, Line, LineBasicMaterial,
  LineDashedMaterial, MathUtils, Mesh, MeshStandardMaterial, Object3D, PerspectiveCamera, Raycaster,
  DoubleSide, PlaneGeometry, RingGeometry, Scene, SphereGeometry, SRGBColorSpace, Vector2, Vector3, WebGLRenderer, PCFShadowMap,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { YD } from '../data/hole';
import { bag } from '../data/bag';
import { teeShots, pitch, type TeeKey } from '../data/shots';
import { simulate, type Shot } from './physics/ballFlight';
import { buildTerrain, course, heightAt, surfaceAt, type Surface } from './world/Terrain';
import { buildTrees } from './world/Trees';
import { airAll, buildAtmosphere } from './world/Atmosphere';
import { buildGrass } from './world/Grass';
import { gustAt, windUniforms } from './world/Wind';
import { Post, type Tier } from './post/Post';
import { TREE_TIERS } from './world/Trees';
import { buildFlag, buildTeePeg, buildSign, buildCoin, pinWorld } from './world/Props';
import { look, onLook, setLook } from './look';

export type ShotName = 'tee' | 'landing' | 'approach' | 'green';

export interface GameData {
  projects: { slug: string; title: string; status: string; target: { x: number; d: number } }[];
  markers: { title: string; story: string; coin: string; position: { x: number; d: number } }[];
}

type Phase = 'choose' | 'address' | 'flight' | 'rest' | 'holed';
type View = 'play' | 'look' | 'map';

const BALL_R = 0.02135;
const fovFor = (mm: number) => MathUtils.radToDeg(2 * Math.atan(12 / mm));
const yd = (m: number) => m / YD;
/**
 * A sign stands in the rough or first cut beside the play, never on a green,
 * tee, bunker, path or fairway: the nearest such spot (yards) to the one asked
 * for, with a 2.5 yd clear ring so the post is not on an edge.
 */
function signSpot(x: number, d: number): [number, number] {
  const okAt = (px: number, pd: number) => {
    const s = surfaceAt(px, pd);
    return s === 'rough' || s === 'cut';
  };
  const clear = (px: number, pd: number) => {
    if (!okAt(px, pd)) return false;
    for (let k = 0; k < 8; k++) if (!okAt(px + 2.5 * Math.cos(k * 0.785), pd + 2.5 * Math.sin(k * 0.785))) return false;
    return true;
  };
  for (let r = 0; r < 40; r += 1) {
    for (let k = 0, n = Math.max(1, Math.round(r * 6)); k < n; k++) {
      const a = (k / n) * Math.PI * 2, px = x + r * Math.cos(a), pd = d + r * Math.sin(a);
      if (clear(px, pd)) return [px, pd];
    }
  }
  return [x, d];
}

interface Track { t: number[]; p: Vector3[]; flightEnd: number }

export class Game {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(40, 1, 0.1, 6000);
  private clock = new Timer();
  private chaseOffset = new Vector3();
  private chasing = false;
  private controls: OrbitControls;
  private ray = new Raycaster();
  private pointer = new Vector2();
  private interactive: Object3D[] = [];
  private atmos: ReturnType<typeof buildAtmosphere>;
  private post: Post;
  private grass: ReturnType<typeof buildGrass>;
  private trees: ReturnType<typeof buildTrees>;
  private tier: Tier;
  private dpr = 1;
  private maxDpr = 1.75;
  private probe = new Float32Array(60);
  private probeN = -1; // -1 until warm() resolves
  private adaptT = 0;
  private adaptN = 0;
  private stable = 0;
  private flagAt = new Vector3();
  private frameMs = new Float32Array(120);
  private frameI = 0;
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
  private running = true;
  private wantsRender = true;
  /** Set by the page when photoreal footage covers the drive (shot 04). */
  onDrive: ((shot: Shot, settle: () => Promise<void>) => Promise<void>) | null = null;
  private trackPaused = false;
  private snap = false;
  /** ?freeze=1: fixed time and wind, camera snapped, no easing (shot sheets). */
  private freeze = false;
  private shot: ShotName | null = null;
  setLook = setLook;

  // Camera springs (critically damped).
  private camPos = new Vector3();
  private camVel = new Vector3();
  private lookPos = new Vector3();
  private lookVel = new Vector3();
  private goalPos = new Vector3();
  private goalLook = new Vector3();
  private goalFov = 40;
  private fitFov = 0;
  private omega = 3.2;

  constructor(private canvas: HTMLCanvasElement, private hud: HTMLElement, private data: GameData) {
    // Start from a guess, then measure 60 warm-up frames and settle the tier.
    const small = matchMedia('(max-width: 720px), (pointer: coarse)').matches;
    this.tier = small ? 'low' : 'high';
    this.maxDpr = 1.5;
    this.dpr = Math.min(devicePixelRatio, small ? 1.25 : 1.5);
    // MSAA off: SMAA runs in the post chain. Tone mapping happens once, in post.
    this.renderer = new WebGLRenderer({ canvas, antialias: false, stencil: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.info.autoReset = false;

    this.atmos = buildAtmosphere(this.scene, this.renderer, this.camera, { small });
    const terrain = buildTerrain(small ? 160 : 288);
    this.grass = buildGrass(terrain.field, this.tier, this.renderer);
    this.trees = buildTrees(this.tier);
    this.scene.add(terrain.mesh, ...this.grass.meshes, this.trees.group);
    this.trees.update(new Vector3(0, 0, 0), true);

    // Ball on its tee.
    const teeGround = new Vector3(0, heightAt(0, 0), 0);
    this.ballPos.copy(teeGround).add(new Vector3(0, BALL_R + 0.02, 0));
    this.ball = new Mesh(new SphereGeometry(BALL_R, 24, 16), new MeshStandardMaterial({ color: '#f4f2ec', roughness: 0.35 }));
    this.ball.castShadow = true;
    this.ball.position.copy(this.ballPos);
    this.scene.add(this.ball, buildTeePeg(teeGround.clone().add(new Vector3(0, 0.02, 0))));

    // Exposure check (dev): ?card puts an 18% gray card flat on the tee and an
    // upright one facing the camera; both should read near sRGB 118 in sun.
    if (new URLSearchParams(location.search).has('card')) {
      const grey = new MeshStandardMaterial({ color: new Color().setRGB(0.18, 0.18, 0.18, 'srgb-linear'), roughness: 1, side: DoubleSide });
      const flat = new Mesh(new PlaneGeometry(0.6, 0.6).rotateX(-Math.PI / 2), grey);
      flat.position.set(0.7, heightAt(0.7, -1.2) + 0.01, -1.2);
      const up = new Mesh(new PlaneGeometry(0.6, 0.6), grey);
      up.position.set(-0.5, heightAt(-0.5, -1.5) + 0.31, -1.5);
      flat.receiveShadow = up.receiveShadow = up.castShadow = true;
      this.scene.add(flat, up);
    }

    // No golfer, no Yeti (Lucas, 2026-12-31: skip the character altogether).

    // The procedural bag is gone from the Play view (realism brief): it returns
    // only as a real textured model.

    this.flag = buildFlag();
    this.scene.add(this.flag.group);
    this.flag.group.traverse((o) => this.interactive.push(o));

    for (const p of data.projects) {
      const [sx, sd] = signSpot(p.target.x + 5, p.target.d - 3);
      const s = buildSign(sx, sd, p.title, `${Math.round(Math.hypot(p.target.x, p.target.d))} yd · project`, `/projects/${p.slug}`);
      this.scene.add(s);
      s.traverse((o) => this.interactive.push(o));
    }
    const card = buildSign(...signSpot(-44, 238), 'The card so far', 'Experience', '/experience');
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
    // UI overlays stay out of the air; everything else gets the height fog.
    for (const m of [this.aimLine.material, this.landRing.material, this.tracer.material]) (m as { userData: Record<string, unknown> }).userData['air'] = true;
    airAll(this.scene);
    this.atmos.setupAll(this.scene);
    this.post = new Post(this.renderer, this.scene, this.camera, this.tier);
    onLook((l) => {
      this.atmos.applyLook(l);
      this.post.applyLook(l);
      this.grass.applyLook(l.grass);
      this.trees.applyLook(l.trees);
    });
    const q = new URLSearchParams(location.search);
    this.freeze = q.get('freeze') === '1';
    const sh = q.get('shot');
    if (sh === 'tee' || sh === 'landing' || sh === 'approach' || sh === 'green') this.shot = sh;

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
    if (this.shot) this.setShot(this.shot);
    this.loop();
  }

  /**
   * Fixed views for the shot sheet (npm run shot):
   *   tee       driver at address, the tee frame
   *   landing   standing 40 m short of the drive's landing spot, looking at it
   *   approach  the ball at rest after the drive, looking at the pin (the 60)
   *   green     on the green 11 m from the pin, looking at the flag
   */
  setShot(name: ShotName) {
    this.shot = name;
    this.view = 'play';
    this.controls.enabled = false;
    if (name === 'tee') {
      this.retee();
      this.selectTee('driver');
    } else {
      this.selectTee('driver');
      const tr = this.buildTrack({ ...teeShots.driver.shot }, this.ballPos);
      const land = tr.p[Math.max(0, tr.t.findIndex((t) => t >= tr.flightEnd))]!.clone();
      const rest = tr.p[tr.p.length - 1]!.clone();
      const pinP = pinWorld();
      this.aimLine.visible = this.landRing.visible = false;
      if (name === 'landing') {
        const from = land.clone().sub(new Vector3(0, land.y, 0)).normalize(); // tee is the origin
        this.goalPos.copy(land).addScaledVector(from, -40);
        this.goalPos.y = heightAt(this.goalPos.x, this.goalPos.z) + 1.7;
        this.goalLook.copy(land).add(new Vector3(0, 0.5, 0));
        this.goalFov = 40;
        this.phase = 'flight'; // holds the camera goal; the ball stays on the tee
      } else if (name === 'approach') {
        this.ballPos.copy(rest); this.ball.position.copy(rest);
        this.strokes = 1; this.phase = 'rest';
        this.setGoalRest();
      } else {
        const to = rest.clone().sub(pinP).setY(0).normalize();
        // 11 m out on the line back to the drive, or nearer if that is off the green.
        let r = 11;
        while (r > 3 && surfaceAt(yd(pinP.x + to.x * r), yd(-(pinP.z + to.z * r))) !== 'green') r -= 0.5;
        const at = pinP.clone().addScaledVector(to, r);
        at.y = heightAt(at.x, at.z) + BALL_R;
        this.ballPos.copy(at); this.ball.position.copy(at);
        this.strokes = 2; this.phase = 'rest';
        this.setGoalRest();
      }
      this.track = null;
    }
    this.camPos.copy(this.goalPos); this.camVel.set(0, 0, 0);
    this.lookPos.copy(this.goalLook); this.lookVel.set(0, 0, 0);
    this.camera.fov = this.goalFov;
    this.updateHud();
  }

  async warm() {
    await this.atmos.ready;
    await this.renderer.compileAsync(this.scene, this.camera);
    this.probeN = 0;
  }

  /** Frame time, draw calls and triangles (all passes: shadows, scene, post), tier and pixel ratio. */
  stats() {
    const ms = Array.from(this.frameMs).filter((v) => v > 0).sort((a, b) => a - b);
    const i = this.renderer.info.render;
    return { calls: i.calls, triangles: i.triangles, tier: this.tier, dpr: +this.dpr.toFixed(2), frameMedianMs: +(ms[ms.length >> 1] ?? 0).toFixed(2) };
  }

  private setTier(t: Tier) {
    if (t === this.tier) return;
    this.tier = t;
    this.post.setTier(t);
    this.grass.setTier(t);
    this.trees.setNear(TREE_TIERS[t].near);
    this.trees.lite(t === 'low');
    this.atmos.setShadowSize(t === 'low' ? 1024 : 2048);
  }

  /** Ball, aim and landing spot on the hole, world metres (x, z), for the HUD mini-map. */
  mapState(): { ball: [number, number]; land: [number, number] | null; pin: [number, number]; aimDeg: number } {
    const p = pinWorld();
    const l = this.landRing.visible ? this.landRing.position : null;
    return {
      ball: [this.ball.position.x, this.ball.position.z],
      land: l ? [l.x, l.z] : null,
      pin: [p.x, p.z],
      aimDeg: (this.tee ? teeShots[this.tee].shot.startDeg : 0) + this.aimDeg,
    };
  }

  /** Tier from 60 measured warm-up frames, then an adaptive pixel ratio. */
  private adapt(dtMs: number) {
    if (this.probeN < 0) return;
    if (this.probeN < 60) {
      this.probe[this.probeN++] = dtMs;
      if (this.probeN === 60) {
        const med = Float32Array.from(this.probe).sort()[30]!;
        if (this.tier === 'high' && med > 21) this.setTier(med > 30 ? 'low' : 'medium');
        else if (this.tier === 'medium' && med > 26) this.setTier('low');
      }
      return;
    }
    this.adaptT += dtMs; this.adaptN++;
    if (this.adaptN < 90) return;
    const avg = this.adaptT / this.adaptN;
    this.adaptT = 0; this.adaptN = 0;
    const target = this.tier === 'low' ? 33.3 : 16.7;
    // Under vsync the frame time never drops below the target, so climb back
    // only after three steady windows; drop quickly when frames run long.
    this.stable = avg <= target * 1.08 ? this.stable + 1 : 0;
    let next = this.dpr;
    if (avg > target * 1.25) next = Math.max(0.75, this.dpr - 0.15);
    else if (this.stable >= 3) { next = Math.min(this.maxDpr, devicePixelRatio, this.dpr + 0.1); this.stable = 0; }
    if (Math.abs(next - this.dpr) > 0.01) { this.dpr = next; this.renderer.setPixelRatio(next); this.resize(); }
  }

  // ---------- camera goals ----------
  /** Before a club is chosen the camera already stands at address. */
  private setGoalChoose() { this.setGoalAddress(); }
  /** Start line of the shot as it stands (aim included). */
  private aimDir() {
    const base = this.tee ? teeShots[this.tee].shot.startDeg : 0;
    const a = MathUtils.degToRad(base + this.aimDeg);
    return new Vector3(Math.sin(a), 0, -Math.cos(a));
  }
  /**
   * The tee frame (realism brief, Gate 2): on the aim line 4.75 m behind the
   * ball, 1.7 m up, pitched down 2.5°, vertical FOV 40°. It yaws with the aim,
   * so the ball always starts up the centre. Portrait steps back and widens.
   */
  private setGoalAddress() {
    const dir = this.aimDir();
    const portrait = this.camera.aspect < 1;
    const back = portrait ? 6.2 : 4.75;
    const ground = heightAt(this.ballPos.x, this.ballPos.z);
    this.goalPos.copy(this.ballPos).addScaledVector(dir, -back).setY(ground + 1.7);
    const pitch = MathUtils.degToRad(portrait ? -6 : -2.5);
    this.goalLook.copy(this.goalPos).addScaledVector(dir, 50 * Math.cos(pitch)).add(new Vector3(0, 50 * Math.sin(pitch), 0));
    this.goalFov = portrait ? 52 : 40;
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
    // Frame the whole hole (the scanned outlines), tee to the house beyond the green.
    const O = course.outlines, pts = [...O.tees.flat(), ...O.fairway, ...O.green, ...O.bunkers.flat()];
    const xs = pts.map((q) => q[0]), zs = pts.map((q) => q[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs) - 90, z1 = Math.max(...zs);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, len = z1 - z0 + 30, wid = x1 - x0 + 80;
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
    set('[data-club]', this.tee && this.phase === 'address' ? `${teeShots[this.tee].label} · ${teeShots[this.tee].club}` : this.phase === 'choose' ? 'Choose a club' : '');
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
      this.say('On the tee. Pick the driver or the DHy 18°.');
    }
  }

  // ---------- frame loop ----------
  private resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h);
    this.grass?.setView(this.camera.fov, h * this.dpr);
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
    this.atmos?.refit();
    if (this.view === 'map') this.setGoalMap();
    else if (this.view === 'play' && this.phase !== 'flight') this.restoreGoal();
  }

  private loop = (now?: number) => {
    requestAnimationFrame(this.loop);
    this.clock.update(now);
    const raw = this.clock.getDelta();
    const dt = Math.min(raw, 1 / 20);
    if (!this.running || !this.wantsRender) return;
    const time = this.freeze ? 12 : this.clock.getElapsed();
    this.frameMs[this.frameI++ % 120] = raw * 1000;
    this.adapt(raw * 1000);
    windUniforms.uTime.value = time;
    if (!this.freeze) this.stepTrack(dt);

    // The flag reads the same gust field as the grass and trees.
    this.flagAt.copy(pinWorld());
    this.flag.wave(time, gustAt(this.flagAt.x, this.flagAt.z, time));

    // Camera.
    if (this.view === 'look') {
      this.controls.update();
    } else {
      if (this.phase === 'flight') this.flightCamera(dt);
      if (this.freeze) { this.camPos.copy(this.goalPos); this.lookPos.copy(this.goalLook); this.camera.fov = this.goalFov; }
      else {
        this.spring(this.camPos, this.camVel, this.goalPos, dt);
        this.spring(this.lookPos, this.lookVel, this.goalLook, dt);
      }
      // Never let the camera go under the ground.
      this.camPos.y = Math.max(this.camPos.y, heightAt(this.camPos.x, this.camPos.z) + 0.5);
      this.camera.position.copy(this.camPos);
      if (this.view === 'map') this.camera.up.set(this.camera.aspect > 1 ? -1 : 0, 0, this.camera.aspect > 1 ? 0 : -1);
      this.camera.lookAt(this.lookPos);
      this.camera.fov += (this.goalFov - this.camera.fov) * Math.min(1, dt * 3);
      this.camera.updateProjectionMatrix();
      if (Math.abs(this.camera.fov - this.fitFov) > 0.05) { this.fitFov = this.camera.fov; this.atmos.refit(); }
    }

    // Ball never draws smaller than 2.5 px across.
    const dist = this.camera.position.distanceTo(this.ball.position);
    const pxPerM = this.renderer.domElement.height / (2 * Math.tan(MathUtils.degToRad(this.camera.fov / 2)) * dist);
    this.ball.scale.setScalar(Math.max(1, 1.25 / (BALL_R * pxPerM)));

    this.camera.updateMatrixWorld();
    this.grass.setView(this.camera.fov, this.renderer.domElement.height);
    const map = this.view === 'map';
    this.atmos.setShadows(!(map && this.tier === 'low')); // top-down, the shadows are sub-pixel
    this.atmos.update(this.camera);
    this.post.grade(look.exposure, look.saturation);
    this.trees.update(this.camera.position);
    this.renderer.info.reset();
    this.post.render(dt);
  };

  private spring(x: Vector3, v: Vector3, goal: Vector3, dt: number) {
    const w = this.omega;
    v.x += ((goal.x - x.x) * w * w - 2 * w * v.x) * dt;
    v.y += ((goal.y - x.y) * w * w - 2 * w * v.y) * dt;
    v.z += ((goal.z - x.z) * w * w - 2 * w * v.z) * dt;
    x.addScaledVector(v, dt);
  }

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
      // C: trail ~12 m behind and 2.5 m above the ball, 28 mm, looking a quarter of the
      // way from the ball to where it will land, so the hole stays in frame under it
      // (a camera below the ball framed only sky). The camera rides with the ball (no
      // spring lag at 70 m/s); only the offset is smoothed.
      const want = dirH.clone().multiplyScalar(-12).add(new Vector3(0, 2.5, 0));
      if (!this.chasing) { this.chaseOffset.copy(this.camPos).sub(b); this.chasing = true; }
      this.chaseOffset.lerp(want, 1 - Math.exp(-dt * 3.5));
      this.camPos.copy(b).add(this.chaseOffset);
      this.camPos.y = Math.max(this.camPos.y, heightAt(this.camPos.x, this.camPos.z) + 2);
      this.camVel.set(0, 0, 0);
      this.goalPos.copy(this.camPos);
      this.goalLook.copy(b).lerp(land, 0.25);
      this.lookPos.lerp(this.goalLook, 1 - Math.exp(-dt * 5)); // eases out of the tilt-up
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
