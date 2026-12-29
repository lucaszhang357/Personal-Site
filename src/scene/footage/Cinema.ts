/**
 * The photoreal layer. Plays Lucas's pre-rendered footage over the live hole
 * at the hero moments, and hands back to the playable 3D between them.
 *
 * - Locked shots loop as muted inline video, crossfading the last 0.6 s into the first.
 * - 04 plays once in real time. The clip has no ball after impact: the ball and
 *   tracer are drawn here from the tested flight model, through the shot 04
 *   camera, corrected by the saved calibration, under the same cover crop.
 * - Landing cuts to 05 when it exists. Every hand-off is a 0.8 s dissolve through fog.
 * - Reduced motion and data saver get stills only.
 */
import { MathUtils } from 'three';
import type { Shot } from '../physics/ballFlight';
import { footage, shots, impactTime, calibrationFor, type FootageId, type BuiltClip } from '../../data/footage';
import { applyCal, coverRect, sampleAt, strikeTrack, type Rect } from './map';

const BALL_D = 0.04267;
const FADE = 0.6;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class Cinema {
  private stillImg: HTMLImageElement;
  private vids: [HTMLVideoElement, HTMLVideoElement];
  private overlay: HTMLCanvasElement;
  private fog: HTMLElement;
  private ctx: CanvasRenderingContext2D;
  private mask: HTMLImageElement | null = null;
  private current: FootageId | null = null;
  private loopRaf = 0;
  private skipRequested = false;
  /** Bumped by every enter(); a leave() that a newer enter() overtook does nothing. */
  private gen = 0;
  readonly stillsOnly: boolean;
  private mobile: boolean;

  constructor(private root: HTMLElement) {
    this.stillImg = root.querySelector('[data-still]')!;
    this.vids = [...root.querySelectorAll<HTMLVideoElement>('video')] as [HTMLVideoElement, HTMLVideoElement];
    this.overlay = root.querySelector('[data-overlay]')!;
    this.fog = root.querySelector('[data-fog]')!;
    this.ctx = this.overlay.getContext('2d')!;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    this.stillsOnly = matchMedia('(prefers-reduced-motion: reduce)').matches || !!conn?.saveData;
    this.mobile = matchMedia('(max-width: 720px), (orientation: portrait)').matches;
    for (const v of this.vids) {
      v.muted = true;
      v.playsInline = true;
      v.preload = 'auto';
    }
    addEventListener('resize', () => this.fit());
  }

  has(id: FootageId) {
    return !!footage[id];
  }
  get active() {
    return this.current !== null;
  }
  /** Ends the playing clip early (Skip, Escape). */
  skip() {
    this.skipRequested = true;
  }

  private tier() {
    return this.mobile ? 'mobile' : 'desktop';
  }
  private focus(id: FootageId) {
    return shots[id].focus[this.tier()];
  }
  private clip(id: FootageId) {
    return footage[id] as BuiltClip;
  }
  private rect(id: FootageId): Rect {
    const c = this.clip(id);
    const [fx, fy] = this.focus(id);
    return coverRect(c.width || 1920, c.height || 1080, this.root.clientWidth, this.root.clientHeight, fx, fy);
  }
  private fit() {
    const dpr = Math.min(devicePixelRatio, 2);
    this.overlay.width = Math.round(this.root.clientWidth * dpr);
    this.overlay.height = Math.round(this.root.clientHeight * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.current) {
      const [fx, fy] = this.focus(this.current);
      for (const el of [this.stillImg, ...this.vids]) el.style.objectPosition = `${fx}% ${fy}%`;
    }
  }

  // ---------- fog dissolve ----------
  private async fogTo(on: boolean, ms = 400) {
    this.fog.style.transitionDuration = `${ms}ms`;
    this.fog.style.opacity = on ? '1' : '0';
    await wait(ms);
  }

  /** Put a clip's first frame (or its still) up under the fog, ready to play. */
  private async mount(id: FootageId) {
    const c = this.clip(id);
    this.current = id;
    this.root.hidden = false;
    this.root.dataset['clip'] = id;
    this.fit();
    this.ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
    // srcset wins over src, so replace both (the hero ships with a srcset).
    this.stillImg.srcset = `${c.still.mobile} 1280w, ${c.still.desktop} 1920w`;
    this.stillImg.src = c.still[this.tier()];
    this.stillImg.hidden = false;
    for (const v of this.vids) { v.pause(); v.style.opacity = '0'; }
    await this.stillImg.decode().catch(() => undefined);
    if (!this.stillsOnly && c.video) {
      const v = this.vids[0];
      v.src = c.video[this.tier()];
      v.currentTime = 0;
      await new Promise<void>((res) => {
        if (v.readyState >= 2) return res();
        v.addEventListener('loadeddata', () => res(), { once: true });
        v.addEventListener('error', () => res(), { once: true });
        setTimeout(res, 4000);
      });
    }
    this.mask = null;
    if (c.mask) {
      const m = new Image();
      m.src = c.mask;
      await m.decode().then(() => (this.mask = m)).catch(() => undefined);
    }
  }

  /** Fade in from fog: the dissolve's second half. */
  async enter(id: FootageId) {
    this.gen++;
    this.root.hidden = false;
    this.fog.style.transitionDuration = '0ms';
    this.fog.style.opacity = '0';
    await this.fogTo(true);
    await this.mount(id);
    await this.fogTo(false);
  }

  /** Dissolve back to the live hole. */
  async leave() {
    const g = this.gen;
    cancelAnimationFrame(this.loopRaf);
    await this.fogTo(true);
    if (g !== this.gen) return;
    for (const v of this.vids) { v.pause(); v.removeAttribute('src'); v.load(); }
    this.stillImg.hidden = true;
    this.ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
    this.current = null;
    this.root.hidden = true;
    this.fog.style.opacity = '0';
  }

  // ---------- locked loops ----------
  /** Loops a locked shot until leave(). The last 0.6 s crossfades into the first. */
  async loop(id: FootageId, fromFog = true) {
    if (fromFog) await this.enter(id);
    else await this.mount(id);
    const c = this.clip(id);
    if (this.stillsOnly || !c.video) return;
    const [a, b] = this.vids;
    b.src = a.src;
    b.load();
    let front = a, back = b;
    front.style.opacity = '1';
    await front.play().catch(() => undefined);
    this.stillImg.hidden = true;
    let fading = false;
    const tick = () => {
      if (this.current !== id) return;
      const d = front.duration || c.duration || 0;
      if (d > 2 * FADE && !fading && front.currentTime >= d - FADE) {
        fading = true;
        back.currentTime = 0;
        back.style.opacity = '0';
        back.play().catch(() => undefined);
      }
      if (fading) {
        const k = MathUtils.clamp(back.currentTime / FADE, 0, 1);
        back.style.opacity = String(k);
        if (k >= 1 || front.ended) {
          front.pause();
          front.style.opacity = '0';
          [front, back] = [back, front];
          fading = false;
        }
      }
      this.loopRaf = requestAnimationFrame(tick);
    };
    this.loopRaf = requestAnimationFrame(tick);
  }

  // ---------- 04: the strike ----------
  /**
   * Plays 04 in real time and draws the ball from impact. Resolves when the
   * ball lands (and after 05, if it exists), or on skip.
   */
  async strike(shot: Shot) {
    this.skipRequested = false;
    await this.enter('04-strike');
    const track = strikeTrack(shot);
    const cal = calibrationFor('04-strike');
    const impact = impactTime('04-strike');
    const c = this.clip('04-strike');

    if (this.stillsOnly || !c.video) {
      // A still with the whole flight drawn on it.
      this.drawStrike(track, cal, track.flightTime + 10, true);
      await this.hold(3200);
      return;
    }
    const v = this.vids[0];
    v.style.opacity = '1';
    await v.play().catch(() => undefined);
    this.stillImg.hidden = true;
    await new Promise<void>((done) => {
      const tick = () => {
        if (this.skipRequested) return done();
        const tau = v.currentTime - impact;
        this.drawStrike(track, cal, tau, false);
        if (tau >= track.flightTime || v.ended) return done();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    if (!this.skipRequested && this.has('05-landing')) await this.landing();
  }

  /** Hard cut to 05 on landing; it plays once. */
  private async landing() {
    await this.mount('05-landing');
    const c = this.clip('05-landing');
    if (this.stillsOnly || !c.video) return this.hold(2000);
    const v = this.vids[0];
    v.style.opacity = '1';
    await v.play().catch(() => undefined);
    this.stillImg.hidden = true;
    await new Promise<void>((done) => {
      const end = () => done();
      v.addEventListener('ended', end, { once: true });
      const poll = () => (this.skipRequested ? done() : v.ended ? done() : requestAnimationFrame(poll));
      requestAnimationFrame(poll);
    });
  }

  private hold(ms: number) {
    return new Promise<void>((done) => {
      const t0 = performance.now();
      const poll = () => (this.skipRequested || performance.now() - t0 > ms ? done() : requestAnimationFrame(poll));
      requestAnimationFrame(poll);
    });
  }

  /** Ball and tracer at tau seconds after impact, in the clip's cover crop. */
  drawStrike(track: ReturnType<typeof strikeTrack>, cal: { s: number; tx: number; ty: number }, tau: number, staticTrace: boolean) {
    const ctx = this.ctx;
    const w = this.root.clientWidth, h = this.root.clientHeight;
    ctx.clearRect(0, 0, w, h);
    if (tau < 0) return;
    const r = this.rect('04-strike');
    const toPx = (x: number, y: number): [number, number] => {
      const [cx, cy] = applyCal(cal, x, y);
      return [r.x + (cx / 100) * r.w, r.y + (cy / 100) * r.h];
    };
    const t = Math.min(tau, track.flightTime);

    // Tracer: 1.5 px, warm white, tail fading over 1.2 s, no glow.
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    const s = track.samples;
    for (let i = 1; i < s.length && s[i]!.t <= t; i++) {
      const age = t - s[i]!.t;
      const a = staticTrace ? 0.85 : Math.max(0, 1 - age / 1.2) * 0.9;
      if (a <= 0.01) continue;
      const [x0, y0] = toPx(s[i - 1]!.x, s[i - 1]!.y);
      const [x1, y1] = toPx(s[i]!.x, s[i]!.y);
      ctx.strokeStyle = `rgba(255, 244, 228, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }

    // Ball: true perspective size, never under 2.5 px, soft edge.
    if (!staticTrace) {
      const b = sampleAt(s, t);
      const [bx, by] = toPx(b.x, b.y);
      const fPx = (r.h * cal.s) / (2 * Math.tan(MathUtils.degToRad(track.fovDeg / 2)));
      const rad = Math.max(1.25, (BALL_D * fPx) / Math.max(b.d, 0.1) / 2);
      const g = ctx.createRadialGradient(bx, by, 0, bx, by, rad * 1.35);
      g.addColorStop(0, 'rgba(250, 248, 242, 1)');
      g.addColorStop(0.7, 'rgba(240, 238, 230, 0.95)');
      g.addColorStop(1, 'rgba(240, 238, 230, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(bx, by, rad * 1.35, 0, Math.PI * 2);
      ctx.fill();
    }

    // Foliage the ball passes behind: a hand-made mask, white = in front.
    if (this.mask) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.drawImage(this.mask, r.x, r.y, r.w, r.h);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
}
