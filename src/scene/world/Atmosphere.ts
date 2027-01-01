/**
 * Play-mode daylight: one photographed sky, used for the backdrop, the image-
 * based light and reflections, plus the sun measured out of that same sky.
 *
 * Source: Poly Haven kloofendal_38d_partly_cloudy_puresky (CC0), baked by
 * scripts/blender/sky_bake.py into public/textures/sky/:
 *   env_1k.hdr   full sphere with the sun and its circumsolar glow lifted out
 *                (that energy is the DirectionalLight, so it isn't counted twice)
 *   sky_8k.jpg / sky_4k.jpg   upper hemisphere backdrop, sRGB of linear / SKY_SCALE
 * The columns are rolled so the sun sits 37.8° up, behind the camera's left
 * shoulder at the tee (220° from the line of play). See sky.json for the numbers.
 *
 * Shadows are cascaded (three's CSM): 3 cascades to 180 m, the first only 12 m
 * deep so shoe, club and ball shadows are crisp. Aerial haze starts at 200 m
 * and only softens the far tree line; nothing nearer is hazed.
 * No THREE.Fog, no height fog, no mist, no god rays in Play mode.
 */
import {
  BackSide, Color, EquirectangularReflectionMapping, FloatType, Matrix4, Mesh, PerspectiveCamera,
  PMREMGenerator, Scene, ShaderMaterial, SphereGeometry, SRGBColorSpace, TextureLoader, Vector3, WebGLRenderer,
  type DataTexture, type Material, type ShaderMaterial as SM, type Texture,
} from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import { windUniforms } from './Wind';

// From public/textures/sky/sky.json (measured, not tuned by eye).
export const SKY = {
  sunDir: new Vector3(-0.50795, 0.61281, 0.60535).normalize(),
  sunColor: new Color(1.0, 0.94, 0.8388),
  /** Sun + circumsolar irradiance, in the HDRI's own radiance units. */
  sunIrradiance: 2.885,
  skyIrradiance: 1.288,
  skyScale: 4.34132,
  /** sky.json gives 1.028 for an 18% card to read 0.18 scene-linear; measured in the
   *  frame (?card) that read sRGB 124-132 against a 118 target, so -0.15 stop. */
  exposure: 0.93,
};
const BASE = '/textures/sky/';

// ---------- shared air uniforms + material patch ----------
export const air = {
  uAirDensity: { value: 0 },
  uAirK: { value: 0.12 },
  uHaze: { value: 0.00045 },
  uHazeStart: { value: 200 },
  uAirBase: { value: 0 },
  uAirAmbient: { value: new Color(0.62, 0.68, 0.78) },
  uSunDir: { value: SKY.sunDir.clone() },
  uSunCol: { value: SKY.sunColor.clone() },
  uSunGlow: { value: 1 },
  uCamWorld: { value: new Matrix4() },
  uDew: { value: 0 },
  uMist: { value: 0 },
};
type Uniforms = Record<string, { value: unknown }>;

export const AIR_PARS = /* glsl */ `
uniform float uAirDensity, uAirK, uAirBase, uSunGlow, uHaze, uHazeStart;
uniform vec3 uAirAmbient, uSunDir, uSunCol;
vec3 airInscatter(vec3 rd) { return uAirAmbient; }
float airAmount(vec3 ray) {
  // Aerial perspective only: nothing within uHazeStart metres is touched.
  float dist = max(length(ray) - uHazeStart, 0.0);
  return clamp(1.0 - exp(-uHaze * dist), 0.0, 0.85);
}
vec3 applyAir(vec3 col, vec3 worldPos) {
  vec3 ray = worldPos - cameraPosition;
  return mix(col, airInscatter(normalize(ray)), airAmount(ray));
}
`;

export interface ShaderLike { uniforms: Uniforms; vertexShader: string; fragmentShader: string }

/** Patch a built-in material with the far haze. `extra` can add more (wind, translucency...). */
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

/** Give every material in a subtree the haze patch, unless it already has one. */
export function airAll(root: { traverse: (f: (o: unknown) => void) => void }) {
  root.traverse((o) => {
    const m = (o as { material?: Material | Material[] }).material;
    if (!m) return;
    for (const mm of Array.isArray(m) ? m : [m]) {
      if ((mm as SM).isShaderMaterial || mm.userData['air']) continue;
      airPatch(mm);
    }
  });
}

