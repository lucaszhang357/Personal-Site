/**
 * Sky, sun and air, driven by where the ball is on the hole.
 *
 * The look runs through the brief's light table: silver, almost monochrome
 * fog at the tee to full warm colour by the green. The sun stays low,
 * downrange and right (contre-jour). Sky is Preetham (three's Sky), re-baked
 * through PMREM into scene.environment whenever the sun moves more than 1°.
 *
 * Fog is exponential height fog patched into every lit material through
 * onBeforeCompile (no THREE.Fog / FogExp2 object exists):
 *   fogAmount = 1 - exp(-density * dist * (1 - exp(-k*rayY)) / (k*rayY)),  k = 0.12
 * with Henyey-Greenstein (g = 0.76) inscatter from the ambient colour toward
 * the sun colour, so the air glows around the sun. The sky dome gets the same
 * integral along its view ray, so the horizon melts into the fog.
 */
import {
  Color, DirectionalLight, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry,
  MathUtils, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, PMREMGenerator, Scene, ShaderMaterial,
  SphereGeometry, Vector3, WebGLRenderer, type Material, type Texture, type WebGLRenderTarget,
} from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { YD } from '../../data/hole';
import { heightAt } from './Terrain';
import { rng } from './noise';
import { WIND_GLSL, windUniforms } from './Wind';

/** One row of the light table. Azimuth is degrees right of the line of play (-Z). */
export interface Look {
  elevation: number; azimuth: number; kelvin: number;
  fog: number; saturation: number;
  /** Fog ambient colour, linear. */
  ambient: [number, number, number];
  exposure: number; dew: number; mist: number; turbidity: number; clouds: number;
}
export type LookKey = 'tee' | 'bag' | 'strike' | 'fairway' | 'green';
export const LOOKS: Record<LookKey, Look> = {
  tee: { elevation: 5, azimuth: 28, kelvin: 3400, fog: 0.018, saturation: 0.10, ambient: [0.50, 0.53, 0.56], exposure: 1.05, dew: 1, mist: 1, turbidity: 9, clouds: 0.3 },
  bag: { elevation: 7, azimuth: 30, kelvin: 3600, fog: 0.014, saturation: 0.25, ambient: [0.52, 0.54, 0.56], exposure: 1.04, dew: 0.9, mist: 0.85, turbidity: 8, clouds: 0.3 },
  strike: { elevation: 9, azimuth: 32, kelvin: 3900, fog: 0.010, saturation: 0.40, ambient: [0.55, 0.56, 0.56], exposure: 1.02, dew: 0.75, mist: 0.65, turbidity: 7, clouds: 0.32 },
  fairway: { elevation: 16, azimuth: 40, kelvin: 4600, fog: 0.006, saturation: 0.70, ambient: [0.60, 0.60, 0.58], exposure: 0.98, dew: 0, mist: 0.25, turbidity: 5, clouds: 0.36 },
  green: { elevation: 24, azimuth: 55, kelvin: 5200, fog: 0.003, saturation: 0.92, ambient: [0.62, 0.64, 0.66], exposure: 0.94, dew: 0, mist: 0.1, turbidity: 3.5, clouds: 0.4 },
};
const KEYS = Object.keys(LOOKS.tee) as (keyof Look)[];

export function lerpLook(out: Look, a: Look, b: Look, t: number) {
  for (const k of KEYS) {
    const va = a[k], vb = b[k];
    if (Array.isArray(va)) {
      const o = out[k] as [number, number, number], vbb = vb as [number, number, number];
      for (let i = 0; i < 3; i++) o[i] = va[i]! + (vbb[i]! - va[i]!) * t;
    } else (out as unknown as Record<string, number>)[k] = (va as number) + ((vb as number) - (va as number)) * t;
  }
  return out;
}
export const cloneLook = (l: Look): Look => ({ ...l, ambient: [...l.ambient] });

