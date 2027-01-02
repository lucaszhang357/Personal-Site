# Build the golfer GLB: Rocketbox Male_Adult_14 (MIT) + CMU mocap subject 64 swing (cgspeed BVH).
#
#   Blender -b --factory-startup -P golfer_build.py -- <rocketbox_char_dir> <bvh> <out_dir> [opts]
#   opts: src_start=160 src_end=440 fps=60 subsurf=1
#   grip: club_head=-0.045,-0.86,0.022 grip_r=0.021 twist_max=35 dev_max=35 sweep=180 thumb_max=60
#         prior_sd=10 grip_lock=1
#
# Retarget = world-space rotation transfer referenced on the BVH T-pose (frame 1):
#   R_tgt(f) = Y * R_src(f) * R_src(T)^-1 * R_tgt(T)
# where R_tgt(T) is the Rocketbox rest pose rotated bone-by-bone onto the BVH T-pose directions
# and Y yaws the golfer so he faces -Y (glTF +Z) with the target line along +X.
# Then two-bone IK keeps the hands together on the grip and the feet planted; after address the
# left hand is held rigidly on the club, which rides the right hand. The hands are re-seated and
# the fingers/thumbs curled by a fit against the address shaft line (fit_grip) so both close on
# the grip. Prints GRIP lines with the fit.
import bpy, sys, os, math, json
from mathutils import Matrix, Vector, Quaternion

argv = sys.argv[sys.argv.index('--') + 1:]
CHAR, BVH, OUT = argv[:3]
opt = dict(a.split('=') for a in argv[3:])
SRC_START = int(opt.get('src_start', 160))
SRC_END = int(opt.get('src_end', 440))
FPS = int(opt.get('fps', 60))
SUBSURF = int(opt.get('subsurf', 1))
HINGE = float(opt.get('hinge', 15))      # extra forward spine tilt (deg) - CMU 64 stands very upright
HINGE_HOLD = int(opt.get('hinge_hold', 395))  # src frame: hinge held until here (just after impact) ...
HINGE_END = int(opt.get('hinge_end', 420))    # ... and faded to 0 by the finish
GRIP_SEP = float(opt.get('grip_sep', 0.09))   # max wrist-to-wrist distance on the grip (m)
STEP = 120 // FPS
os.makedirs(OUT, exist_ok=True)
TEX_OUT = os.path.join(OUT, 'tex')
os.makedirs(TEX_OUT, exist_ok=True)

name = os.path.basename(CHAR.rstrip('/'))
bpy.ops.import_scene.fbx(filepath=os.path.join(CHAR, 'Export', name + '.fbx'))
for o in list(bpy.data.objects):
    if o.type not in ('ARMATURE', 'MESH') or o.name == 'Cube':
        bpy.data.objects.remove(o)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
body = next(o for o in bpy.data.objects if o.type == 'MESH')
arm.name = 'Golfer'; arm.data.name = 'GolferRig'; body.name = 'GolferBody'

# Drop the FBX take (it animates object transforms) and any imported actions.
print('FBX actions', [a.name for a in bpy.data.actions])
for o in (arm, body): o.animation_data_clear()
for a in list(bpy.data.actions): bpy.data.actions.remove(a)
for pb in arm.pose.bones: pb.matrix_basis = Matrix()
# Apply object transforms so armature space == world space (metres, Z up).
bpy.ops.object.select_all(action='DESELECT')
arm.select_set(True); body.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
print('ARM mw', arm.matrix_world, 'BODY mw', body.matrix_world, 'dims', body.dimensions)

# ---------------- source ----------------
bpy.ops.import_anim.bvh(filepath=BVH)
src = bpy.context.object
sc = bpy.context.scene

MAP = {  # target bone: (src bone for rotation, src dir-from, src dir-to, tgt dir-to)
    'Bip01 Pelvis': ('Hips', 'Hips', 'Spine', 'Bip01 Spine1'),
    'Bip01 Spine': ('Hips', 'Hips', 'Spine', 'Bip01 Spine1'),
    'Bip01 Spine1': ('Spine', 'Spine', 'Spine1', 'Bip01 Spine2'),
    'Bip01 Spine2': ('Spine1', 'Spine1', 'Neck1', 'Bip01 Neck'),
    'Bip01 Neck': ('Neck1', 'Neck1', 'Head', 'Bip01 Head'),
    'Bip01 Head': ('Head', None, None, None),
}
for S, s in (('L', 'Left'), ('R', 'Right')):
    MAP.update({
        # clavicle: CMU shoulder root sits below the arm, Rocketbox above it -> no direction match
        'Bip01 %s Clavicle' % S: ('%sShoulder' % s, None, None, None),
        'Bip01 %s UpperArm' % S: ('%sArm' % s, '%sArm' % s, '%sForeArm' % s, 'Bip01 %s Forearm' % S),
        'Bip01 %s Forearm' % S: ('%sForeArm' % s, '%sForeArm' % s, '%sHand' % s, 'Bip01 %s Hand' % S),
        'Bip01 %s Hand' % S: ('%sHand' % s, '%sHand' % s, '%sHandIndex1' % s, 'Bip01 %s Finger2' % S),
        'Bip01 %s Thigh' % S: ('%sUpLeg' % s, '%sUpLeg' % s, '%sLeg' % s, 'Bip01 %s Calf' % S),
        'Bip01 %s Calf' % S: ('%sLeg' % s, '%sLeg' % s, '%sFoot' % s, 'Bip01 %s Foot' % S),
        'Bip01 %s Foot' % S: ('%sFoot' % s, '%sFoot' % s, '%sToeBase' % s, 'Bip01 %s Toe0' % S),
        'Bip01 %s Toe0' % S: ('%sToeBase' % s, None, None, None),
    })

