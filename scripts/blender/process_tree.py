"""
Turn a full-resolution CC0 tree scan (Poly Haven glTF) into game LODs.

  blender -b --factory-startup -P scripts/blender/process_tree.py -- \
      <in.gltf> <out_dir> <name> [lod0_cards=3000] [lod1_cards=500] [obj=-1]

  obj: one tree out of a multi-tree scan, by sorted mesh name (fir_tree_01: 0 = fir_a,
       1 = fir_b, 2 = fir_c).

LOD0: wood decimated to ~6k tris (root flare protected); leaves replaced by one
      square card per k-means clump of the scan's own leaf islands, textured by an
      atlas cell rendered off the real scan at that same clump scale (albedo+alpha,
      tangent-space normal).
LOD1: wood ~2k tris (loose twigs dropped first), larger clumps as crossed card pairs.
LOD2: octahedral impostor, 8x8 hemi-octahedral views of the full-res scan, 512 px per
      view (4096 px atlas; compress-trees.mjs downsizes it per variant).
      SKIP_IMPOSTOR=1 keeps an existing impostor (it depends only on the scan).
      IMPOSTOR_ONLY=1 bakes only the impostor (no atlas, cards, LODs or .glb) and
      writes <name>.json with just the height and impostor fields.
Card normals are bent out from the crown centre. Output: <name>.glb (nodes
<name>_lod0_*, <name>_lod1_*, shared WebP textures), <name>_atlas_*.png,
<name>_impostor_*.png, <name>.json.
"""
import bpy, bmesh, sys, os, json, math
import numpy as np
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT, NAME = argv[0], argv[1], argv[2]
LOD0_CARDS = int(argv[3]) if len(argv) > 3 else 3000
LOD1_CARDS = int(argv[4]) if len(argv) > 4 else 500
OBJ = int(argv[5]) if len(argv) > 5 else -1  # one tree out of a multi-tree file (index by sorted name)
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
if OBJ >= 0:
    meshes.sort(key=lambda o: o.name)
    for o in meshes[:OBJ] + meshes[OBJ + 1:]: bpy.data.objects.remove(o)
    meshes = [meshes[OBJ]] if False else [o for o in bpy.data.objects if o.type == 'MESH']
    m0 = meshes[0]; m0.location.x -= 0  # keep source placement; centred below
bpy.ops.object.select_all(action='DESELECT')
for o in meshes: o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1: bpy.ops.object.join()
src = bpy.context.view_layer.objects.active
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
# Root at the origin: trunk base at (0, 0, 0).
_n = len(src.data.vertices); _v = np.empty(_n * 3, np.float32); src.data.vertices.foreach_get('co', _v); _v = _v.reshape(-1, 3)
_z0 = _v[:, 2].min(); _base = _v[_v[:, 2] < _z0 + 0.3].mean(0)
_v -= np.array([_base[0], _base[1], _z0], np.float32); src.data.vertices.foreach_set('co', _v.ravel()); src.data.update()

def is_leaf(mat):
    n = (mat.name if mat else '').lower()
    return any(k in n for k in ('leaf', 'leaves', 'needle', 'foliage', 'twig'))

# --- split into wood and leaves (by material) ---
leaf_idx = [i for i, s in enumerate(src.material_slots) if is_leaf(s.material)]
if not leaf_idx: raise SystemExit(f'no leaf material in {[s.material.name for s in src.material_slots]}')
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='DESELECT'); bpy.ops.object.mode_set(mode='OBJECT')
for p in src.data.polygons: p.select = p.material_index in leaf_idx
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.separate(type='SELECTED'); bpy.ops.object.mode_set(mode='OBJECT')
leaves = [o for o in bpy.context.selected_objects if o != src][0]
wood = src
wood.name, leaves.name = f'{NAME}_wood', f'{NAME}_leaves'
# The split keeps every slot on both halves; drop the unused ones so slot 0 is the real leaf
# material (otherwise the unlit atlas passes swap an unused slot and render the lit leaf in the dark).
for o in (leaves, wood):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.material_slot_remove_unused()
assert len(leaves.material_slots) == 1 and is_leaf(leaves.material_slots[0].material), [s.material.name for s in leaves.material_slots]
leaf_mat = leaves.material_slots[0].material

