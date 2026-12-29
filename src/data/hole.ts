/**
 * Yardley Country Club, No. 1. Par 4, dogleg right, 328 yards from the blues.
 * Coordinates in yards, estimated from the aerial (about ±5 yd).
 * Origin is the ball on the back tee. x is right, d is downrange.
 * In Three.js: position = (x * YD, elevation, -d * YD).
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
  { id: 'back-tee', label: 'Back tee, ball', x: 0, d: 0, notes: 'rectangular box, crisp mown edges, about 25 x 30 yd' },
  { id: 'forward-tee', label: 'Forward tee', x: -5, d: 51, notes: 'small separate box' },
  { id: 'clubhouse', label: 'Clubhouse gable', x: 33, d: 28, notes: 'right of tee, partial silhouette only, gray roof' },
  { id: 'trees-left-small', label: 'Small tree cluster, left', x: [-35, -48], d: [29, 80], notes: 'three trees' },
  { id: 'fairway-start', label: 'Fairway start', x: -31, d: 83, notes: 'rounded front edge' },
  { id: 'hardwood-left', label: 'Large hardwood, left', x: -77, d: 137, notes: 'biggest crown on the hole' },
  { id: 'conifers-right', label: 'Conifer run, right', x: [-10, 0], d: [108, 183], notes: 'staggered, guards the inside of the dogleg' },
  { id: 'fairway-bend', label: 'Fairway bend', x: -57, d: 212, notes: '40 to 50 yd wide here, curving right' },
  { id: 'corner-bunker-tall', label: 'Corner bunker, tall and narrow', x: -70, d: 252, notes: 'left' },
  { id: 'corner-bunker-wide', label: 'Corner bunker, flat and wide', x: -55, d: 264, notes: 'left' },
  { id: 'conifer-stand', label: 'Dense conifer stand, right', x: 24, d: 241, notes: 'tall, dark, drooping boughs' },
  { id: 'cart-path', label: 'Cart path', x: [8, -20], d: [212, 255], notes: 'thin gray curve on the right' },
  { id: 'bunker-front-right', label: 'Front-right greenside bunker', x: 13, d: 269, notes: 'brightest sand on the hole' },
  { id: 'bunker-front-left', label: 'Front-left greenside bunker', x: -3, d: 290, notes: 'the pitch must carry this' },
  { id: 'green', label: 'Green center', x: 15, d: 294, notes: 'egg-shaped, about 21 wide x 29 deep' },
  { id: 'bunker-back-1', label: 'Back bunker', x: 20, d: 318, notes: 'partly hidden' },
  { id: 'bunker-back-2', label: 'Back bunker', x: 33, d: 312, notes: 'partly hidden' },
  { id: 'hedge', label: 'Clipped hedge behind green', x: [-10, 45], d: 328, notes: 'long, low, dark' },
  { id: 'white-house', label: 'White house beyond hedge', x: 0, d: 350, notes: 'glimpsed through a willow and burgundy shrubs' },
];

/** Where the drive comes to rest, and where the pitch is played from. */
export const driveRest = { x: -26, d: 273 } as const;
export const pin = { x: 15, d: 294 } as const;

/**
 * Plan-view walking line, tee to green, in yards. Used for the scroll-progress
 * line and (later) the camera path. It follows the fairway: out left to the
 * bend, then right to the green.
 */
export const walkLine: ReadonlyArray<readonly [x: number, d: number]> = [
  [0, 0],
  [-12, 45],
  [-31, 95],
  [-50, 160],
  [-57, 212],
  [-40, 255],
  [-26, 273],
  [-3, 287],
  [15, 294],
];

/** Distance in yards between two plan points. */
export function yardsBetween(a: { x: number; d: number }, b: { x: number; d: number }) {
  return Math.hypot(a.x - b.x, a.d - b.d);
}
