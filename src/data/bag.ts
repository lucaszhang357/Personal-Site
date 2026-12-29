/**
 * Exactly 14 clubs. "why" is the one line shown in the close-up caption.
 * Bracketed text is a prompt for Lucas to fill in. Do not invent reasons.
 */
export interface Club {
  n: number;
  slug: string;
  name: string;
  kind: 'driver' | 'wood' | 'hybrid' | 'iron' | 'wedge' | 'putter';
  setup?: string;
  visual: string;
  why: string;
  /** Accent hex from the visual thread, if this club carries one. */
  accent?: string;
}

const irons: Club[] = ['4', '5', '6', '7', '8', '9', 'PW'].map((num, i) => ({
  n: 4 + i,
  slug: `zx7-${num.toLowerCase()}`,
  name: `Srixon ZX7 ${num === 'PW' ? 'pitching wedge' : `${num} iron`}`,
  kind: 'iron',
  setup: 'KBS Tour Plus 120 Lite',
  visual: 'The original ZX7, not ZXi7. Compact forged head, satin chrome, thin top line.',
  why: '[Why the ZX7s are in the bag]',
}));

export const bag: Club[] = [
  {
    n: 1,
    slug: 'driver',
    name: 'PING G440 LST driver',
    kind: 'driver',
    setup: "Mitsubishi Kai'li 60X",
    visual: '450cc, matte charcoal-black crown, raised turbulators, blue accents.',
    why: '[Why this driver]',
    accent: '#2F7FD6',
  },
  {
    n: 2,
    slug: '3-wood',
    name: 'TaylorMade RocketBallz 3 wood',
    kind: 'wood',
    visual: 'Matte white crown, black face, lime green sole graphics. The oldest thing in the bag and it looks it.',
    why: 'The oldest thing in the bag. [Add the story of the RBZ]',
    accent: '#8FD400',
  },
  {
    n: 3,
    slug: 'super-dhy',
    name: 'Adams Super DHy proto, 18°',
    kind: 'hybrid',
    visual: 'Driving-iron shape, compact, slot in the sole, dark finish.',
    why: '[Why the Super DHy]',
  },
  ...irons,
  {
    n: 11,
    slug: 'vokey-50',
    name: 'Vokey SM10 50°, 12F',
    kind: 'wedge',
    setup: 'S400',
    visual: 'Satin chrome, bag chatter.',
    why: '[Why the 50]',
  },
  {
    n: 12,
    slug: 'vokey-55',
    name: 'Vokey SM10 54° bent to 55°, 14F',
    kind: 'wedge',
    setup: 'S400',
    visual: 'Satin chrome, bag chatter.',
    why: '[Why bend it to 55]',
  },
  {
    n: 13,
    slug: 'vokey-60',
    name: 'Vokey SM10 60°, 04T',
    kind: 'wedge',
    setup: 'S400',
    visual: 'Low-bounce T grind, heel and toe relief visible. Most worn face in the bag.',
    why: '[Why the 60]',
  },
  {
    n: 14,
    slug: 'putter',
    name: 'SeeMore Corona Del Mar X2 putter',
    kind: 'putter',
    visual: 'RifleScope alignment: red dot on the heel, two white lines.',
    why: '[Why this putter]',
    accent: '#E0201B',
  },
];

if (import.meta.env.DEV && bag.length !== 14) {
  throw new Error(`The bag must hold exactly 14 clubs, found ${bag.length}`);
}

export const bagDescription =
  'A gray Titleist Players 4 carry bag, on its legs on the tee, slightly wet.';
