# Render check stills of the exported golfer GLB on mid-gray.
#   Blender -b --factory-startup -P golfer_render.py -- <golfer.glb> <out_dir> name=frame [name=frame ...] [view=front|side|dtl]
import bpy, sys, os, math
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
GLB, OUT = argv[:2]
shots = [a.split('=') for a in argv[2:] if not a.startswith('view=')]
views = [a.split('=')[1] for a in argv[2:] if a.startswith('view=')] or ['front']
RES = 1024

for o in list(bpy.data.objects): bpy.data.objects.remove(o)
bpy.context.scene.render.fps = 60
bpy.ops.import_scene.gltf(filepath=GLB)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
acts = {a.name: a for a in bpy.data.actions}
print('ACTIONS', {k: tuple(v.frame_range) for k, v in acts.items()})
swing = next(a for n, a in acts.items() if n.startswith('Swing'))
arm.animation_data.action = swing
for t in list(arm.animation_data.nla_tracks): arm.animation_data.nla_tracks.remove(t)

sc = bpy.context.scene
sc.render.engine = 'BLENDER_EEVEE'
sc.render.resolution_x = sc.render.resolution_y = RES
sc.render.film_transparent = False
sc.view_settings.view_transform = 'Standard'
w = bpy.data.worlds.new('gray'); sc.world = w
w.use_nodes = True
bg = w.node_tree.nodes['Background']; bg.inputs[0].default_value = (0.18, 0.18, 0.18, 1); bg.inputs[1].default_value = 1.0
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = 3.5; sun.rotation_euler = (math.radians(50), 0, math.radians(-35)); sc.collection.objects.link(sun)
# ground plane + ball marker at origin-ish for scale
bpy.ops.mesh.primitive_plane_add(size=6, location=(0, 0, 0))
g = bpy.context.object; gm = bpy.data.materials.new('g'); gm.diffuse_color = (0.2, 0.2, 0.2, 1)
gm.use_nodes = True; gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.2, 0.2, 0.2, 1); g.data.materials.append(gm)

cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.lens = 50
VIEWS = {'front': Vector((0, -5.2, 1.0)), 'dtl': Vector((-5.2, 0, 1.0)), 'side': Vector((5.2, 0, 1.0)), 'q': Vector((-3.4, -3.9, 1.3))}
for view in views:
    cam.location = VIEWS[view]
    d = Vector((0, 0, 0.95)) - cam.location
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    for name, fr in shots:
        sc.frame_set(int(fr))
        sc.render.filepath = os.path.join(OUT, 'golfer_%s%s.png' % (name, '' if view == 'front' else '_' + view))
        bpy.ops.render.render(write_still=True)
        print('RENDERED', sc.render.filepath)
