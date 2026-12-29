# Personal-Site

Lucas Zhang's personal site: one hole at first light. `/` is a playable No. 1 in vanilla Three.js, with photoreal footage at the hero moments. `/guide` is the same content as an ordinary page. Built with Astro, TypeScript (strict) and MDX.

## Run it

```sh
npm install
npm run dev        # drafts are visible in dev
npm run build      # astro check + static build; drafts are excluded
npm run preview
npm run footage    # encode reference/footage/ into public/footage/ (see below)
```

`PUBLIC_SHOW_DRAFTS=true npm run build` builds with drafts visible, for review. Set `SITE_URL` at build time once hosting is decided, because it drives the canonical URLs, the sitemap, RSS and Open Graph.

## Where things live

| Path | What |
|---|---|
| `src/content.config.ts` | zod schemas for projects, experience, songs, markers, blog |
| `src/content/*` | one file per entry. Seed entries are `draft: true` with bracketed prompts to fill in |
| `src/data/copy.ts` | scroll states, headings, nav |
| `src/data/hole.ts` | No. 1 coordinates (yards) and the plan-view walk line |
| `src/data/bag.ts` | the 14 clubs |
| `src/ui/` | Nav, Panel, Scorecard, Rangefinder, Markers, SongPlayer, Progress, Title |
| `src/scene/` | the playable Three.js hole |
| `src/scene/footage/` | the photoreal footage layer, ball overlay and calibration |
| `src/data/footage.ts` | per-shot playback settings (loop, once, scrub), phone crop focus, impact time |
| `reference/` | private photos and video. Git-ignored, never shipped |

## Adding content

- **Ball marker:** copy `src/content/markers/template.yaml`, fill it in, and set `draft: false`.
- **Song of the month:** copy `src/content/songs/_template.yaml` to `YYYY-MM.yaml` (no underscore).
- **Journal post:** add an `.mdx` file to `src/content/blog/`.

## Footage

1. Put clips or stills in `reference/footage/`, named for their state: `01-tee.mp4`, `04-strike.mov`, `05-landing.jpg` and so on. A still alone is fine. An optional `04-strike-mask.png` (transparent, opaque where foliage is in front of the ball) hides the tracer behind trees.
2. Run `npm run footage`. It prints what is there and what is missing, encodes desktop and mobile versions, finds the contact frame in 04 and 08, and checks the budgets (first still under 250 KB, 8 MB before the second state, 45 MB desktop, 15 MB mobile).
3. Run `npm run dev`, open `/?calibrate`, drag the three handles onto the clip and Save.
4. Commit `public/footage/` and the two JSON files in `src/data/`.

## Phases

See `docs/phases.md`.
