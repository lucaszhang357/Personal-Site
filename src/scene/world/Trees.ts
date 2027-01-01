/**
 * Trees: real scanned models only (Poly Haven CC0, processed into LODs by
 * scripts/blender/process_tree.py, compressed by scripts/compress-trees.mjs).
 * No procedural stand-ins for anything organic.
 *
 * Gate 1 approved (all eight scans) on 2026-12-30. `?trees=off` hides them for
 * before/after comparisons.
 *
 * Per model, three instanced levels, chosen per tree by camera distance:
 *   LOD0 (< near, 40 m)  ~6k-tri wood + one card per leaf clump (10-18k tris)
 *   LOD1 (< 90 m)        ~2k-tri wood + crossed card pairs (~2.4k tris)
 *   impostor (beyond)    one quad: 8x8 hemi-octahedral views of the full scan,
 *                        the 3 nearest views blended, relit from its normal map,
 *                        depth pushed out by a silhouette dome
 * with a screen-space dithered crossfade (complementary patterns) across each
 * boundary. All materials are MeshStandardMaterial with onBeforeCompile patches
 * (through airPatch, so the far haze applies), created synchronously in
 * buildTrees() so atmos.setupAll(scene) in Game's constructor reaches them;
 * textures and geometry arrive later and are swapped in, onBeforeCompile is
 * never reassigned.
 */