YAW = Matrix.Rotation(math.radians(-90), 4, 'Z')  # src faces +X -> -Y
YQ = YAW.to_quaternion()

def src_sample(f):
    sc.frame_set(f)
    mw = src.matrix_world
    rot, pos = {}, {}
    for pb in src.pose.bones:
        m = mw @ pb.matrix
        rot[pb.name] = m.to_quaternion()
        pos[pb.name] = m.translation.copy()
    return rot, pos

srcT_rot, srcT_pos = src_sample(1)

# ---------------- target rest ----------------
bones = arm.data.bones
order = []
def walk(b):
    order.append(b.name)
    for c in b.children: walk(c)
for b in bones:
    if b.parent is None: walk(b)
rest = {b.name: b.matrix_local.copy() for b in bones}
rest_head = {n: rest[n].translation.copy() for n in rest}

# Aligned T-pose world rotation for each mapped target bone.
tgtT = {}
for t, (sname, sa, sb, tb) in MAP.items():
    rq = rest[t].to_quaternion()
    if sa:
        d_t = (rest_head[tb] - rest_head[t]).normalized()
        d_s = (srcT_pos[sb] - srcT_pos[sa]).normalized()
        delta = d_t.rotation_difference(d_s)
    else:
        par = bones[t].parent.name
        delta = tgtT[par] @ rest[par].to_quaternion().inverted()
    tgtT[t] = delta @ rq

# Leg/arm lengths.
def L(a, b): return (rest_head[b] - rest_head[a]).length
leg_t = L('Bip01 L Thigh', 'Bip01 L Calf') + L('Bip01 L Calf', 'Bip01 L Foot')
leg_s = (srcT_pos['LeftLeg'] - srcT_pos['LeftUpLeg']).length + (srcT_pos['LeftFoot'] - srcT_pos['LeftLeg']).length
SCALE = leg_t / leg_s
arm_t = L('Bip01 L UpperArm', 'Bip01 L Forearm') + L('Bip01 L Forearm', 'Bip01 L Hand')
arm_s = (srcT_pos['LeftForeArm'] - srcT_pos['LeftArm']).length + (srcT_pos['LeftHand'] - srcT_pos['LeftForeArm']).length
ARM_SCALE = arm_t / arm_s
print('SCALE leg %.4f arm %.4f' % (SCALE, ARM_SCALE))

# ---------------- grip: constant hand seat + finger curl ----------------
# Club head at address, as Golfer.ts fits it: 4.5 cm behind a ball 0.86 m in front of the stance
# centre (Blender: -Y toward the ball, +X down the target line); the shaft runs from there up
# through the midpoint of the wrists.
CLUB_HEAD = Vector([float(v) for v in opt.get('club_head', '-0.045,-0.86,0.022').split(',')])
GRIP_R = float(opt.get('grip_r', 0.021))      # shaft axis -> finger joint centres (grip radius + half a finger)
TWIST_MAX = float(opt.get('twist_max', 35))   # deg the hand may turn about its own axis (no twist bones)
DEV_MAX = float(opt.get('dev_max', 35))       # deg of radial/ulnar deviation
SWEEP = float(opt.get('sweep', 180))          # deg each finger should wrap round the shaft
THUMB_MAX = float(opt.get('thumb_max', 60))   # deg the thumb may turn at its base
PRIOR_SD = float(opt.get('prior_sd', 10))     # deg: how far a finger may leave the closed-fist prior

def hand_basis(S):
    """f = wrist -> middle knuckle, a = toward the index side, n = palm normal (rest pose)."""
    hand = rest_head['Bip01 %s Hand' % S]
    f = (rest_head['Bip01 %s Finger2' % S] - hand).normalized()
    a = rest_head['Bip01 %s Finger1' % S] - rest_head['Bip01 %s Finger4' % S]
    a = (a - f * a.dot(f)).normalized()
    n = f.cross(a).normalized()
    if n.dot(Vector((-1 if S == 'L' else 1, 0, 0))) < 0: n = -n  # palms face medially in the rest pose
    return f, a, n
