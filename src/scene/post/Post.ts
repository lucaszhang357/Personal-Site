/**
 * The camera: one post chain, in the brief's order.
 *   N8AO -> god rays (high only) -> depth of field -> bloom (threshold 1.0,
 *   intensity 0.25, mipmap blur) -> exposure + AgX, applied once -> grade per
 *   light state -> SMAA -> vignette 0.25.
 * The renderer itself does no tone mapping (NoToneMapping); the scene renders
 * into a HalfFloat linear buffer. Film grain is the page's shared DOM grain.
 */
import { Color, HalfFloatType, Uniform, Vector3, type Camera, type Mesh, type Scene, type WebGLRenderer } from 'three';
import {
  BloomEffect, DepthOfFieldEffect, Effect, EffectComposer, EffectPass, GodRaysEffect, RenderPass, SMAAEffect, SMAAPreset,
  VignetteEffect,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

export type Tier = 'high' | 'medium' | 'low';

const FILM = /* glsl */ `
uniform float uExposure, uSaturation, uWarm;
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
  color = outset * color;
  color = pow(max(vec3(0.0), color), vec3(2.2));
  return clamp(LINEAR_REC2020_TO_LINEAR_SRGB * color, 0.0, 1.0);
}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = agx(inputColor.rgb * uExposure);
  // Grade: saturation from the light table, cool shadows, warm highlights, a film toe.
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.35); // gentle print S-curve
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSaturation);
  float w = smoothstep(0.02, 0.5, l);
  c *= mix(vec3(0.95, 0.99, 1.06), mix(vec3(1.0, 1.0, 0.99), vec3(1.05, 1.0, 0.9), uWarm), w);
  c = c * 0.99 + vec3(0.004, 0.005, 0.008);
  outputColor = vec4(clamp(c, 0.0, 1.0), inputColor.a);
}`;

class FilmEffect extends Effect {
  constructor() {
    super('FilmEffect', FILM, {
      uniforms: new Map<string, Uniform>([['uExposure', new Uniform(1)], ['uSaturation', new Uniform(0.5)], ['uWarm', new Uniform(0.5)]]),
    });
  }
  set(exposure: number, saturation: number, warm: number) {
    this.uniforms.get('uExposure')!.value = exposure;
    this.uniforms.get('uSaturation')!.value = saturation;
    this.uniforms.get('uWarm')!.value = warm;
  }
}

export class Post {
  composer: EffectComposer;
  private ao: N8AOPostPass;
  private rays: EffectPass;
  private dofPass: EffectPass;
  private dof: DepthOfFieldEffect;
  private film = new FilmEffect();
  readonly focus = new Vector3();
  tier: Tier = 'high';

  constructor(renderer: WebGLRenderer, scene: Scene, camera: Camera, sunDisc: Mesh, tier: Tier) {
    this.composer = new EffectComposer(renderer, { frameBufferType: HalfFloatType });
    this.composer.addPass(new RenderPass(scene, camera));
    this.ao = new N8AOPostPass(scene, camera, 512, 512);
    const c = this.ao.configuration;
    c.aoRadius = 1.6; c.distanceFalloff = 0.8; c.intensity = 2.0; c.gammaCorrection = false;
    c.color = new Color(0.03, 0.045, 0.07); // occlusion tints cool, never black
    this.composer.addPass(this.ao);
    const godrays = new GodRaysEffect(camera, sunDisc, { samples: 48, density: 0.9, decay: 0.93, weight: 0.35, exposure: 0.35, clampMax: 1, resolutionScale: 0.5 });
    this.rays = new EffectPass(camera, godrays);
    this.composer.addPass(this.rays);
    this.dof = new DepthOfFieldEffect(camera, { focusDistance: 6, focusRange: 8, bokehScale: 1.6, resolutionScale: 0.5 });
    this.dof.target = this.focus;
    this.dofPass = new EffectPass(camera, this.dof);
    this.composer.addPass(this.dofPass);
    const bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.0, luminanceSmoothing: 0.15, intensity: 0.25 });
    this.composer.addPass(new EffectPass(camera, bloom, this.film));
    this.composer.addPass(new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.HIGH }), new VignetteEffect({ darkness: 0.25, offset: 0.4 })));
    this.setTier(tier);
  }

  setTier(t: Tier) {
    this.tier = t;
    this.ao.enabled = t !== 'low';
    this.ao.configuration.halfRes = t !== 'high';
    this.ao.setQualityMode(t === 'high' ? 'Medium' : 'Low');
    this.rays.enabled = t === 'high';
    this.dofPass.enabled = t !== 'low';
  }

  /** Focus on a point; range widens with distance so a far subject is not paper-thin. */
  setFocus(p: Vector3, camPos: Vector3, enabled: boolean) {
    this.focus.copy(p);
    const d = p.distanceTo(camPos);
    this.dof.cocMaterial.focusRange = Math.max(4, d * 1.4);
    this.dof.bokehScale = enabled ? 1.6 : 0;
  }

  grade(exposure: number, saturation: number, warm: number) { this.film.set(exposure, saturation, warm); }
  setSize(w: number, h: number) { this.composer.setSize(w, h, false); }
  render(dt: number) { this.composer.render(dt); }
}
