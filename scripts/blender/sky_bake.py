"""
Bake the Play-mode sky from one Poly Haven HDRI (CC0).

  blender -b --factory-startup -P scripts/blender/sky_bake.py -- \
      <in_1k.hdr> <in_8k.hdr> <out_dir> <sun_az_deg>

sun_az_deg: where the sun should end up, degrees from the line of play (-Z),
positive to the right. 180 = straight behind the camera; 180+40 = behind the
left shoulder.

Outputs (all in three.js equirect convention, columns rolled so the sun sits
at the requested azimuth, so no runtime rotation is needed):
  env_1k.hdr      full sphere, sun disc removed (the DirectionalLight carries it)
  sky_8k.jpg      upper hemisphere only (8192x2048), sRGB of linear/scale
  sky_4k.jpg      same at 4096x1024 for phones
  sky.json        sun direction, colour, irradiance, sky scale, mid-gray exposure
"""
import bpy, sys, os, json, math
import numpy as np

a = sys.argv[sys.argv.index('--') + 1:]
IN1, IN8, OUT, SUN_AZ = a[0], a[1], a[2], float(a[3])
os.makedirs(OUT, exist_ok=True)

def load(p):
    im = bpy.data.images.load(p)
    w, h = im.size
    px = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(px)
    bpy.data.images.remove(im)
    return px.reshape(h, w, 4)[::-1, :, :3].copy()  # row 0 = top (zenith)

def lum(x): return x[..., 0] * 0.2126 + x[..., 1] * 0.7152 + x[..., 2] * 0.0722

def solid_angles(h, w):
    el = (0.5 - (np.arange(h) + 0.5) / h) * math.pi
    return (np.cos(el) * (math.pi / h) * (2 * math.pi / w))[:, None] * np.ones((1, w))

def ang_map(h, w, x, y):
    """Angle (rad) of every pixel from pixel (x, y)."""
    d0, _, _ = dir_of(x, y, h, w)
    el = (0.5 - (np.arange(h) + 0.5) / h) * math.pi
    phi = ((np.arange(w) + 0.5) / w - 0.5) * 2 * math.pi
    D = np.stack([np.cos(phi)[None] * np.cos(el)[:, None], np.sin(el)[:, None] * np.ones((1, w)), np.sin(phi)[None] * np.cos(el)[:, None]], -1)
    return np.arccos(np.clip(D @ d0, -1, 1))

SUN_R = math.radians(float(os.environ.get('SUN_R_DEG', 8)))
def find_sun(img):
    """The sun plus its circumsolar glow: pixels within SUN_R of the peak that are
    brighter than the sky in a ring just outside it. Their excess energy goes to
    the DirectionalLight, so shadows come from the sun, not from a bright patch of IBL."""
    h, w, _ = img.shape
    L = lum(img)
    y, x = np.unravel_index(np.argmax(L), L.shape)
    A = ang_map(h, w, x, y)
    ring = (A > SUN_R) & (A < SUN_R * 1.6)
    base = np.median(L[ring])
    mask = (A <= SUN_R) & (L > base * 1.5)
    return x, y, mask, A
def dir_of(x, y, h, w):
    u = (x + 0.5) / w; v = 1 - (y + 0.5) / h
    phi = (u - 0.5) * 2 * math.pi; el = (v - 0.5) * math.pi
    return np.array([math.cos(phi) * math.cos(el), math.sin(el), math.sin(phi) * math.cos(el)]), phi, el

def remove_sun(img, mask, A):
    """Replace the sun and its glow with the median sky in a ring just outside it."""
    out = img.copy()
    ring = (A > SUN_R) & (A < SUN_R * 1.6)
    fill = np.median(img[ring], axis=0)
    out[mask] = np.minimum(img[mask], fill)
    return out, fill

