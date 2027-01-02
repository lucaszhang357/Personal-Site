/**
 * The photoreal footage that stands in for the live scene at the hero moments.
 * Lucas generates the clips and drops them in reference/footage/; then
 * `npm run footage` encodes them to public/footage/ and rewrites
 * footage.json with what exists. Anything missing simply stays live 3D.
 */
import built from './footage.json';
import calibration from './footage-calibration.json';
import type { Calibration } from '../scene/footage/map';

export const FOOTAGE_IDS = [
  '01-tee', '02-yeti', '03-bag', '04-strike', '05-landing',
  '06-fairway', '07-corner', '08-pitch', '09-green', '10-porch',
] as const;
export type FootageId = (typeof FOOTAGE_IDS)[number];

/** loop: locked shot, muted inline loop. once: plays in real time. scrub: camera move, drawn from frames. */
export type Kind = 'loop' | 'once' | 'scrub';

export interface ShotSpec {
  kind: Kind;
  /** object-position for the cover crop, percent. Mobile keeps the subject in frame. */
  focus: { desktop: [number, number]; mobile: [number, number] };
  /** Seconds into the clip where the club meets the ball (04 and 08). Null until measured. */
  impactTime?: number | null;
}

export const shots: Record<FootageId, ShotSpec> = {
  '01-tee': { kind: 'loop', focus: { desktop: [50, 50], mobile: [62, 50] } },
  '02-yeti': { kind: 'loop', focus: { desktop: [50, 50], mobile: [70, 45] } },
  '03-bag': { kind: 'scrub', focus: { desktop: [50, 50], mobile: [40, 50] } },
  // Ball at 37% from the left: bias the phone crop left so it and the golfer stay in.
  '04-strike': { kind: 'once', focus: { desktop: [50, 50], mobile: [33, 50] }, impactTime: null },
  '05-landing': { kind: 'once', focus: { desktop: [50, 50], mobile: [55, 50] } },
  '06-fairway': { kind: 'scrub', focus: { desktop: [50, 50], mobile: [50, 50] } },
  '07-corner': { kind: 'loop', focus: { desktop: [50, 50], mobile: [45, 60] } },
  '08-pitch': { kind: 'once', focus: { desktop: [50, 50], mobile: [50, 50] }, impactTime: null },
  '09-green': { kind: 'scrub', focus: { desktop: [50, 50], mobile: [50, 60] } },
  '10-porch': { kind: 'loop', focus: { desktop: [50, 50], mobile: [60, 55] } },
};

export interface BuiltClip {
  width: number;
  height: number;
  duration: number | null;
  /** Encoded video, per tier. Absent when only a still was supplied. */
  video?: { desktop: string; mobile: string };
  still: { desktop: string; mobile: string };
  frames?: { desktop: { pattern: string; count: number }; mobile: { pattern: string; count: number } };
  /** Contact frame found by `npm run footage`, used when impactTime above is null. */
  detectedImpact?: number | null;
  /** Hand-made foliage mask (PNG, opaque where trees are in front of the ball). */
  mask?: string;
  bytes: { desktop: number; mobile: number };
}

export const footage = built as Partial<Record<FootageId, BuiltClip>>;

export function impactTime(id: '04-strike' | '08-pitch'): number {
  return shots[id].impactTime ?? footage[id]?.detectedImpact ?? 2.6;
}

export const calibrationFor = (id: FootageId): Calibration =>
  (calibration as Partial<Record<FootageId, Calibration>>)[id] ?? { s: 1, tx: 0, ty: 0 };
