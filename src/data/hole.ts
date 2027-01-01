/**
 * Yardley Country Club, No. 1. Par 4, dogleg right, 328 yards from the blues.
 * Coordinates in yards, from the 2024 USGS 3DEP lidar scan and the traced
 * outlines (tools/course_build.py, public/course/course.json), about +-1 yd.
 * Origin is the ball on the back tee (UTM 18N 513843 E, 4453843 N; 40.234909,
 * -74.837268). d runs along the compass bearing tee -> green minus 3 degrees
 * (176.57 deg), x is right. In Three.js: position = (x * YD, elevation, -d * YD).
 */
export const YD = 0.9144;

export const hole = {
  number: 1,
  par: 4,
  yards: 328,
  tees: 'blue',
  shape: 'dogleg right',
} as const;

export interface Feature {
  id: string;
  label: string;
  /** Single point, or the ends of a span. */
  x: number | [number, number];
  d: number | [number, number];
  notes: string;
}

export const features: Feature[] = [
  { id: 'back-tee', label: 'Back tee, ball', x: 0, d: 0, notes: 'raised pad, about 26 x 32 yd, beside the clubhouse' },
  { id: 'forward-tee', label: 'Forward tee', x: -9, d: 54, notes: 'small separate box' },
  { id: 'clubhouse', label: 'Clubhouse', x: 34, d: 33, notes: 'right of the tee; scan footprint 36 x 39 m, ridge 10 m' },
  { id: 'fairway-start', label: 'Fairway start', x: -34, d: 83, notes: 'rounded front edge' },
  { id: 'conifers-right', label: 'Tree line, right', x: [-10, -25], d: [100, 200], notes: 'conifers and cherries between the fairway and the car park' },
  { id: 'fairway-bend', label: 'Fairway bend', x: -56, d: 215, notes: 'about 35 yd wide here, curving right' },
  { id: 'hollow-right', label: 'Grass hollow, inside of the bend', x: [-45, -10], d: [205, 255], notes: 'a long swale along the fairway edge, no sand' },
  { id: 'corner-bunker', label: 'Corner bunker', x: -62, d: 253, notes: 'left, outside of the dogleg, about 240 m2' },
  { id: 'conifer-stand', label: 'Dense stand, right', x: 28, d: 232, notes: 'inside of the dogleg' },
  { id: 'cart-path', label: 'Cart path', x: [-24, 47], d: [186, 254], notes: 'curves through the trees on the right to the green' },
  { id: 'bunker-front-right', label: 'Front-right greenside bunker', x: 12, d: 263, notes: 'short right of the green' },
  { id: 'bunker-front-left', label: 'Front-left greenside bunker', x: -3, d: 283, notes: 'the pitch must carry this' },
  { id: 'green', label: 'Green centre', x: 15, d: 286, notes: 'egg-shaped, about 20 wide x 31 deep' },
  { id: 'bunker-back', label: 'Back bunker', x: 20, d: 309, notes: 'behind the green' },
  { id: 'white-house', label: 'House beyond the road', x: 3, d: 351, notes: 'scan footprint 15 x 27 m' },
];

/** Where the drive comes to rest (tools/drive_probe.ts), and where the pitch is played from. */
export const driveRest = { x: -28, d: 281 } as const;
export const pin = { x: 15.0, d: 286.1 } as const;

/**
 * Plan-view walking line, tee to green, in yards. Used for the scroll-progress
 * line and (later) the camera path. It follows the fairway: out left to the
 * bend, then right to the green.
 */
export const walkLine: ReadonlyArray<readonly [x: number, d: number]> = [
  [0, 0],
  [-20, 45],
  [-33, 85],
  [-37, 122],
  [-47, 161],
  [-58, 194],
  [-55, 221],
  [-37, 245],
  [-28, 281],
  [15, 286],
];

/** Distance in yards between two plan points. */
export function yardsBetween(a: { x: number; d: number }, b: { x: number; d: number }) {
  return Math.hypot(a.x - b.x, a.d - b.d);
}
