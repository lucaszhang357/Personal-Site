#!/usr/bin/env python3
"""Turn the public 2024 USGS lidar scan of Yardley Country Club into game-ready data.

Install:  python3 -m pip install numpy scipy "laspy[lazrs]" pillow pyproj
Overview: python3 yardley_scan.py
One hole: python3 yardley_scan.py --center LAT LON --size 500 --res 0.5 --out scan_hole1

First run downloads four tiles, about 520 MB in total.

Writes to the output folder:
  terrain.f32      bare-ground heights in metres, float32 little-endian, row 0 = north, column 0 = west
  terrain16.png    the same heights scaled to 16 bit (scale and offset in meta.json)
  trees.json       one entry per detected tree: position, height, crown radius
  buildings.png    white where the scan marks a building
  buildings.f32    highest building return above ground per cell, metres (0 = none)
  hillshade.png    shaded relief, shows tees, greens, mounds and bunkers
  intensity.png    laser brightness from above, helps separate sand, turf and paths
  canopy.png       tree height map
  meta.json        grid size, resolution and map coordinates
"""
import argparse, json, os, urllib.request
import laspy
import numpy as np
from PIL import Image
from pyproj import Transformer
from scipy import ndimage
from scipy.spatial import cKDTree

BASE = ("https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/"
        "PA_17County_D24/PA_17Co_5_D24/LAZ/USGS_LPC_PA_17County_D24_18TWK{}.laz")
TILES = ("513453", "513454", "514453", "514454")   # E km, N km (first digit dropped)


def tile_overlaps(tile, x0, y0, x1, y1):
    e, n = int(tile[:3]) * 1000, 4_000_000 + int(tile[3:]) * 1000
    return e < x1 and e + 1000 > x0 and n < y1 and n + 1000 > y0


def fetch(tile, folder):
    path = os.path.join(folder, f"{tile}.laz")
    if not os.path.exists(path):
        os.makedirs(folder, exist_ok=True)
        print("downloading", tile)
        urllib.request.urlretrieve(BASE.format(tile), path + ".part")
        os.replace(path + ".part", path)
    return path


def load(paths, x0, y0, x1, y1):
    parts = []
    for p in paths:
        with laspy.open(p) as f:
            for c in f.chunk_iterator(2_000_000):
                x, y = np.asarray(c.x), np.asarray(c.y)
                k = (x >= x0) & (x < x1) & (y >= y0) & (y < y1)
                if k.any():
                    parts.append(np.column_stack([x[k], y[k], np.asarray(c.z)[k],
                                 np.asarray(c.classification)[k], np.asarray(c.intensity)[k],
                                 np.asarray(c.number_of_returns)[k]]))
    if not parts:
        raise SystemExit("No scan points in that area. Check --center.")
    return np.concatenate(parts)


def fill(grid):
    bad = np.isnan(grid)
    if bad.all():
        raise SystemExit("No usable points for this grid.")
    idx = ndimage.distance_transform_edt(bad, return_distances=False, return_indices=True)
    return grid[tuple(idx)]