HAND_BASIS = {S: hand_basis(S) for S in 'LR'}
HAND_FIX, CURL = {}, {}

def local_q(bn, q):
    """Rest-space rotation q -> the same rotation in bone bn's rest frame."""
    if q.angle < 1e-6: return Quaternion()
    return Quaternion(rest[bn].to_quaternion().inverted() @ q.axis, q.angle)

def rotvec(S, x0, x1, x2):
    """Rotation vector in degrees in the hand's f/a/n basis -> rest-space quaternion."""
    f, a, n = HAND_BASIS[S]
    v = f * x0 + a * x1 + n * x2
    return Quaternion(v.normalized(), math.radians(v.length)) if v.length > 1e-6 else Quaternion()

def digit_bones(S, k): return ['Bip01 %s Finger%d%s' % (S, k, sfx) for sfx in ('', '1', '2')]

def finger_curl(S, k, ang):
    """Finger k (1-4) flexed by ang = (MCP, PIP, DIP) deg toward the palm."""
    n = HAND_BASIS[S][2]
    b = digit_bones(S, k)
    out = {}
    for j, bn in enumerate(b):
        fd = (rest_head[b[j + 1]] - rest_head[bn]) if j < 2 else (rest_head[b[2]] - rest_head[b[1]])
        out[bn] = local_q(bn, Quaternion(fd.normalized().cross(n).normalized(), math.radians(ang[j])))
    return out

def thumb_curl(S, x):
    """Thumb: CMC turn x[0:3] (rotvec, f/a/n basis), then MCP/IP flexion x[3], x[4]."""
    n = HAND_BASIS[S][2]
    b = digit_bones(S, 0)
    td = (rest_head[b[2]] - rest_head[b[0]]).normalized()
    out = {b[0]: local_q(b[0], rotvec(S, *x[0:3]))}
    for bn, ang in ((b[1], x[3]), (b[2], x[4])):  # children inherit the CMC turn: rest-space axes hold
        out[bn] = local_q(bn, Quaternion(td.cross(n).normalized(), math.radians(ang)))
    return out

def digit_fk(S, k, Mh, curl):
    """Joint centres of digit k plus an estimated tip, under the posed hand matrix Mh."""
    hn = 'Bip01 %s Hand' % S
    M, pts = {hn: Mh}, []
    for bn in digit_bones(S, k):
        pn = bones[bn].parent.name
        M[bn] = M[pn] @ rest[pn].inverted() @ rest[bn] @ curl[bn].to_matrix().to_4x4()
        pts.append(M[bn].translation)
    b1, b2 = digit_bones(S, k)[1:]
    dl = rest[b2].to_quaternion().inverted() @ (rest_head[b2] - rest_head[b1])
    pts.append(M[b2].translation + M[b2].to_quaternion() @ dl * 0.9)
    return pts

def nelder_mead(cost, x0, step, iters):
    dim = len(x0)
    simplex = [list(x0)] + [[x0[j] + (step if i == j else 0) for j in range(dim)] for i in range(dim)]
    vals = [cost(v) for v in simplex]
    for it in range(iters):
        o = sorted(range(dim + 1), key=lambda i: vals[i])
        simplex = [simplex[i] for i in o]; vals = [vals[i] for i in o]
        if vals[-1] - vals[0] < 1e-6: break
        c = [sum(v[j] for v in simplex[:-1]) / dim for j in range(dim)]
        xr = [c[j] + (c[j] - simplex[-1][j]) for j in range(dim)]; fr = cost(xr)
        if fr < vals[0]:
            xe = [c[j] + 2 * (c[j] - simplex[-1][j]) for j in range(dim)]; fe = cost(xe)
            simplex[-1], vals[-1] = (xe, fe) if fe < fr else (xr, fr)
        elif fr < vals[-2]:
            simplex[-1], vals[-1] = xr, fr
        else:
            xc = [c[j] + 0.5 * (simplex[-1][j] - c[j]) for j in range(dim)]; fc = cost(xc)
            if fc < vals[-1]:
                simplex[-1], vals[-1] = xc, fc
            else:
                simplex = [simplex[0]] + [[simplex[0][j] + 0.5 * (v[j] - simplex[0][j]) for j in range(dim)] for v in simplex[1:]]
                vals = [vals[0]] + [cost(v) for v in simplex[1:]]
    return simplex[0], vals[0]

def bounds(pairs):
    c = 0.0
    for v, lo, hi in pairs:
        if v < lo: c += ((lo - v) / 4) ** 2
        if v > hi: c += ((v - hi) / 4) ** 2
    return c

