# Shopping list (nothing bought)

Paid or login-gated options that would lift the hole past what the free assets allow. Nothing here has been bought or downloaded. Prices are from the listing pages where visible; check each page before buying, since prices and licenses change.

## The gap that matters most: Pennsylvania hardwoods

Today the only free scanned broadleaf tree is Poly Haven `tree_small_02` (a 4.4 m tree). On the real course it has to stand in for 15–25 m oaks, maples and tulip poplars, so it's stretched 3–5×. No free, engine-agnostic, scanned oak, maple or tulip poplar exists that I could find:

- Poly Haven: its entire nature catalogue was checked (2027-01-01). Its only broadleaf trees are `tree_small_02`, three coastal "island" trees (removed: wrong silhouette for Pennsylvania), `jacaranda_tree` (subtropical) and two quiver trees (desert).
- Quixel Megascans / Megaplants on Fab (Black Alder, Norway Maple, European Beech, Hornbeam) are free but **licensed for Unreal Engine only**, so they can't ship in a three.js site.
- Sketchfab: many oak scans are CC BY-NC, which rules out this site. CC BY ones need a login to download.

| Item | Where | License | Price | Notes |
|---|---|---|---|---|
| EVERYPlant English Oak 1 (15 models) | [CGTrader](https://cgtrader.com/3d-models/plant/leaf/everyplant-english-oak-1-16-models-b96b15c5-5b92-428e-b902-a95c4df311a8) | Royalty Free | see listing | Several sizes of one species; would need the same LOD/impostor processing as the Poly Haven trees (`scripts/blender/process_tree.py`). |
| EVERYPlant English Oak 3 (15 models) | [CGTrader](https://cgtrader.com/3d-models/plant/leaf/everyplant-english-oak-3-16-models-c2264286-55ea-4d43-ae59-b6bb039100fd) | Royalty Free | see listing | As above. |
| White oak trees | [CGTrader](https://www.cgtrader.com/3d-models/plant/leaf/white-oak-trees) | Royalty Free | see listing | White oak is native to the Delaware Valley. |
| SpeedTree library: Red Maple, White Oak, Tulip Tree | [SpeedTree store](https://store.speedtree.com) | SpeedTree model license (check the non-Unreal export terms) | subscription or per model | Game-ready LODs and wind; the best species match if the license allows glTF export for the web. |
| Sketchfab CC BY tree scans | [Sketchfab, CC BY filter](https://sketchfab.com/search?features=downloadable&licenses=322a749bcfa841b29dff1e8a1bb74b0b&q=oak+tree&type=models) | CC BY 4.0 (attribution in CREDITS.md) | free, needs a Sketchfab login | Free, but needs your login to download; I can't sign in for you. |

## Cancelled by your direction

- Golfer, Yeti, golf bag: "skip the character altogether" (2026-12-31). The Rocketbox golfer and all golfer code are removed.
