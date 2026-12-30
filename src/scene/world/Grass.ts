/**
 * GPU-instanced grass blades in camera-centred wrapping tiles. Each blade has
 * a fixed world position (its tile offset wraps around the camera), so blades
 * never swim as the camera moves. Two LODs: a dense near tile of 3-triangle
 * blades and a sparse far tile of single-triangle tufts in the rough, joined
 * by a per-blade dithered crossfade. Heights come from the surface: tee
 * 10 mm, fairway 12 mm, first cut 32 mm, rough 65-90 mm; the green is
 * shader-only. Blades lean with the mow pattern, bend in the shared gust
 * field and glow when back-lit by the low sun.
 */
import {
  BufferAttribute, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshStandardMaterial, Vector3,
} from 'three';
import { airPatch } from './Atmosphere';
import { HEIGHT_GLSL, type HeightField } from './Terrain';
import { turfGLSL } from './TurfShader';
import { WIND_GLSL } from './Wind';
import { rng } from './noise';

export interface GrassLod { count: number; tile: number; r0: number; r1: number }
export const GRASS_TIERS = {
  high: { near: { count: 72000, tile: 10, r0: 3.2, r1: 4.9 }, far: { count: 36000, tile: 46, r0: 3.5, r1: 22 } },
  medium: { near: { count: 52000, tile: 9, r0: 2.8, r1: 4.4 }, far: { count: 20000, tile: 40, r0: 2.8, r1: 18 } },
  low: { near: { count: 18000, tile: 6.5, r0: 2.0, r1: 3.2 }, far: { count: 0, tile: 30, r0: 2.0, r1: 12 } },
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

export function buildGrass(field: HeightField, tier: keyof typeof GRASS_TIERS) {
  const uHeight = { value: field.tex };
  const uHeightInfo = { value: new Vector3(field.origin[0], field.origin[1], field.step) };
  const uPixel = { value: 0.001 };
  const make = (far: boolean, lod: GrassLod, maxCount: number, seed: number) => {
    const uTile = { value: lod.tile }, uR0 = { value: lod.r0 }, uR1 = { value: lod.r1 };
    const mat = new MeshStandardMaterial({ roughness: 0.75, side: DoubleSide });
    mat.defines = far ? { GRASS_FAR: '' } : {};
    airPatch(mat, far ? 'grass-far' : 'grass-near', (s) => {
      Object.assign(s.uniforms, { uHeight, uHeightInfo, uTile, uR0, uR1, uPixel });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 aOff;
          uniform float uTile, uR0, uR1, uPixel;
          varying vec3 vGrassCol;
          varying float vGrassY;
          ${WIND_GLSL}
          ${HEIGHT_GLSL}
          ${turfGLSL()}`)
        .replace('#include <beginnormal_vertex>', `
          vec2 cam = cameraPosition.xz;
          vec2 root = cam + mod(aOff.xy * uTile - cam, uTile) - 0.5 * uTile;
          float gy = groundAt(root);
          Turf tf = turf(vec3(root.x, gy, root.y));
          float dist = distance(cameraPosition, vec3(root.x, gy, root.y));
          // Dithered LOD crossfade: each blade has its own threshold.
          float fade = smoothstep(uR0, uR1, dist);
          #ifdef GRASS_FAR
            float vis = step(aOff.w, fade) * step(0.05, tf.bladeH) * (1.0 - smoothstep(uR1 * 0.75, uR1, dist));
          #else
            float vis = step(fade, aOff.w);
          #endif
          vis *= 1.0 - step(0.5, tf.forest) * step(0.25, aOff.z);
          float h = tf.bladeH * mix(0.75, 1.25, aOff.z) * (tf.bladeH > 0.06 ? mix(0.85, 1.17, aOff.w) : 1.0);
          #ifdef GRASS_FAR
            h *= 1.6;
          #endif
          h *= vis;
          float w = mix(0.0028, 0.0055, clamp(h / 0.09, 0.0, 1.0));
          w = max(w, dist * uPixel * 1.1);
          #ifdef GRASS_FAR
            w = max(w * 5.0, dist * uPixel * 2.5);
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
          vec3 objectNormal = normalize(mix(vec3(0.0, 1.0, 0.0), faceN, 0.3));
          // Per-blade colour: surface albedo, hash variation, root darkening, drier tips in the rough.
          vec3 col = tf.albedo * (0.82 + 0.36 * aOff.w);
          col *= mix(vec3(1.04, 0.98, 0.9), vec3(0.94, 1.02, 1.04), aOff.z);
          vec2 vh = normalize(cameraPosition.xz - root + 1e-4);
          col *= 1.0 + 0.06 * tf.stripe * dot(vh, tf.lean);
          col *= mix(0.38, 1.0, pow(y, 0.7));
          col = mix(col, col * vec3(1.25, 1.15, 0.7), smoothstep(0.7, 1.0, y) * step(0.05, tf.bladeH) * 0.6);
          vGrassCol = col;
          vGrassY = y;`)
        .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGrassCol;\nvarying float vGrassY;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vGrassCol;')
        .replace('#include <opaque_fragment>', `{
            // Foliage-style transmission: pow(saturate(dot(V, -(L + N*0.35))), 4) * thickness * sun.
            vec3 Vv = normalize(vViewPosition);
            float tr = pow(clamp(dot(Vv, -(directLight.direction + normal * 0.35)), 0.0, 1.0), 4.0);
            outgoingLight += vGrassCol * directLight.color * tr * 0.9 * vGrassY;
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
  const t = GRASS_TIERS[tier];
  const near = make(false, t.near, GRASS_TIERS.high.near.count, 5);
  const far = make(true, t.far, GRASS_TIERS.high.far.count, 9);
  far.mesh.visible = t.far.count > 0;

  return {
    meshes: [near.mesh, far.mesh],
    /** Screen-space pixel size per metre of distance, so blades never go sub-pixel. */
    setView(fovDeg: number, heightPx: number) { uPixel.value = (2 * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(heightPx, 1); },
    setTier(k: keyof typeof GRASS_TIERS) {
      const g = GRASS_TIERS[k];
      for (const [o, l] of [[near, g.near], [far, g.far]] as const) {
        o.geo.instanceCount = l.count; o.uTile.value = l.tile; o.uR0.value = l.r0; o.uR1.value = l.r1;
      }
      far.mesh.visible = g.far.count > 0;
    },
  };
}