def tris(o):
    o.data.calc_loop_triangles(); return len(o.data.loop_triangles)

H = max(v.co.z for v in wood.data.vertices)
bb = np.array([v.co[:] for v in leaves.data.vertices])
crown_c = Vector(((bb[:, 0].min() + bb[:, 0].max()) / 2, (bb[:, 1].min() + bb[:, 1].max()) / 2, (bb[:, 2].min() + bb[:, 2].max()) / 2))
print(f'[{NAME}] height {H:.1f} m, wood {tris(wood)} tris, leaves {tris(leaves)} tris')

# --- render setup shared by the atlas cells and the impostor views ---
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 24
scene.cycles.use_denoising = False
scene.render.film_transparent = True
scene.render.image_settings.file_format = 'OPEN_EXR'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.image_settings.color_depth = '16'
scene.view_settings.view_transform = 'Raw'  # cells are linear EXR; sRGB is encoded once in assemble()
scene.world = bpy.data.worlds.new('w'); scene.world.color = (0, 0, 0)

def unlit_from(mat, what):
    """Copy of the leaf material that emits albedo (or normal) and keeps alpha."""
    m = mat.copy(); nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
    em = nt.nodes.new('ShaderNodeEmission'); tr = nt.nodes.new('ShaderNodeBsdfTransparent'); mix = nt.nodes.new('ShaderNodeMixShader')
    if what == 'albedo':
        lk = bsdf.inputs['Base Color'].links
        if lk: nt.links.new(lk[0].from_socket, em.inputs['Color'])
        else: em.inputs['Color'].default_value = bsdf.inputs['Base Color'].default_value
    else:
        geo = nt.nodes.new('ShaderNodeNewGeometry'); vt = nt.nodes.new('ShaderNodeVectorTransform')
        vt.vector_type = 'NORMAL'; vt.convert_from = 'WORLD'; vt.convert_to = 'CAMERA'
        nt.links.new(geo.outputs['Normal'], vt.inputs['Vector'])
        mapr = nt.nodes.new('ShaderNodeVectorMath'); mapr.operation = 'MULTIPLY_ADD'
        mapr.inputs[1].default_value = (0.5, 0.5, -0.5); mapr.inputs[2].default_value = (0.5, 0.5, 0.5)
        nt.links.new(vt.outputs['Vector'], mapr.inputs[0]); nt.links.new(mapr.outputs['Vector'], em.inputs['Color'])
    al = bsdf.inputs['Alpha'].links
    if al: nt.links.new(al[0].from_socket, mix.inputs['Fac'])
    else: mix.inputs['Fac'].default_value = 1.0
    nt.links.new(tr.outputs[0], mix.inputs[1]); nt.links.new(em.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs['Surface'])
    return m

cam_d = bpy.data.cameras.new('c'); cam_d.type = 'ORTHO'
cam = bpy.data.objects.new('c', cam_d); scene.collection.objects.link(cam); scene.camera = cam

