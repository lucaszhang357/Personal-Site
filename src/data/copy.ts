/**
 * Scroll states and their copy. One source of truth for the HTML sections,
 * the nav, the progress line and (from Phase 3) the camera timeline.
 * Headings are short and plain. Bracketed text is a prompt for Lucas.
 */
export const site = {
  name: 'Lucas Zhang',
  title: 'Lucas Zhang, one hole at first light',
  description:
    'Lucas Zhang, student and builder from Bucks County, PA. Walk the first hole at Yardley to find projects, experience, a journal and the song of the month.',
} as const;

export const about = {
  school: 'Carnegie Mellon University, Tepper School of Business',
  classOf: 2030,
  from: 'Bucks County, PA',
  body: '[A few sentences about you, in your voice: long and connected, leaning on commas more than periods.]',
} as const;

export const contact = {
  prompt: '[How should people reach you? Add an email and any links (GitHub, LinkedIn).]',
  links: [] as { label: string; href: string }[],
};

export type StateId =
  | 'load'
  | 'tee'
  | 'yeti'
  | 'bag'
  | 'shot'
  | 'fairway'
  | 'corner'
  | 'pitch'
  | 'green'
  | 'porch';

export interface ScrollState {
  n: number;
  id: StateId;
  name: string;
  /** Scroll length of the state, in viewport heights. Sum is about 900. */
  vh: number;
  heading?: string;
  sub?: string;
  /** Where along the plan-view walk line this state sits, 0..1. */
  along: number;
}

export const states: ScrollState[] = [
  { n: 0, id: 'load', name: 'Load', vh: 60, along: 0 },
  { n: 1, id: 'tee', name: 'First tee', vh: 100, heading: 'Lucas Zhang', sub: 'Student, builder, 1st tee at Yardley.', along: 0 },
  { n: 2, id: 'yeti', name: 'Yeti', vh: 80, heading: 'This is Yeti.', sub: 'He walks every hole.', along: 0.01 },
  { n: 3, id: 'bag', name: 'The bag', vh: 100, heading: 'Everything I carry', along: 0.02 },
  { n: 4, id: 'shot', name: 'The shot', vh: 90, heading: 'Hit it', along: 0.05 },
  { n: 5, id: 'fairway', name: 'Fairway', vh: 120, heading: "What I'm building", along: 0.35 },
  { n: 6, id: 'corner', name: 'The corner', vh: 110, heading: 'The card so far', along: 0.7 },
  { n: 7, id: 'pitch', name: 'The pitch', vh: 60, heading: '47 yards. The 60.', along: 0.85 },
  { n: 8, id: 'green', name: 'The green', vh: 100, heading: 'Small things I kept', along: 1 },
  { n: 9, id: 'porch', name: '19th hole', vh: 100, heading: 'Stay a while', along: 1 },
];

/** Top-right nav. Each jumps to a state on the home page, or to a route. */
export const nav = [
  { label: 'Play', href: '/' },
  { label: 'About', href: '/guide#bag' },
  { label: 'Projects', href: '/guide#fairway' },
  { label: 'Experience', href: '/guide#corner' },
  { label: 'Journal', href: '/journal' },
  { label: 'Song', href: '/guide#song' },
  { label: 'Contact', href: '/guide#contact' },
] as const;