import {
  BoxGeometry, BufferAttribute, BufferGeometry, DataTexture, DoubleSide, DynamicDrawUsage, Group,
  InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshDepthMaterial, MeshStandardMaterial, Object3D,
  PlaneGeometry, Quaternion, Shape, ExtrudeGeometry, Sphere, SRGBColorSpace, Vector3, Vector4, type Camera, type OrthographicCamera, type WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { course, heightAt } from './Terrain';
import { airPatch, SKY, type ShaderLike } from './Atmosphere';
import { WIND_GLSL, windUniforms } from './Wind';

type Kind = 'broad' | 'conifer';

// ---------- placement ----------
/**
 * One tree per lidar-detected tree (public/course/course.json, built by
 * tools/course_build.py from the 2024 USGS 3DEP scan): measured position,
 * height and crown radius. The list is ordered nearest the line of play
 * first, so a tier's cap keeps the trees that are seen. Trees standing on a
 * playing surface, a path or a building footprint were dropped at build time.
 * Kind: conifer where the canopy is narrow for its height (crown radius under
 * 0.2 x height) or inside the right of the dogleg; broadleaf elsewhere.
 */
export const TREE_TIERS = { high: { count: 720, near: 40 }, medium: { count: 560, near: 40 }, low: { count: 520, near: 30 } } as const;

/**
 * The scans. `r` = crown radius (m) at the scan's native height (from the LOD0
 * card bounds), so r / height is the crown shape a model brings. Every tree is
 * scaled uniformly to its measured height (the shaders assume uniform scale);
 * among the conifers, the model whose crown shape is nearest the measured one
 * is preferred. tree_small_02 is the only hardwood scan: a 4.4 m tree stretched
 * to the measured hardwood heights. `h`, `lift`: nominal height and crown base.
 */
const MODELS: ReadonlyArray<{ name: string; kind: Kind; h: number; lift: number; r: number }> = [
  { name: 'tree_small_02', kind: 'broad', h: 4.42, lift: 0.3, r: 1.82 },
  { name: 'fir_a', kind: 'conifer', h: 18.5, lift: 0.25, r: 3.37 },
  { name: 'fir_b', kind: 'conifer', h: 13.54, lift: 0.2, r: 3.01 },
  { name: 'fir_c', kind: 'conifer', h: 14.19, lift: 0.2, r: 3.15 },
  { name: 'pine_a', kind: 'conifer', h: 20, lift: 0.45, r: 4.1 },
];
/** Native scan heights (m), from trees.json; filled before layout() runs. */
const heightOf: number[] = MODELS.map((m) => m.h);

interface Placed { model: number; x: number; y: number; z: number; yaw: number; scale: number; hue: number; val: number; sink: number }

const hash = (x: number, z: number, k: number) => {
  const v = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453;
  return v - Math.floor(v);
};

/** The scanned trees, capped at `limit` (nearest the line of play first). */
function layout(limit: number, avail: number[]): Placed[] {
  const out: Placed[] = [];
  const broad = avail.filter((i) => MODELS[i]!.kind === 'broad'), con = avail.filter((i) => MODELS[i]!.kind === 'conifer');
  if (!broad.length && !con.length) return out;
  for (const [x, z, h, cr, conifer] of course.trees) {
    if (out.length >= limit) break;
    const k: Kind = conifer ? 'conifer' : 'broad';
    const own = k === 'broad' ? broad : con;
    const pool = own.length ? own : k === 'broad' ? con : broad;
    // Nearest crown shape, with a random nudge so a stand mixes models.
    const want = cr / Math.max(h, 1);
    let m = pool[0]!, best = Infinity;
    pool.forEach((i, n) => {
      const e = Math.abs(MODELS[i]!.r / heightOf[i]! - want) + hash(x, z, n) * 0.06;
      if (e < best) { best = e; m = i; }
    });
    const scale = h / heightOf[m]!;
    out.push({ model: m, x, y: heightAt(x, z) - 0.12 * scale, z, yaw: hash(x, z, 7) * Math.PI * 2, scale, hue: (hash(x, z, 9) - 0.5) * 0.1, val: 0.9 + hash(x, z, 11) * 0.2, sink: 0 });
  }
  return out;
}

// ---------- shaders ----------
const TREE_VERT_PARS = /* glsl */ `
${WIND_GLSL}
attribute vec4 aTree; // fade (signed), hue shift (turns), wind phase, value scale
varying vec4 vTree;
uniform float uHeight, uBranch;
uniform vec4 uCrown; // crown centre (object space) and radius
varying float vCrownAO;
`;
/** Sway in world metres, mapped back to object space so shadows, depth and lighting agree. */
const TREE_WIND = /* glsl */ `
vTree = aTree;
// Crown occlusion: the inside of the crown is darker than its shell.
vCrownAO = mix(0.42, 1.0, smoothstep(0.2, 0.95, length(transformed - uCrown.xyz) / uCrown.w));
#ifdef USE_INSTANCING
{
  mat3 im = mat3(instanceMatrix);
  float sc = length(im[0]);
  vec3 base = instanceMatrix[3].xyz;
  float g = gustAt(base.xz);
  float H = uHeight * sc;
  float hN = clamp(transformed.y / uHeight, 0.0, 1.4), hh = hN * hN;
  float ph = aTree.z, t = uTime;
  vec3 dW = vec3(0.0);
  // trunk: 0.2 Hz sway plus a steady lean in the gusts, height squared
  dW.x += H * hh * ((0.003 + 0.008 * g) * sin(1.2566 * t + ph) + 0.006 * g);
  dW.z += H * hh * 0.0025 * sin(1.0681 * t + ph * 1.7);
  // branches: 0.8 Hz, grows away from the trunk axis
  float rb = clamp(length(transformed.xz) * sc / max(0.3 * H, 1.0), 0.0, 1.0) * min(hN * 1.5, 1.0);
  float pb = ph + dot(transformed * sc, vec3(0.37, 0.21, 0.29));
  dW += vec3(sin(5.0265 * t + pb), 0.45 * sin(5.68 * t + pb * 1.3), 0.7 * cos(4.46 * t + pb)) * rb * (0.015 + 0.06 * g) * uBranch;
  #ifdef TREE_CARDS
  // leaves: 3 Hz flutter
  float pl = dot(transformed * sc, vec3(5.1, 3.7, 4.3)) + ph;
  dW += vec3(sin(18.85 * t + pl), sin(20.73 * t + pl * 1.7), cos(16.96 * t + pl * 1.3)) * (0.006 + 0.025 * g) * (0.4 + 0.6 * rb);
  #endif
  transformed += transpose(im) * dW / (sc * sc);
}
#endif
`;
const TREE_FRAG_PARS = /* glsl */ `
varying vec4 vTree;
varying float vCrownAO;
uniform float uTexSize, uMipScale, uThick, uSunI;
uniform vec3 uTint;
float treeDither() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }
// LOD crossfade: +f keeps the pixels with dither < f, -f the complement (dither >= 1 - f).
void treeFade(float f) { float d = treeDither(); if (f >= 0.0 ? d >= f : d < 1.0 + f) discard; }
vec3 treeHue(vec3 c, float h) {
  float a = h * 6.2831853, ca = cos(a); const vec3 k = vec3(0.57735027);
  return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}
`;
const TREE_DEPTH_FRAG_PARS = /* glsl */ `
varying vec4 vTree;
float treeDither() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }
void treeFade(float f) { float d = treeDither(); if (f >= 0.0 ? d >= f : d < 1.0 + f) discard; }
`;
/** Coverage-preserving alpha: scale alpha up with the mip level, then sharpen to the pixel by fwidth (Golus). */
const TREE_ALPHA = (uv: string) => /* glsl */ `
#ifdef USE_ALPHATEST
  {
    vec2 tc = ${uv} * uTexSize; vec2 ddx = dFdx(tc), ddy = dFdy(tc);
    float mip = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
    diffuseColor.a *= 1.0 + mip * uMipScale;
  }
  diffuseColor.a = clamp((diffuseColor.a - alphaTest) / max(fwidth(diffuseColor.a), 0.0001) + 0.5, 0.0, 1.0);
  #ifdef ALPHA_TO_COVERAGE
  if (diffuseColor.a <= 0.0) discard;
  #else
  if (diffuseColor.a < 0.5) discard;
  diffuseColor.a = 1.0;
  #endif
#endif
`;
/** Sun through the leaves: pow(saturate(dot(V, -(L + N*0.35))), 4) * thickness * sun. */
const TREE_TRANSMIT = /* glsl */ `
{
  vec3 Vv = normalize(vViewPosition);
  vec3 Lv = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
  float tr = pow(clamp(dot(Vv, -(Lv + normal * 0.35)), 0.0, 1.0), 4.0) * uThick;
  outgoingLight += tr * uSunCol * uSunI * diffuseColor.rgb;
}
#include <opaque_fragment>
`;

type U = Record<string, { value: unknown }>;
function patchLeafOrWood(s: ShaderLike, u: U, cards: boolean) {
  Object.assign(s.uniforms, u);
  s.vertexShader = (cards ? '#define TREE_CARDS\n' : '') + s.vertexShader
    .replace('#include <common>', `#include <common>\n${TREE_VERT_PARS}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${TREE_WIND}`);
  s.fragmentShader = s.fragmentShader
    .replace('#include <common>', `#include <common>\n${TREE_FRAG_PARS}`)
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\ntreeFade(vTree.x);')
    .replace('#include <map_fragment>', cards ? '#include <map_fragment>\ndiffuseColor.rgb = treeHue(diffuseColor.rgb, vTree.y) * vTree.w * vCrownAO * uTint;' : '#include <map_fragment>\ndiffuseColor.rgb *= mix(vCrownAO, 1.0, 0.4);')
    .replace('#include <alphatest_fragment>', cards ? TREE_ALPHA('vMapUv') : '#include <alphatest_fragment>')
    .replace('#include <opaque_fragment>', cards ? TREE_TRANSMIT : '#include <opaque_fragment>');
  // Leaf cards carry normals bent out from the crown. A double-sided material flips
  // them on back faces, which put half of every crown in its own shadow (black
  // firs). Foliage keeps the crown normal on both faces.
  if (cards) s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal); nonPerturbedNormal = normal;');
}
function depthMaterial(u: U, cards: boolean, key: string) {
  const m = new MeshDepthMaterial();
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, { uTime: windTime });
    s.vertexShader = (cards ? '#define TREE_CARDS\n' : '') + s.vertexShader
      .replace('#include <common>', `#include <common>\n${TREE_VERT_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${TREE_WIND}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${TREE_DEPTH_FRAG_PARS}`)
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\ntreeFade(vTree.x);');
  };
  m.customProgramCacheKey = () => key;
  return m;
}