def dilate(rgba, steps=12):
    """Bleed colour into transparent texels so mips and filtering never pull in black or fringe."""
    rgb, a = rgba[..., :3].copy(), rgba[..., 3] > 0.5
    filled = a.copy()
    for _ in range(steps):
        acc = np.zeros_like(rgb); cnt = np.zeros(a.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            m = np.roll(filled, (dy, dx), (0, 1)); acc += np.roll(rgb, (dy, dx), (0, 1)) * m[..., None]; cnt += m
        grow = (~filled) & (cnt > 0)
        rgb[grow] = acc[grow] / cnt[grow][:, None]; filled |= grow
    rgba[..., :3] = rgb
    return rgba

def assemble(paths, out, kind='albedo', cell=None, grid=None):
    cell, grid = cell or CELL, grid or GRID
    big = np.zeros((cell * grid, cell * grid, 4), np.float32)
    for i, p in enumerate(paths):
        im = bpy.data.images.load(p); im.colorspace_settings.name = 'Non-Color'  # linear floats as rendered
        a = np.empty(cell * cell * 4, np.float32); im.pixels.foreach_get(a)
        y, x = divmod(i, grid); big[y * cell:(y + 1) * cell, x * cell:(x + 1) * cell] = a.reshape(cell, cell, 4)
        bpy.data.images.remove(im)
        if not os.environ.get("KEEP_CELLS"): os.remove(p)
    # Cells are linear, premultiplied EXR. Unpremultiply, encode albedo to sRGB once, then keep
    # the solid leaf texels' colour and bleed it outward (no edge fringe, no black in the mips).
    a = big[..., 3:4]; big[..., :3] = np.where(a > 1e-4, big[..., :3] / np.maximum(a, 1e-4), 0)
    if kind == 'albedo':
        c = np.clip(big[..., :3], 0, 1); big[..., :3] = np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)
    solid = big[..., 3] > 0.5
    tmp = big.copy(); tmp[..., 3] = solid
    big[..., :3] = dilate(tmp)[..., :3]
    if kind == 'normal': big[..., :3][~solid] = (0.5, 0.5, 1.0)
    # Byte buffer stores these values as-is: albedo already sRGB-encoded above, normals raw.
    img = bpy.data.images.new(os.path.basename(out), cell * grid, cell * grid, alpha=True, float_buffer=False)
    img.colorspace_settings.name = 'sRGB' if kind == 'albedo' else 'Non-Color'
    img.pixels.foreach_set(big.ravel()); img.filepath_raw = out; img.file_format = 'PNG'; img.save()
    return img

# --- LOD2: octahedral impostor from the full-res scan (8x8 hemi-octahedral views) ---
IMP, N = 512, 8  # px per view, views per side -> 4096 px atlas
def hemi_oct_dir(u, v):
    x, y = u - v, u + v - 1
    z = 1 - abs(x) - abs(y)
    return Vector((x, y, max(z, 0.0))).normalized()  # z-up hemisphere
def bake_impostor(stats):
    leaves.hide_render = wood.hide_render = False
    scene.render.resolution_x = scene.render.resolution_y = IMP
    scene.render.use_persistent_data = True  # 128 renders of one scan: build the BVH once
    R = max(H, float(np.ptp(bb[:, 0])), float(np.ptp(bb[:, 1]))) * 0.6
    center = Vector((float(crown_c.x), float(crown_c.y), H / 2))
    cam_d.ortho_scale = R * 2; cam_d.clip_start, cam_d.clip_end = 0.1, 200
    passes = {'albedo': [], 'normal': []}
    orig_wood_mats = [s.material for s in wood.material_slots]
    unlit = {w: (unlit_from(leaf_mat, w), [unlit_from(m, w) if m else None for m in orig_wood_mats]) for w in ('albedo', 'normal')}
    for iy in range(N):
        for ix in range(N):
            d = hemi_oct_dir((ix + 0.5) / N, (iy + 0.5) / N)
            cam.location = center + d * 60
            cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
            for what in ('albedo', 'normal'):
                leaves.material_slots[0].material = unlit[what][0]
                for s, m in zip(wood.material_slots, unlit[what][1]): s.material = m
                p = f'{OUT}/_imp_{what}_{iy}_{ix}.exr'; scene.render.filepath = p
                bpy.ops.render.render(write_still=True); passes[what].append(p)
    assemble(passes['albedo'], f'{OUT}/{NAME}_impostor_albedo.png', cell=IMP, grid=N)
    assemble(passes['normal'], f'{OUT}/{NAME}_impostor_normal.png', 'normal', cell=IMP, grid=N)
    stats.pop('_objs', None)
    stats.update({'impostor': {'grid': N, 'cell_px': IMP, 'radius_m': round(R, 2), 'center': [round(center.x, 2), round(center.y, 2), round(center.z, 2)], 'layout': 'hemi-octahedral, z-up'}})
    json.dump(stats, open(f'{OUT}/{NAME}.json', 'w'), indent=2)
    print('STATS', json.dumps(stats))
