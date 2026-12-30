# Render check stills of the exported golfer GLB on mid-gray.
#   Blender -b --factory-startup -P golfer_render.py -- <golfer.glb> <out_dir> name=frame [name=frame ...]
#       [view=front|side|dtl|q|tee|grip|gripf|gripx] [club=1]
# view=tee is the live tee frame (4.75 m behind the ball on the line, 1.7 m up, 40 deg vertical FOV);
# grip / gripf / gripx are close-ups of the hands from the tee side / the front / the target side.
# club=1 adds a proxy shaft fitted like Golfer.ts: head 4.5 cm behind the ball (0.86 m in front of
# the stance centre), shaft through the address hand midpoint, carried by the right hand bone.
import bpy, sys, os, math
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
GLB, OUT = argv[:2]
kv = [a.split('=') for a in argv[2:]]
shots = [(k, v) for k, v in kv if k not in ('view', 'club')]
views = [v for k, v in kv if k == 'view'] or ['front']
CLUB = any(k == 'club' and v == '1' for k, v in kv)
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

BALL = Vector((0, -0.86, 0.021))
if CLUB:
    sc.frame_set(0)
    pb = {p.name.replace('_', ' '): p for p in arm.pose.bones}
    def bone_head(n): return arm.matrix_world @ pb[n].head
    hands = (bone_head('Bip01 R Hand') + bone_head('Bip01 L Hand')) / 2
    head_at = BALL + Vector((-0.045, 0, 0.001))
    d = (hands - head_at).normalized()
    L = 1.156
    bpy.ops.mesh.primitive_cylinder_add(radius=0.011, depth=L, vertices=16, location=head_at + d * (L / 2))
    club = bpy.context.object
    club.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    cm = bpy.data.materials.new('club'); cm.use_nodes = True
    cm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.02, 0.02, 0.02, 1)
    club.data.materials.append(cm)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.0214, location=BALL)
    bpy.context.view_layer.update()
    mw = club.matrix_world.copy()
    club.parent = arm; club.parent_type = 'BONE'; club.parent_bone = pb['Bip01 R Hand'].name
    bpy.context.view_layer.update()
    club.matrix_world = mw

cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
VIEWS = {  # location, look-at, lens (mm) or vertical fov (deg)
    'front': (Vector((0, -5.2, 1.0)), Vector((0, 0, 0.95)), 50),
    'dtl': (Vector((-5.2, 0, 1.0)), Vector((0, 0, 0.95)), 50),
    'side': (Vector((5.2, 0, 1.0)), Vector((0, 0, 0.95)), 50),
    'q': (Vector((-3.4, -3.9, 1.3)), Vector((0, 0, 0.95)), 50),
    'tee': (Vector((-4.75, -0.86, 1.7)), None, -40),
    'grip': (Vector((-1.15, -0.95, 1.05)), None, 85),
    'gripf': (Vector((0.15, -1.55, 0.95)), None, 85),
    'gripx': (Vector((1.25, -0.75, 0.95)), None, 85),
}
for view in views:
    loc, look, lens = VIEWS[view]
    cam.location = loc
    if lens < 0:
        cam.data.sensor_fit = 'VERTICAL'; cam.data.angle = math.radians(-lens)
        cam.rotation_euler = (math.radians(90 - 2.5), 0, math.radians(-90))
    else:
        cam.data.sensor_fit = 'AUTO'; cam.data.lens = lens
    for name, fr in shots:
        sc.frame_set(int(fr))
        if lens > 0:
            if look is None:  # follow the hands, keeping the camera offset it has at address
                bpy.context.view_layer.update()
                pbs = {p.name.replace('_', ' '): p for p in arm.pose.bones}
                tgt = (arm.matrix_world @ pbs['Bip01 R Hand'].head + arm.matrix_world @ pbs['Bip01 L Hand'].head) / 2
                cam.location = tgt + (loc - Vector((0.06, -0.34, 0.79)))
                cam.rotation_euler = (tgt - cam.location).to_track_quat('-Z', 'Y').to_euler()
            else:
                cam.rotation_euler = (look - cam.location).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(OUT, 'golfer_%s%s.png' % (name, '' if view == 'front' else '_' + view))
        bpy.ops.render.render(write_still=True)
        print('RENDERED', sc.render.filepath)