const IMP_VERT_PARS = /* glsl */ `
attribute vec4 aTree;
varying vec4 vTree;
uniform vec3 uImpCenter;
uniform float uImpRadius, uImpGrid;
varying vec4 vImpL01; varying vec2 vImpL2;   // per-view local coords in [-1, 1]
varying vec4 vImpC01; varying vec2 vImpC2;   // view cells
varying vec3 vImpW;                          // blend weights
varying vec3 vImpBX, vImpBY, vImpBZ;         // billboard basis, view space
varying float vImpScale;
varying vec3 vImpQ;
uniform float uImpLift;
// process_tree.py: cell (ix, iy) looks from hemi_oct_dir((ix + .5) / N, (iy + .5) / N), z-up,
// ortho, half-size R about the centre, camera up = world up projected.
vec3 impCellDir(vec2 c) {
  vec2 uv = (c + 0.5) / uImpGrid;
  float x = uv.x - uv.y, y = uv.x + uv.y - 1.0;
  vec3 b = normalize(vec3(x, y, max(1.0 - abs(x) - abs(y), 0.0)));
  return vec3(b.x, b.z, -b.y); // Blender z-up -> y-up
}
vec2 impLocal(vec2 c, vec3 q) {
  vec3 d = impCellDir(c);
  vec3 Y = normalize(vec3(0.0, 1.0, 0.0) - d * d.y);
  vec3 X = cross(Y, d);
  return vec2(dot(q, X), dot(q, Y)) / uImpRadius;
}
`;
const IMP_NORMAL_V = /* glsl */ `
mat3 imM = mat3(instanceMatrix);
float imS = length(imM[0]);
vec3 camL = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
vec3 camO = transpose(imM) * (camL - instanceMatrix[3].xyz) / (imS * imS);
vec3 impV = normalize(camO - uImpCenter);
vec3 impX = abs(impV.y) > 0.999 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), impV));
vec3 impY = cross(impV, impX);
vec3 objectNormal = impV;
`;
const IMP_BEGIN_V = /* glsl */ `
vTree = aTree;
vec3 transformed = uImpCenter + (impX * position.x + impY * position.y) * 2.0 * uImpRadius;
{
  vec3 vb = vec3(impV.x, -impV.z, max(impV.y, 0.0));
  vb /= abs(vb.x) + abs(vb.y) + vb.z;
  vec2 g = vec2(vb.x + vb.y + 1.0, vb.y - vb.x + 1.0) * 0.5 * uImpGrid - 0.5;
  vec2 i0 = floor(g), f = g - i0;
  vec2 c0, c1 = i0 + vec2(1.0, 0.0), c2 = i0 + vec2(0.0, 1.0);
  if (f.x + f.y < 1.0) { c0 = i0; vImpW = vec3(1.0 - f.x - f.y, f.x, f.y); }
  else { c0 = i0 + 1.0; vImpW = vec3(f.x + f.y - 1.0, 1.0 - f.y, 1.0 - f.x); }
  vec2 hi = vec2(uImpGrid - 1.0);
  c0 = clamp(c0, vec2(0.0), hi); c1 = clamp(c1, vec2(0.0), hi); c2 = clamp(c2, vec2(0.0), hi);
  vec3 q = transformed - uImpCenter;
  vImpL01 = vec4(impLocal(c0, q), impLocal(c1, q)); vImpL2 = impLocal(c2, q);
  vImpC01 = vec4(c0, c1); vImpC2 = c2;
  mat3 toView = mat3(modelViewMatrix) * imM;
  vImpBX = normalize(toView * impX); vImpBY = normalize(toView * impY); vImpBZ = normalize(toView * impV);
  vImpScale = imS;
  vImpQ = vec3(dot(q, impX) / uImpRadius, dot(q, impY) / uImpRadius, transformed.y / max(uImpLift, 0.01));
}
`;
const IMP_FRAG_PARS = /* glsl */ `
${TREE_FRAG_PARS}
uniform sampler2D uImpNormal;
uniform mat4 projectionMatrix;
uniform float uImpRadius, uImpGrid, uImpShade, uImpRound;
varying vec3 vImpQ;
varying vec4 vImpL01; varying vec2 vImpL2;
varying vec4 vImpC01; varying vec2 vImpC2;
varying vec3 vImpW;
varying vec3 vImpBX, vImpBY, vImpBZ;
varying float vImpScale;
vec2 impUV(vec2 c, vec2 l) { return (c + clamp(l * 0.5 + 0.5, 0.004, 0.996)) / uImpGrid; }
`;
const IMP_MAP_F = /* glsl */ `
vec2 impUv0 = impUV(vImpC01.xy, vImpL01.xy), impUv1 = impUV(vImpC01.zw, vImpL01.zw), impUv2 = impUV(vImpC2, vImpL2);
{
  vec4 a0 = texture2D(map, impUv0), a1 = texture2D(map, impUv1), a2 = texture2D(map, impUv2);
  vec3 wa = vImpW * vec3(a0.a, a1.a, a2.a);
  float A = wa.x + wa.y + wa.z;
  vec3 col = (a0.rgb * wa.x + a1.rgb * wa.y + a2.rgb * wa.z) / max(A, 1e-4);
  // The trunk under the crown stands in the crown's shade.
  // The bake is unlit albedo, so the crown has none of its own shade: the gaps
  // between leaf clumps and the underside. Darker texels are deeper in the crown
  // (more contrast), the lower crown sits in its own shadow.
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float inCrown = smoothstep(0.85, 1.15, vImpQ.z); // 0 on the clear trunk below the crown
  col *= mix(1.0, pow(clamp(lum / 0.11, 0.0, 2.0), 0.6), inCrown);
  col *= mix(1.0, mix(0.45, 1.0, smoothstep(0.15, 0.95, vImpQ.y * 0.5 + 0.5)), inCrown);
  diffuseColor *= vec4(treeHue(col, vTree.y) * vTree.w * uImpShade * mix(1.3, 1.0, inCrown) * mix(vec3(1.0), uTint, inCrown), A);
}
`;
const IMP_NORMAL_F = /* glsl */ `
float impBulge;
{
  vec4 n = texture2D(uImpNormal, impUv0) * vImpW.x + texture2D(uImpNormal, impUv1) * vImpW.y + texture2D(uImpNormal, impUv2) * vImpW.z;
  vec3 nt = n.xyz * 2.0 - 1.0;
  // Leaf normals average out to flat at this size; lean them on a crown-scale dome.
  vec2 sq = vImpQ.xy / 0.75;
  nt = normalize(mix(normalize(nt), vec3(sq, sqrt(max(1.0 - dot(sq, sq), 0.06))), uImpRound));
  normal = normalize(nt.x * vImpBX + nt.y * vImpBY + max(nt.z, 0.05) * vImpBZ);
  impBulge = n.a;
}
{
  vec3 vp = -vViewPosition;
  vp.z += impBulge * uImpRadius * vImpScale * 0.7;
  vec4 clip = projectionMatrix * vec4(vp, 1.0);
  gl_FragDepth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
}
`;
/**
 * Impostor shadows. In the shadow pass cameraPosition is the sun's shadow camera,
 * so the same billboard code turns the quad to face the sun and picks the atlas
 * views seen from the sun: the shadow is the scan's own silhouette from there,
 * joined to the trunk. Alpha test only; no crossfade (the band is a few metres).
 */