export function kelvinToColor(k: number, out = new Color()) {
  // Tanner Helland approximation, returned in linear sRGB.
  const t = k / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = (v: number) => MathUtils.clamp(v, 0, 255) / 255;
  return out.setRGB(c(r), c(g), c(b), 'srgb');
}

export function sunDirection(el: number, az: number, out = new Vector3()) {
  const e = MathUtils.degToRad(el), a = MathUtils.degToRad(az);
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
}

// ---------- shared air uniforms + material patch ----------
export const air = {
  uAirDensity: { value: 0.01 },
  uAirK: { value: 0.12 },
  uHaze: { value: 0.00055 },
  uAirBase: { value: 0 },
  uAirAmbient: { value: new Color(0.55, 0.56, 0.56) },
  uSunDir: { value: new Vector3(0, 0.2, -1) },
  uSunCol: { value: new Color(1, 0.8, 0.6) },
  uSunGlow: { value: 2.2 },
  uCamWorld: { value: new Matrix4() },
  uDew: { value: 0 },
  uMist: { value: 1 },
};
type Uniforms = Record<string, { value: unknown }>;

export const AIR_PARS = /* glsl */ `
uniform float uAirDensity, uAirK, uAirBase, uSunGlow, uHaze;
uniform vec3 uAirAmbient, uSunDir, uSunCol;
vec3 airInscatter(vec3 rd) {
  float mu = dot(rd, uSunDir);
  const float g = 0.76;
  float hg = (1.0 - g * g) / (12.566371 * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  return mix(uAirAmbient, uSunCol * uSunGlow, clamp(hg * 2.2, 0.0, 1.0));
}
float airAmount(vec3 ray) {
  float dist = max(length(ray), 1e-4);
  float ky = uAirK * ray.y;
  float fh = abs(ky) < 1e-3 ? 1.0 - 0.5 * ky : (1.0 - exp(-ky)) / ky;
  float dens = uAirDensity * exp(-uAirK * (cameraPosition.y - uAirBase));
  // Height fog, plus the thin aerial perspective that is everywhere (visibility ~5 km),
  // so the ridgelines recede even when the camera is above the fog.
  return clamp(1.0 - exp(-dens * dist * fh - uHaze * dist), 0.0, 1.0);
}
vec3 applyAir(vec3 col, vec3 worldPos) {
  vec3 ray = worldPos - cameraPosition;
  return mix(col, airInscatter(normalize(ray)), airAmount(ray));
}
`;

export interface ShaderLike { uniforms: Uniforms; vertexShader: string; fragmentShader: string }

