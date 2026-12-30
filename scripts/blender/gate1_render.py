"""
Gate 1: render one tree file alone on a mid-gray background, lit by the
play-mode HDRI with the sun 38° high behind the camera's left shoulder.

  blender -b --factory-startup -P scripts/blender/gate1_render.py -- <hdri> <model.gltf|glb> <out.png> [label]
"""
import bpy, sys, math
from mathutils import Vector

a = sys.argv[sys.argv.index('--') + 1:]
HDRI, MODEL, OUT = a[0], a[1], a[2]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'; sc.cycles.samples = 96; sc.cycles.use_denoising = True
sc.render.resolution_x, sc.render.resolution_y = 768, 1024
sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'

# World: HDRI for light; camera rays see flat 18% gray.
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; nt = w.node_tree
env = nt.nodes.new('ShaderNodeTexEnvironment'); env.image = bpy.data.images.load(HDRI)
mp = nt.nodes.new('ShaderNodeMapping'); tc = nt.nodes.new('ShaderNodeTexCoord')
nt.links.new(tc.outputs['Generated'], mp.inputs['Vector']); nt.links.new(mp.outputs['Vector'], env.inputs['Vector'])
lp = nt.nodes.new('ShaderNodeLightPath'); mix = nt.nodes.new('ShaderNodeMixShader')
bg_env = nt.nodes['Background']; bg_gray = nt.nodes.new('ShaderNodeBackground'); bg_gray.inputs['Color'].default_value = (0.18, 0.18, 0.18, 1)
nt.links.new(env.outputs['Color'], bg_env.inputs['Color'])
nt.links.new(lp.outputs['Is Camera Ray'], mix.inputs['Fac'])
nt.links.new(bg_env.outputs[0], mix.inputs[1]); nt.links.new(bg_gray.outputs[0], mix.inputs[2])
nt.links.new(mix.outputs[0], nt.nodes['World Output'].inputs['Surface'])

# Find the HDRI sun azimuth, then rotate so it sits behind-left of the camera.
img = env.image; W, H = img.size
import numpy as np
px = np.empty(W * H * 4, np.float32); img.pixels.foreach_get(px); px = px.reshape(H, W, 4)
L = px[..., :3] @ np.array([0.2126, 0.7152, 0.0722], np.float32)
y, x = np.unravel_index(L.argmax(), L.shape)
# Blender equirect: u = atan2(d.y, -d.x) / 2pi + 0.5, so the sun's world azimuth is 2pi(1 - u).
sun_az = 2 * math.pi * (1 - (x + 0.5) / W)
# Camera at +Y looking -Y: behind is +Y, its left is +X. Sun toward (+X, +Y) = azimuth 45 deg.
mp.inputs['Rotation'].default_value[2] = sun_az - math.radians(45) + math.pi  # measured: without +pi the shadow fell toward the camera

if MODEL.endswith(('.gltf', '.glb')): bpy.ops.import_scene.gltf(filepath=MODEL)
OBJ = a[3] if len(a) > 3 else '-1'
if not OBJ.lstrip('-').isdigit():  # name filter, e.g. "_lod0_" in a combined LOD file
    for o in [o for o in sc.objects if o.type == 'MESH' and OBJ not in o.name]: bpy.data.objects.remove(o)
    OBJ = -1
OBJ = int(OBJ)
if OBJ >= 0:
    ms = sorted([o for o in sc.objects if o.type == 'MESH'], key=lambda o: o.name)
    for o in ms[:OBJ] + ms[OBJ + 1:]: bpy.data.objects.remove(o)
objs = [o for o in sc.objects if o.type == 'MESH']
# Cards get the leaf translucency the game shader adds (thin-leaf transmission).
for m in bpy.data.materials:
    if m.name.endswith('_cards') and m.node_tree:
        nt2 = m.node_tree; b = nt2.nodes.get('Principled BSDF'); out = next(n for n in nt2.nodes if n.type == 'OUTPUT_MATERIAL')
        tl = nt2.nodes.new('ShaderNodeBsdfTranslucent'); mx = nt2.nodes.new('ShaderNodeMixShader'); mx.inputs['Fac'].default_value = 0.35
        col = b.inputs['Base Color'].links[0].from_socket if b.inputs['Base Color'].links else None
        if col: nt2.links.new(col, tl.inputs['Color'])
        surf = out.inputs['Surface'].links[0].from_socket
        nt2.links.new(surf, mx.inputs[1]); nt2.links.new(tl.outputs[0], mx.inputs[2])
        # Alpha-test at 0.5 like the engine (alphaTest + alpha-to-coverage), applied after the
        # translucency mix so no part of the card square stays opaque.
        cut = nt2.nodes.new('ShaderNodeMixShader'); tr = nt2.nodes.new('ShaderNodeBsdfTransparent')
        if b.inputs['Alpha'].links:
            th = nt2.nodes.new('ShaderNodeMath'); th.operation = 'GREATER_THAN'; th.inputs[1].default_value = 0.5
            nt2.links.new(b.inputs['Alpha'].links[0].from_socket, th.inputs[0]); nt2.links.new(th.outputs[0], cut.inputs['Fac'])
        nt2.links.new(tr.outputs[0], cut.inputs[1]); nt2.links.new(mx.outputs[0], cut.inputs[2])
        nt2.links.new(cut.outputs[0], out.inputs['Surface'])
mins = Vector((1e9,) * 3); maxs = Vector((-1e9,) * 3)
for o in objs:
    for c in o.bound_box:
        p = o.matrix_world @ Vector(c); mins = Vector(map(min, mins, p)); maxs = Vector(map(max, maxs, p))
ctr = (mins + maxs) / 2; size = max(maxs - mins)

# Shadow-catcher ground.
bpy.ops.mesh.primitive_plane_add(size=size * 6, location=(ctr.x, ctr.y, mins.z))
bpy.context.object.is_shadow_catcher = True

cam_d = bpy.data.cameras.new('c'); cam_d.lens = 50
cam = bpy.data.objects.new('c', cam_d); sc.collection.objects.link(cam); sc.camera = cam
dist = size * 2.1
cam.location = Vector((ctr.x, ctr.y + dist, mins.z + (maxs.z - mins.z) * 0.45))
cam.rotation_euler = (Vector((ctr.x, ctr.y, mins.z + (maxs.z - mins.z) * 0.45)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
sc.render.filepath = OUT
bpy.ops.render.render(write_still=True)
tris = 0
for o in objs:
    o.data.calc_loop_triangles(); tris += len(o.data.loop_triangles)
print('RENDERED', OUT, 'tris', tris, 'sun_elev_deg', round((0.5 - (y + 0.5) / H) * -180 + 0, 1))