function impDepthMaterial(u: U) {
  const m = new MeshDepthMaterial();
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${IMP_VERT_PARS}`)
      .replace('#include <begin_vertex>', `${IMP_NORMAL_V}\n${IMP_BEGIN_V}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uImpAlbedo;
        uniform float uImpGrid;
        varying vec4 vImpL01; varying vec2 vImpL2;
        varying vec4 vImpC01; varying vec2 vImpC2;
        varying vec3 vImpW;
        vec2 impUV(vec2 c, vec2 l) { return (c + clamp(l * 0.5 + 0.5, 0.004, 0.996)) / uImpGrid; }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        {
          float a0 = texture2D(uImpAlbedo, impUV(vImpC01.xy, vImpL01.xy)).a;
          float a1 = texture2D(uImpAlbedo, impUV(vImpC01.zw, vImpL01.zw)).a;
          float a2 = texture2D(uImpAlbedo, impUV(vImpC2, vImpL2)).a;
          if (dot(vImpW, vec3(a0, a1, a2)) < 0.5) discard;
        }`);
  };
  m.customProgramCacheKey = () => 'tree-imp-depth';
  return m;
}

function patchImpostor(s: ShaderLike, u: U) {
  Object.assign(s.uniforms, u);
  s.vertexShader = s.vertexShader
    .replace('#include <common>', `#include <common>\n${IMP_VERT_PARS}`)
    .replace('#include <beginnormal_vertex>', IMP_NORMAL_V)
    .replace('#include <begin_vertex>', IMP_BEGIN_V);
  s.fragmentShader = s.fragmentShader
    .replace('#include <common>', `#include <common>\n${IMP_FRAG_PARS}`)
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\ntreeFade(vTree.x);')
    .replace('#include <map_fragment>', IMP_MAP_F)
    .replace('#include <alphatest_fragment>', TREE_ALPHA('impUv0'))
    .replace('#include <normal_fragment_maps>', IMP_NORMAL_F)
    .replace('#include <opaque_fragment>', TREE_TRANSMIT);
}

// ---------- per-model render objects ----------
/**
 * Alpha to coverage needs a multisampled target. The post chain renders into a
 * single-sample HalfFloat buffer (SMAA instead of MSAA), where A2C degenerates
 * into writing fractional alpha, which the post chain shows as white rims. So it
 * stays off until the composer gets `multisampling`; the fwidth-sharpened test
 * below is crisp on its own.
 */
const A2C = false;
const windTime = windUniforms.uTime;
const pixel = (r: number, g: number, b: number, srgb: boolean) => {
  const t = new DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  if (srgb) t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
};

interface Level { wood: InstancedMesh; cards: InstancedMesh; mat: InstancedBufferAttribute; tree: InstancedBufferAttribute; dist: Float32Array }
interface Model {
  levels: [Level, Level];
  imp: InstancedMesh; impTree: InstancedBufferAttribute;
  woodMat: MeshStandardMaterial; cardMat: MeshStandardMaterial; impMat: MeshStandardMaterial;
  uW: U; uC: U; uI: U;
  loaded: boolean;
  tris: [number, number]; // per tree, LOD0 and LOD1 (wood + cards)
  trees: Int32Array; // indices into the placed arrays, kept sorted near to far
}

