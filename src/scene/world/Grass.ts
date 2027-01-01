/**
 * GPU-instanced grass blades in camera-centred wrapping tiles. Each blade has
 * a fixed world position (its tile offset wraps around the camera), so blades
 * never swim as the camera moves. Two LODs: a dense near tile of 3-triangle
 * blades and a sparse far tile of single-triangle tufts in the rough, joined
 * by a per-blade dithered crossfade. Heights come from the surface: tee
 * 9-11 mm, fairway 10-14 mm, first cut 28-36 mm, rough 60-80 mm; the green is
 * shader-only. Blade colour is the ground's own photo texture sampled at the
 * blade's root (turfSample, same weights, retint and macro variation as the
 * terrain), so blades and ground are one colour field and the blade field's
 * edge (height fades to zero) cannot be seen. Normals stay close to up so a
 * blade is lit like the ground under it; root darkening is slight.
 */
import {
  BufferAttribute, DoubleSide, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Mesh, MeshStandardMaterial,
  OrthographicCamera, PlaneGeometry, RawShaderMaterial, Scene, Vector3, Vector4, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import { airPatch } from './Atmosphere';
import { HEIGHT_GLSL, type HeightField } from './Terrain';
import { canopyUniforms, turfGLSL, turfTexGLSL } from './TurfShader';
import { turfUniforms } from './turf/textures';
import { WIND_GLSL } from './Wind';
import { rng } from './noise';

export interface GrassLod { count: number; tile: number; r0: number; r1: number }
export const GRASS_TIERS = {
  // Near blades to ~7 m (rough reads as 60-80 mm grass at the feet), far tufts to 30 m.
  high: { near: { count: 110000, tile: 12, r0: 4.3, r1: 5.9 }, far: { count: 80000, tile: 56, r0: 4.6, r1: 28 } },
  medium: { near: { count: 100000, tile: 12, r0: 4.2, r1: 5.8 }, far: { count: 60000, tile: 50, r0: 4.5, r1: 24 } },
  low: { near: { count: 12000, tile: 5.5, r0: 2.0, r1: 3.0 }, far: { count: 6000, tile: 30, r0: 2.2, r1: 11 } },
} as const;

function bladeGeo(far: boolean, max: number, seed: number) {
  const g = new InstancedBufferGeometry();
  // x: -0.5..0.5 across the blade, y: 0..1 up it.
  const v = far ? [-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0] : [-0.5, 0, 0, 0.5, 0, 0, -0.32, 0.55, 0, 0.32, 0.55, 0, 0, 1, 0];
  g.setAttribute('position', new BufferAttribute(new Float32Array(v), 3));
  g.setIndex(far ? [0, 1, 2] : [0, 1, 2, 1, 3, 2, 2, 3, 4]);
  const r = rng(seed);
  const off = new Float32Array(max * 4);
  for (let i = 0; i < max; i++) { off[i * 4] = r(); off[i * 4 + 1] = r(); off[i * 4 + 2] = r(); off[i * 4 + 3] = r(); }
  g.setAttribute('aOff', new InstancedBufferAttribute(off, 4));
  g.instanceCount = max;
  return g;
}

/**
 * Bake turf() once into three textures over the terrain (0.4 m texels), so a
 * blade reads its surface with three lookups instead of re-running the layout
 * maths per vertex. t0, t1 = photo-layer weights (wA, wB); t2 = bladeH / 0.1, stripe, lean angle, mown.
 */
function bakeTurf(renderer: WebGLRenderer, field: HeightField) {
  const N = 1024, size = field.step * (field.n - 1);
  const rt = new WebGLRenderTarget(N, N, { count: 3, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false });
  const mat = new RawShaderMaterial({
    glslVersion: GLSL3,
    uniforms: { uO: { value: new Vector4(field.origin[0], field.origin[1], size, 0) }, uTime: { value: 0 }, ...canopyUniforms() },
    vertexShader: 'in vec3 position; in vec2 uv; out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `precision highp float;
      in vec2 vUv;
      uniform vec4 uO;
      layout(location = 0) out vec4 o0;
      layout(location = 1) out vec4 o1;
      layout(location = 2) out vec4 o2;
      ${WIND_GLSL}
      ${turfGLSL()}
      void main() {
        vec2 xz = uO.xy + vUv * uO.z;
        Turf tf = turf(vec3(xz.x, 0.0, xz.y));
        o0 = tf.wA; o1 = tf.wB;
        float ang = atan(tf.lean.y, tf.lean.x) / 6.2831853 + 0.5;
        o2 = vec4(clamp(tf.bladeH / 0.1, 0.0, 1.0), tf.stripe * 0.5 + 0.5, ang, tf.mown);
      }`,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const scene = new Scene();
  scene.add(quad);
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.render(scene, new OrthographicCamera());
  renderer.setRenderTarget(prev);
  quad.geometry.dispose(); mat.dispose();
  return { t0: rt.textures[0]!, t1: rt.textures[1]!, t2: rt.textures[2]!, origin: new Vector3(field.origin[0], field.origin[1], size) };
}

export function buildGrass(field: HeightField, tier: keyof typeof GRASS_TIERS, renderer: WebGLRenderer) {
  const bake = bakeTurf(renderer, field);
  const uTurf0 = { value: bake.t0 }, uTurf1 = { value: bake.t1 }, uTurf2 = { value: bake.t2 }, uTurfO = { value: bake.origin };
  const uHeight = { value: field.tex };
  const uHeightInfo = { value: new Vector3(field.origin[0], field.origin[1], field.step) };
  const uPixel = { value: 0.001 };
  const uGrassH = { value: 1 };
  const make = (far: boolean, lod: GrassLod, maxCount: number, seed: number) => {
    const uTile = { value: lod.tile }, uR0 = { value: lod.r0 }, uR1 = { value: lod.r1 };
    const mat = new MeshStandardMaterial({ roughness: 0.75, side: DoubleSide });
    mat.defines = far ? { GRASS_FAR: '' } : {};
    airPatch(mat, far ? 'grass-far' : 'grass-near', (s) => {
      Object.assign(s.uniforms, turfUniforms, { uGrassH, uHeight, uHeightInfo, uTile, uR0, uR1, uPixel, uTurf0, uTurf1, uTurf2, uTurfO });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 aOff;
          uniform float uTile, uR0, uR1, uPixel, uGrassH;
          varying vec3 vGrassCol, vGrassN;
          varying float vGrassY;
          ${WIND_GLSL}
          ${HEIGHT_GLSL}
          ${turfTexGLSL()}
          uniform sampler2D uTurf0, uTurf1, uTurf2;
          uniform vec3 uTurfO;
          struct GT { vec4 wA; vec4 wB; float bladeH; float stripe; vec2 lean; float mown; float forest; };
          GT turfAt(vec2 xz) {
            vec2 suv = (xz - uTurfO.xy) / uTurfO.z;
            vec4 c = textureLod(uTurf2, suv, 0.0);
            GT t;
            t.wA = textureLod(uTurf0, suv, 0.0); t.wB = textureLod(uTurf1, suv, 0.0);
            t.bladeH = c.r * 0.1;
            t.stripe = c.g * 2.0 - 1.0;
            float ang = (c.b - 0.5) * 6.2831853;
            t.lean = vec2(cos(ang), sin(ang)); t.mown = c.a; t.forest = t.wB.z;
            return t;
          }`)
        .replace('#include <beginnormal_vertex>', `
          vec2 cam = cameraPosition.xz;
          vec2 root = cam + mod(aOff.xy * uTile - cam, uTile) - 0.5 * uTile;
          float gy = groundAt(root);
          GT tf = turfAt(root);
          float dist = distance(cameraPosition, vec3(root.x, gy, root.y));
          // Dithered LOD crossfade: each blade has its own threshold.
          float fade = smoothstep(uR0, uR1, dist);
          #ifdef GRASS_FAR
            float vis = step(aOff.w, fade) * step(0.05, tf.bladeH) * (1.0 - smoothstep(uR1 * 0.45, uR1, dist));
          #else
            float vis = step(fade, aOff.w);
          #endif
          vis *= 1.0 - step(0.5, tf.forest) * step(0.25, aOff.z);
          float h = tf.bladeH * uGrassH * mix(0.86, 1.14, aOff.z);
          h *= vis; // bladeH itself ramps smoothly to 0 across every surface edge
          float w = mix(0.0028, 0.0055, clamp(h / 0.09, 0.0, 1.0));
          w = max(w, dist * uPixel * 1.1);
          #ifdef GRASS_FAR
            w = max(w * 5.0, dist * uPixel * 2.2);
          #endif
          w *= step(0.0005, h);
          float yaw = aOff.z * 37.7 + aOff.w * 11.0;
          vec3 side = vec3(cos(yaw), 0.0, sin(yaw));
          // Lean: mow direction (stripes), then the gust from the left, then a 3 Hz flutter.
          float y = position.y;
          float gu = gustAt(root);
          vec2 lean = tf.lean * tf.stripe * tf.mown * 0.35;
          lean += vec2(1.0, 0.15) * (0.12 + 0.75 * gu) * (0.5 + 0.5 * clamp(h / 0.08, 0.0, 1.0));
          lean += vec2(sin(uTime * 18.85 + aOff.z * 40.0), cos(uTime * 15.7 + aOff.w * 30.0)) * 0.05 * (0.3 + gu);
          vec3 gPos = vec3(root.x, gy - 0.004, root.y) + side * position.x * w * (1.0 - 0.9 * y);
          gPos.xz += lean * h * y * y;
          gPos.y += h * y * (1.0 - 0.35 * dot(lean, lean));
          vec3 faceN = normalize(cross(side, vec3(lean.x, 1.0, lean.y)));
          // Close to up, so a blade takes the same light as the ground beneath it.
          vec3 objectNormal = normalize(mix(vec3(0.0, 1.0, 0.0), faceN, 0.15));
          // Per-blade colour: the ground photo at the root (same layers, gain and macro as the
          // terrain), read at about the blade's own footprint, then a little hash variation.
          // A blade stands for the few cm of turf around its root: reading a single texel of a leafy
          // photo gives salt-and-pepper (near-black leaf shadows on some blades), so the footprint is
          // a few cm near and ~8 cm for the far tufts, which each stand for a clump.
          #ifdef GRASS_FAR
            float fp = max(0.08, dist * uPixel * 3.0);
          #else
            float fp = max(0.02, dist * uPixel * 2.0);
          #endif
          vec3 col; vec2 nDummy; vec3 oDummy;
          turfSample(root, tf.wA, tf.wB, vec2(fp, 0.0), vec2(0.0, fp), false, col, nDummy, oDummy);
          col *= turfMacro(root, tf.mown);
          col *= 0.94 + 0.12 * aOff.w;
          col *= mix(vec3(1.02, 0.99, 0.96), vec3(0.98, 1.01, 1.02), aOff.z);
          vec2 vh = normalize(cameraPosition.xz - root + 1e-4);
          col *= 1.0 + 0.08 * tf.stripe * dot(vh, tf.lean);
          col *= 1.0 + mix(0.12, 0.05, tf.mown) * gu;
          // Subtle root darkening (the ground photo already holds the canopy's shadowing).
          #ifdef GRASS_FAR
            // The terrain under a far tuft gets its photo's normal-map sheen and the blades
            // don't, so at equal albedo the tufts read as a row of dark specks: lift them.
            col *= mix(1.08, 1.3, y);
          #else
            col *= mix(0.84, 1.06, pow(y, 0.7));
          #endif
          col = mix(col, col * vec3(1.1, 1.06, 0.86), smoothstep(0.7, 1.0, y) * step(0.05, tf.bladeH) * 0.4);
          vGrassCol = col;
          vGrassN = objectNormal;
          vGrassY = y;`)
        .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGrassCol, vGrassN;\nvarying float vGrassY;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vGrassCol;')
        // The blade's lighting normal is its own world-space ~up normal on both faces. Relying on
        // vNormal (with DoubleSide's back-face flip) left about half the far tufts lit from below:
        // the old rough's row of black spikes.
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize((viewMatrix * vec4(vGrassN, 0.0)).xyz);')
        .replace('#include <aomap_fragment>', 'reflectedLight.indirectSpecular *= 0.4; reflectedLight.directSpecular *= 0.6;\n#include <aomap_fragment>')
        .replace('#include <opaque_fragment>', `{
            // Foliage-style transmission: pow(saturate(dot(V, -(L + N*0.35))), 4) * thickness * sun.
            vec3 Vv = normalize(vViewPosition);
            float tr = pow(clamp(dot(Vv, -(directLight.direction + normal * 0.35)), 0.0, 1.0), 4.0);
            outgoingLight += vGrassCol * directLight.color * tr * 0.5 * vGrassY;
          }
          #include <opaque_fragment>`);
    });
    const geo = bladeGeo(far, maxCount, seed);
    geo.instanceCount = lod.count;
    const mesh = new Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.name = far ? 'grass-far' : 'grass-near';
    return { mesh, uTile, uR0, uR1, geo };
  };
  let tierNow = tier, density = 1;
  const t = GRASS_TIERS[tier];
  const near = make(false, t.near, GRASS_TIERS.high.near.count, 5);
  const far = make(true, t.far, GRASS_TIERS.high.far.count, 9);
  far.mesh.visible = t.far.count > 0;

  return {
    meshes: [near.mesh, far.mesh],
    /** Screen-space pixel size per metre of distance, so blades never go sub-pixel. */
    setView(fovDeg: number, heightPx: number) { uPixel.value = (2 * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(heightPx, 1); },
    setTier(k: keyof typeof GRASS_TIERS) {
      tierNow = k;
      const g = GRASS_TIERS[k];
      for (const [o, l, max] of [[near, g.near, GRASS_TIERS.high.near.count], [far, g.far, GRASS_TIERS.high.far.count]] as const) {
        o.geo.instanceCount = Math.min(max, Math.round(l.count * density)); o.uTile.value = l.tile; o.uR0.value = l.r0; o.uR1.value = l.r1;
      }
      far.mesh.visible = g.far.count > 0;
    },
    /** look.json: blade height scale and density (fraction of the tier's count, capped at high). */
    applyLook(l: { height: number; density: number }) {
      uGrassH.value = l.height;
      density = l.density;
      this.setTier(tierNow);
    },
  };
}
