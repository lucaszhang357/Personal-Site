/**
 * Sky, sun and air. The sun sits low and downrange-right (contre-jour).
 * Fog is exponential height fog with Henyey-Greenstein inscatter toward the
 * sun, patched into every built-in material's fog chunks. The FogExp2 object
 * only carries the colour and density uniforms; the distance-only THREE.Fog
 * maths is replaced.
 */
import {
  Color, DirectionalLight, FogExp2, HemisphereLight, MathUtils, PMREMGenerator, Scene, ShaderChunk,
  Vector3, WebGLRenderer,
} from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';

export interface SunState { elevation: number; azimuth: number; kelvin: number; fog: number }
/** "The strike and flight" state from the light table, with fog thinned for play. */
export const STRIKE: SunState = { elevation: 9, azimuth: 32, kelvin: 3900, fog: 0.0045 };

export function kelvinToColor(k: number) {
  // Tanner Helland approximation, returned in linear sRGB.
  const t = k / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = (v: number) => MathUtils.clamp(v, 0, 255) / 255;
  return new Color().setRGB(c(r), c(g), c(b), 'srgb');
}

/** Azimuth is degrees right of the line of play (-Z). */
export function sunDirection(s: SunState) {
  const el = MathUtils.degToRad(s.elevation), az = MathUtils.degToRad(s.azimuth);
  return new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
}

let patched = false;
function patchFog(sunDir: Vector3, sunCol: Color) {
  if (patched) return;
  patched = true;
  const v3 = (v: { x: number; y: number; z: number } | Color) =>
    'r' in v ? `vec3(${v.r.toFixed(4)}, ${v.g.toFixed(4)}, ${v.b.toFixed(4)})` : `vec3(${v.x.toFixed(4)}, ${v.y.toFixed(4)}, ${v.z.toFixed(4)})`;
  ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vFogWorld;\n#endif';
  ShaderChunk.fog_vertex = '#ifdef USE_FOG\n vFogWorld = (inverse(viewMatrix) * mvPosition).xyz;\n#endif';
  ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogDensity;
  varying vec3 vFogWorld;
  #define FOG_FALLOFF 0.12
  #define FOG_SUN_DIR ${v3(sunDir)}
  #define FOG_SUN_COL ${v3(sunCol)}
#endif`;
  ShaderChunk.fog_fragment = `#ifdef USE_FOG
  vec3 fogRay = vFogWorld - cameraPosition;
  float fogDist = max(length(fogRay), 1e-4);
  float ry = fogRay.y * FOG_FALLOFF;
  float fh = abs(ry) < 1e-3 ? 1.0 : (1.0 - exp(-ry)) / ry;
  float fogAmount = 1.0 - exp(-fogDensity * exp(-FOG_FALLOFF * max(cameraPosition.y, 0.0)) * fogDist * fh);
  float mu = dot(fogRay / fogDist, FOG_SUN_DIR);
  const float g = 0.76;
  float hg = (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  vec3 fogC = mix(fogColor, FOG_SUN_COL * 1.6, clamp(hg * 1.5, 0.0, 0.85));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogC, clamp(fogAmount, 0.0, 1.0));
#endif`;
}

export function buildAtmosphere(scene: Scene, renderer: WebGLRenderer, s: SunState = STRIKE) {
  const dir = sunDirection(s);
  const sunCol = kelvinToColor(s.kelvin);
  patchFog(dir, sunCol);

  const sky = new Sky();
  sky.scale.setScalar(4000);
  const u = sky.material.uniforms;
  u['turbidity']!.value = 6;
  u['rayleigh']!.value = 1.6;
  u['mieCoefficient']!.value = 0.006;
  u['mieDirectionalG']!.value = 0.82;
  u['sunPosition']!.value.copy(dir).multiplyScalar(1000);
  scene.add(sky);

  // Image-based light baked from the same sky, so ambient agrees with the sun.
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(1000);
  Object.assign(envSky.material.uniforms['sunPosition']!.value, dir.clone().multiplyScalar(1000));
  for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG'] as const) {
    envSky.material.uniforms[k]!.value = u[k]!.value;
  }
  envScene.add(envSky);
  const env = pmrem.fromScene(envScene, 0.02).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();

  const fogColor = new Color('#c3c3bb');
  scene.fog = new FogExp2(fogColor, s.fog);

  const sun = new DirectionalLight(sunCol, 3.2);
  sun.position.copy(dir).multiplyScalar(150);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 400;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);

  // Cool fill so shadows are tinted, never pure black.
  const fill = new HemisphereLight('#a9bfd6', '#4c5a3a', 0.35);
  scene.add(fill);

  /** Keep the shadow frustum centred on what the camera is looking at. */
  const follow = (focus: Vector3) => {
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(dir, 150);
  };
  return { sun, sky, follow, dir };
}
