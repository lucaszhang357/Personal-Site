"""
Turn a full-resolution CC0 tree scan (Poly Haven glTF) into game LODs.

  blender -b --factory-startup -P scripts/blender/process_tree.py -- \
      <in.gltf> <out_dir> <name> [lod0_cards=3000] [lod1_cards=500]

LOD0: wood decimated to ~6k tris; leaves replaced by crossed cards, one per
      spatial cluster of the scan's own leaf islands, textured from an atlas
      rendered off the real scan (albedo+alpha, tangent-space normal).
LOD1: wood ~1.2k tris, fewer, larger cards from the same atlas.
LOD2: octahedral impostor, 8x8 views of the full-res scan: albedo+alpha,
      view-space normal, depth.
Card normals are bent out from the crown centre. Output: <name>_lod0.glb,
<name>_lod1.glb, <name>_atlas_*.png, <name>_impostor_*.png, <name>.json.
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
_v = np.array([v.co[:] for v in src.data.vertices]); _base = _v[_v[:, 2] < _v[:, 2].min() + 0.3].mean(0)
for v in src.data.vertices: v.co.x -= _base[0]; v.co.y -= _base[1]; v.co.z -= _v[:, 2].min()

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
leaf_mat = leaves.material_slots[0].material

def tris(o):
    o.data.calc_loop_triangles(); return len(o.data.loop_triangles)

H = max(v.co.z for v in wood.data.vertices)
bb = np.array([v.co[:] for v in leaves.data.vertices])
crown_c = Vector(((bb[:, 0].min() + bb[:, 0].max()) / 2, (bb[:, 1].min() + bb[:, 1].max()) / 2, (bb[:, 2].min() + bb[:, 2].max()) / 2))
print(f'[{NAME}] height {H:.1f} m, wood {tris(wood)} tris, leaves {tris(leaves)} tris')

# --- leaf islands -> clusters ---
me = leaves.data
nv = len(me.vertices)
co = np.empty(nv * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
ed = np.empty(len(me.edges) * 2, np.int64); me.edges.foreach_get('vertices', ed); ed = ed.reshape(-1, 2)
parent = np.arange(nv)
def find(a):
    while parent[a] != a:
        parent[a] = parent[parent[a]]; a = parent[a]
    return a
for a, b in ed:
    ra, rb = find(a), find(b)
    if ra != rb: parent[ra] = rb
roots = np.array([find(i) for i in range(nv)])
_, island = np.unique(roots, return_inverse=True)
n_isl = island.max() + 1
isl_c = np.zeros((n_isl, 3)); np.add.at(isl_c, island, co); isl_c /= np.bincount(island)[:, None]
print(f'[{NAME}] {n_isl} leaf islands')

def kmeans(pts, k, iters=12):
    k = min(k, len(pts))
    c = pts[rng.choice(len(pts), k, replace=False)].copy()
    for _ in range(iters):
        lab = np.empty(len(pts), np.int64)
        for s in range(0, len(pts), 2000):
            d = ((pts[s:s + 2000, None, :] - c[None]) ** 2).sum(-1); lab[s:s + 2000] = d.argmin(1)
        for j in range(k):
            m = lab == j
            if m.any(): c[j] = pts[m].mean(0)
    return c, lab

# --- atlas: render 16 representative clusters off the real scan ---
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 24
scene.cycles.use_denoising = False
scene.render.film_transparent = True
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.view_settings.view_transform = 'Standard'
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

CELL, GRID = 512, 4
cent16, lab16 = kmeans(isl_c, 60)
pick = rng.choice(len(cent16), GRID * GRID, replace=False)
cam_d = bpy.data.cameras.new('c'); cam_d.type = 'ORTHO'
cam = bpy.data.objects.new('c', cam_d); scene.collection.objects.link(cam); scene.camera = cam
scene.render.resolution_x = scene.render.resolution_y = CELL
leaves.hide_render = True; wood.hide_render = True
poly_v0 = np.empty(len(me.polygons), np.int64); me.polygons.foreach_get('loop_start', poly_v0)
loop_v = np.empty(len(me.loops), np.int64); me.loops.foreach_get('vertex_index', loop_v)
poly_island = island[loop_v[poly_v0]]
def isolate(isl_ids):
    """A temporary object holding only these leaf islands."""
    keep = np.isin(poly_island, isl_ids)
    o = leaves.copy(); o.data = leaves.data.copy(); scene.collection.objects.link(o)
    bm = bmesh.new(); bm.from_mesh(o.data); bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f, k in zip(bm.faces, keep) if not k], context='FACES')
    bm.to_mesh(o.data); bm.free(); o.hide_render = False
    return o
cells = {'albedo': [], 'normal': []}
for ci, j in enumerate(pick):
    isl_ids = np.where(lab16 == j)[0]
    verts_m = np.isin(island, isl_ids)
    pts = co[verts_m]
    tmp = isolate(isl_ids)
    c = pts.mean(0); u, s, vt = np.linalg.svd(pts - c, full_matrices=False)
    n = vt[2] if vt[2] @ (c - np.array(crown_c)) > 0 else -vt[2]
    ext = max(np.abs((pts - c) @ vt[0]).max(), np.abs((pts - c) @ vt[1]).max()) * 2.05
    cam_d.ortho_scale = ext
    cam.location = Vector(c) + Vector(n) * 20
    cam.rotation_euler = (-Vector(n)).to_track_quat('-Z', 'Y').to_euler()
    cam_d.clip_start, cam_d.clip_end = 1, 60
    for what in ('albedo', 'normal'):
        tmp.material_slots[0].material = unlit_from(leaf_mat, what)
        path = f'{OUT}/_cell_{what}_{ci}.png'; scene.render.filepath = path
        bpy.ops.render.render(write_still=True); cells[what].append(path)
    bpy.data.objects.remove(tmp)
leaves.material_slots[0].material = leaf_mat

def assemble(paths, out):
    big = np.zeros((CELL * GRID, CELL * GRID, 4), np.float32)
    for i, p in enumerate(paths):
        im = bpy.data.images.load(p); a = np.empty(CELL * CELL * 4, np.float32); im.pixels.foreach_get(a)
        y, x = divmod(i, GRID); big[y * CELL:(y + 1) * CELL, x * CELL:(x + 1) * CELL] = a.reshape(CELL, CELL, 4)
        bpy.data.images.remove(im); os.remove(p)
    # Float buffer: cells load as linear floats; Blender encodes once on save.
    img = bpy.data.images.new(os.path.basename(out), CELL * GRID, CELL * GRID, alpha=True, float_buffer=True)
    img.pixels.foreach_set(big.ravel()); img.filepath_raw = out; img.file_format = 'PNG'; img.save()
    return img
atlas_a = assemble(cells['albedo'], f'{OUT}/{NAME}_atlas_albedo.png')
atlas_n = assemble(cells['normal'], f'{OUT}/{NAME}_atlas_normal.png')

# --- cards ---
def card_material():
    m = bpy.data.materials.new(f'{NAME}_cards'); m.use_nodes = True; nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']
    ta = nt.nodes.new('ShaderNodeTexImage'); ta.image = atlas_a
    nt.links.new(ta.outputs['Color'], bsdf.inputs['Base Color']); nt.links.new(ta.outputs['Alpha'], bsdf.inputs['Alpha'])
    bsdf.inputs['Roughness'].default_value = 0.8
    m.blend_method = 'CLIP' if hasattr(m, 'blend_method') else None
    return m
cmat = card_material()

def build_cards(k, scale):
    cents, lab = kmeans(isl_c, k)
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    normals = []
    for j in range(len(cents)):
        isl = np.where(lab == j)[0]
        if not len(isl): continue
        pts = co[np.isin(island, isl)]
        if len(pts) < 3: continue
        c = pts.mean(0); _, s, vt = np.linalg.svd(pts - c, full_matrices=False)
        a0 = np.abs((pts - c) @ vt[0]).max() * scale; a1 = np.abs((pts - c) @ vt[1]).max() * scale
        cell = rng.integers(GRID * GRID); cx, cy = cell % GRID, cell // GRID
        bent = Vector(c) - crown_c; bent.z *= 0.6; bent = bent.normalized()
        for ax0, ax1, w1 in ((vt[0], vt[1], a1), (vt[0], vt[2], a1 * 0.7)):  # crossed pair
            P = [Vector(c + sx * a0 * ax0 + sy * w1 * ax1) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            vs = [bm.verts.new(p) for p in P]
            f = bm.faces.new(vs)
            for li, (lu, lv) in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
                li[uvl].uv = ((cx + 0.02 + lu * 0.96) / GRID, 1 - (cy + 0.02 + (1 - lv) * 0.96) / GRID)
            normals += [bent] * 4
    m = bpy.data.meshes.new(f'{NAME}_cards'); bm.to_mesh(m); bm.free()
    m.normals_split_custom_set_from_vertices(normals) if hasattr(m, 'normals_split_custom_set_from_vertices') else None
    o = bpy.data.objects.new(f'{NAME}_cards', m); scene.collection.objects.link(o); o.data.materials.append(cmat)
    return o

def decimated_wood(target):
    o = wood.copy(); o.data = wood.data.copy(); scene.collection.objects.link(o)
    r = min(1.0, target / max(tris(wood), 1))
    mod = o.modifiers.new('d', 'DECIMATE'); mod.ratio = r
    bpy.context.view_layer.objects.active = o; bpy.ops.object.select_all(action='DESELECT'); o.select_set(True)
    bpy.ops.object.modifier_apply(modifier='d')
    return o

def export(objs, path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_format='GLB', export_image_format='WEBP', export_apply=True)

stats = {'name': NAME, 'source': os.path.basename(SRC), 'height_m': round(H, 2), 'source_tris': tris(wood) + tris(leaves)}
for lod, (k, wt, sc) in enumerate(((LOD0_CARDS, 6000, 1.15), (LOD1_CARDS, 1200, 1.35))):
    w = decimated_wood(wt); cd = build_cards(k, sc)
    export([w, cd], f'{OUT}/{NAME}_lod{lod}.glb')
    stats[f'lod{lod}_tris'] = tris(w) + tris(cd)
    stats[f'lod{lod}_bytes'] = os.path.getsize(f'{OUT}/{NAME}_lod{lod}.glb')
    w.hide_render = cd.hide_render = True
    stats.setdefault('_objs', []).append((w.name, cd.name))

# --- LOD2: octahedral impostor from the full-res scan (8x8 hemi-octahedral views) ---
IMP, N = 256, 8
leaves.hide_render = wood.hide_render = False
scene.render.resolution_x = scene.render.resolution_y = IMP
R = max(H, float(np.ptp(bb[:, 0])), float(np.ptp(bb[:, 1]))) * 0.6
center = Vector((float(crown_c.x), float(crown_c.y), H / 2))
cam_d.ortho_scale = R * 2; cam_d.clip_start, cam_d.clip_end = 0.1, 200
def hemi_oct_dir(u, v):
    x, y = u - v, u + v - 1
    z = 1 - abs(x) - abs(y)
    return Vector((x, y, max(z, 0.0))).normalized()  # z-up hemisphere
passes = {'albedo': [], 'normal': []}
orig_wood_mats = [s.material for s in wood.material_slots]
for iy in range(N):
    for ix in range(N):
        d = hemi_oct_dir((ix + 0.5) / N, (iy + 0.5) / N)
        cam.location = center + d * 60
        cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
        for what in ('albedo', 'normal'):
            leaves.material_slots[0].material = unlit_from(leaf_mat, what)
            for s, m in zip(wood.material_slots, orig_wood_mats): s.material = unlit_from(m, what) if m else None
            p = f'{OUT}/_imp_{what}_{iy}_{ix}.png'; scene.render.filepath = p
            bpy.ops.render.render(write_still=True); passes[what].append(p)
CELL, GRID = IMP, N
assemble(passes['albedo'], f'{OUT}/{NAME}_impostor_albedo.png')
assemble(passes['normal'], f'{OUT}/{NAME}_impostor_normal.png')
stats.pop('_objs', None)
stats.update({'impostor': {'grid': N, 'cell_px': IMP, 'radius_m': round(R, 2), 'center': [round(center.x, 2), round(center.y, 2), round(center.z, 2)], 'layout': 'hemi-octahedral, z-up'}})
json.dump(stats, open(f'{OUT}/{NAME}.json', 'w'), indent=2)
print('STATS', json.dumps(stats))
