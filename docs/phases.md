# Phases

| # | Phase | Status |
|---|---|---|
| 0 | Assets audit | Approved 2026-12-29. $0 spend. Keep the real swing tempo (~2.5:1) |
| 1 | Skeleton | Built (PR #1). Direction changed 2026-12-29: the site is now a playable hole, and this content lives on at /guide |
| 2 | Graybox, playable | In review (PR #2) |
| 2b | Hybrid footage layer | Built, waiting on Lucas's clips (shots 01 and 04 first) |
| 3 | Light and air | Not started |
| 4 | Grass, trees, sand, flag | Not started |
| 5 | Golfer and shot | Not started |
| 6 | Yeti | Not started |
| 7 | Bag and clubs | Not started |
| 8 | Rangefinder, scorecard, markers, porch, sound | Not started |
| 9 | Tiers, mobile, fallbacks, polish | Not started |

The brief numbers the gates 1 to 10, with the assets audit as phase 1. This repo calls the audit Phase 0, so Skeleton is Phase 1.

## Phase 1: Skeleton

- Astro 7 static site, TypeScript `strictest`, MDX, content collections with zod schemas.
- Routes: `/`, `/projects`, `/projects/[slug]`, `/experience`, `/experience/[slug]`, `/journal`, `/journal/[slug]`, `/journal/rss.xml`, `/404`, `/sitemap-index.xml`, `/robots.txt`.
- Ten scroll states on the home page (load to 19th hole), about 920vh in total, each with a still hold. Plain tones preview the colour arc.
- Nav top right with a sound toggle. Sound is off until the visitor chooses, and no audio exists yet.
- Hole-shaped scroll-progress line with the red dot.
- Titles resolve letter by letter. The full string is in a visually hidden span and the letters are `aria-hidden`. This is off under `prefers-reduced-motion`.
- Panels: real URLs, Back closes them, focus is trapped (modal `<dialog>`), Escape closes them, and focus returns to the link. Without JS they are ordinary pages.
- Fonts: Sorts Mill Goudy and Libre Franklin, self-hosted latin subsets, `font-display: swap`.
- Works with JavaScript off. No WebGL anywhere yet.

**Check:** Lighthouse accessibility is 100 on every route at both mobile and desktop. Best practices and SEO are 100 too.

## Direction change (2026-12-29)

Lucas: "it should almost be like an in-browser game with the course fully mapped out, then with my bag on the teebox with the user able to select my standard teeing options (driver or 3i) with everything interactable."

- `/` is now the playable hole. The scroll walk from Phase 1 moved to `/guide` and is the no-WebGL and no-JS fallback.
- Graybox play: pick the driver or the 3i from the bag (click the club head or press 1/2), aim with ◀ ▶, hit it, then play the wedge and putt out. You can also Look around (orbit), open the Map (the whole hole, top-down), and Re-tee.
- Clickable: all 14 clubs (caption with name, spec and why), project signs at their rangefinder targets (open panels), the experience sign at the corner, ball-marker coins on the green, and the flag.
- Ball flight is the brief's module, unchanged. Unit tests pass (`npm test`). On the real heightfield the drive lands on the fairway at x −28, d 269 yd and comes to rest about 45 yd from the pin.
- "3i" is assumed to be the Adams Super DHy 18°. Its launch numbers (136 mph, 12°, 3800 rpm) are estimates.

## Hybrid direction (2026-12-29)

Lucas asked for hyper-realistic graphics and chose a hybrid: his pre-rendered photoreal footage for the hero moments, and the playable 3D hole for everything else. He generates the ten clips and the club stills himself.

- `reference/footage/` (git-ignored) holds his clips, named `01-tee` to `10-porch`. `npm run footage` lists what is there and what is missing, encodes clips to `public/footage/`, finds the contact frame in 04 and 08, writes `src/data/footage.json` and checks the byte budgets. A missing clip falls back to its still, and a missing still keeps that state live 3D. Nothing is generated as a stand-in.
- **01, first tee:** a looping hero with the title, crossfading the last 0.6 s into the first. "Walk onto the tee" dissolves through fog into the game.
- **04, the strike:** hitting the driver plays the clip in real time. The ball and tracer are drawn on a canvas over it from `simulate()`, projected through the brief's locked camera (fov 32.3, 16:9, (1.2, 1.4, 9), 5.4° tilt), corrected by the saved calibration, under the same cover crop as the video. On landing it cuts to 05 if present, then dissolves back to the live hole with the ball at rest. Skip or Esc ends it early.
- **Calibration:** `npm run dev`, open `/?calibrate`, drag the horizon, ball at rest and landing point, Save. It writes `src/data/footage-calibration.json`.
- One shared animated grain sits over the footage and the live scene.
- Reduced motion and data saver get stills only. The strike becomes the still with the whole flight drawn on it.

**Checks run:** unit tests for the projection (7 points within 0.5 percent), the cover-crop math, the calibration fit and the track. A synthetic test card, not footage and not committed, was run through the pipeline. In Chrome at 1440×900 and 390×844 the drawn ball starts on the card's ball mark and the flight meets the card's horizon. The detected contact frame was 2.600 s against a true 2.6 s. Reduced motion, Skip, calibration save, and the no-footage path (unchanged game) all work with no console errors.