def fit_grip(S, Mh0, line_p, line_d):
    """Seat hand S on the shaft line at address. Outer search: the hand re-seat (twist about f,
    flexion about a, deviation about n, within wrist limits). For each seat, every finger is
    solved on its own: joints and tip wrap the grip at GRIP_R and sweep >= SWEEP deg round it,
    never inside it; the thumb lies on the grip pointing down the shaft; the palm rests on it."""
    hn = 'Bip01 %s Hand' % S
    rq = rest[hn].to_quaternion()
    f = HAND_BASIS[S][0]
    def radial(p):
        v = p - line_p; return v - line_d * v.dot(line_d)
    def wrap_cost(pts, rad_w=(0.3, 1, 1, 1)):
        u = [radial(p) for p in pts]
        c = 0.0
        for w, ui in zip(rad_w, u):
            c += w * ((ui.length - GRIP_R) / 0.003) ** 2
            if ui.length < 0.017: c += 5 * ((0.017 - ui.length) / 0.002) ** 2
        return c, u
    def finger_cost(Mh, k, ang):
        pts = digit_fk(S, k, Mh, finger_curl(S, k, ang))
        c, u = wrap_cost(pts)
        sw = abs(math.degrees(sum(math.atan2(u[i].cross(u[i + 1]).dot(line_d), u[i].dot(u[i + 1])) for i in range(3))))
        if sw < SWEEP: c += ((SWEEP - sw) / 20) ** 2
        # prior: a closed fist (little finger tighter at the knuckle), DIP coupled to PIP
        nom = (52 + 6 * (k - 1), 85, 55)
        c += sum(((ang[j] - nom[j]) / PRIOR_SD) ** 2 for j in range(3)) + ((ang[2] - 0.65 * ang[1]) / 10) ** 2
        return c + bounds(((ang[0], 0, 90), (ang[1], 0, 105), (ang[2], 0, 75)))
    def thumb_cost(Mh, x):
        pts = digit_fk(S, 0, Mh, thumb_curl(S, x))
        c, u = wrap_cost(pts, (0, 0.6, 1, 1))
        tdir = (pts[3] - pts[1]).normalized()
        c += 30 * (1 - tdir.dot(line_d))  # lie along the shaft, pointing toward the head
        # big CMC turns pinch the skin over the thenar pad, so keep it under THUMB_MAX
        return c + (Vector(x[0:3]).length / 45) ** 2 + bounds(((Vector(x[0:3]).length, 0, THUMB_MAX), (x[3], -10, 45), (x[4], -10, 60)))
    warm = {k: [55 + 6 * (k - 2.5), 85, 50] for k in range(1, 5)}
    warm[0] = [0, 0, 0, 10, 20]
    def seat(x, iters=150):
        Mh = Mh0 @ (rq.inverted() @ rotvec(S, *x) @ rq).to_matrix().to_4x4()
        total, sol = 0.0, {}
        for k in range(1, 5):
            sol[k], c = nelder_mead(lambda a: finger_cost(Mh, k, a), warm[k], 12, iters)
            total += c
        sol[0], c = nelder_mead(lambda a: thumb_cost(Mh, a), warm[0], 15, iters * 2)
        total += c
        palm = Mh.translation + (Mh.to_quaternion() @ rq.inverted()) @ (f * 0.045)
        total += ((radial(palm).length - 0.026) / 0.004) ** 2
        total += (Vector(x).length / 60) ** 2 + bounds(((x[0], -TWIST_MAX, TWIST_MAX), (x[1], -70, 70), (x[2], -DEV_MAX, DEV_MAX)))
        return total, sol
    best = None
    for x0 in ([0, 0, 0], [0, 30, 0], [0, -30, 0], [0, 0, 30], [0, 0, -30], [30, 0, 0], [-30, 0, 0]):
        x, c = nelder_mead(lambda x: seat(x)[0], x0, 15, 60)
        if best is None or c < best[1]: best = (x, c)
    x, c = nelder_mead(lambda x: seat(x, 400)[0], best[0], 5, 60)
    c, sol = seat(x, 1500)
    curl = {}
    for k in range(1, 5): curl.update(finger_curl(S, k, sol[k]))
    curl.update(thumb_curl(S, sol[0]))
    return rotvec(S, *x), curl, x, sol, c

# ---------------- solve per frame ----------------
def two_bone(S, E_fk, T_fk_end, T, a, b):
    """Return new elbow/knee position for chain root S reaching T, pole from FK mid joint."""
    d_vec = T - S
    d = min(d_vec.length, (a + b) * 0.9995)
    u = d_vec.normalized()
    x = (a * a - b * b + d * d) / (2 * d)
    h = math.sqrt(max(a * a - x * x, 0.0))
    v = (E_fk - S) - u * (E_fk - S).dot(u)
    if v.length < 1e-6: v = Vector((0, -1, 0)) - u * u.y
    v.normalize()
    return S + u * x + v * h, S + u * d