if os.environ.get('IMPOSTOR_ONLY'):
    bake_impostor({'name': NAME, 'source': os.path.basename(SRC), 'height_m': round(H, 2)})
    sys.stdout.flush(); os._exit(0)


# --- leaf islands -> clusters ---
me = leaves.data
nv = len(me.vertices)
co = np.empty(nv * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
ed = np.empty(len(me.edges) * 2, np.int64); me.edges.foreach_get('vertices', ed); ed = ed.reshape(-1, 2)
# Connected components by vectorised min-label propagation (leaf islands are small,
# so this converges in a few dozen passes even on 17M-triangle scans).
roots = np.arange(nv)
for _ in range(500):
    m = np.minimum(roots[ed[:, 0]], roots[ed[:, 1]])
    new = roots.copy(); np.minimum.at(new, ed[:, 0], m); np.minimum.at(new, ed[:, 1], m)
    new = new[new]  # pointer jump
    if np.array_equal(new, roots): break
    roots = new
_, island = np.unique(roots, return_inverse=True)
n_isl = island.max() + 1
isl_c = np.zeros((n_isl, 3)); np.add.at(isl_c, island, co); isl_c /= np.bincount(island)[:, None]
print(f'[{NAME}] {n_isl} leaf islands')

from mathutils.kdtree import KDTree
def kmeans(pts, k, iters=10):
    """Lloyd's k-means; nearest-centroid by KD-tree so thousands of clusters stay cheap."""
    k = min(k, len(pts))
    c = pts[rng.choice(len(pts), k, replace=False)].copy()
    lab = np.zeros(len(pts), np.int64)
    for _ in range(iters):
        kd = KDTree(k)
        for j, p in enumerate(c): kd.insert(p, j)
        kd.balance()
        lab = np.fromiter((kd.find(p)[1] for p in pts), np.int64, len(pts))
        cnt = np.bincount(lab, minlength=k)
        for ax in range(3):
            s = np.bincount(lab, weights=pts[:, ax], minlength=k)
            c[:, ax] = np.where(cnt > 0, s / np.maximum(cnt, 1), c[:, ax])
    return c, lab

CELL, GRID = 512, 4
# Atlas cells are rendered at the same clump scale the cards use: cells 0-7 are LOD0-sized
# clusters (one card each), cells 8-15 LOD1-sized. A cell rendered from a bigger clump than
# its card covers squeezes a solid mat of leaves onto every card (dark, blotchy, no sky gaps).
clus = {0: kmeans(isl_c, LOD0_CARDS), 1: kmeans(isl_c, LOD1_CARDS)}
print(f'[{NAME}] clustered {n_isl} islands into {len(clus[0][0])} / {len(clus[1][0])}')
def typical(lab, n):
    """n clusters from the middle of the population distribution (not slivers, not giants)."""
    cnt = np.bincount(lab); ids = np.where(cnt > 0)[0]
    lo, hi = np.percentile(cnt[ids], [45, 85]); mid = ids[(cnt[ids] >= lo) & (cnt[ids] <= hi)]
    if len(mid) < n: mid = ids
    return rng.choice(mid, n, replace=len(mid) < n)
cell_src = [(0, j) for j in typical(clus[0][1], 8)] + [(1, j) for j in typical(clus[1][1], 8)]
scene.render.resolution_x = scene.render.resolution_y = CELL
leaves.hide_render = True; wood.hide_render = True
poly_v0 = np.empty(len(me.polygons), np.int64); me.polygons.foreach_get('loop_start', poly_v0)
loop_v = np.empty(len(me.loops), np.int64); me.loops.foreach_get('vertex_index', loop_v)
poly_island = island[loop_v[poly_v0]]
def isolate(isl_ids, src_obj=None, src_pi=None):
    """A temporary object holding only these leaf islands. Returns (object, its poly->island)."""
    src_obj = src_obj or leaves; src_pi = poly_island if src_pi is None else src_pi
    keep = np.isin(src_pi, isl_ids)
    o = src_obj.copy(); o.data = src_obj.data.copy(); scene.collection.objects.link(o)
    bm = bmesh.new(); bm.from_mesh(o.data); bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in np.where(~keep)[0]], context='FACES')
    bm.to_mesh(o.data); bm.free(); o.hide_render = False
    return o, src_pi[keep]