function makeModel(name: string, cap: number): Model {
  const uW: U = { uHeight: { value: 10 }, uBranch: { value: 1 }, uCrown: { value: new Vector4(0, 6, 0, 4) }, uTint: { value: new Vector3(1, 1, 1) } };
  const uC: U = { uTint: uW['uTint']!, uHeight: uW['uHeight']!, uBranch: uW['uBranch']!, uCrown: uW['uCrown']!, uTexSize: { value: 2048 }, uMipScale: { value: 0.25 }, uThick: { value: 0.55 }, uSunI: { value: SKY.sunIrradiance } };
  const uI: U = {
    uTint: uW['uTint']!, uImpAlbedo: { value: pixel(255, 255, 255, true) }, uImpNormal: { value: pixel(128, 128, 255, false) }, uImpCenter: { value: new Vector3(0, 5, 0) }, uImpRadius: { value: 6 }, uImpGrid: { value: 8 },
    uImpShade: { value: 0.55 }, uImpRound: { value: 0.35 }, uImpLift: { value: 3 }, uTexSize: { value: 1024 }, uMipScale: { value: 0 } /* coverage is baked into the impostor mips */, uThick: { value: 0.4 }, uSunI: { value: SKY.sunIrradiance },
  };
  const woodMat = new MeshStandardMaterial({ map: pixel(255, 255, 255, true), normalMap: pixel(128, 128, 255, false), roughness: 0.9, metalness: 0 });
  const cardMat = new MeshStandardMaterial({ map: pixel(255, 255, 255, true), normalMap: pixel(128, 128, 255, false), roughness: 0.75, metalness: 0, side: DoubleSide, alphaTest: 0.5, alphaToCoverage: A2C });
  // envMapIntensity: a crown sees about half the sky its outer normal would.
  const impMat = new MeshStandardMaterial({ map: pixel(255, 255, 255, true), roughness: 0.85, metalness: 0, alphaTest: 0.5, alphaToCoverage: A2C, envMapIntensity: 0.55 });
  woodMat.name = `${name}_wood`; cardMat.name = `${name}_cards`; impMat.name = `${name}_impostor`;
  airPatch(woodMat, 'tree-wood', (s) => patchLeafOrWood(s, uW, false));
  airPatch(cardMat, 'tree-cards', (s) => patchLeafOrWood(s, uC, true));
  airPatch(impMat, 'tree-imp', (s) => patchImpostor(s, uI));
  const level = (l: number): Level => {
    const wood = new InstancedMesh(new BufferGeometry(), woodMat, cap), cards = new InstancedMesh(new BufferGeometry(), cardMat, cap);
    const tree = new InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(DynamicDrawUsage);
    wood.instanceMatrix.setUsage(DynamicDrawUsage);
    cards.instanceMatrix = wood.instanceMatrix;
    for (const [m, dk] of [[wood, 'wood'], [cards, 'cards']] as const) {
      m.name = `${name}_lod${l}_${dk}`;
      m.count = 0; m.visible = false;
      m.castShadow = true; m.receiveShadow = true;
      m.boundingSphere = new Sphere(new Vector3(), 1);
      m.customDepthMaterial = depthMaterial(dk === 'wood' ? uW : uC, dk === 'cards', `tree-depth-${dk}`);
    }
    return { wood, cards, mat: wood.instanceMatrix, tree, dist: new Float32Array(cap) };
  };
  const imp = new InstancedMesh(new PlaneGeometry(1, 1), impMat, cap);
  const impTree = new InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(DynamicDrawUsage);
  imp.geometry.setAttribute('aTree', impTree);
  imp.instanceMatrix.setUsage(DynamicDrawUsage);
  imp.name = `${name}_impostor`;
  imp.count = 0; imp.visible = false; imp.castShadow = true; imp.receiveShadow = true;
  imp.customDepthMaterial = impDepthMaterial(uI);
  imp.boundingSphere = new Sphere(new Vector3(), 1);
  return { levels: [level(0), level(1)], imp, impTree, woodMat, cardMat, impMat, uW, uC, uI, loaded: false, tris: [0, 0], trees: new Int32Array(0) };
}

interface Manifest { [name: string]: { height: number; impostor: { grid: number; radius: number; center: [number, number, number] } } }

const BASE = '/models/trees/';
let ktx2: KTX2Loader | null = null;
function ktx2Loader() {
  if (ktx2) return ktx2;
  ktx2 = new KTX2Loader().setTranscoderPath('/basis/');
  // buildTrees() has no renderer; formats are a property of the GPU, so ask a throwaway context.
  const gl = document.createElement('canvas').getContext('webgl2');
  const ext = (n: string) => (gl ? gl.getExtension(n) : null);
  ktx2.detectSupport({ isWebGPURenderer: false, extensions: { has: (n: string) => !!ext(n), get: (n: string) => ext(n) } } as unknown as WebGLRenderer);
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return ktx2;
}

/** GLB node -> float geometry in tree space (undoes the meshopt quantization transform). */
function takeGeometry(o: Object3D): BufferGeometry {
  const mesh = o as Mesh;
  mesh.updateWorldMatrix(true, false);
  const src = mesh.geometry, pos = src.getAttribute('position');
  const f = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { f[i * 3] = pos.getX(i); f[i * 3 + 1] = pos.getY(i); f[i * 3 + 2] = pos.getZ(i); }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(f, 3).applyMatrix4(mesh.matrixWorld));
  g.setAttribute('normal', src.getAttribute('normal'));
  g.setAttribute('uv', src.getAttribute('uv'));
  g.setIndex(src.getIndex());
  return g;
}

async function loadModel(m: Model, name: string, meta: Manifest[string], mobile: boolean) {
  const sfx = mobile ? '_mobile' : '';
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2Loader());
  const [gltf, ia, inn] = await Promise.all([
    loader.loadAsync(`${BASE}${name}${sfx}.glb`),
    ktx2Loader().loadAsync(`${BASE}${name}_imp_albedo${sfx}.ktx2`),
    ktx2Loader().loadAsync(`${BASE}${name}_imp_normal${sfx}.ktx2`),
  ]);
  const find = (n: string) => gltf.scene.getObjectByName(n) as Mesh | undefined;
  let wm: MeshStandardMaterial | null = null, cm: MeshStandardMaterial | null = null;
  for (let l = 0; l < 2; l++) {
    const lv = m.levels[l]!;
    const w = find(`${name}_lod${l}_wood`), c = find(`${name}_lod${l}_cards`);
    if (!w || !c) throw new Error(`${name}: missing lod${l} nodes`);
    wm = w.material as MeshStandardMaterial; cm = c.material as MeshStandardMaterial;
    const gw = takeGeometry(w), gc = takeGeometry(c);
    gw.setAttribute('aTree', lv.tree); gc.setAttribute('aTree', lv.tree);
    lv.wood.geometry.dispose(); lv.cards.geometry.dispose();
    lv.wood.geometry = gw; lv.cards.geometry = gc;
  }
  const swap = (dst: MeshStandardMaterial, src: MeshStandardMaterial) => {
    dst.map = src.map; dst.normalMap = src.normalMap; dst.normalScale.copy(src.normalScale).multiplyScalar(dst === m.cardMat ? 0.6 : 1);
    for (const t of [dst.map, dst.normalMap]) if (t) t.anisotropy = 4;
  };
  swap(m.woodMat, wm!); swap(m.cardMat, cm!);
  m.uC['uTexSize']!.value = (cm!.map?.image as { width?: number } | undefined)?.width ?? 2048;
  ia.colorSpace = SRGBColorSpace;
  m.impMat.map = ia;
  m.uI['uImpAlbedo']!.value = ia;
  m.uI['uImpNormal']!.value = inn;
  m.uI['uTexSize']!.value = (ia.image as { width?: number }).width ?? 1024;
  m.uW['uHeight']!.value = meta.height;
  const cb = m.levels[1].cards.geometry; cb.computeBoundingBox();
  const bb = cb.boundingBox!, cc = bb.getCenter(new Vector3()), cs = bb.getSize(new Vector3());
  (m.uW['uCrown']!.value as Vector4).set(cc.x, cc.y, cc.z, Math.max(cs.x, cs.y, cs.z) * 0.5);
  m.uI['uImpLift']!.value = bb.min.y;
  (m.uI['uImpCenter']!.value as Vector3).fromArray(meta.impostor.center);
  m.uI['uImpRadius']!.value = meta.impostor.radius;
  m.uI['uImpGrid']!.value = meta.impostor.grid;
  const t = (g: BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;
  m.tris = [t(m.levels[0].wood.geometry) + t(m.levels[0].cards.geometry), t(m.levels[1].wood.geometry) + t(m.levels[1].cards.geometry)];
  m.loaded = true;
}

