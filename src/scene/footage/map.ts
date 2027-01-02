/**
 * Pure helpers that keep a drawn overlay locked to a cropped video:
 * the object-fit: cover rectangle, and the calibration that corrects the
 * model camera to the generated footage.
 */
import { Vector3 } from 'three';
import { simulate, type Shot } from '../physics/ballFlight';
import { strikeCamera, toScreenPct } from './strikeCamera';

export interface Rect { x: number; y: number; w: number; h: number }

/**
 * Where a video frame of size vw x vh lands inside a cw x ch box with
 * object-fit: cover and object-position: fx% fy% (0..100).
 * Matches the CSS rule: offset = (container - drawn) * position.
 */
export function coverRect(vw: number, vh: number, cw: number, ch: number, fx = 50, fy = 50): Rect {
  const s = Math.max(cw / vw, ch / vh);
  const w = vw * s, h = vh * s;
  return { x: (cw - w) * (fx / 100), y: (ch - h) * (fy / 100), w, h };
}

/** Percent of the clip frame -> CSS pixels in the container. */
export function pctToPx(r: Rect, xPct: number, yPct: number): [number, number] {
  return [r.x + (xPct / 100) * r.w, r.y + (yPct / 100) * r.h];
}

/**
 * Correction from model projection to the real clip: a uniform scale about
 * the frame origin plus a shift, in clip percent. A focal-length mismatch
 * scales both axes together, so one scale is the right degree of freedom.
 */
export interface Calibration { s: number; tx: number; ty: number }
export const IDENTITY: Calibration = { s: 1, tx: 0, ty: 0 };

export function applyCal(c: Calibration, x: number, y: number): [number, number] {
  return [c.s * x + c.tx, c.s * y + c.ty];
}

/**
 * Least-squares fit of { s, tx, ty } from the three handles the calibration
 * overlay exposes: ball at rest (x, y), landing point (x, y) and horizon (y).
 */
export function fitCalibration(
  model: { rest: [number, number]; land: [number, number]; horizonY: number },
  clip: { rest: [number, number]; land: [number, number]; horizonY: number },
): Calibration {
  // Rows: [coef of s, coef of tx, coef of ty] = target
  const rows: [number, number, number, number][] = [
    [model.rest[0], 1, 0, clip.rest[0]],
    [model.rest[1], 0, 1, clip.rest[1]],
    [model.land[0], 1, 0, clip.land[0]],
    [model.land[1], 0, 1, clip.land[1]],
    [model.horizonY, 0, 1, clip.horizonY],
  ];
  // Normal equations A^T A p = A^T b, 3x3.
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const v = [0, 0, 0];
  for (const [a, b, c, t] of rows) {
    const r = [a, b, c];
    for (let i = 0; i < 3; i++) {
      v[i]! += r[i]! * t;
      for (let j = 0; j < 3; j++) M[i]![j]! += r[i]! * r[j]!;
    }
  }
  const [s, tx, ty] = solve3(M, v);
  return { s, tx, ty };
}

function solve3(m: number[][], b: number[]): [number, number, number] {
  const det = (a: number[][]) =>
    a[0]![0]! * (a[1]![1]! * a[2]![2]! - a[1]![2]! * a[2]![1]!) -
    a[0]![1]! * (a[1]![0]! * a[2]![2]! - a[1]![2]! * a[2]![0]!) +
    a[0]![2]! * (a[1]![0]! * a[2]![1]! - a[1]![1]! * a[2]![0]!);
  const d = det(m);
  if (Math.abs(d) < 1e-12) return [1, 0, 0];
  const col = (k: number) => m.map((row, i) => row.map((x, j) => (j === k ? b[i]! : x)));
  return [det(col(0)) / d, det(col(1)) / d, det(col(2)) / d];
}

/** Clip percent, plus distance from the lens in metres (for the ball's drawn size). */
export interface ClipSample { t: number; x: number; y: number; d: number }

/**
 * The tested flight on flat ground, projected through the shot 04 camera,
 * in clip percent (uncalibrated). Also the model positions for calibration.
 */
export function strikeTrack(shot: Shot, aspect = 16 / 9) {
  const path = simulate(shot);
  const cam = strikeCamera(aspect);
  const samples: ClipSample[] = [];
  for (let i = 0; i < path.length; i += 2) {
    const s = path[i]!;
    const [x, y] = toScreenPct(cam, s.p);
    samples.push({ t: s.t, x, y, d: cam.position.distanceTo(s.p) });
  }
  const last = path[path.length - 1]!;
  const [lx, ly] = toScreenPct(cam, last.p);
  samples.push({ t: last.t, x: lx, y: ly, d: cam.position.distanceTo(last.p) });
  const [, horizonY] = toScreenPct(cam, new Vector3(0, 0, -1e5));
  return {
    samples,
    flightTime: last.t,
    fovDeg: cam.fov,
    model: { rest: [samples[0]!.x, samples[0]!.y] as [number, number], land: [lx, ly] as [number, number], horizonY },
  };
}

/** Linear sample lookup by time. */
export function sampleAt(samples: ClipSample[], t: number): ClipSample {
  if (t <= samples[0]!.t) return samples[0]!;
  let lo = 0, hi = samples.length - 1;
  if (t >= samples[hi]!.t) return samples[hi]!;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (samples[m]!.t <= t) lo = m; else hi = m; }
  const a = samples[lo]!, b = samples[hi]!;
  const f = (t - a.t) / (b.t - a.t);
  return { t, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, d: a.d + (b.d - a.d) * f };
}
