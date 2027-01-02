# Speed run: real Yardley scan, one long pass

Before pasting:
1. Put `yardley_scan.py` in the project as `tools/yardley_scan.py`.
2. Save your newest screenshot as `reference/current.png`. Keep `reference/target.png`.
3. In Google Maps satellite view, right-click the back tee of hole 1, then the middle of the green. Paste both coordinates into the first two lines below.

---

```text
TEE:   [lat, lon]
GREEN: [lat, lon]

Progress is too slow. You are changing a few things per round and guessing at a place that has been laser scanned. Change both. This message replaces the approval gates in earlier prompts. Work through everything below in one run. Stop only to spend money, or if the tee and green cannot be found.

=== 1. BUILD THE FEEDBACK LOOP FIRST (30 minutes at most) ===
- URL flags: ?shot=tee|landing|approach|green&freeze=1. Fixed camera, fixed time, fixed wind, no UI animation.
- `npm run shot`: one command, captures all four views at 1920x1080 and saves a sheet with target.png on the left and the new frame on the right. Under 15 seconds. Keep the browser and dev server warm between runs. Use the real GPU, not software rendering.
- Put every look setting in one file, look.json: exposure, sun angle, sun and sky strength, contrast, saturation, tint per tree species, shadow bias, grass height and density. Hot reload it.
- `npm run sweep <setting> <values>`: one contact sheet with every value. Choose from sheets. Do not nudge one number at a time.

=== 2. USE THE REAL COURSE ===
tools/yardley_scan.py turns the public 2024 USGS lidar scan of Yardley Country Club into bare-ground terrain, real tree positions with heights and crown sizes, building outlines and laser-brightness maps. Read its header, then:
  python3 -m pip install numpy scipy "laspy[lazrs]" pillow pyproj
  python3 tools/yardley_scan.py
  python3 tools/yardley_scan.py --center <midpoint of tee and green> --size 500 --res 0.5 --out scan_hole1
If TEE or GREEN is blank, find hole 1 on hillshade.png, intensity.png and buildings.png: par 4, 328 yards, dogleg right, starting beside the clubhouse. Send me one marked image to confirm and keep working on sections 3 and 4 meanwhile.

Place it in the scene:
- Tee is the origin. bearing = compass bearing from tee to green, minus 3 degrees.
- dE = east - teeEast, dN = teeSouth - south, both in metres.
- x = dE*cos(bearing) - dN*sin(bearing)
- z = -(dE*sin(bearing) + dN*cos(bearing))
- y = scan height minus tee height.
Then:
- Replace the invented terrain with terrain.f32 at true scale. Cancel the earlier 1.8x height exaggeration.
- Delete all hand-placed trees. Plant one tree per entry in trees.json, scaled to its measured height and crown radius.
- Trace tee, fairway, bunkers, green and cart path from hillshade.png, intensity.png and current public aerial imagery. Use smooth splines, no straight polygon edges. Trace shapes only. Do not ship imagery without checking its license.
- Place the clubhouse and the house behind the green from buildings.png.
- Species: spruce and other conifers on the inside right of the dogleg, broad hardwoods elsewhere. Check against these photos: https://homepage.villanova.edu/joseph.bausch/images/albums/Yardley/index.html
Check: draw the new terrain, trees and outlines from above over the aerial. Tee, green and bunkers must line up within 3 metres.
Credit "Elevation data: USGS 3DEP" in the site credits.

=== 3. RUN THESE IN PARALLEL ===
Use a subagent with its own git worktree for each. Each one owns only its own files, so nobody waits.
A. Course: all of section 2.
B. Trees and rough: section 4, items 2, 3 and 4.
C. Light and sky: section 4, items 1 and 5. Test on the current scene.
D. Golfer, ball, Yeti, bag: section 4, items 6 and 7.
E. Interface: section 4, item 8.
Merge when A is done, then run one shared light pass with sweeps. You are the only one who edits look.json after the merge.

=== 4. WHAT IS WRONG IN current.png, IN ORDER OF VISUAL IMPACT ===
1. LIGHT IS DULL. The sky is gray and dim while the grass looks sunlit, so they look like two different photos. Use one clear late-morning HDRI for the sky and all lighting. Match the sun direction to its real sun. Raise exposure until white clouds sit just below clipping. Target ratio of sunlit grass to tree shade: about 4 to 1.
2. TREES ARE WRONG FOR PENNSYLVANIA. Many have the flat umbrella tops and twisted trunks of dry savanna trees. Remove those species. Use oak, maple, tulip poplar and Norway spruce with full crowns.
3. FAR TREES ARE SMOOTH GREEN SMUDGES, worst on the tall one at center. Rebake impostors at higher resolution with alpha coverage preserved, normals and depth. Use real geometry to 80 m. Foliage needs sun on one side, shade on the other, and light passing through leaf edges.
4. THE ROUGH IS BARE OLIVE GROUND. It needs dense 60 to 80 mm grass near the camera, a real rough texture beyond, leaf litter under trees, and a ragged edge where the tee meets it.
5. TREES CAST ALMOST NO SHADOWS. Only one striped patch at left. Every tree needs a soft shadow joined to its trunk. Fix the stripes with shadow bias and cascade settings.
6. THE GOLFER. Keep the pose. Give him a white cap, a fitted light quarter-zip, dark golf trousers and white golf shoes, and make him about 19 years old and athletic. Close both hands around the grip. Seat his feet in the turf. The driver head must sit behind the ball, not on top of it. Put the ball on a visible tee.
7. MISSING: Yeti beside the gray Titleist stand bag, left of the golfer and about 2 m behind him.
8. INTERFACE. The bottom dock is cut off by the screen edge. Fix or remove it. Fold the "carries about 271 yd" box into the scorecard. Find out what the white rectangles on the course are. If they are missing textures or debug objects, remove them.

=== 5. HOW TO WORK ===
- Largest visual problem first. No refactoring, no other pages, no new features.
- If an approach fails twice, switch approach. Do not try a third time.
- Every asset must be a real model or a photo texture. Use free ones now. Collect paid options in one shopping list with links and prices, and keep going with the best free one.
- After each merge, take the sheet and look at it. Do not judge from code.

=== 6. WHEN TO COME BACK TO ME ===
Once, when all of section 4 is done or you are truly blocked. Send:
1. The sheet: target.png beside all four views.
2. The top-down overlay on the aerial.
3. A 10-second video of the full shot.
4. Scores out of 10 for light, trees, turf, shadows, golfer and accuracy to the real hole, with the weakest named.
5. The shopping list.
Start now. Do not reply with a plan.
```
