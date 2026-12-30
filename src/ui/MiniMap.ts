/**
 * The yardage-book plan of No. 1 in the HUD's top-right corner: fairway,
 * tee, bunkers, green and cart path from the terrain layout (yards), with the
 * live ball, aim line, landing spot and pin from Game.mapState() (metres).
 * Drawn into a 2D canvas: the static plan once per resize, the live marks
 * only when they change.
 */
import { YD, pin as PIN } from '../data/hole';
import { BUNKERS, CL, FWD_TEE, GREEN, PATH, TEE } from '../scene/world/Terrain';

/** What Game.mapState() returns: world metres (x, z), aim in degrees. */
export interface MapState {
  ball: [number, number];
  land: [number, number] | null;
  pin: [number, number];
  aimDeg: number;
}

interface Ellipse { x: number; d: number; rx: number; rd: number; rot?: number }

// Plan bounds in yards: a little past the trees either side, tee to the hedge.
const X0 = -92, X1 = 52, D0 = -14, D1 = 336;

const C = {
  rough: '#c9c8b6',
  fairway: '#a9b48f',
  fairwayEdge: 'rgb(78 92 66 / 0.55)',
  green: '#93a77a',
  greenEdge: 'rgb(58 74 50 / 0.7)',
  tee: '#b2bb98',
  sand: '#e6dcc0',
  sandEdge: 'rgb(140 120 84 / 0.7)',
  path: 'rgb(150 144 128 / 0.6)',
  ink: '#1b1f1e',
  aim: 'rgb(27 31 30 / 0.85)',
  ball: '#fbf8f1',
  flag: '#c8322b',
};

export class MiniMap {
  private g: CanvasRenderingContext2D;
  private base = document.createElement('canvas');
  private w = 0;
  private h = 0;
  private dpr = 1;
  private s = 1; // px per yard
  private ox = 0;
  private oy = 0;
  private last = '';

  constructor(private canvas: HTMLCanvasElement) {
    this.g = canvas.getContext('2d')!;
  }

  /** Plan yards to canvas CSS px (d runs up the canvas). */
  private px(x: number, d: number): [number, number] {
    return [this.ox + (x - X0) * this.s, this.oy + (D1 - d) * this.s];
  }
  /** World metres (x, z) to canvas CSS px. */
  private wpx(p: readonly [number, number]) {
    return this.px(p[0] / YD, -p[1] / YD);
  }

