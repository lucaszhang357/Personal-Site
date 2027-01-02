/**
 * What's on the bag, in the order scroll / arrow keys / swipes step through it.
 * Each item is a real object on the bag (src/scene/home), with its own URL
 * (/?item=<id>). Bracketed text is a prompt for Lucas: never fill it in for him.
 */
import type { ItemId } from '../scene/home/BagTemp';

export interface BagItem {
  id: ItemId;
  name: string;
  /** What clicking it opens. */
  opens: string;
  body: string;
  links: { label: string; href: string }[];
  draft: boolean;
}

export const bagItems: BagItem[] = [
  {
    id: 'coins',
    name: 'Coins from my favorite courses',
    opens: 'Anecdotes, each linked to a project or experience',
    body: 'Loose in the velour-lined valuables pocket. [Coming next: one coin per course, each flipping to a two-sentence story from Lucas.]',
    links: [{ label: 'Projects', href: '/projects' }, { label: 'Experience', href: '/experience' }],
    draft: true,
  },
  {
    id: 'cover-3wood',
    name: 'Yardley Country Club headcover, 3 wood',
    opens: 'The story of the cover, then the club under it',
    body: '[Lucas: two sentences about the Yardley cover.] Under it: TaylorMade RocketBallz 3 wood.',
    links: [],
    draft: true,
  },
  {
    id: 'cover-putter',
    name: 'Vintage Odyssey blade cover, on a SeeMore putter',
    opens: 'The story of the cover, then the club under it',
    body: '[Lucas: two sentences about the Odyssey cover, and why it lives on a SeeMore.] Under it: SeeMore Corona Del Mar X2.',
    links: [],
    draft: true,
  },
  {
    id: 'speaker',
    name: 'Speaker on the towel ring',
    opens: 'Song of the month',
    body: '[Song of the month: title, artist, month and the reason, from src/content/songs/. Nothing plays until you press play.]',
    links: [],
    draft: true,
  },
  {
    id: 'name-tag',
    name: 'Name tag',
    opens: 'About and Contact',
    body: 'Lucas Zhang. Carnegie Mellon University, Tepper School of Business, class of 2030. From Bucks County, PA. [About: a few sentences in Lucas\'s voice.] [Contact: email and links.]',
    links: [],
    draft: true,
  },
  {
    id: 'yardage-book',
    name: 'Yardage book',
    opens: 'Journal',
    body: 'Notes from the course and elsewhere.',
    links: [{ label: 'Open the journal', href: '/journal' }],
    draft: false,
  },
  {
    id: 'clubs',
    name: "What's in the bag",
    opens: 'One short story per club',
    body: 'Fourteen clubs: PING G440 LST driver, TaylorMade RocketBallz 3 wood, Adams Super DHy 18°, Srixon ZX7 4 iron to pitching wedge, Vokey SM10 50°, 55° and 60°, SeeMore Corona Del Mar X2 putter. [Lucas: one short story per club.]',
    links: [],
    draft: true,
  },
  {
    id: 'yeti-photo',
    name: 'Photo of Yeti',
    opens: "Yeti's page",
    body: "[Yeti's page: Lucas's words and photos.]",
    links: [],
    draft: true,
  },
  {
    id: 'cover-driver',
    name: "Daphne's pig headcover, on the driver",
    opens: 'Take it to the tee: the playable first hole',
    body: "[Lucas: two sentences about the pig.] Under it: PING G440 LST driver. Pull the cover off and take it to the tee.",
    links: [],
    draft: true,
  },
];
