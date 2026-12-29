# Phases

| # | Phase | Status |
|---|---|---|
| 0 | Assets audit | Approved 2026-12-29. $0 spend. Keep the real swing tempo (~2.5:1) |
| 1 | Skeleton | In review |
| 2 | Graybox | Not started |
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