def solve(rot_w, root_pos, ik_targets=None):
    """rot_w: desired world rotation per mapped bone. Returns {bone: armature matrix}."""
    M = {}
    for n in order:
        b = bones[n]
        if b.parent:
            pn = b.parent.name
            C = M[pn] @ rest[pn].inverted() @ rest[n]
        else:
            C = rest[n].copy()
            C.translation = root_pos
        if n in rot_w:
            Mm = Matrix.Translation(C.translation) @ rot_w[n].to_matrix().to_4x4()
            if n in HAND_FIX: Mm = Mm @ HAND_FIX[n].to_matrix().to_4x4()
        elif n in CURL:
            Mm = C @ CURL[n].to_matrix().to_4x4()
        else:
            Mm = C
        M[n] = Mm
    return M

def head(M, n): return M[n].translation.copy()

def apply_ik(rot_w, root_pos, M, chain, target_pos):
    """chain=(upper, lower, end). Rotate upper/lower world rots so end head reaches target_pos."""
    up, lo, en = chain
    S, E, T0 = head(M, up), head(M, lo), head(M, en)
    a, b = (E - S).length, (T0 - E).length
    E2, T2 = two_bone(S, E, T0, target_pos, a, b)
    q1 = (E - S).rotation_difference(E2 - S)
    rot_w[up] = q1 @ rot_w[up]
    q2 = (T0 - E).rotation_difference(T2 - E2)
    rot_w[lo] = q2 @ rot_w[lo]

frames = list(range(SRC_START, SRC_END + 1, STEP))
src_frames = {}
for f in range(SRC_START, SRC_END + 1):
    src_frames[f] = src_sample(f)

# reference: src stance centre at the first frame (ankle midpoint)
r0, p0 = src_frames[SRC_START]
stance_src = (p0['LeftFoot'] + p0['RightFoot']) / 2
stance_src.z = 0

def S2T(v):  # src world point -> target world point (before final offset)
    return YAW @ ((v - stance_src) * SCALE)

def base_rots(f):
    r, pz = src_frames[f]
    rw = {}
    for t, (sname, *_ ) in MAP.items():
        rw[t] = YQ @ r[sname] @ srcT_rot[sname].inverted() @ tgtT[t]
    pel = S2T(pz['Hips'])
    return rw, pel, pz

# Ground offset: put left ankle at its rest height in the first frame.
rw, pel, pz = base_rots(SRC_START)
M = solve(rw, pel)
z_off = rest_head['Bip01 L Foot'].z - head(M, 'Bip01 L Foot').z
# feet anchors at address (target space after offset)
print('z_off', z_off)

TORSO = ['Bip01 Pelvis', 'Bip01 Spine', 'Bip01 Spine1', 'Bip01 Spine2', 'Bip01 Neck', 'Bip01 Head',
         'Bip01 L Clavicle', 'Bip01 R Clavicle']
def hinge_w(f):
    if f <= HINGE_HOLD: return 1.0
    if f >= HINGE_END: return 0.0
    return 0.5 + 0.5 * math.cos(math.pi * (f - HINGE_HOLD) / (HINGE_END - HINGE_HOLD))

