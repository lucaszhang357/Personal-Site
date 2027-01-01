/**
 * The camera, Play mode: everything sharp, nothing veiled.
 *   N8AO (0.8 m, seats things on the turf) -> bloom (threshold 1.0, 0.12,
 *   mipmap blur) -> exposure + AgX, applied once -> mild contrast -> SMAA.
 * No god rays, depth of field or vignette (cut from Play by the realism brief).
 * The renderer itself does no tone mapping (NoToneMapping); the scene renders
 * into a HalfFloat linear buffer. Film grain is the page's shared DOM grain.
 */
import { Color, HalfFloatType, Uniform, type Camera, type Scene, type WebGLRenderer } from 'three';
import { BloomEffect, DepthOfFieldEffect, Effect, EffectComposer, EffectPass, RenderPass, SMAAEffect, SMAAPreset } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

export type Tier = 'high' | 'medium' | 'low';

const FILM = /* glsl */ `
uniform float uExposure, uSaturation, uWarm, uContrast, uLookPow, uLookSat;
const mat3 LINEAR_REC2020_TO_LINEAR_SRGB = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
const mat3 LINEAR_SRGB_TO_LINEAR_REC2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
vec3 agxContrast(vec3 x) {
  vec3 x2 = x * x, x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
// three.js AgX (r0.187), without its exposure uniform.
vec3 agx(vec3 color) {
  const mat3 inset = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  const mat3 outset = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  const float minEv = -12.47393, maxEv = 4.026069;
  color = LINEAR_SRGB_TO_LINEAR_REC2020 * color;
  color = inset * color;
  color = clamp((log2(max(color, 1e-10)) - minEv) / (maxEv - minEv), 0.0, 1.0);
  color = agxContrast(color);
  // AgX look, a milder Blender "Punchy" (ASC CDL in AgX space: power 1.35, sat 1.4 there).
  // Base AgX reads as a grey, low-saturation print; daylight on turf needs more bite.
  {
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color = pow(color, vec3(uLookPow));
    color = luma + uLookSat * (color - luma);
  }
  color = outset * color;
  color = pow(max(vec3(0.0), color), vec3(2.2));
  return clamp(LINEAR_REC2020_TO_LINEAR_SRGB * color, 0.0, 1.0);
}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  // x1.32: the look's power curve pulls mid-grey down; this puts the 18% card back at sRGB ~120.
  vec3 c = agx(inputColor.rgb * uExposure * 1.32);
  // Mild print contrast after the one tone map: deep shade can reach near black,
  // clouds keep their detail. Saturation 1 is the photograph as shot.
  c = mix(c, c * c * (3.0 - 2.0 * c), uContrast);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSaturation);
  outputColor = vec4(clamp(c, 0.0, 1.0), inputColor.a);
}`;

class FilmEffect extends Effect {
  constructor() {
    super('FilmEffect', FILM, {
      uniforms: new Map<string, Uniform>([['uExposure', new Uniform(1)], ['uSaturation', new Uniform(0.5)], ['uWarm', new Uniform(0.5)], ['uContrast', new Uniform(0.22)], ['uLookPow', new Uniform(1.18)], ['uLookSat', new Uniform(1.22)]]),
    });
  }
  set(exposure: number, saturation: number, warm: number) {
    this.uniforms.get('uExposure')!.value = exposure;
    this.uniforms.get('uSaturation')!.value = saturation;
    this.uniforms.get('uWarm')!.value = warm;
  }
  curve(contrast: number, power: number, sat: number) {
    this.uniforms.get('uContrast')!.value = contrast;
    this.uniforms.get('uLookPow')!.value = power;
    this.uniforms.get('uLookSat')!.value = sat;
  }
}

export class Post {
  composer: EffectComposer;
  private ao: N8AOPostPass;
  private film = new FilmEffect();
  tier: Tier = 'high';
  /** Home view only (85 mm, shallow focus): Play mode stays sharp, no DOF. */
  dof: DepthOfFieldEffect | null = null;

  constructor(renderer: WebGLRenderer, scene: Scene, camera: Camera, tier: Tier, opts: { dof?: { focus: number; range: number; bokeh: number } } = {}) {
    this.composer = new EffectComposer(renderer, { frameBufferType: HalfFloatType });
    this.composer.addPass(new RenderPass(scene, camera));
    this.ao = new N8AOPostPass(scene, camera, 512, 512);
    const c = this.ao.configuration;
    c.aoRadius = 0.8; c.distanceFalloff = 0.6; c.intensity = 2.4; c.gammaCorrection = false;
    c.color = new Color(0.01, 0.012, 0.016); // near black, never pure black
    this.composer.addPass(this.ao);
    if (opts.dof) {
      this.dof = new DepthOfFieldEffect(camera, { focusDistance: opts.dof.focus, focusRange: opts.dof.range, bokehScale: opts.dof.bokeh, resolutionScale: 0.5 });
      this.composer.addPass(new EffectPass(camera, this.dof));
    }
    const bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.0, luminanceSmoothing: 0.15, intensity: 0.12 });
    this.composer.addPass(new EffectPass(camera, bloom, this.film));
    this.composer.addPass(new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.HIGH })));
    this.film.set(1, 1, 0);
    this.setTier(tier);
  }

  setTier(t: Tier) {
    this.tier = t;
    this.ao.enabled = t !== 'low';
    this.ao.configuration.halfRes = t !== 'high';
    this.ao.setQualityMode(t === 'high' ? 'Medium' : 'Low');
  }

  grade(exposure: number, saturation = 1) { this.film.set(exposure, saturation, 0); }
  /** look.json: tone curve and AO. */
  applyLook(l: { contrast: number; lookPower: number; lookSat: number; ao: { intensity: number; radius: number } }) {
    this.film.curve(l.contrast, l.lookPower, l.lookSat);
    this.ao.configuration.intensity = l.ao.intensity;
    this.ao.configuration.aoRadius = l.ao.radius;
  }
  setSize(w: number, h: number) { this.composer.setSize(w, h, false); }
  /** Focus distance and in-focus depth, world metres. */
  focus(distance: number, range: number) {
    if (!this.dof) return;
    const c = this.dof.cocMaterial;
    c.focusDistance = distance;
    c.focusRange = range;
  }
  dispose() { this.composer.dispose(); }
  render(dt: number) { this.composer.render(dt); }
}
