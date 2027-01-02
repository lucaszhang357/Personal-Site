# Phases

| # | Phase | Status |
|---|---|---|
| 0 | Assets audit | Approved 2026-12-29. $0 spend. Keep the real swing tempo (~2.5:1) |
| 1 | Skeleton | Built (PR #1). Direction changed 2026-12-29: the site is now a playable hole, and this content lives on at /guide |
| 2 | Graybox, playable | In review (PR #2) |
| 2b | Hybrid footage layer | Built, waiting on Lucas's clips (shots 01 and 04 first) |
| 3 | Light and air | Built (realism pass, PR #2) |
| 4 | Grass, trees, sand, flag | Built (realism pass, PR #2); flag cloth unchanged |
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

## Realism pass: light, air, post, grass, trees, sand (2026-12-29)

The live hole now aims at a photographed film still. Everything is procedural; no asset files were added.

- **Light table, driven by the ball.** Bag 7°/+30°/3600 K, address 9°/+32°/3900 K (fog 0.010, saturation 0.40), fairway 16°/+40°/4600 K (0.006, 0.70), green 24°/+55°/5200 K (0.003, 0.92). The page opens on the tee state (5°, fog 0.018, saturation 0.10) and lifts to the bag state. The look eases toward the state for the ball's position on the hole. `src/scene/world/Atmosphere.ts`.
- **Sky and IBL.** three's Preetham `Sky` with soft clouds, re-baked through PMREM into `scene.environment` when the sun moves more than 1° (at most 4 times a second). The sky fill sits well under the sun, so contre-jour shadow sides stay dense but never black.
- **Air.** Exponential height fog patched into every lit material through `onBeforeCompile` (no `THREE.Fog`): `1 - exp(-density*dist*(1-exp(-k*rayY))/(k*rayY))`, k = 0.12, guarded near rayY = 0, plus a thin distance haze (visibility about 5 km) so the three ridgelines recede even from the high flight camera. Inscatter runs from the ambient colour to the sun colour through Henyey-Greenstein, g = 0.76. The sky dome gets the same integral. There are 16 mist cards in the swale at d ≈ 130 yd, and they thin as the day warms.
- **Post** (`src/scene/post/Post.ts`): N8AO (cool-tinted) → god rays (high tier) → DOF on the ball → bloom (threshold 1.0, intensity 0.25, mipmap blur) → exposure + AgX, once (renderer is `NoToneMapping`, HalfFloat buffer) → grade (saturation per state, cool shadows, warm highlights) → SMAA → vignette 0.25. The shared DOM grain is unchanged.
- **Turf** (`TurfShader.ts`): the layout table in GLSL as analytic soft masks, so surface edges are smooth at any distance and bunkers (#CDB38C, flat floors, soft dark lip) have no jagged vertex edges. Stripes about 5 m wide follow the dogleg and read through the blades' lean (±6%). There's a checkerboard on the green, bands on the tee, detail by pixel footprint, clover patches, and dew glints that fade out by the fairway.
- **Grass** (`Grass.ts`): instanced blades in camera-centred wrapping tiles. A near LOD of 3-triangle blades and a far LOD of rough tufts are joined by a per-blade dithered crossfade. Heights are 10/12/32/65–90 mm by surface, and the green is shader-only. Roots are darkened, each blade gets hash colour, and blades are back-lit by the low sun. The surface is baked once to two textures (MRT), so blades do two lookups.
- **Wind** (`Wind.ts`): one advected two-octave gust field, 2.5 m/s from the left. It drives grass bend and sheen, tree sway (0.2/0.8/3 Hz) and the flag.
- **Trees** (`Trees.ts`): six species meshes grown from branch structure with leaf or bough cards. Normals are bent from the crown centre, foliage transmission is `pow(saturate(dot(V, -(L + N*0.35))), 4)*thickness*sunColor`, and alpha coverage is kept through the mips. Near and far LODs swap by camera distance. The dead tree stays near the green.
- **Tiers.** The tier is chosen after 60 measured warm-up frames (high, medium or low), then the pixel ratio adapts. Low tier: no AO, god rays or DOF, 1024 shadows, far trunks hidden and no club shadows.

**Checks:** `npm run build` is green (0 type errors, 7/7 tests). The drive still lands on the fairway (x −27.8, d 269.2 yd) and rests 45 yd out ("45 yards. The 60."). Played start to finish in Chrome at 1440×900 and 390×844 (driver, the 60, putt; birdie 3) with no console errors. Screenshots, metrics and the gust clip are in `docs/screenshots/realism/` (`npm run dev`, then `node scripts/capture.mjs`).

## The real No. 1 from the USGS lidar (2027-01-01)

The invented hole is gone. No. 1 is now the 2024 USGS 3DEP scan of Yardley Country Club, at true scale (no height exaggeration).

- **Where.** Back tee 40.234909, -74.837268 (UTM 18N 513843 E, 4453843 N), on the raised tee pad just east of the clubhouse. Green centre 40.232549, -74.837251 (513845 E, 4453581 N). The play line through the fairway is 299 m (327 yd); the card says 328. Found on the lidar hillshade and intensity, cross-checked against OpenStreetMap's hole 1 line and USDA NAIP imagery (neither shipped). `lidar/hole1-marked.png` (outside the repo) is the image sent for confirmation.
- **Frame.** Per the brief: tee at the origin, bearing = 179.57 deg (tee to green) - 3 = 176.57 deg, `x = dE cos b - dN sin b`, `z = -(dE sin b + dN cos b)`, y = height - tee height.
- **Data** (`public/course/`, built by `python3 tools/course_build.py --scan <scan_hole1> --trace tools/hole1_trace.json --out public/course --check <dir>`): `terrain.bin`, 481 x 481 uint16 heights on a 1 m grid over x -240..240, z -380..100 (452 KB); `course.json`, grid, outlines, 606 trees and 10 buildings (33 KB). Terrain.ts loads both with a top-level await, so `heightAt()` and `surfaceAt()` stay synchronous.
- **Outlines.** `tools/hole1_trace.json` holds spline control points in UTM: tees, fairway and green traced by hand, bunker sand thresholded from NAIP and shifted 1 m onto the lidar (the four bunker centroids then agree with the lidar depressions to 0.5 m), cart paths by hand. The build samples closed centripetal Catmull-Rom splines (chords at most 2.5 m, turns at most 4 deg). `surfaceAt()` and the turf shader use the same polylines: the shader carries them as constants in chunks of 16 segments with bounding boxes and takes an exact signed distance, so the edges stay analytic and smooth at any distance, and the grass bake reads them without any new uniform.
- **Trees.** One tree per lidar tree top inside the square and off the playing surfaces, paths and buildings, ordered nearest the play line first (so each tier cap keeps the visible ones). Scaled uniformly to the measured height. Conifer where the crown radius is under 0.2 x the height or inside the right of the dogleg (fir/pine model with the nearest crown shape), else `tree_small_02` stretched from 4.4 m to the measured height.
- **Buildings.** This survey leaves roofs unclassified, so `yardley_scan.py` now finds them (single-return points with no ground return below, planar by the Laplacian test) and writes `buildings.f32` heights. Rectangular houses get walls, a gable and a chimney; the clubhouse is stepped blocks at the measured roof heights.
- **Drive.** The brief's driver (start -9 deg, aim straight) carries 271 yd and lands in the first cut 3 m left of the fairway, just short-left of the green, and stops in the rough 44 yd from the pin ("44 yards. The 60."). No aim lands in the fairway and stops near 45 yd (+4 deg lands in the fairway and rolls into the front-left bunker), so the default aim stays straight. `npx tsx tools/drive_probe.ts [aim]` repeats the check.

## Speed run: feedback loop, real course, light (2027-01-01)

Lucas: "skip the character altogether", plus the speed-run brief (`docs/briefs/speedrun.md`).

- **Loop.** `?shot=tee|landing|approach|green&freeze=1`, `npm run shot` (four 1920×1080 views beside the target, ~10 s warm), `npm run sweep <setting> <values>`, `src/data/look.json` hot-reloaded (exposure, sun, sky, contrast, saturation, shadows, AO, grass, tree tints). `node scripts/video.mjs` records the full drive in real time.
- **No golfer, no Yeti.** The golfer model and code are deleted. The island trees are deleted too (savanna shapes).
- **Light**, chosen from sweeps and measurements: sky backdrop 1.8 (the target's cloud level), sky light 0.8 (sunlit turf to tree shade measured at 4.1:1), exposure 0.97, look saturation 1.1.
- **Trees.** Impostors re-baked from the scans at 2× (256 px per view) with coverage-preserving mips. They now cast their own silhouette shadows. Leaf cards keep crown normals on back faces, so crowns are no longer half black. Leaf litter sits under every lidar crown.
- **Camera.** The flight chase rides above the ball and looks toward the landing spot, so the hole stays in frame.
- **Interface.** The clipped "dock" was Astro's dev toolbar (dev only). The note now sits inside the scorecard, and the signs are painted boards on posts.
- **Drive on the real hole:** carries 271 yd into the first cut, 3 m left of the fairway, and rests in the rough 44 yd from the pin ("44 yards. The 60."). The real fairway turns earlier than the invented one; the terrain was not changed to force the old outcome.

**Measured** (Chrome, Apple M-series, ANGLE/Metal): desktop 1920×1080 at DPR 1, high tier, 60 fps, 1.02–1.15M triangles, 173–213 draws. Desktop 1440×900 at DPR 2, high tier, 60 fps, 1.05–1.10M triangles. Phone 390×844 (emulated), low tier, 60 fps, 143–247k triangles, 76–91 draws. The hole was played start to finish at both sizes (drive, the 60, putt: birdie 3) with no console errors. Frames, overlay and video are in `docs/screenshots/speedrun/`.

## Bag-first, step 1: the home view (2027-01-01)

Lucas: "The golf bag is the site. The course is the backdrop." Priorities and the freeze are in `CLAUDE.md`; frozen-area notes go in `LATER.md`.

- `/` opens on the bag, standing on the first tee in full sun. The look is 85 mm (16.1° vertical FOV) with shallow focus on the bag and the frozen course soft behind it. The sun is the key from the left, with a warm rim from behind right. The bag fills ~73% of the frame height, a little right of centre, with the name and one line at left. `/?play` and `?shot=` go straight to the hole.
- The bag is a TEMP stand bag at true size (`src/scene/home/BagTemp.ts`, every mesh named `TEMP_*`). It exposes the anchors `towel_ring`, `handle`, `valuables_pocket`, `side_pocket`, `strap` and `club_1`…`club_14`, and every item hangs on an anchor. Items: coin pocket (half unzipped, three coins), pig / Yardley / Odyssey covers, speaker on a carabiner, name tag, yardage book, clubs, Yeti photo. No Yeti model yet: the spot stays empty rather than getting a primitive dog.
- Click or tap any item: the camera moves in over 0.9 s (one ease), the item fills ~half the frame, and the words sit beside it as HTML. Escape, Back or a click outside returns. Each item has a URL (`/?item=coins`). Hover lifts the item and names it. Scroll, arrow keys and swipes step through the items in the brief's order. Drag turns the bag up to 60° each way with weight and settle. The speaker, tag and towel sway in the course's gust field, and the pig wobbles when the bag turns. The pig's panel has "Take it to the tee", which opens the Play view.
- Picking: the real meshes are hit first, with enlarged invisible proxies when the pointer misses. All nine items open correctly by click at 1440×900 and by tap at 390×844. A keyboard / screen-reader list of every item appears on keyboard focus.
- Words: `src/data/bagItems.ts`. Everything Lucas hasn't written is a bracketed draft.

**Measured** (Chrome, Apple M-series): home at 1920×1080 and 1440×900, high tier, 60 fps, 224 draws, ~1.03M triangles. Phone 390×844: low tier, 60 fps, 203 draws (over the 100 phone budget; step 7), 257k triangles. No console errors. Recording: `docs/screenshots/bag/home-step1.mp4` (`node scripts/home-video.mjs`).