/** Patch a built-in lit/unlit material with the height fog. `extra` can add more (wind, translucency...). */
export function airPatch(mat: Material, key = 'air', extra?: (s: ShaderLike) => void) {
  mat.userData['air'] = true;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, air, windUniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <fog_pars_vertex>', 'uniform mat4 uCamWorld;\nvarying vec3 vAirWorld;')
      .replace('#include <fog_vertex>', 'vAirWorld = (uCamWorld * mvPosition).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <fog_pars_fragment>', `varying vec3 vAirWorld;\n${AIR_PARS}`)
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb = applyAir(gl_FragColor.rgb, vAirWorld);');
    extra?.(s as unknown as ShaderLike);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

/** Give every material in a subtree the fog patch, unless it already has one. */
export function airAll(root: { traverse: (f: (o: unknown) => void) => void }) {
  root.traverse((o) => {
    const m = (o as { material?: Material | Material[] }).material;
    if (!m) return;
    for (const mm of Array.isArray(m) ? m : [m]) {
      if ((mm as ShaderMaterial).isShaderMaterial || mm.userData['air']) continue;
      airPatch(mm);
    }
  });
}

// ---------- the atmosphere ----------
export function buildAtmosphere(scene: Scene, renderer: WebGLRenderer, start: Look = LOOKS.bag, shadowSize = 2048) {
  const cur = cloneLook(start);
  const dir = sunDirection(cur.elevation, cur.azimuth);
  const sunCol = kelvinToColor(cur.kelvin);

  const sky = new Sky();
  sky.scale.setScalar(4500);
  const su = sky.material.uniforms;
  su['rayleigh']!.value = 1.4;
  su['mieCoefficient']!.value = 0.006;
  su['mieDirectionalG']!.value = 0.86;
  su['cloudCoverage']!.value = cur.clouds;
  su['cloudDensity']!.value = 0.35;
  su['cloudScale']!.value = 0.00016;
  su['cloudElevation']!.value = 0.6;
  // Haze the dome along its view ray with the same integral as the ground fog.
  sky.material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, air);
    s.fragmentShader = s.fragmentShader
      .replace('uniform float showSunDisc;', `uniform float showSunDisc;\n${AIR_PARS}`)
      .replace('gl_FragColor = vec4( texColor, 1.0 );', `
        vec3 skyRay = direction * 2600.0;
        texColor = mix(texColor, airInscatter(direction), airAmount(skyRay) * 0.92);
        gl_FragColor = vec4( texColor, 1.0 );`);
  };
  scene.add(sky);

  // Image-based light baked from a copy of the same sky (no clouds, no haze).
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(1000);
  envSky.material.uniforms['cloudCoverage']!.value = 0;
  envScene.add(envSky);
  let envRT: WebGLRenderTarget | null = null;
  const baked = new Vector3(0, -1, 0);
  let lastBake = -1;
  const bake = (now: number) => {
    const eu = envSky.material.uniforms;
    for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG'] as const) eu[k]!.value = su[k]!.value;
    eu['sunPosition']!.value.copy(dir).multiplyScalar(1000);
    const old = envRT;
    envRT = pmrem.fromScene(envScene, 0.03);
    scene.environment = envRT.texture as Texture;
    old?.dispose();
    baked.copy(dir);
    lastBake = now;
  };

  const sun = new DirectionalLight(sunCol, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  const sc = sun.shadow.camera;
  sc.left = -40; sc.right = 40; sc.top = 40; sc.bottom = -40; sc.near = 1; sc.far = 420;
  sun.shadow.bias = -0.00025;
  sun.shadow.normalBias = 0.035;
  sun.shadow.radius = 2.5;
  scene.add(sun, sun.target);

  // A bright disc for the god-rays pass; it never writes depth.
  const sunDisc = new Mesh(new SphereGeometry(38, 16, 8), new MeshBasicMaterial({ color: sunCol.clone().multiplyScalar(4), transparent: true, depthWrite: false, fog: false, toneMapped: false }));
  sunDisc.frustumCulled = false;
  sunDisc.renderOrder = -1;
  scene.add(sunDisc);

  const mist = buildMist();
  scene.add(mist);

  const focus = new Vector3();
  const col = new Color();
  let exposure = cur.exposure;
  let saturation = cur.saturation;

  /** Ease the light toward `target`, then push it into lights, sky, fog and IBL. */
  const update = (target: Look, dt: number, focusAt: Vector3, camera: { matrixWorld: Matrix4 }, now: number, mapView: boolean) => {
    const a = dt < 0 ? 1 : 1 - Math.exp(-dt / 1.6);
    lerpLook(cur, cur, target, a);
    sunDirection(cur.elevation, cur.azimuth, dir);
    kelvinToColor(cur.kelvin, sunCol);
    const lift = MathUtils.smoothstep(cur.elevation, 4, 26);
    sun.color.copy(sunCol);
    sun.intensity = 2.3 + 1.6 * lift;
    focus.copy(focusAt);
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(dir, 200);
    sunDisc.position.setFromMatrixPosition(camera.matrixWorld).addScaledVector(dir, 3000);
    (sunDisc.material as MeshBasicMaterial).color.copy(sunCol).multiplyScalar(6);

    su['sunPosition']!.value.copy(dir).multiplyScalar(1000);
    su['turbidity']!.value = cur.turbidity;
    su['cloudCoverage']!.value = cur.clouds;

    air.uAirDensity.value = mapView ? cur.fog * 0.12 : cur.fog;
    air.uHaze.value = mapView ? 0.00025 : 0.00035 + cur.fog * 0.04;
    air.uAirAmbient.value.setRGB(cur.ambient[0], cur.ambient[1], cur.ambient[2]);
    air.uSunDir.value.copy(dir);
    air.uSunCol.value.copy(col.copy(sunCol));
    air.uSunGlow.value = 1.6 + 1.2 * (1 - lift);
    air.uCamWorld.value.copy(camera.matrixWorld);
    air.uDew.value = cur.dew;
    air.uMist.value = mapView ? 0 : cur.mist;
    scene.environmentIntensity = 0.38 + 0.14 * lift; // sky fill well under the sun: real contrast
    exposure = cur.exposure;
    saturation = cur.saturation;

    if (dir.angleTo(baked) > MathUtils.degToRad(1) && (now - lastBake > 0.25 || lastBake < 0)) bake(now);
  };
  update(cur, -1, focus.set(0, 0, 0), { matrixWorld: new Matrix4() }, 0, false);

  return {
    sun, sky, dir, update, mist,
    get exposure() { return exposure; },
    get saturation() { return saturation; },
    get look() { return cur; },
    sunDisc,
    setShadowSize(n: number) {
      if (sun.shadow.mapSize.x === n) return;
      sun.shadow.mapSize.set(n, n);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    },
  };
}

