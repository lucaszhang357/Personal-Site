# Asset audit: realism fix (Play view)

Lucas's direction (2026-12-30): no procedural stand-ins for anything organic. Trees, shrubs, grass textures, the golfer, Yeti and the bag come from real asset files, or the spot stays empty. Free assets may be downloaded; paid ones need his OK first.

Decisions (2026-12-30): install Blender (done, 5.3.1, checksum verified); use the free Poly Haven broadleaf trees for now; golfer = best free option; Yeti after Gate 2.

Source files live in `reference/assets-src/` and processed files in `reference/assets-out/` (both git-ignored until they're placed and compressed). Sizes are the 1K glTF downloads (mesh plus textures).

## Trees and shrubs

| Asset | Source | License | Price | Source tris | Download | Processed |
|---|---|---|---|---|---|---|
| Fir (3 trees: 18.9 m, 14.1 m, 14.5 m) | [Poly Haven fir_tree_01](https://polyhaven.com/a/fir_tree_01) | CC0 | free | 6.98M | 487 MB | fir_a / fir_b / fir_c |
| Pine (17.6 m) | [Poly Haven pine_tree_01](https://polyhaven.com/a/pine_tree_01) | CC0 | free | 17.4M | 958 MB | pine_a |
| Small broadleaf tree (4.4 m) | [Poly Haven tree_small_02](https://polyhaven.com/a/tree_small_02) | CC0 | free | 2.06M | 101 MB | LOD0 16.0k, LOD1 2.8k |
| Island tree 01 (coastal, ~5 m) | [Poly Haven island_tree_01](https://polyhaven.com/a/island_tree_01) | CC0 | free | 3.73M | 66 MB | processing |
| Island tree 02 (coastal, 3.4 m) | [Poly Haven island_tree_02](https://polyhaven.com/a/island_tree_02) | CC0 | free | 1.07M | 46 MB | processing |
| Island tree 03 (low, windswept) | [Poly Haven island_tree_03](https://polyhaven.com/a/island_tree_03) | CC0 | free | 4.76M | 85 MB | processing |
| Shrubs for tree bases | [Poly Haven shrub_02](https://polyhaven.com/a/shrub_02), [shrub_04](https://polyhaven.com/a/shrub_04) | CC0 | free | 52k / 48k | 2 MB each | to do |
| Long grass clumps | [Poly Haven grass_medium_01](https://polyhaven.com/a/grass_medium_01) | CC0 | free | 1.6M | 3 MB | to do |
| Oak, maple, tulip poplar | SpeedTree / Fab / CGTrader | paid | not bought | — | — | **empty for now** (no free species models found) |

The broadleaf set is thin. `tree_small_02` is a small tree, and the island trees are low coastal shapes, not Pennsylvania hardwoods. They fill the background; proper oak, maple and tulip poplar models would need a purchase.

## Ground, sky

| Asset | Source | License | Price | Size (2K) | Use |
|---|---|---|---|---|---|
| Sky HDRI, sun measured at 37.8° | [Poly Haven kloofendal_38d_partly_cloudy_puresky](https://polyhaven.com/a/kloofendal_38d_partly_cloudy_puresky) | CC0 | free | 2K .hdr 6 MB, 4K 19 MB | `scene.environment` and background. Chosen from 92 partly cloudy candidates by measuring the sun pixel. |
| Short dense lawn (tee, fairway, green) | [ambientCG Grass004](https://ambientcg.com/view?id=Grass004), [Grass005](https://ambientcg.com/view?id=Grass005) | CC0 | free | ~38 MB each (zip with colour, normal, roughness, AO, height) | turf layers |
| Lawn, darker (first cut) | [ambientCG Grass001](https://ambientcg.com/view?id=Grass001) | CC0 | free | 37 MB | first cut |
| Rough | [Poly Haven leafy_grass](https://polyhaven.com/a/leafy_grass), [sparse_grass](https://polyhaven.com/a/sparse_grass) | CC0 | free | 23 / 20 MB | rough |
| Bunker sand | [Poly Haven coast_sand_01](https://polyhaven.com/a/coast_sand_01) | CC0 | free | 15 MB | sand (tinted to #CDB38C) |
| Forest floor, mulch | [Poly Haven forest_leaves_02](https://polyhaven.com/a/forest_leaves_02) | CC0 | free | 7 MB | under trees |

## Golfer

| Asset | Source | License | Price | Notes |
|---|---|---|---|---|
| Rigged man, collared shirt, khaki trousers, belt, brown shoes (#14), or dark short-sleeve collar (#11) | [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) Male_Adult_14 / _11 | MIT | free | 2K body and head colour and normal maps. Best free option found. No cap. Game-NPC level, below the target's golfer. |
| Golf drive animation | [Mixamo](https://www.mixamo.com) "Golf Drive" | Adobe Mixamo terms (royalty-free) | free with an Adobe ID | Needs Lucas's Adobe login to download (CMU gives him Creative Cloud, but any Adobe ID works). |
| Golf swing mocap | [CMU Graphics Lab Motion Capture Database](http://mocap.cs.cmu.edu), subject 64 (golf) | free, commercial products allowed, no reselling raw data | free | mocap.cs.cmu.edu refused connections from here; to retry or use a BVH mirror. |
| Golf Animation Pack (Ailive) | [Fab](https://www.fab.com/listings/3ebc99f8-06f4-4de1-83d7-7f1bdead8345) | Fab Personal | $1.99 | Not bought. FBX animations; the listing doesn't say a character mesh is included. |
| Golf Animations, Motion Cast 05 | [Superhive](https://superhivemarket.com/products/golf-animations---motion-cast05-vol) / [CGTrader](https://cgtrader.com/3d-models/sports/game/golf-animations-motion-cast05-vol1) | royalty-free | price not visible (page behind a Cloudflare check) | Not bought. 36 clips by a pro golfer, 3 driver swings. |

What CMU gives you, as far as I can check: Adobe Creative Cloud and Autodesk education titles (Maya, and so on). Those are tools, not character assets. I found nothing that unlocks Fab, Superhive, CGTrader or Reallusion content for free. Checking whether your CMU Adobe plan includes Substance 3D Assets needs your login.

MetaHuman is free, but its license covers rendering in Unreal Engine; shipping it in three.js looks outside the terms, so I've left it out.

## Yeti, the bag

| Asset | Source | License | Price | Status |
|---|---|---|---|---|
| Rigged Samoyed | [Superhive samoyed-dog](https://superhivemarket.com/products/samoyed-dog) | — | price not visible | after Gate 2 (Lucas's call) |
| Golf bag | — | — | — | removed from the Play view until a real model is found |

## Processing pipeline (Blender 5.3.1, headless)

`scripts/blender/process_tree.py`:
- **LOD0:** wood decimated to about 6k triangles. Leaves become crossed cards, one per spatial cluster of the scan's own leaf islands (2.5k–5k cards). Cards are textured from an atlas rendered off the real scan, one isolated cluster per cell, with normals bent out from the crown.
- **LOD1:** about 1.2k wood triangles plus 400–900 larger cards.
- **LOD2:** a hemi-octahedral 8×8 impostor rendered from the full-resolution scan, albedo plus normal. The depth layer is still to do.

`scripts/blender/gate1_render.py` renders each tree alone on 18% gray under the play HDRI, with the sun rotated 38° up behind the camera's left shoulder.

Still to do on the pipeline: KTX2 textures and meshopt geometry (gltf-transform), the impostor depth layer, and checking mip alpha coverage in three.js.