GRIP_LOCK = int(opt.get('grip_lock', 1))
LOCK = {}
def solve_all(frame_list):
    LOCK.clear()
    results = []
    for f in frame_list:
        rw, pel, pz = base_rots(f)
        pel = pel + Vector((0, 0, z_off))
        w = hinge_w(f)
        if HINGE and w > 0:
            qh = Quaternion(Vector((1, 0, 0)), math.radians(HINGE * w))
            qh_head = Quaternion(Vector((1, 0, 0)), math.radians(-0.2 * HINGE * w))
            for n in TORSO: rw[n] = qh @ rw[n]
            rw['Bip01 Head'] = qh_head @ rw['Bip01 Head']
            rw['Bip01 Neck'] = Quaternion(Vector((1, 0, 0)), math.radians(-0.1 * HINGE * w)) @ rw['Bip01 Neck']
            pel = pel + Vector((0, 0.03 * w, -0.015 * w))
        M = solve(rw, pel)
        # --- feet: put ankles where the scaled source ankles are
        for S, s in (('L', 'Left'), ('R', 'Right')):
            tgt = S2T(pz['%sFoot' % s])
            tgt.z = rest_head['Bip01 %s Foot' % S].z + (pz['%sFoot' % s].z - p0['%sFoot' % s].z) * SCALE
            apply_ik(rw, pel, M, ('Bip01 %s Thigh' % S, 'Bip01 %s Calf' % S, 'Bip01 %s Foot' % S), tgt)
        M = solve(rw, pel)
        # --- hands: keep source hand-midpoint relative to the chest, and source hand separation
        sh_s = (pz['LeftArm'] + pz['RightArm']) / 2
        mid_s = (pz['LeftHand'] + pz['RightHand']) / 2
        sep_s = pz['LeftHand'] - pz['RightHand']
        sh_t = (head(M, 'Bip01 L UpperArm') + head(M, 'Bip01 R UpperArm')) / 2
        mid_t = sh_t + YAW @ ((mid_s - sh_s) * ARM_SCALE)
        sep_t = YAW @ (sep_s * ARM_SCALE)
        if sep_t.length > GRIP_SEP: sep_t = sep_t.normalized() * GRIP_SEP
        chain = lambda S: ('Bip01 %s UpperArm' % S, 'Bip01 %s Forearm' % S, 'Bip01 %s Hand' % S)
        if GRIP_LOCK and LOCK:
            # The club rides the right hand (Golfer.ts), so after address the left hand is held on
            # it rigidly: same pose relative to the right hand as at address. Both wrists move
            # about the source hand midpoint; their offset turns with the right hand.
            qr = rw['Bip01 R Hand'] @ LOCK['qR'].inverted()
            rw['Bip01 L Hand'] = qr @ LOCK['qL']
            off = qr @ LOCK['off']
            # A straight left arm often can't reach: then slide the pair (offset kept) toward
            # where the short hand got to, and re-solve.
            rw0 = {k: rw[k].copy() for k in ('Bip01 L UpperArm', 'Bip01 L Forearm', 'Bip01 R UpperArm', 'Bip01 R Forearm')}
            for _ in range(6):
                rw.update({k: v.copy() for k, v in rw0.items()})
                M = solve(rw, pel)
                err = Vector()
                for S, sg in (('L', 0.5), ('R', -0.5)):
                    tgt = mid_t + off * sg
                    apply_ik(rw, pel, M, chain(S), tgt)
                    M = solve(rw, pel)
                    e = head(M, 'Bip01 %s Hand' % S) - tgt
                    if e.length > err.length: err = e
                if err.length < 0.002: break
                mid_t = mid_t + err
            miss = (head(M, 'Bip01 L Hand') - head(M, 'Bip01 R Hand') - off).length
            LOCK.setdefault('misses', []).append(miss)
        else:
            for S, sg in (('L', 0.5), ('R', -0.5)):
                apply_ik(rw, pel, M, chain(S), mid_t + sep_t * sg)
                M = solve(rw, pel)
            if GRIP_LOCK and not LOCK:
                LOCK.update(qR=rw['Bip01 R Hand'].copy(), qL=rw['Bip01 L Hand'].copy(),
                            off=head(M, 'Bip01 L Hand') - head(M, 'Bip01 R Hand'))
        results.append((f, M))
    return results

# Pass 1 finds the address pose. CMU 64's hand bones point the fingers almost straight down the
# shaft (16-28 deg off it), so no fixed finger curl could wrap them round the grip, and the old
# curl swung the thumb up off it. So each hand gets a constant local re-seat (applied every
# frame) plus a constant finger/thumb curl, fitted at address so the fingers wrap the shaft and
# the thumb lies down it (fit_grip). A constant local rotation on the right hand leaves the
# club's world motion unchanged (Golfer.ts parents the club to that bone at address), and the
# wrist positions - hence the club fit - don't move. Pass 2 then solves and bakes every frame.
M0 = solve_all(frames[:1])[0][1]
hands0 = (head(M0, 'Bip01 L Hand') + head(M0, 'Bip01 R Hand')) / 2
shaft_w = (CLUB_HEAD - hands0).normalized()
for S in ('L', 'R'):
    hn = 'Bip01 %s Hand' % S
    rq = rest[hn].to_quaternion()
    f, a, n = HAND_BASIS[S]
    s_l = (M0[hn].to_quaternion() @ rq.inverted()).inverted() @ shaft_w
    print('GRIP %s before: shaft %.0f deg off the fingers' % (S, math.degrees(s_l.angle(f))))
    D, curl, x, sol, c = fit_grip(S, M0[hn], CLUB_HEAD, shaft_w)
    HAND_FIX[hn] = rq.inverted() @ D @ rq                 # local delta: M' = M @ fix
    CURL.update(curl)
    print('GRIP %s fit cost %.1f seat (twist, flex, dev) %s' % (S, c, [round(v, 1) for v in x]))
    print('GRIP %s fingers %s thumb %s' % (S, [[round(v) for v in sol[k]] for k in range(1, 5)], [round(v) for v in sol[0]]))
