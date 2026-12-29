# Personal-Site

Lucas Zhang's personal site: one hole at first light. A scroll-driven walk down No. 1, built with Astro, TypeScript (strict) and MDX. The vanilla Three.js scene arrives in Phase 3 and sits behind the HTML that is here now.

## Run it

```sh
npm install
npm run dev        # drafts are visible in dev
npm run build      # astro check + static build; drafts are excluded
npm run preview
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
| `src/scene/` | the Three.js scene (Phase 3 onward) |
| `reference/` | private photos and video. Git-ignored, never shipped |

## Adding content

- **Ball marker:** copy `src/content/markers/template.yaml`, fill it in, and set `draft: false`.
- **Song of the month:** copy `src/content/songs/_template.yaml` to `YYYY-MM.yaml` (no underscore).
- **Journal post:** add an `.mdx` file to `src/content/blog/`.

## Phases

See `docs/phases.md`.