// ---------- the sky dome ----------
function buildDome() {
  const mat = new ShaderMaterial({
    uniforms: { uSky: { value: null as Texture | null }, uScale: { value: SKY.skyScale }, uHorizon: { value: air.uAirAmbient.value } },
    side: BackSide, depthWrite: false, depthTest: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = (modelMatrix * vec4(position, 0.0)).xyz;
        vec4 p = projectionMatrix * viewMatrix * vec4((modelMatrix * vec4(position, 1.0)).xyz, 1.0);
        gl_Position = p.xyww; // on the far plane
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSky; uniform float uScale; uniform vec3 uHorizon;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float y = max(d.y, 0.002);
        vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(y) * 0.63661977);
        vec3 c = texture2D(uSky, uv).rgb * uScale;
        // Below the horizon (only ever seen past the edge of the course) the sky
        // fades to the horizon haze rather than mirroring.
        c = mix(c, uHorizon, smoothstep(0.0, -0.08, d.y));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const dome = new Mesh(new SphereGeometry(1, 64, 32), mat);
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  dome.name = 'sky';
  return dome;
}

// ---------- the atmosphere ----------
export interface AtmosOptions { small: boolean; onProgress?: (f: number) => void }

export function buildAtmosphere(scene: Scene, renderer: WebGLRenderer, camera: PerspectiveCamera, opts: AtmosOptions) {
  const dome = buildDome();
  dome.scale.setScalar(3000);
  scene.add(dome);

  const csm = new CSM({
    camera, parent: scene,
    cascades: opts.small ? 2 : 3,
    maxFar: opts.small ? 90 : 180,
    mode: 'custom',
    customSplitsCallback: (n: number, _near: number, far: number, out: number[]) => {
      const at = n === 3 ? [12, 50, far] : [12, far];
      for (const m of at) out.push(m / far);
    },
    shadowMapSize: opts.small ? 1024 : 2048,
    lightDirection: SKY.sunDir.clone().negate(),
    lightIntensity: SKY.sunIrradiance,
    lightNear: 1, lightFar: 600, lightMargin: 120,
    shadowBias: -0.00012,
  });
  csm.fade = true;
  for (const l of csm.lights) {
    l.color.copy(SKY.sunColor);
    l.shadow.normalBias = 0.02;
    l.shadow.radius = 1.5;
  }

  scene.environmentIntensity = 1;
  scene.backgroundIntensity = 1;

  const pmrem = new PMREMGenerator(renderer);
  let done = 0;
  const tick = () => opts.onProgress?.(++done / 2);
  const ready = Promise.all([
    new HDRLoader().setDataType(FloatType).loadAsync(BASE + 'env_1k.hdr').then((t: DataTexture) => {
      t.mapping = EquirectangularReflectionMapping;
      scene.environment = pmrem.fromEquirectangular(t).texture;
      // Horizon colour for the far haze: mean of the band 0-4° above the horizon.
      const { width: w, height: h, data } = t.image as { width: number; height: number; data: Float32Array };
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = Math.floor(h * 0.478); y < Math.floor(h * 0.5); y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4; r += data[i]!; g += data[i + 1]!; b += data[i + 2]!; n++;
      }
      air.uAirAmbient.value.setRGB(r / n, g / n, b / n);
      t.dispose();
      tick();
    }),
    new TextureLoader().loadAsync(BASE + (opts.small ? 'sky_4k.jpg' : 'sky_8k.jpg')).then((t) => {
      t.colorSpace = SRGBColorSpace;
      t.anisotropy = 4;
      (dome.material as ShaderMaterial).uniforms['uSky']!.value = t;
      tick();
    }),
  ]).then(() => pmrem.dispose());

  /** Material hook: cascaded shadows on every lit material, chained after any existing patch. */
  const setupMaterial = (m: Material) => {
    if (m.userData['csm'] || !(m as { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial && !(m as { isMeshLambertMaterial?: boolean }).isMeshLambertMaterial && !(m as { isMeshPhongMaterial?: boolean }).isMeshPhongMaterial) return;
    m.userData['csm'] = true;
    const prev = m.onBeforeCompile;
    csm.setupMaterial(m);
    const hook = m.onBeforeCompile;
    m.onBeforeCompile = function (s, r) { prev.call(this, s, r); hook.call(this, s, r); };
  };
  const setupAll = (root: { traverse: (f: (o: unknown) => void) => void }) => root.traverse((o) => {
    const mm = (o as { material?: Material | Material[] }).material;
    if (mm) for (const x of Array.isArray(mm) ? mm : [mm]) setupMaterial(x);
  });

  const update = (cam: PerspectiveCamera) => {
    dome.position.copy(cam.position);
    air.uCamWorld.value.copy(cam.matrixWorld);
    csm.update();
  };

  return {
    csm, dome, ready, update, setupAll, setupMaterial,
    exposure: SKY.exposure,
    /** Re-fit the cascades after a camera FOV/aspect change. */
    refit() { csm.updateFrustums(); },
    setShadowSize(n: number) {
      for (const l of csm.lights) {
        if (l.shadow.mapSize.x === n) continue;
        l.shadow.mapSize.set(n, n);
        l.shadow.map?.dispose();
        l.shadow.map = null;
      }
    },
    setShadows(on: boolean) { for (const l of csm.lights) l.castShadow = on; },
    /**
     * look.json: rotate the whole sky (backdrop, IBL and sun together, so they
     * stay one photograph), scale the sun and sky light, shadow filtering.
     * The sun's elevation is the HDRI's own (37.8°) and is not a free setting.
     */
    applyLook(l: { sun: { azimuthDeg: number; strength: number }; sky: { light: number; backdrop: number }; shadow: { bias: number; normalBias: number; radius: number } }) {
      const a = (l.sun.azimuthDeg * Math.PI) / 180;
      dome.rotation.y = a;
      scene.environmentRotation.set(0, a, 0);
      const dir = SKY.sunDir.clone().applyAxisAngle(new Vector3(0, 1, 0), a);
      csm.lightDirection.copy(dir).negate();
      air.uSunDir.value.copy(dir);
      csm.lightIntensity = SKY.sunIrradiance * l.sun.strength;
      scene.environmentIntensity = l.sky.light;
      (dome.material as ShaderMaterial).uniforms['uScale']!.value = SKY.skyScale * l.sky.backdrop;
      for (const lt of csm.lights) {
        lt.intensity = SKY.sunIrradiance * l.sun.strength;
        lt.shadow.bias = l.shadow.bias;
        lt.shadow.normalBias = l.shadow.normalBias;
        lt.shadow.radius = l.shadow.radius;
      }
    },
  };
}

