# Personal-Site: working notes for Claude

## Priorities

Lucas, 2027-01-01 ("bag-first"). This replaces the priorities, scoring and work order in every earlier brief. Where they conflict, this wins.

1. The bag and everything on it: look, close-ups, content.
2. The words and links behind each item.
3. Yeti beside the bag.
4. The playable hole.
5. Trees, terrain, sky.

**FROZEN** until Lucas writes "unfreeze": trees, terrain, rough, sky, golfer, ball flight. Don't edit these files (crash fixes only):
- `src/scene/world/Trees.ts`, `Terrain.ts`, `TurfShader.ts`, `Grass.ts`, `Atmosphere.ts`, `Wind.ts`, `noise.ts`, `src/scene/world/turf/*`
- `src/scene/physics/ballFlight.ts`, `src/data/shots.ts`, `src/data/hole.ts`
- `public/course/*`, `public/models/trees/*`, `public/textures/sky/*`, `public/textures/turf/*`
- `src/data/look.json` values for sky, sun, trees and grass

If one of them needs work, add a line to `LATER.md` and go back to the bag.

Before each task, ask: will a visitor see this on or in the bag? If not, don't do it.

**Judging:** every update starts with a screenshot of the bag. Weights: bag realism 25, coins and flips 20, headcovers 20, speaker 15, close-up framing and motion 10, text and links working 10. Trees, grass and golfer aren't scored. Name the lowest score and fix it next.

**Content rule:** never invent facts, dates, results, stories or favourite courses. Anything Lucas hasn't written is `draft: true` with a bracketed prompt, e.g. "[Lucas: two sentences about ...]".

**Bag stages:** every hanging or loose item attaches to named anchors on the bag: `towel_ring`, `handle`, `valuables_pocket`, `side_pocket`, `strap`, `club_1` … `club_14`. Stage 2 (Lucas's phone scan, `bag-scan.glb`) only swaps files.

**Assets:** licensed or CC0 only, recorded in CREDITS.md. Never publish store photos or bake them into textures. No course logos. Don't buy anything.

## Dev tools
- `npm run dev`, then `/` is the bag (home view). `/?play` or `?shot=tee|landing|approach|green&freeze=1` goes straight to the hole.
- `npm run shot`, `npm run sweep`, `node scripts/video.mjs`: see `docs/phases.md`.
- `npm run build` runs astro check, the unit tests and the build. It must stay green.