results = solve_all(frames)
ms = LOCK.get('misses', [0])
print('GRIP left hand miss from its locked spot on the club: max %.3f m at frame %d, frames > 1 cm: %d' % (max(ms), ms.index(max(ms)) + 1, sum(m > 0.01 for m in ms)))
for S in ('L', 'R'):  # how far the address shaft line passes from the hand joints (centres)
    M = results[0][1]
    for bn in ('Hand', 'Finger2', 'Finger21', 'Finger22', 'Finger4', 'Finger41', 'Finger01', 'Finger02'):
        pnt = head(M, 'Bip01 %s %s' % (S, bn)); v = pnt - CLUB_HEAD
        print('GRIP %s %-8s %.3f m off the shaft line' % (S, bn, (v - shaft_w * v.dot(shaft_w)).length))

# ---------------- bake ----------------
arm.animation_data_create()
def bake(action_name, frame_list):
    act = bpy.data.actions.new(action_name)
    arm.animation_data.action = act
    prevq = {}
    for i, (f, M) in enumerate(frame_list):
        for n in order:
            pb = arm.pose.bones[n]
            b = bones[n]
            if b.parent:
                pn = b.parent.name
                C = M[pn] @ rest[pn].inverted() @ rest[n]
            else:
                C = rest[n]
            basis = C.inverted() @ M[n]
            loc, q, _ = basis.decompose()
            if n in prevq and prevq[n].dot(q) < 0: q.negate()
            prevq[n] = q
            pb.rotation_quaternion = q
            pb.location = loc if b.parent is None else Vector()
            pb.keyframe_insert('rotation_quaternion', frame=i)
            if b.parent is None:
                pb.keyframe_insert('location', frame=i)
    # quaternion continuity
    return act

for pb in arm.pose.bones: pb.rotation_mode = 'QUATERNION'
act_swing = bake('Swing', results)
act_addr = bake('Address', [results[0]])
for act in (act_swing, act_addr):
    act.use_fake_user = True
# make sure quaternion fcurves are continuous (avoid sign flips)
for fc_owner in (act_swing,):
    pass

# NLA so the exporter writes both actions
arm.animation_data.action = None
for act in (act_swing, act_addr):
    tr = arm.animation_data.nla_tracks.new(); tr.name = act.name
    st = tr.strips.new(act.name, 0, act)
sc.render.fps = FPS
sc.frame_start = 0; sc.frame_end = len(results) - 1

# ---------------- metrics ----------------
hand_mid, foot = [], []
for f, M in results:
    hand_mid.append((head(M, 'Bip01 L Hand') + head(M, 'Bip01 R Hand')) / 2)
    foot.append((head(M, 'Bip01 L Foot'), head(M, 'Bip01 R Foot'), head(M, 'Bip01 L Toe0')))