/** 16 soft mist cards pooled in the swale at d ≈ 130 yd. They thin as the day warms. */
function buildMist() {
  const N = 16;
  const r = rng(31);
  const geo = new InstancedBufferGeometry().copy(new PlaneGeometry(1, 1, 1, 1) as unknown as InstancedBufferGeometry);
  geo.instanceCount = N;
  const data = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    const d = 112 + r() * 40, x = -70 + r() * 80;
    const xm = x * YD, zm = -d * YD;
    data[i * 4] = xm; data[i * 4 + 1] = heightAt(xm, zm) - 0.6; data[i * 4 + 2] = zm; data[i * 4 + 3] = 22 + r() * 26;
  }
  geo.setAttribute('aCard', new InstancedBufferAttribute(data, 4));
  const mat = new ShaderMaterial({
    uniforms: { ...air, ...windUniforms },
    transparent: true, depthWrite: false, side: DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec4 aCard;
      varying vec2 vUv; varying vec3 vW; varying float vSeed;
      void main() {
        vUv = uv; vSeed = aCard.x * 0.37 + aCard.z * 0.11;
        vec3 toCam = cameraPosition - aCard.xyz; toCam.y = 0.0;
        vec3 fwd = normalize(toCam + vec3(1e-4, 0.0, 0.0));
        vec3 right = vec3(fwd.z, 0.0, -fwd.x);
        float w = aCard.w, h = aCard.w * 0.16;
        vec3 p = aCard.xyz + right * position.x * w + vec3(0.0, (position.y + 0.5) * h, 0.0);
        vW = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uMist;
      varying vec2 vUv; varying vec3 vW; varying float vSeed;
      ${AIR_PARS}
      ${WIND_GLSL}
      void main() {
        vec2 q = vUv * vec2(4.0, 1.0) + vec2(vSeed - uTime * 0.03, vSeed * 0.5);
        float n = wNoise(q * 1.7) * 0.6 + wNoise(q * 4.3) * 0.4;
        float shape = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.25, 1.0, vUv.y)) * smoothstep(0.0, 0.3, vUv.x) * smoothstep(1.0, 0.7, vUv.x);
        float camFade = smoothstep(6.0, 30.0, distance(cameraPosition, vW));
        float a = shape * smoothstep(0.25, 0.85, n) * camFade * uMist * 0.32;
        vec3 rd = normalize(vW - cameraPosition);
        gl_FragColor = vec4(airInscatter(rd) * 1.05, a);
      }`,
  });
  const m = new Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 2;
  m.name = 'mist';
  return m;
}