# Cut the full leaf mesh once down to the islands the atlas uses, then isolate per cell from that.
def frame(pts):
    """Clump plane: centre, SVD axes, square half-size (max extent, so the cell holds the
    whole clump; cards use the same half-size so a card maps its cell 1:1)."""
    c = pts.mean(0); _, _, vt = np.linalg.svd(pts - c, full_matrices=False)
    half = max(np.abs((pts - c) @ vt[0]).max(), np.abs((pts - c) @ vt[1]).max()) * 1.02
    return c, vt, half
_all = np.concatenate([np.where(clus[l][1] == j)[0] for l, j in cell_src])
sub, sub_pi = isolate(np.unique(_all)); sub.hide_render = True
cells = {'albedo': [], 'normal': []}
for ci, (l, j) in enumerate(cell_src):
    isl_ids = np.where(clus[l][1] == j)[0]
    pts = co[np.isin(island, isl_ids)]
    tmp, _ = isolate(isl_ids, sub, sub_pi)
    c, vt, half = frame(pts)
    n = vt[2] if vt[2] @ (c - np.array(crown_c)) > 0 else -vt[2]
    cam_d.ortho_scale = half * 2
    cam.location = Vector(c) + Vector(n) * 20
    # Up = the clump's first axis, so the cell's u/v line up with vt[0]/vt[1] on the card.
    _q =Matrix((Vector(vt[0]), Vector(vt[1]) if np.cross(vt[0], vt[1]) @ n > 0 else -Vector(vt[1]), Vector(n))).transposed()
    cam.rotation_euler = _q.to_euler()
    cam_d.clip_start, cam_d.clip_end = 1, 60
    for what in ('albedo', 'normal'):
        tmp.material_slots[0].material = unlit_from(leaf_mat, what)
        path = f'{OUT}/_cell_{what}_{ci}.exr'; scene.render.filepath = path
        bpy.ops.render.render(write_still=True); cells[what].append(path)
    bpy.data.objects.remove(tmp)
bpy.data.objects.remove(sub)
leaves.material_slots[0].material = leaf_mat

atlas_a = assemble(cells['albedo'], f'{OUT}/{NAME}_atlas_albedo.png')
atlas_n = assemble(cells['normal'], f'{OUT}/{NAME}_atlas_normal.png', 'normal')

# --- cards ---
def card_material():
    m = bpy.data.materials.new(f'{NAME}_cards'); m.use_nodes = True; nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']
    ta = nt.nodes.new('ShaderNodeTexImage'); ta.image = atlas_a
    nt.links.new(ta.outputs['Color'], bsdf.inputs['Base Color']); nt.links.new(ta.outputs['Alpha'], bsdf.inputs['Alpha'])
    bsdf.inputs['Roughness'].default_value = 0.8
    # Cells are rendered with camera axes = the clump's (vt0, vt1, n), the same frame the card
    # is built in, so the camera-space normal pass is a valid tangent-space normal map.
    tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = atlas_n; tn.image.colorspace_settings.name = 'Non-Color'
    nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(tn.outputs['Color'], nm.inputs['Color']); nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    m.blend_method = 'CLIP' if hasattr(m, 'blend_method') else None
    return m