// ---------- the system ----------
export interface TreeLook { impostorShade: number; tint: Record<string, number[]> }
export function buildTrees(tier: keyof typeof TREE_TIERS) {
  const group = new Group();
  group.name = 'trees';
  group.add(buildings());
  const off = typeof location !== 'undefined' && new URLSearchParams(location.search).get('trees') === 'off';
  if (off) {
    return { group, update(_cam: Vector3, _force = false) { /* off */ }, lite(_on: boolean) { /* off */ }, setNear(_r: number) { /* off */ }, applyLook(_l: TreeLook) { /* off */ }, ready: Promise.resolve() };
  }

  const cap = TREE_TIERS[tier].count;
  const mobile = tier === 'low';
  const models = MODELS.map((m) => makeModel(m.name, cap));
  for (const m of models) group.add(m.levels[0].wood, m.levels[0].cards, m.levels[1].wood, m.levels[1].cards, m.imp);

  let near: number = TREE_TIERS[tier].near, mid = mobile ? 70 : 90;
  let lean = mobile;
  // Half-widths of the crossfade bands (m). Narrow: a tree that comes to rest inside
  // a band shows the dither pattern for as long as the camera holds still.
  const H0 = 1, H1 = 2;
  // Main-pass triangle budgets for LOD0 and LOD1: in a dense stand the LOD radii shrink
  // (nearest trees keep the detail) rather than the frame blowing through the scene budget.
  let B0 = mobile ? 32e3 : 80e3, B1 = mobile ? 30e3 : 90e3;
  const HB = 128, hist0 = new Float32Array(HB), hist1 = new Float32Array(HB);
  let nearE = near, midE = mid;
  // Per tree: instance matrix (16), crown centre in world space (3), aTree (4).
  let N = 0;
  let mats = new Float32Array(0), centres = new Float32Array(0), attrs = new Float32Array(0), treeDist = new Float32Array(0);

  // Shadows: instances are written near to far, so each CSM cascade draws only the
  // prefix that can reach it (its far split + 25 m of shadow length). Cascades are
  // told apart by their ortho width (they grow with distance).
  const FAR = mobile ? [12, 90] : [12, 50, 180]; // Atmosphere's CSM splits; keep in sync
  const casc: (Camera | null)[] = [null, null, null, null], cascW = new Float32Array(4);
  const reachOf = (sc: OrthographicCamera) => {
    let j = casc.indexOf(sc);
    if (j < 0) { j = casc.indexOf(null); if (j < 0) return 1e9; casc[j] = sc; }
    const w = sc.right - sc.left;
    cascW[j] = w;
    let rank = 0;
    for (let k = 0; k < 4; k++) if (casc[k] && k !== j && cascW[k]! < w) rank++;
    return rank < FAR.length ? FAR[rank]! + 25 : 1e9;
  };
  const cullShadow = (mesh: InstancedMesh, lv: Level) => {
    let saved = 0;
    mesh.onBeforeShadow = (_r, _o, _c, sc) => {
      saved = mesh.count;
      const reach = reachOf(sc as OrthographicCamera);
      let n = 0;
      while (n < saved && lv.dist[n]! < reach) n++;
      mesh.count = n;
    };
    mesh.onAfterShadow = () => { mesh.count = saved; };
  };
  for (const m of models) for (const lv of m.levels) { cullShadow(lv.wood, lv); cullShadow(lv.cards, lv); }
  for (const m of models) m.levels[1].wood.castShadow = false; // 2k-tri trunks at 40-90 m: shadows too thin to matter
  const last = new Vector3(1e9, 0, 0), p3 = new Vector3();
  let dirty = true;

  const place = (avail: number[]) => {
    const placed = layout(cap, avail);
    N = placed.length;
    mats = new Float32Array(N * 16); centres = new Float32Array(N * 3); attrs = new Float32Array(N * 4);
    const M = new Matrix4(), q = new Quaternion(), up = new Vector3(0, 1, 0), p = new Vector3(), s = new Vector3();
    placed.forEach((t, i) => {
      M.compose(p.set(t.x, t.y, t.z), q.setFromAxisAngle(up, t.yaw), s.setScalar(t.scale)).toArray(mats, i * 16);
      centres[i * 3] = t.x; centres[i * 3 + 1] = t.y + heightOf[t.model]! * t.scale * (0.5 + t.sink * 0.5); centres[i * 3 + 2] = t.z;
      attrs[i * 4] = 1; attrs[i * 4 + 1] = t.hue; attrs[i * 4 + 2] = (t.x * 0.37 + t.z * 0.61) % 6.2832; attrs[i * 4 + 3] = t.val;
    });
    treeDist = new Float32Array(N);
    models.forEach((m, mi) => { m.trees = Int32Array.from(placed.flatMap((t, i) => (t.model === mi ? [i] : []))); });
    dirty = true;
  };

  const writeInst = (dstM: Float32Array, dstA: Float32Array, slot: number, i: number, fade: number, dist?: Float32Array) => {
    const a = slot * 16, b = i * 16;
    if (dist) dist[slot] = treeDist[i]!;
    for (let k = 0; k < 16; k++) dstM[a + k] = mats[b + k]!;
    dstA[slot * 4] = fade; dstA[slot * 4 + 1] = attrs[i * 4 + 1]!; dstA[slot * 4 + 2] = attrs[i * 4 + 2]!; dstA[slot * 4 + 3] = attrs[i * 4 + 3]!;
  };
  const bmin = [new Vector3(), new Vector3(), new Vector3()], bmax = [new Vector3(), new Vector3(), new Vector3()];
  const finish = (a: InstancedMesh, b: InstancedMesh | null, matAttr: InstancedBufferAttribute, treeAttr: InstancedBufferAttribute, n: number, k: number) => {
    for (let j = 0; j < 2; j++) {
      const mesh = j === 0 ? a : b;
      if (!mesh) continue;
      mesh.count = n; mesh.visible = n > 0;
      if (n) { mesh.boundingSphere!.center.addVectors(bmin[k]!, bmax[k]!).multiplyScalar(0.5); mesh.boundingSphere!.radius = bmin[k]!.distanceTo(bmax[k]!) * 0.5 + 24; }
    }
    if (!n) return;
    matAttr.clearUpdateRanges(); matAttr.addUpdateRange(0, n * 16); matAttr.needsUpdate = true;
    treeAttr.clearUpdateRanges(); treeAttr.addUpdateRange(0, n * 4); treeAttr.needsUpdate = true;
  };

  const update = (cam: Vector3, force = false) => {
    if (!N) return;
    if (!force && !dirty && cam.distanceToSquared(last) < 0.25) return;
    last.copy(cam); dirty = false;
    for (let i = 0; i < N; i++) treeDist[i] = Math.hypot(centres[i * 3]! - cam.x, centres[i * 3 + 1]! - cam.y, centres[i * 3 + 2]! - cam.z);
    hist0.fill(0); hist1.fill(0);
    for (let mi = 0; mi < models.length; mi++) {
      const m = models[mi]!;
      if (!m.loaded) continue;
      for (let ti = 0; ti < m.trees.length; ti++) {
        const b = Math.floor(treeDist[m.trees[ti]!]!);
        if (b < HB) { hist0[b] = hist0[b]! + m.tris[0]; hist1[b] = hist1[b]! + m.tris[1]; }
      }
    }
    nearE = near; midE = mid;
    let acc = 0;
    for (let b = 0; b < near + H0; b++) { acc += hist0[b]!; if (acc > B0) { nearE = Math.max(b - H0, 10); break; } }
    acc = 0;
    for (let b = Math.floor(nearE - H0); b < mid + H1 && b < HB; b++) { acc += hist1[b]!; if (acc > B1) { midE = Math.max(b - H1, nearE + H0 + H1 + 2); break; } }
    for (let mi = 0; mi < models.length; mi++) {
      const m = models[mi]!, L0 = m.levels[0], L1 = m.levels[1];
      if (!m.loaded || !m.trees.length) {
        L0.wood.visible = L0.cards.visible = L1.wood.visible = L1.cards.visible = m.imp.visible = false;
        continue;
      }
      const m0 = L0.mat.array as Float32Array, a0 = L0.tree.array as Float32Array;
      const m1 = L1.mat.array as Float32Array, a1 = L1.tree.array as Float32Array;
      const m2 = m.imp.instanceMatrix.array as Float32Array, a2 = m.impTree.array as Float32Array;
      let n0 = 0, n1 = 0, n2 = 0;
      const T = m.trees;
      for (let a = 1; a < T.length; a++) { // insertion sort by distance: near-sorted from the last frame
        const v = T[a]!, dv = treeDist[v]!;
        let b = a - 1;
        while (b >= 0 && treeDist[T[b]!]! > dv) { T[b + 1] = T[b]!; b--; }
        T[b + 1] = v;
      }
      for (let k = 0; k < 3; k++) { bmin[k]!.setScalar(1e9); bmax[k]!.setScalar(-1e9); }
      for (let ti = 0; ti < m.trees.length; ti++) {
        const i = m.trees[ti]!;
        p3.set(centres[i * 3]!, centres[i * 3 + 1]!, centres[i * 3 + 2]!);
        const d = treeDist[i]!;
        const t0 = Math.min(1, Math.max(0, (d - (nearE - H0)) / (2 * H0)));
        const t1 = Math.min(1, Math.max(0, (d - (midE - H1)) / (2 * H1)));
        if (t0 < 1) { writeInst(m0, a0, n0++, i, 1 - t0, L0.dist); bmin[0]!.min(p3); bmax[0]!.max(p3); }
        if (t0 > 0 && t1 < 1) { writeInst(m1, a1, n1++, i, t0 < 1 ? -t0 : 1 - t1, L1.dist); bmin[1]!.min(p3); bmax[1]!.max(p3); }
        if (t1 > 0) { writeInst(m2, a2, n2++, i, -t1); bmin[2]!.min(p3); bmax[2]!.max(p3); }
      }
      finish(L0.wood, L0.cards, L0.mat, L0.tree, n0, 0);
      finish(L1.wood, L1.cards, L1.mat, L1.tree, n1, 1);
      finish(m.imp, null, m.imp.instanceMatrix, m.impTree, n2, 2);
      L1.cards.castShadow = !lean;
    }
  };

  const ready = (async () => {
    const man = (await (await fetch(`${BASE}trees.json`)).json()) as Manifest;
    const avail = MODELS.map((m, i) => (man[m.name] ? i : -1)).filter((i) => i >= 0);
    for (const i of avail) heightOf[i] = man[MODELS[i]!.name]!.height;
    place(avail);
    await Promise.all(avail.map((i) => loadModel(models[i]!, MODELS[i]!.name, man[MODELS[i]!.name]!, mobile).catch((e: unknown) => {
      console.warn(`trees: ${MODELS[i]!.name} failed to load`, e);
    })));
    dirty = true;
    if (last.x < 1e8) update(last, true);
  })();

  // Dev hook (window.game.trees.group.userData.treeDebug): LOD radii, budgets, counts.
  group.userData['treeDebug'] = {
    set(o: { near?: number; mid?: number; b0?: number; b1?: number; shade?: number }) {
      if (o.near !== undefined) near = o.near;
      if (o.mid !== undefined) mid = o.mid;
      if (o.b0 !== undefined) B0 = o.b0;
      if (o.b1 !== undefined) B1 = o.b1;
      if (o.shade !== undefined) for (const m of models) m.uI['uImpShade']!.value = o.shade;
      dirty = true;
    },
    state: () => ({ near, mid, nearE, midE, trees: N, lod: models.map((m) => [m.levels[0].wood.count, m.levels[1].wood.count, m.imp.count]) }),
  };

  return {
    group, update, ready,
    /** Low tier: LOD1 stops casting, impostors from 70 m. */
    lite(on: boolean) { lean = on; mid = on ? 70 : 90; dirty = true; },
    /** LOD0 radius (m). */
    setNear(r: number) { near = Math.min(r, mid - H1 - H0 - 1); dirty = true; },
    /** look.json: per-species foliage tint and impostor shade. */
    applyLook(l: TreeLook) {
      models.forEach((m, i) => {
        const t = l.tint[MODELS[i]!.name] ?? [1, 1, 1];
        (m.uW['uTint']!.value as Vector3).set(t[0] ?? 1, t[1] ?? 1, t[2] ?? 1);
        m.uI['uImpShade']!.value = l.impostorShade;
      });
    },
  };
}