def save_gray(path, a, lo=None, hi=None):
    lo = np.percentile(a, 1) if lo is None else lo
    hi = np.percentile(a, 99) if hi is None else hi
    Image.fromarray((np.clip((a - lo) / max(hi - lo, 1e-6), 0, 1) * 255).astype(np.uint8)).save(path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--center", nargs=2, type=float, default=(40.23477, -74.83836), metavar=("LAT", "LON"))
    ap.add_argument("--size", type=float, default=1200, help="width of the square, metres")
    ap.add_argument("--res", type=float, default=1.0, help="metres per cell")
    ap.add_argument("--out", default="scan_overview")
    ap.add_argument("--cache", default="lidar_cache")
    ap.add_argument("--laz", nargs="*", help="use these files and skip the download")
    a = ap.parse_args()

    to_utm = Transformer.from_crs(4326, 32618, always_xy=True)
    cx, cy = to_utm.transform(a.center[1], a.center[0])
    n = int(round(a.size / a.res))
    x0, y0 = cx - n * a.res / 2, cy - n * a.res / 2
    x1, y1 = x0 + n * a.res, y0 + n * a.res
    paths = a.laz or [fetch(t, a.cache) for t in TILES if tile_overlaps(t, x0, y0, x1, y1)]
    P = load(paths, x0, y0, x1, y1)
    P = P[~np.isin(P[:, 3], (7, 18))]                      # drop noise
    col = np.clip(((P[:, 0] - x0) / a.res).astype(int), 0, n - 1)
    row = np.clip(((y1 - P[:, 1]) / a.res).astype(int), 0, n - 1)
    flat = row * n + col

    # Bare ground: mean of ground returns, gaps filled, lightly smoothed.
    g = P[:, 3] == 2
    cnt = np.bincount(flat[g], minlength=n * n)
    tot = np.bincount(flat[g], P[g, 2], minlength=n * n)
    dtm = np.where(cnt > 0, tot / np.maximum(cnt, 1), np.nan).reshape(n, n)
    dtm = ndimage.gaussian_filter(fill(dtm), 0.8)

    # Laser brightness of the ground.
    inten = np.where(cnt > 0, np.bincount(flat[g], P[g, 4], minlength=n * n) / np.maximum(cnt, 1), np.nan)
    inten = fill(inten.reshape(n, n))

    # Buildings, then canopy height above ground.
    b = P[:, 3] == 6
    bld = np.bincount(flat[b], minlength=n * n).reshape(n, n) > 0
    if not b.any():
        # This survey leaves buildings unclassified (class 1). A roof is a patch of
        # single-return points well above the ground with no ground return under it
        # (leaf-off canopy lets ground returns through; a roof does not).
        u = ~g
        hu = P[u, 2] - dtm.ravel()[flat[u]]
        up = hu > 2.5
        nall = np.bincount(flat[u][up], minlength=n * n)
        nsingle = np.bincount(flat[u][up & (P[u, 5] == 1)], minlength=n * n)
        cand = ((cnt == 0) & (nall > 0) & (nsingle >= 0.8 * nall)).reshape(n, n)
        cand = ndimage.binary_closing(cand, iterations=max(1, int(1 / a.res)))
        cand = ndimage.binary_opening(cand, iterations=max(1, int(1 / a.res)))
        # Dense evergreens pass those tests too; a roof is made of planes, a crown is
        # not: keep patches whose surface has a small median |Laplacian|.
        top = np.zeros(n * n)
        np.maximum.at(top, flat[u][up], hu[up])
        lap = np.abs(ndimage.laplace(ndimage.median_filter(top.reshape(n, n), 3)))
        lab, nl = ndimage.label(cand)
        idx = np.arange(1, nl + 1)
        area = ndimage.sum(cand, lab, idx) * a.res ** 2
        flat_ok = ndimage.median(lap, lab, idx) < 0.3
        bld = ndimage.binary_fill_holes(np.isin(lab, idx[(area >= 40) & flat_ok]))
        b = ~g & bld.ravel()[flat]
    bh = np.zeros(n * n)                                   # roof height above ground, per cell
    np.maximum.at(bh, flat[b], np.clip(P[b, 2] - dtm.ravel()[flat[b]], 0, 40))
    v = ~g & ~b
    h = P[v, 2] - dtm.ravel()[flat[v]]
    ok = (h > 0) & (h < 50)
    chm = np.zeros(n * n)
    np.maximum.at(chm, flat[v][ok], h[ok])
    chm = chm.reshape(n, n)
    chm[ndimage.binary_dilation(bld, iterations=max(1, int(2 / a.res)))] = 0

    # Tree tops: local peaks in the smoothed canopy. Smoothing widens crowns about 1 m, removed below.
    s = ndimage.gaussian_filter(chm, 1.0 / a.res)
    win = max(3, int(round(5 / a.res)) | 1)
    peak = (s == ndimage.maximum_filter(s, win)) & (s > 3)
    pr, pc = np.nonzero(peak)
    trees = []
    if len(pr):
        kd = cKDTree(np.column_stack([pr, pc]))
        rr, cc = np.nonzero(s > 2)
        d, who = kd.query(np.column_stack([rr, cc]), distance_upper_bound=9 / a.res)
        area = np.bincount(who[np.isfinite(d)], minlength=len(pr)) * a.res ** 2
        k = int(round(1.5 / a.res))
        for i, (r, c) in enumerate(zip(pr, pc)):
            top = chm[max(0, r - k):r + k + 1, max(0, c - k):c + k + 1].max()
            trees.append({"east": round((c + .5) * a.res, 2), "south": round((r + .5) * a.res, 2),
                          "ground": round(float(dtm[r, c]), 2), "height": round(float(top), 1),
                          "crownRadius": round(max(float(np.sqrt(area[i] / np.pi)) - 1.0, 0.8), 1)})

    os.makedirs(a.out, exist_ok=True)
    f = lambda name: os.path.join(a.out, name)
    dtm.astype("<f4").tofile(f("terrain.f32"))
    lo, hi = float(dtm.min()), float(dtm.max())
    Image.fromarray(((dtm - lo) / max(hi - lo, 1e-6) * 65535).astype(np.uint16)).save(f("terrain16.png"))
    gy, gx = np.gradient(dtm * 3, a.res)                   # 3x relief, preview only
    shade = (1 - gx + gy) / np.sqrt(1 + gx ** 2 + gy ** 2)
    save_gray(f("hillshade.png"), shade)
    save_gray(f("intensity.png"), inten)
    save_gray(f("canopy.png"), chm, 0, 30)
    Image.fromarray((bld * 255).astype(np.uint8)).save(f("buildings.png"))
    bh.reshape(n, n).astype("<f4").tofile(f("buildings.f32"))
    json.dump(trees, open(f("trees.json"), "w"))
    json.dump({"cells": n, "metresPerCell": a.res, "crs": "EPSG:32618", "westEdge": x0, "northEdge": y1,
               "minHeight": lo, "maxHeight": hi, "trees": len(trees),
               "source": "USGS 3DEP lidar, PA_17County_D24"}, open(f("meta.json"), "w"), indent=1)
    print(f"{len(P):,} points | relief {hi - lo:.1f} m | {len(trees)} trees | wrote {a.out}/")


if __name__ == "__main__":
    main()