cmat = card_material()

def build_cards(lod):
    """One square card per clump in its own plane, textured by a cell of the same scale.
    LOD1 clumps are thicker, so they get a second card across the thin axis."""
    cents, lab = clus[lod]
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    normals = []
    vlab = lab[island]; order = np.argsort(vlab, kind='stable'); bounds = np.searchsorted(vlab[order], np.arange(len(cents) + 1))
    for j in range(len(cents)):
        pts = co[order[bounds[j]:bounds[j + 1]]]
        if len(pts) < 3: continue
        c, vt, half = frame(pts)
        n = vt[2] if vt[2] @ (c - np.array(crown_c)) > 0 else -vt[2]
        v1 = vt[1] if np.cross(vt[0], vt[1]) @ n > 0 else -vt[1]
        cell = lod * 8 + int(rng.integers(8)); cx, cy = cell % GRID, cell // GRID
        bent = Vector(c) - crown_c; bent.z *= 0.6; bent = (bent.normalized() + Vector(n) * 0.5).normalized()
        planes = [(vt[0], v1)] + ([(vt[0], vt[2])] if lod == 1 else [])
        for ax0, ax1 in planes:
            P = [Vector(c + sx * half * ax0 + sy * half * ax1) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            vs = [bm.verts.new(p) for p in P]
            f = bm.faces.new(vs)
            # assemble() writes Blender pixel rows bottom-up, so cell row cy starts at v = cy/GRID,
            # the same bottom-up convention as UVs. Inset 1% so mips never sample the neighbour cell.
            for li, (lu, lv) in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
                li[uvl].uv = ((cx + 0.01 + lu * 0.98) / GRID, (cy + 0.01 + lv * 0.98) / GRID)
            normals += [bent] * 4
    m = bpy.data.meshes.new(f'{NAME}_cards'); bm.to_mesh(m); bm.free()
    m.normals_split_custom_set_from_vertices(normals) if hasattr(m, 'normals_split_custom_set_from_vertices') else None
    o = bpy.data.objects.new(f'{NAME}_cards', m); scene.collection.objects.link(o); o.data.materials.append(cmat)
    return o

def decimate_to(o, target):
    """Collapse-decimate toward target tris; the lowest 1.2 m (root flare) collapses last."""
    vg = o.vertex_groups.new(name='keep_base')
    for v in o.data.vertices: vg.add([v.index], 0.15 if v.co.z < 1.2 else 1.0, 'REPLACE')
    for _ in range(4):
        t = tris(o)
        if t <= target * 1.08: break
        mod = o.modifiers.new('d', 'DECIMATE'); mod.ratio = max(0.002, target / t)
        mod.vertex_group = 'keep_base'; mod.vertex_group_factor = 1.0; mod.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = o; bpy.ops.object.select_all(action='DESELECT'); o.select_set(True)
        bpy.ops.object.modifier_apply(modifier='d')

def drop_small_parts(o, target):
    """Scans keep thousands of loose twig pieces that decimation can't merge. Drop the
    smallest (by bounding size) until the wood is under target."""
    m = o.data; n = len(m.vertices)
    if tris(o) <= target * 1.08 or n == 0: return
    vco = np.empty(n * 3, np.float32); m.vertices.foreach_get('co', vco); vco = vco.reshape(-1, 3)
    e = np.empty(len(m.edges) * 2, np.int64); m.edges.foreach_get('vertices', e); e = e.reshape(-1, 2)
    r = np.arange(n)
    for _ in range(2000):
        mn = np.minimum(r[e[:, 0]], r[e[:, 1]]); nw = r.copy(); np.minimum.at(nw, e[:, 0], mn); np.minimum.at(nw, e[:, 1], mn); nw = nw[nw]
        if np.array_equal(nw, r): break
        r = nw
    _, part = np.unique(r, return_inverse=True); P = part.max() + 1
    lo = np.full((P, 3), 1e9); hi = np.full((P, 3), -1e9)
    np.minimum.at(lo, part, vco); np.maximum.at(hi, part, vco)
    size = np.linalg.norm(hi - lo, axis=1)
    m.calc_loop_triangles(); lt = np.empty(len(m.loop_triangles) * 3, np.int64); m.loop_triangles.foreach_get('vertices', lt)
    ptris = np.bincount(part[lt[::3]], minlength=P)
    order = np.argsort(size); cum = ptris.sum() - np.cumsum(ptris[order])
    ndrop = int(np.searchsorted(-cum, -target))  # first index where remaining <= target
    drop = np.zeros(P, bool); drop[order[:ndrop + 1]] = True; drop[np.argmax(size)] = False  # never the trunk
    drop[lo[:, 2] < 0.5] = False  # nor anything that touches the ground (trunk bases, roots)
    bm = bmesh.new(); bm.from_mesh(m); bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.where(drop[part])[0]], context='VERTS')
    bm.to_mesh(m); bm.free(); m.update()