  private fit() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (r.width === this.w && r.height === this.h && dpr === this.dpr) return false;
    this.w = r.width; this.h = r.height; this.dpr = dpr;
    if (!this.w || !this.h) return false;
    this.canvas.width = this.base.width = Math.round(this.w * dpr);
    this.canvas.height = this.base.height = Math.round(this.h * dpr);
    const pad = 6;
    this.s = Math.min((this.w - 2 * pad) / (X1 - X0), (this.h - 2 * pad) / (D1 - D0));
    this.ox = (this.w - (X1 - X0) * this.s) / 2;
    this.oy = (this.h - (D1 - D0) * this.s) / 2;
    this.drawBase();
    return true;
  }

  private ellipse(g: CanvasRenderingContext2D, e: Ellipse, grow = 0) {
    const [cx, cy] = this.px(e.x, e.d);
    // Terrain rotates (x, d) by rot; on screen d is flipped, so the angle is too.
    g.ellipse(cx, cy, (e.rx + grow) * this.s, (e.rd + grow) * this.s, ((e.rot ?? 0) * Math.PI) / 180, 0, Math.PI * 2);
  }

  private drawBase() {
    const g = this.base.getContext('2d')!;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);

    // Rough corridor: the fairway line, widened, plus the tee walk and the green surrounds.
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = g.fillStyle = C.rough;
    g.beginPath();
    for (let i = 0; i < CL.length; i++) {
      const [x, d] = CL[i]!;
      const [px, py] = this.px(x, d);
      if (i === 0) { const [tx, ty] = this.px(0, 0); g.moveTo(tx, ty); }
      g.lineTo(px, py);
    }
    const [gx, gy] = this.px(GREEN.x, GREEN.d);
    g.lineTo(gx, gy);
    g.lineWidth = 2 * 44 * this.s;
    g.stroke();
    g.beginPath(); this.ellipse(g, GREEN, 14); g.fill();

    // Fairway: both edges of the centreline at its half-width.
    const left: [number, number][] = [], right: [number, number][] = [];
    for (let i = 0; i < CL.length; i++) {
      const [x, d, hw] = CL[i]!;
      const a = CL[Math.max(0, i - 1)]!, b = CL[Math.min(CL.length - 1, i + 1)]!;
      const tx = b[0] - a[0], td = b[1] - a[1], l = Math.hypot(tx, td) || 1;
      const nx = td / l, nd = -tx / l; // right-hand normal
      left.push(this.px(x - nx * hw, d - nd * hw));
      right.push(this.px(x + nx * hw, d + nd * hw));
    }
    g.beginPath();
    left.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    for (let i = right.length - 1; i >= 0; i--) g.lineTo(right[i]![0], right[i]![1]);
    g.closePath();
    g.fillStyle = C.fairway;
    g.fill();
    g.lineWidth = 0.75;
    g.strokeStyle = C.fairwayEdge;
    g.stroke();

    // Tees.
    g.fillStyle = C.tee;
    g.strokeStyle = C.fairwayEdge;
    for (const t of [TEE, FWD_TEE]) {
      const [ax, ay] = this.px(t.x0, t.d1), [bx, by] = this.px(t.x1, t.d0);
      g.fillRect(ax, ay, bx - ax, by - ay);
      g.strokeRect(ax, ay, bx - ax, by - ay);
    }

    // Cart path.
    g.beginPath();
    PATH.forEach(([x, d], i) => { const [px, py] = this.px(x, d); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
    g.strokeStyle = C.path;
    g.lineWidth = 0.75;
    g.stroke();

    // Green and bunkers.
    g.beginPath(); this.ellipse(g, GREEN); g.fillStyle = C.green; g.fill();
    g.strokeStyle = C.greenEdge; g.lineWidth = 0.75; g.stroke();
    for (const b of BUNKERS) {
      g.beginPath(); this.ellipse(g, b);
      g.fillStyle = C.sand; g.fill();
      g.strokeStyle = C.sandEdge; g.lineWidth = 0.75; g.stroke();
    }
  }

  /** Redraw if the size or the live state changed. Cheap to call every frame. */
  draw(st: MapState | null | undefined) {
    const state: MapState = st ?? { ball: [0, 0], land: null, pin: [PIN.x * YD, -PIN.d * YD], aimDeg: 0 };
    const key = [state.ball, state.land ?? [], state.pin, state.aimDeg].flat().map((v) => v.toFixed(1)).join(',');
    const resized = this.fit();
    if (!this.w || (!resized && key === this.last)) return;
    this.last = key;

    const g = this.g;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.base, 0, 0);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Pin: a thin staff and a small red pennant.
    const [fx, fy] = this.wpx(state.pin);
    g.strokeStyle = C.ink; g.lineWidth = 1;
    g.beginPath(); g.moveTo(fx, fy); g.lineTo(fx, fy - 9); g.stroke();
    g.fillStyle = C.flag;
    g.beginPath(); g.moveTo(fx, fy - 9); g.lineTo(fx + 6, fy - 7); g.lineTo(fx, fy - 5); g.closePath(); g.fill();
    g.fillStyle = C.ink;
    g.beginPath(); g.arc(fx, fy, 1.2, 0, Math.PI * 2); g.fill();

    // Aim line and landing spot.
    const [bx, by] = this.wpx(state.ball);
    if (state.land) {
      const [lx, ly] = this.wpx(state.land);
      g.strokeStyle = C.aim; g.lineWidth = 1.25;
      g.setLineDash([3, 2.5]);
      g.beginPath(); g.moveTo(bx, by); g.lineTo(lx, ly); g.stroke();
      g.setLineDash([]);
      g.beginPath(); g.arc(lx, ly, 4, 0, Math.PI * 2);
      g.strokeStyle = C.ball; g.lineWidth = 2.5; g.stroke();
      g.strokeStyle = C.ink; g.lineWidth = 1.25; g.stroke();
    }

    // Ball.
    g.beginPath(); g.arc(bx, by, 2.6, 0, Math.PI * 2);
    g.fillStyle = C.ball; g.fill();
    g.strokeStyle = C.ink; g.lineWidth = 1; g.stroke();
  }

  /** Short plain-language summary for the canvas's accessible name. */
  describe(st: MapState | null | undefined) {
    if (!st) return 'Plan of No. 1.';
    const yd = (a: readonly [number, number], b: readonly [number, number]) => Math.round(Math.hypot(a[0] - b[0], a[1] - b[1]) / YD);
    const toPin = `ball ${yd(st.ball, st.pin)} yards from the pin`;
    if (!st.land) return `Plan of No. 1: ${toPin}.`;
    const aim = st.aimDeg === 0 ? 'aimed straight' : `aimed ${Math.abs(st.aimDeg)}° ${st.aimDeg < 0 ? 'left' : 'right'}`;
    return `Plan of No. 1: ${toPin}, ${aim}, landing about ${yd(st.ball, st.land)} yards out.`;
  }
}
