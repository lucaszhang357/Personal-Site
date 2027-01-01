#!/usr/bin/env python3
"""Scan of one hole (tools/yardley_scan.py output) -> the game's course data.

  python3 tools/course_build.py --scan ../lidar/scan_hole1 --trace tools/hole1_trace.json \
      --out public/course --check ../lidar

The game frame (docs/briefs/speedrun.md, section 2): the back tee is the origin,
bearing = compass bearing tee -> green minus 3 degrees,
  dE = east - teeEast, dN = north - teeNorth (metres)
  x = dE*cos(b) - dN*sin(b),  z = -(dE*sin(b) + dN*cos(b)),  y = height - tee height.
True scale, no exaggeration.

Writes to --out (shipped):
  terrain.bin   uint16 little-endian heights, row 0 = smallest z, column 0 = smallest x,
                y = value * scale + offset (metres, relative to the tee)
  course.json   grid description, the traced outlines (dense polylines, game metres),
                trees (x, z, height, crown radius, kind), building massing
Writes to --check (not shipped): overlay.png, the top-down alignment check.

The trace file (tools/hole1_trace.json) holds the traced outlines as spline
control points in UTM 18N metres, with the tee and green points. Outlines are closed centripetal Catmull-Rom splines, sampled
adaptively (no chord longer than 2.5 m, no turn over 4 degrees per chord).
"""
import argparse, json, math, os
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

GRID = dict(x0=-240.0, z0=-380.0, size=480.0, step=1.0)   # game metres, square (Grass bakes a square)