def wood_lod(target, base=None):
    """Drop the loose twig pieces first, then decimate what's left. The other order
    spends the budget on twigs and collapses the trunk into shards (measured: LOD1
    of island_tree_01/03 and fir_c lost their trunks at 1.2k)."""
    src = base or wood
    o = src.copy(); o.data = src.data.copy(); scene.collection.objects.link(o)
    if base is None: drop_small_parts(o, target * 4)
    decimate_to(o, target); drop_small_parts(o, target)
    o.vertex_groups.clear()
    return o

def cap_images(mat, px):
    for nd in (mat.node_tree.nodes if mat and mat.node_tree else []):
        if nd.type == 'TEX_IMAGE' and nd.image and max(nd.image.size) > px:
            w, h = nd.image.size; s = px / max(w, h); nd.image.scale(int(w * s), int(h * s))

stats = {'name': NAME, 'source': os.path.basename(SRC), 'height_m': round(H, 2), 'source_tris': tris(wood) + tris(leaves)}
for s in wood.material_slots: cap_images(s.material, 2048)  # bark: 2K for LOD0, per the brief
lod_objs = []
lod0_wood = None
for lod, wt in ((0, 6000), (1, 2000)):
    # LOD1 wood is LOD0's wood decimated again: starting from the raw scan lets twigs win the budget.
    w = wood_lod(wt, lod0_wood); cd = build_cards(lod)
    if lod == 0: lod0_wood = w
    w.name, cd.name = f'{NAME}_lod{lod}_wood', f'{NAME}_lod{lod}_cards'
    stats[f'lod{lod}_tris'] = tris(w) + tris(cd)
    stats[f'lod{lod}_wood_tris'] = tris(w)
    w.hide_render = cd.hide_render = True
    lod_objs += [w, cd]
# One file per tree: both LODs share the bark and atlas images (WebP; KTX2 is a later pass).
bpy.ops.object.select_all(action='DESELECT')
for o in lod_objs: o.select_set(True)
glb = f'{OUT}/{NAME}.glb'
bpy.ops.export_scene.gltf(filepath=glb, use_selection=True, export_format='GLB', export_image_format='WEBP', export_apply=True)
stats['glb_bytes'] = os.path.getsize(glb)
print(f'[{NAME}] lods exported', json.dumps(stats))
_prev = f'{OUT}/{NAME}.json'
if os.environ.get('SKIP_IMPOSTOR') and os.path.exists(f'{OUT}/{NAME}_impostor_albedo.png') and os.path.exists(_prev):
    stats['impostor'] = json.load(open(_prev))['impostor']
    json.dump(stats, open(_prev, 'w'), indent=2); print('STATS', json.dumps(stats)); sys.stdout.flush(); os._exit(0)

bake_impostor(stats)