def save(arr, path, fmt, linear_scale=1.0, quality=88):
    h, w, _ = arr.shape
    im = bpy.data.images.new('o', w, h, alpha=False, float_buffer=True)
    im.colorspace_settings.name = 'Linear Rec.709'
    rgba = np.concatenate([arr / linear_scale, np.ones((h, w, 1), np.float32)], -1)[::-1]
    im.pixels.foreach_set(rgba.astype(np.float32).ravel())
    sc = bpy.context.scene
    sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'
    sc.view_settings.exposure = 0; sc.view_settings.gamma = 1
    s = sc.render.image_settings
    s.file_format = fmt
    if fmt == 'JPEG': s.quality = quality; s.color_mode = 'RGB'
    if fmt == 'HDR': s.color_mode = 'RGB'
    im.save_render(path, scene=sc)
    bpy.data.images.remove(im)

# ---- 1K: measure the sun, build the IBL ----
e1 = load(IN1); h1, w1, _ = e1.shape
sx, sy, m1, A1 = find_sun(e1)
sdir, sphi, sel = dir_of(sx, sy, h1, w1)
dO = solid_angles(h1, w1)
env, fill = remove_sun(e1, m1, A1)
E_sun_rgb = ((e1[m1] - env[m1]) * dO[m1][:, None]).sum(0)
# where we want it: azimuth from -Z toward +X  ->  phi = atan2(z, x)
want = math.radians(SUN_AZ)
want_dir = np.array([math.sin(want), 0, -math.cos(want)])
want_phi = math.atan2(want_dir[2], want_dir[0])
shift = lambda w: int(round((want_phi - sphi) / (2 * math.pi) * w))
env = np.roll(env, shift(w1), axis=1)
save(env, os.path.join(OUT, 'env_1k.hdr'), 'HDR')

# Sky irradiance on a horizontal plane (upper hemisphere, cosine weighted), sun removed.
el = (0.5 - (np.arange(h1) + 0.5) / h1) * math.pi
cosz = np.clip(np.sin(el), 0, None)[:, None]
E_sky = float((lum(env) * dO * cosz).sum())
E_sun = float(lum(E_sun_rgb[None, None, :])[0, 0])
sun_col = (E_sun_rgb / max(E_sun_rgb.max(), 1e-6)).tolist()
E_h = E_sun * math.sin(sel) + E_sky
# 18% card on the ground -> radiance 0.18*E/pi; expose it to 0.18 scene-linear.
exposure = math.pi / E_h

# ---- 8K: backdrop, upper hemisphere ----
e8 = load(IN8); h8, w8, _ = e8.shape
_, _, m8, A8 = find_sun(e8)
e8, _ = remove_sun(e8, m8, A8)
far = A8 > math.radians(25)
del A8
e8 = np.roll(e8, shift(w8), axis=1)
up = e8[: h8 // 2]
scale = float(np.percentile(lum(up)[far[: h8 // 2]], 99.9)) * 1.25
save(up, os.path.join(OUT, 'sky_8k.jpg'), 'JPEG', scale, 86)
up4 = up.reshape(h8 // 4, 2, w8 // 2, 2, 3).mean((1, 3))
save(up4, os.path.join(OUT, 'sky_4k.jpg'), 'JPEG', scale, 86)
del e8, up, up4

info = {
    'source': os.path.basename(IN8),
    'sun_elevation_deg': round(math.degrees(sel), 2),
    'sun_azimuth_deg': SUN_AZ,
    'sun_dir': [round(float(v), 5) for v in want_dir * math.cos(sel) + np.array([0, math.sin(sel), 0])],
    'sun_color_linear': [round(v, 4) for v in sun_col],
    'sun_irradiance': round(E_sun, 3),
    'sky_irradiance_horizontal': round(E_sky, 3),
    'sky_jpg_linear_scale': round(scale, 5),
    'exposure_mid_gray': round(exposure, 6),
    'sun_pixels_1k': int(m1.sum()),
    'sun_glow_radius_deg': round(math.degrees(SUN_R), 1),
    'sky_clip_fraction_far_from_sun': round(float((lum(np.roll(e1, shift(w1), 1)[: h1 // 2]) > scale).mean()), 5),
}
json.dump(info, open(os.path.join(OUT, 'sky.json'), 'w'), indent=2)
print('SKY', json.dumps(info))