def catmull_closed(pts, closed=True, max_len=2.5, max_turn=4.0):
    """Centripetal Catmull-Rom through pts, adaptively sampled. Returns an (N, 2) array."""
    P = np.asarray(pts, float)
    n = len(P)
    if closed:
        ext = np.vstack([P[-1], P, P[0], P[1]])
        segs = n
    else:
        ext = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
        segs = n - 1
    out = []
    for i in range(segs):
        p0, p1, p2, p3 = ext[i], ext[i + 1], ext[i + 2], ext[i + 3]
        t0 = 0.0
        t1 = t0 + max(np.linalg.norm(p1 - p0), 1e-6) ** 0.5
        t2 = t1 + max(np.linalg.norm(p2 - p1), 1e-6) ** 0.5
        t3 = t2 + max(np.linalg.norm(p3 - p2), 1e-6) ** 0.5

        def at(t):
            a1 = (t1 - t) / (t1 - t0) * p0 + (t - t0) / (t1 - t0) * p1
            a2 = (t2 - t) / (t2 - t1) * p1 + (t - t1) / (t2 - t1) * p2
            a3 = (t3 - t) / (t3 - t2) * p2 + (t - t2) / (t3 - t2) * p3
            b1 = (t2 - t) / (t2 - t0) * a1 + (t - t0) / (t2 - t0) * a2
            b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3
            return (t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2

        fine = np.array([at(t) for t in np.linspace(t1, t2, 200)])
        out.append(fine[0])
        last = fine[0]
        last_dir = None
        for k in range(1, len(fine)):
            q = fine[k]
            d = q - last
            L = np.linalg.norm(d)
            turn = 0.0
            if last_dir is not None and L > 1e-9:
                c = np.clip(np.dot(d / L, last_dir), -1, 1)
                turn = math.degrees(math.acos(c))
            if L >= max_len or (turn >= max_turn and L > 0.15) or k == len(fine) - 1:
                if k == len(fine) - 1:
                    break
                out.append(q)
                last_dir = d / L
                last = q
    if not closed:
        out.append(P[-1])
    return np.array(out)


class Frame:
    def __init__(self, tee, green):
        self.tE, self.tN = tee
        gE, gN = green
        brg = math.degrees(math.atan2(gE - self.tE, gN - self.tN)) % 360
        self.bearing_tg = brg
        self.b = math.radians(brg - 3.0)

    def to_game(self, E, N):
        dE, dN = np.asarray(E) - self.tE, np.asarray(N) - self.tN
        c, s = math.cos(self.b), math.sin(self.b)
        return dE * c - dN * s, -(dE * s + dN * c)

    def to_utm(self, x, z):
        c, s = math.cos(self.b), math.sin(self.b)
        x, mz = np.asarray(x), -np.asarray(z)
        dE = x * c + mz * s
        dN = -x * s + mz * c
        return self.tE + dE, self.tN + dN


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scan", required=True)
    ap.add_argument("--trace", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--check", required=True)
    ap.add_argument("--max-trees", type=int, default=720)
    a = ap.parse_args()

    meta = json.load(open(os.path.join(a.scan, "meta.json")))
    n, res, W, Nn = meta["cells"], meta["metresPerCell"], meta["westEdge"], meta["northEdge"]
    dtm = np.fromfile(os.path.join(a.scan, "terrain.f32"), "<f4").reshape(n, n)
    bh = np.fromfile(os.path.join(a.scan, "buildings.f32"), "<f4").reshape(n, n)
    trees = json.load(open(os.path.join(a.scan, "trees.json")))
    tr = json.load(open(a.trace))

    px2utm = lambda e, s: (np.asarray(e, float), np.asarray(s, float))   # the trace is in UTM already
    utm2px = lambda E, N: ((np.asarray(E) - W) / res - 0.5, (Nn - np.asarray(N)) / res - 0.5)  # UTM -> (col, row)
    tee = tuple(map(float, tr["tee"])); green = tuple(map(float, tr["green"]))
    F = Frame(tee, green)

    def sample(grid, E, N, order=1):
        c, r = utm2px(E, N)
        return ndimage.map_coordinates(grid, [r, c], order=order, mode="nearest")

    teeH = float(sample(dtm, [tee[0]], [tee[1]])[0])

    # ---- terrain in the game frame ----
    g = GRID
    m = int(round(g["size"] / g["step"])) + 1
    xs = g["x0"] + np.arange(m) * g["step"]
    zs = g["z0"] + np.arange(m) * g["step"]
    X, Z = np.meshgrid(xs, zs)
    E, N = F.to_utm(X, Z)
    H = sample(dtm, E.ravel(), N.ravel()).reshape(m, m) - teeH
    lo, hi = float(H.min()), float(H.max())
    scale = max(hi - lo, 1e-3) / 65535
    q = np.round((H - lo) / scale).astype("<u2")
    os.makedirs(a.out, exist_ok=True)
    q.tofile(os.path.join(a.out, "terrain.bin"))
    Hq = q.astype(float) * scale + lo

    # ---- outlines ----
    def poly(pts, closed=True):
        P = np.asarray(pts, float)
        Ep, Np = px2utm(P[:, 0], P[:, 1])
        x, z = F.to_game(Ep, Np)
        dense = catmull_closed(np.column_stack([x, z]), closed=closed)
        return [[round(float(u), 2), round(float(v), 2)] for u, v in dense]

    def pts_game(pts):
        P = np.asarray(pts, float)
        x, z = F.to_game(*px2utm(P[:, 0], P[:, 1]))
        return np.column_stack([x, z])

    outl = {
        "tees": [poly(t) for t in tr["tees"]],
        "fairway": poly(tr["fairway"]),
        "green": poly(tr["green_outline"]),
        "bunkers": [poly(b) for b in tr["bunkers"]],
        "paths": [poly(p, closed=False) for p in tr["paths"]],
    }
    cl = pts_game([c[:2] for c in tr["centre"]])
    outl["centre"] = [[round(float(x), 2), round(float(z), 2), float(c[2])] for (x, z), c in zip(cl, tr["centre"])]

    def inside(px, pz, P):
        P = np.asarray(P)
        x0, z0 = P[:, 0], P[:, 1]
        x1, z1 = np.roll(x0, -1), np.roll(z0, -1)
        px, pz = np.asarray(px)[:, None], np.asarray(pz)[:, None]
        c = ((z0 > pz) != (z1 > pz)) & (px < x0 + (pz - z0) * (x1 - x0) / np.where(z1 == z0, 1e-9, z1 - z0))
        return c.sum(1) % 2 == 1

    def seg_dist(px, pz, P, closed=True):
        P = np.asarray(P)
        A = P if closed else P[:-1]
        B = np.roll(P, -1, 0) if closed else P[1:]
        px, pz = np.asarray(px)[:, None], np.asarray(pz)[:, None]
        ex, ez = B[:, 0] - A[:, 0], B[:, 1] - A[:, 1]
        t = np.clip(((px - A[:, 0]) * ex + (pz - A[:, 1]) * ez) / np.maximum(ex * ex + ez * ez, 1e-9), 0, 1)
        return np.hypot(px - (A[:, 0] + ex * t), pz - (A[:, 1] + ez * t)).min(1)

    # ---- buildings: connected components of the building mask -> rectangles ----
    lab, nl = ndimage.label(bh > 2.0)
    blds = []
    for i in range(1, nl + 1):
        rr, cc = np.nonzero(lab == i)
        if len(rr) * res * res < 25:
            continue
        Eb, Nb = W + (cc + 0.5) * res, Nn - (rr + 0.5) * res
        x, z = F.to_game(Eb, Nb)
        if not (g["x0"] < x.mean() < g["x0"] + g["size"] and g["z0"] < z.mean() < g["z0"] + g["size"]):
            continue
        hts = bh[rr, cc]
        # minimum-area rectangle by angle search
        best = None
        for ang in np.radians(np.arange(0, 90, 1.0)):
            u = x * math.cos(ang) + z * math.sin(ang)
            v = -x * math.sin(ang) + z * math.cos(ang)
            area = (u.max() - u.min()) * (v.max() - v.min())
            if best is None or area < best[0]:
                best = (area, ang, u.min(), u.max(), v.min(), v.max())
        _, ang, u0, u1, v0, v1 = best
        uc, vc = (u0 + u1) / 2, (v0 + v1) / 2
        cx, cz = uc * math.cos(ang) - vc * math.sin(ang), uc * math.sin(ang) + vc * math.cos(ang)
        ground = float(np.median(sample(dtm, Eb, Nb))) - teeH
        area = len(rr) * res * res
        fill = area / ((u1 - u0 + res) * (v1 - v0 + res))
        b = {"x": round(float(cx), 2), "z": round(float(cz), 2), "w": round(float(u1 - u0) + res, 2),
             "d": round(float(v1 - v0) + res, 2), "rot": round(float(ang), 4), "ground": round(ground, 2),
             "eave": round(float(np.percentile(hts, 30)), 2), "ridge": round(float(np.percentile(hts, 98)), 2),
             "area": round(area, 1), "fill": round(float(fill), 2)}
        if fill < 0.75:
            # Not a simple rectangle (the clubhouse): 1 m cells in the rectangle's frame,
            # row runs merged into blocks, each at its own roof height.
            u = x * math.cos(ang) + z * math.sin(ang) - u0
            v = -x * math.sin(ang) + z * math.cos(ang) - v0
            nu, nv = int(u.max()) + 1, int(v.max()) + 1
            occ = np.zeros((nv, nu)); hsum = np.zeros((nv, nu))
            np.add.at(occ, (v.astype(int), u.astype(int)), 1); np.add.at(hsum, (v.astype(int), u.astype(int)), hts)
            cell = ndimage.binary_closing(occ >= 2, iterations=1)
            hcell = np.where(occ > 0, hsum / np.maximum(occ, 1), 0)
            runs = {}
            for j in range(nv):
                row = np.r_[False, cell[j], False].astype(int)
                st, en = np.nonzero(np.diff(row) == 1)[0], np.nonzero(np.diff(row) == -1)[0]
                for a0, a1 in zip(st, en):
                    runs.setdefault((a0, a1), []).append(j)
            blocks = []
            for (a0, a1), js in runs.items():
                # consecutive rows with the same run -> one block
                grp = [[js[0]]]
                for j in js[1:]:
                    (grp[-1].append(j) if j == grp[-1][-1] + 1 else grp.append([j]))
                for gj in grp:
                    if (a1 - a0) * len(gj) < 6:
                        continue
                    hh = hcell[gj[0]:gj[-1] + 1, a0:a1]
                    hv = float(np.percentile(hh[hh > 0], 60)) if (hh > 0).any() else b["eave"]
                    bu, bv = u0 + (a0 + a1) / 2, v0 + (gj[0] + gj[-1] + 1) / 2
                    blocks.append([round(bu * math.cos(ang) - bv * math.sin(ang), 2), round(bu * math.sin(ang) + bv * math.cos(ang), 2),
                                   int(a1 - a0), len(gj), round(max(hv, 2.6), 2)])
            b["blocks"] = blocks
        blds.append(b)

    # ---- trees ----
    tE, tS = np.array([t["east"] for t in trees]), np.array([t["south"] for t in trees])
    Et, Nt = W + tE, Nn - tS                                   # scan metres (east, south) -> UTM
    tx, tz = F.to_game(Et, Nt)
    th = np.array([t["height"] for t in trees]); trad = np.array([t["crownRadius"] for t in trees])
    margin = 6
    k = (tx > g["x0"] + margin) & (tx < g["x0"] + g["size"] - margin) & (tz > g["z0"] + margin) & (tz < g["z0"] + g["size"] - margin)
    play = np.zeros(len(tx), bool)
    for P in [outl["fairway"], outl["green"], *outl["tees"], *outl["bunkers"]]:
        play |= inside(tx, tz, P)
    for P in outl["paths"]:
        play |= seg_dist(tx, tz, P, closed=False) < 1.5
    bmask = ndimage.binary_dilation(bh > 2.0, iterations=int(2 / res))
    c_, r_ = utm2px(Et, Nt)
    onb = bmask[np.clip(np.round(r_).astype(int), 0, n - 1), np.clip(np.round(c_).astype(int), 0, n - 1)]
    keep = k & ~play & ~onb
    # Visibility priority: distance to the line of play (tee -> centre -> green).
    line = np.vstack([[0, 0], cl[:, :2], pts_game([tr["green"]])])
    dline = seg_dist(tx, tz, line, closed=False)
    ratio = trad / np.maximum(th, 1)
    region = np.array(tr.get("conifer_region", []), float)
    inreg = inside(tx, tz, pts_game(region)) if len(region) else np.zeros(len(tx), bool)
    kind = np.where(inreg | ((ratio < 0.2) & (th > 9)), "conifer", "broad")
    order = [i for i in np.argsort(dline) if keep[i]][: a.max_trees]
    tout = [[round(float(tx[i]), 2), round(float(tz[i]), 2), float(th[i]), float(trad[i]), 1 if kind[i] == "conifer" else 0,
             round(float(sample(dtm, [Et[i]], [Nt[i]])[0] - teeH), 2)] for i in order]

    from pyproj import Transformer
    ll = Transformer.from_crs(32618, 4326, always_xy=True)
    tlon, tlat = ll.transform(*tee); glon, glat = ll.transform(*green)
    gx, gz = F.to_game(*green)
    course = {
        "source": "USGS 3DEP lidar, PA_17County_D24 (2024), via tools/yardley_scan.py + tools/course_build.py",
        "tee": {"utm": [round(tee[0], 2), round(tee[1], 2)], "latlon": [round(tlat, 6), round(tlon, 6)], "height": round(teeH, 2)},
        "green": {"utm": [round(green[0], 2), round(green[1], 2)], "latlon": [round(glat, 6), round(glon, 6)],
                  "game": [round(float(gx), 2), round(float(gz), 2)]},
        "bearingTeeGreen": round(F.bearing_tg, 2), "bearing": round(F.bearing_tg - 3.0, 2),
        "grid": {"x0": g["x0"], "z0": g["z0"], "step": g["step"], "n": m, "scale": scale, "offset": lo, "file": "terrain.bin"},
        "outlines": outl,
        "trees": tout, "treeFields": ["x", "z", "height", "crownRadius", "conifer", "ground"],
        "buildings": blds,
    }
    json.dump(course, open(os.path.join(a.out, "course.json"), "w"), separators=(",", ":"))

    # ---- check: overlay in the scan frame ----
    inten = np.asarray(Image.open(os.path.join(a.scan, "intensity.png")).convert("L"), float)
    # shipped terrain, warped back to scan pixels, as a hillshade
    rr, cc = np.mgrid[0:n, 0:n]
    Eg, Ng = W + (cc + 0.5) * res, Nn - (rr + 0.5) * res
    xg, zg = F.to_game(Eg, Ng)
    hi_ = ndimage.map_coordinates(Hq, [(zg - g["z0"]) / g["step"], (xg - g["x0"]) / g["step"]], order=1, mode="nearest")
    gy, gx_ = np.gradient(hi_ * 3, res)
    shade = np.clip((1 - gx_ + gy) / np.sqrt(1 + gx_ ** 2 + gy ** 2), 0, 1.6) / 1.6
    base = np.clip(0.55 * inten / 255 + 0.45 * shade, 0, 1) * 255
    img = Image.fromarray(base.astype(np.uint8)).convert("RGB")
    d = ImageDraw.Draw(img)

    def topx(P):
        P = np.asarray(P)
        E_, N_ = F.to_utm(P[:, 0], P[:, 1])
        c, r = utm2px(E_, N_)
        return list(zip(c.tolist(), r.tolist()))

    col = {"tees": (80, 200, 255), "fairway": (60, 230, 60), "green": (255, 255, 0), "bunkers": (255, 120, 0), "paths": (255, 0, 255)}
    for key in ["fairway", "green"]:
        d.line(topx(outl[key]) + topx(outl[key])[:1], fill=col[key], width=2)
    for key in ["tees", "bunkers"]:
        for P in outl[key]:
            d.line(topx(P) + topx(P)[:1], fill=col[key], width=2)
    for P in outl["paths"]:
        d.line(topx(P), fill=col["paths"], width=2)
    d.line(topx(np.array(outl["centre"])[:, :2]), fill=(255, 255, 255), width=1)
    for t in tout:
        (c, r), = topx([[t[0], t[1]]])
        rad = t[3] / res
        d.ellipse([c - rad, r - rad, c + rad, r + rad], outline=(0, 90, 255) if t[4] else (255, 40, 40), width=1)
        d.ellipse([c - 1.5, r - 1.5, c + 1.5, r + 1.5], fill=(0, 90, 255) if t[4] else (255, 40, 40))
    for b in blds:
        cx, cz, w2, d2, an = b["x"], b["z"], b["w"] / 2, b["d"] / 2, b["rot"]
        corners = [[cx + u * math.cos(an) - v * math.sin(an), cz + u * math.sin(an) + v * math.cos(an)]
                   for u, v in [(-w2, -d2), (w2, -d2), (w2, d2), (-w2, d2)]]
        pc = topx(corners); d.line(pc + pc[:1], fill=(255, 255, 255), width=2)
    # game grid frame
    pc = topx([[g["x0"], g["z0"]], [g["x0"] + g["size"], g["z0"]], [g["x0"] + g["size"], g["z0"] + g["size"]], [g["x0"], g["z0"] + g["size"]]])
    d.line(pc + pc[:1], fill=(120, 120, 120), width=1)
    for p, c in [(tr["tee"], (0, 255, 255)), (tr["green"], (255, 255, 255))]:
        cpx, cpy = utm2px(p[0], p[1])
        d.ellipse([cpx - 4, cpy - 4, cpx + 4, cpy + 4], outline=c, width=2)
    # Right half: the hole at 2x (tee to green), so 3 m is 12 px.
    cE, cN = F.to_utm(np.array([-100.0, -100.0, 50.0, 50.0]), np.array([30.0, -300.0, 30.0, -300.0]))
    (c0, c1), (r0, r1) = utm2px(np.array([min(cE) - 20, max(cE) + 20]), np.array([max(cN) + 20, min(cN) - 20]))
    zoom = img.crop((int(c0), int(r0), int(c1), int(r1)))
    zoom = zoom.resize((zoom.size[0] * 2, zoom.size[1] * 2), Image.LANCZOS)
    sheet = Image.new("RGB", (img.size[0] + zoom.size[0], max(img.size[1], zoom.size[1])), (20, 20, 20))
    sheet.paste(img, (0, 0)); sheet.paste(zoom, (img.size[0], 0))
    ImageDraw.Draw(sheet).text((10, 10), "USGS 3DEP 2024 lidar: ground intensity + hillshade of the shipped terrain. Traced: fairway green, "
                                         "green yellow, bunkers orange, tees cyan, paths magenta. Trees: red broadleaf, blue conifer (crown radius). "
                                         "Buildings white. Right: hole at 2x (0.25 m/px).", fill=(255, 255, 0))
    sheet.save(os.path.join(a.check, "overlay.png"))

    nb = sum(1 for t in tout if t[4] == 0)
    print(json.dumps({"tee": course["tee"], "green": course["green"], "bearing": course["bearing"],
                      "bearingTeeGreen": course["bearingTeeGreen"], "relief_grid": [round(lo, 2), round(hi, 2)],
                      "trees_total_scan": len(trees), "trees_kept": len(tout), "conifer": len(tout) - nb, "broad": nb,
                      "buildings": len(blds), "bytes": {f: os.path.getsize(os.path.join(a.out, f)) for f in os.listdir(a.out)}}, indent=1))


if __name__ == "__main__":
    main()
