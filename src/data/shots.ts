import type { Shot } from '../scene/physics/ballFlight';

/**
 * Standard teeing options. The driver numbers are the brief's tested drive.
 * The second option is the Adams Super DHy 18° (the driving iron in the bag),
 * labelled "DHy 18°" everywhere (never "3i"); its
 * numbers are an estimate until Lucas gives real launch-monitor figures.
 */
export const teeShots = {
  driver: {
    slug: 'driver',
    label: 'Driver',
    club: 'PING G440 LST',
    shot: { mph: 162, launchDeg: 12, rpm: 2600, axisDeg: 7, startDeg: -9 } satisfies Shot,
  },
  dhy: {
    slug: 'super-dhy',
    label: 'DHy 18°',
    club: 'Adams Super DHy 18°',
    shot: { mph: 136, launchDeg: 12, rpm: 3800, axisDeg: 5, startDeg: -10 } satisfies Shot,
  },
} as const;
export type TeeKey = keyof typeof teeShots;

/** Short game: the brief's 60° pitch, scaled to the distance left. */
export const pitch: Shot = { mph: 53, launchDeg: 50, rpm: 6800, axisDeg: 0, startDeg: 0 };