spd = [0] + [(hand_mid[i + 1] - hand_mid[i - 1]).length * FPS / 2 for i in range(1, len(hand_mid) - 1)] + [0]
i_top = max(range(len(hand_mid) // 2 + 10), key=lambda i: hand_mid[i].z)
i_fast = max(range(i_top, len(spd)), key=lambda i: spd[i])
i_low = min(range(i_top, min(i_fast + 15, len(hand_mid))), key=lambda i: hand_mid[i].z)
i_fin = i_low + max(range(i_low, len(hand_mid)), key=lambda i: hand_mid[i].z) - i_low
# finish: first frame after impact where hands slow down to <0.5 m/s while high
for i in range(i_low + 5, len(spd)):
    if spd[i] < 0.5 and hand_mid[i].z > 1.3: i_fin = i; break
lslide = max((foot[i][0] - foot[0][0]).length for i in range(len(foot)))
for i in range(0, len(foot), 6):
    print('FOOT %3d L %s R %s hands %s v %.2f' % (i, tuple(round(v, 3) for v in foot[i][0]), tuple(round(v, 3) for v in foot[i][1]), tuple(round(v, 3) for v in hand_mid[i]), spd[i]))
lslide_toe = max((foot[i][2] - foot[0][2]).length for i in range(len(foot)))
meta = dict(fps=FPS, frames=len(results), duration_s=(len(results) - 1) / FPS,
            src_file=os.path.basename(BVH), src_frames=[SRC_START, SRC_END],
            address_frame=0, top_frame=i_top, impact_frame=i_low, impact_time_s=i_low / FPS,
            peak_hand_speed_frame=i_fast, peak_hand_speed_mps=spd[i_fast], finish_frame=i_fin,
            hands_at_impact=[round(v, 3) for v in hand_mid[i_low]],
            hands_at_address=[round(v, 3) for v in hand_mid[0]],
            left_ankle_max_drift_m=lslide, left_toe_max_drift_m=lslide_toe, scale_leg=SCALE)
print('META', json.dumps(meta))
with open(os.path.join(OUT, 'golfer_meta.json'), 'w') as fh: json.dump(meta, fh, indent=1)

bpy.data.objects.remove(src)

# ---------------- mesh ----------------
if SUBSURF:
    bpy.context.view_layer.objects.active = body
    mod = body.modifiers.new('sub', 'SUBSURF')
    mod.levels = SUBSURF; mod.render_levels = SUBSURF
    mod.uv_smooth = 'PRESERVE_BOUNDARIES'
    mod.boundary_smooth = 'PRESERVE_CORNERS'
    while body.modifiers[0].name != 'sub':
        bpy.ops.object.modifier_move_up(modifier='sub')
    arm.animation_data.action = None
    saved = {pb.name: pb.matrix_basis.copy() for pb in arm.pose.bones}
    arm.data.pose_position = 'REST'
    bpy.ops.object.modifier_apply(modifier='sub')
    arm.data.pose_position = 'POSE'
for poly in body.data.polygons: poly.use_smooth = True
body.data.calc_loop_triangles()
print('TRIS', len(body.data.loop_triangles), 'VERTS', len(body.data.vertices))

# ---------------- textures / materials ----------------
import numpy as np
def load_tga(fn):
    return bpy.data.images.load(os.path.join(CHAR, 'Textures', fn), check_existing=True)

def save_as(img, path, fmt, quality=90):
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32); img.pixels.foreach_get(px)
    new = bpy.data.images.new(os.path.basename(path), w, h)
    new.colorspace_settings.name = img.colorspace_settings.name
    new.pixels.foreach_set(px)
    new.filepath_raw = path; new.file_format = fmt
    if fmt == 'JPEG': new.save(quality=quality)
    else: new.save()
    bpy.data.images.remove(new); bpy.data.images.remove(img)
    return bpy.data.images.load(path)

def rough_from_spec(spec, path, size=1024):
    w, h = spec.size
    px = np.empty(w * h * 4, dtype=np.float32); spec.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    lum = px[..., :3].mean(axis=2)
    rough = np.clip(0.95 - 0.9 * lum, 0.3, 0.95)
    fac = w // size
    rough = rough.reshape(size, fac, size, fac).mean(axis=(1, 3))
    out = np.zeros((size, size, 4), dtype=np.float32)
    out[..., 1] = rough; out[..., 3] = 1.0  # G = roughness, B = metallic 0
    img = bpy.data.images.new(os.path.basename(path), size, size)
    img.pixels.foreach_set(out.ravel())
    img.filepath_raw = path; img.file_format = 'PNG'; img.save()
    return img

prefix = None
for fn in os.listdir(os.path.join(CHAR, 'Textures')):
    if fn.endswith('_body_color.tga'): prefix = fn[:-len('_body_color.tga')]
for part, mat in (('body', body.data.materials[0]), ('head', body.data.materials[1])):
    col = save_as(load_tga('%s_%s_color.tga' % (prefix, part)), os.path.join(TEX_OUT, 'golfer_%s_color.jpg' % part), 'JPEG', 90)
    ni = load_tga('%s_%s_normal.tga' % (prefix, part)); ni.colorspace_settings.name = 'Non-Color'
    nrm = save_as(ni, os.path.join(TEX_OUT, 'golfer_%s_normal.png' % part), 'PNG')
    rgh = rough_from_spec(load_tga('%s_%s_specular.tga' % (prefix, part)), os.path.join(TEX_OUT, 'golfer_%s_rough.png' % part))
    nrm.colorspace_settings.name = 'Non-Color'; rgh.colorspace_settings.name = 'Non-Color'
    mat.name = 'golfer_' + part
    mat.use_nodes = True
    nt = mat.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs[0], out.inputs[0])
    tc = nt.nodes.new('ShaderNodeTexImage'); tc.image = col
    nt.links.new(tc.outputs['Color'], bsdf.inputs['Base Color'])
    tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = nrm
    nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    tr = nt.nodes.new('ShaderNodeTexImage'); tr.image = rgh
    sep = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(tr.outputs['Color'], sep.inputs[0])
    nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
    nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
    bsdf.inputs['Specular IOR Level'].default_value = 0.5

# ---------------- export ----------------
glb = os.path.join(OUT, 'golfer.glb')
bpy.ops.object.select_all(action='DESELECT')
arm.select_set(True); body.select_set(True)
bpy.ops.export_scene.gltf(filepath=glb, export_format='GLB', use_selection=True,
                          export_animations=True, export_animation_mode='NLA_TRACKS',
                          export_force_sampling=True, export_frame_step=1,
                          export_image_format='AUTO', export_skins=True,
                          export_all_influences=False, export_def_bones=False,
                          export_optimize_animation_size=True, export_morph=False,
                          export_yup=True, export_apply=False)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'golfer_build.blend'))
print('WROTE', glb, os.path.getsize(glb))