/**
 * Every building the scan finds inside the modelled square (the clubhouse
 * beside the tee, the house behind the green, the houses along the road):
 * simple massing from the lidar footprint and roof heights. A rectangular
 * footprint gets walls to the eave, a gable roof along its long side and a
 * chimney; an irregular one (the clubhouse) is a set of blocks, each with its
 * own measured height, pitched where the roof rises more than a storey's
 * fraction above the eave. Merged into three meshes.
 */
function buildings() {
  const g = new Group();
  const walls: BufferGeometry[] = [], roofs: BufferGeometry[] = [], brick: BufferGeometry[] = [];
  /** Gable prism: ridge along local x, length L, span W, rise r, base at y = 0, with eaves overhang. */
  const gable = (L: number, W: number, r: number) => {
    const o = 0.4, sh = new Shape();
    sh.moveTo(-W / 2 - o, -0.15); sh.lineTo(W / 2 + o, -0.15); sh.lineTo(0, r); sh.closePath();
    return new ExtrudeGeometry(sh, { depth: L + 2 * o, bevelEnabled: false }).translate(0, 0, -L / 2 - o).rotateY(Math.PI / 2);
  };
  /** One block: walls to `eave`, then a gable up to `top` if it rises enough, else flat at `top`. */
  const block = (M: Matrix4, cx: number, cz: number, w: number, d: number, eave: number, top: number, chimney: boolean) => {
    const L = Math.max(w, d), S = Math.min(w, d);
    const R = new Matrix4().makeRotationY(w >= d ? 0 : Math.PI / 2).setPosition(cx, 0, cz).premultiply(M);
    const pitched = top - eave > 1.2;
    const wh = pitched ? eave : top;
    walls.push(new BoxGeometry(L, wh + 0.6, S).translate(0, (wh + 0.6) / 2 - 0.6, 0).applyMatrix4(R));
    if (pitched) {
      const rise = Math.min(top - eave, S * 0.6);
      roofs.push(gable(L, S, rise).translate(0, wh, 0).applyMatrix4(R));
      if (chimney) brick.push(new BoxGeometry(0.7, rise + 1.3, 0.9).translate(L * 0.32, wh + (rise + 1.3) / 2, S * 0.18).applyMatrix4(R));
    } else {
      roofs.push(new BoxGeometry(L + 0.2, 0.25, S + 0.2).translate(0, wh + 0.1, 0).applyMatrix4(R));
    }
  };
  for (const b of course.buildings) {
    const y = Math.min(b.ground, heightAt(b.x, b.z));
    const M = new Matrix4().makeRotationY(-b.rot).setPosition(b.x, y, b.z);
    const eave = Math.max(2.6, b.eave);
    if (!b.blocks) { block(M, 0, 0, b.w, b.d, eave, b.ridge, true); continue; }
    // Blocks are in world (x, z) at the building's rotation.
    let big = 0;
    b.blocks.forEach((k, i) => { if (k[2] * k[3] > b.blocks![big]![2] * b.blocks![big]![3]) big = i; });
    b.blocks.forEach(([x, z, w, d, h], i) => {
      const R = new Matrix4().makeRotationY(-b.rot).setPosition(x, y, z);
      block(R, 0, 0, w, d, Math.min(eave, h), h, b.area < 400 && i === big);
    });
  }
  if (!walls.length) return g;
  const mats = [
    new MeshStandardMaterial({ color: '#aaa496', roughness: 0.9 }), // painted siding, weathered grey-tan (an off-white box glared)
    new MeshStandardMaterial({ color: '#4a4d50', roughness: 0.75 }), // asphalt shingle
    new MeshStandardMaterial({ color: '#7a5646', roughness: 0.9 }), // brick
  ];
  ([walls, roofs, brick] as const).forEach((list, i) => {
    if (!list.length) return;
    const m = new Mesh(mergeGeometries(list.map((q) => (q.index ? q.toNonIndexed() : q))), mats[i]);
    m.castShadow = m.receiveShadow = true;
    m.name = 'buildings';
    g.add(m);
  });
  return g;
}
