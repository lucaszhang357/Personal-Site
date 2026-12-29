import { Vector3 } from 'three';

// Metres, seconds. Y up, -Z downrange, +X right.
// This module is used as written in the brief. Do not change the physics.
const MASS = 0.04593, R = 0.02135, AREA = Math.PI * R * R, RHO = 1.2, G = 9.81;
const UP = new Vector3(0, 1, 0), rad = (d: number) => (d * Math.PI) / 180;

export interface Shot { mph: number; launchDeg: number; rpm: number; axisDeg: number; startDeg: number }
export interface Sample { t: number; p: Vector3; v: Vector3 }

export function simulate(
  { mph, launchDeg, rpm, axisDeg, startDeg }: Shot,
  groundY: (x: number, z: number) => number = () => 0,
  dt = 1 / 240,
): Sample[] {
  const fwd = new Vector3(Math.sin(rad(startDeg)), 0, -Math.cos(rad(startDeg)));
  const right = fwd.clone().cross(UP).normalize();
  // Positive axisDeg tilts lift to the right: a fade for a right-hander.
  const spin = right.multiplyScalar(Math.cos(rad(axisDeg))).addScaledVector(UP, -Math.sin(rad(axisDeg)));
  const speed = mph * 0.44704;
  let v = fwd.clone().multiplyScalar(speed * Math.cos(rad(launchDeg))).addScaledVector(UP, speed * Math.sin(rad(launchDeg)));
  let p = new Vector3(0, 0.04, 0), t = 0;
  const w0 = (rpm * 2 * Math.PI) / 60;
  const path: Sample[] = [{ t, p: p.clone(), v: v.clone() }];

  const accel = (vel: Vector3, w: number) => {
    const s = vel.length(), S = (w * R) / s, k = (0.5 * RHO * AREA * s) / MASS;
    const cd = Math.min(0.22 + 0.2 * S, 0.45);
    const cl = Math.min(1.9 * S - 2.5 * S * S, 0.33);
    return spin.clone().cross(vel).multiplyScalar(k * cl).addScaledVector(vel, -k * cd).addScaledVector(UP, -G);
  };

  while (p.y > groundY(p.x, p.z) && t < 12) {
    const w = w0 * Math.exp(-t / 25); // spin decay
    const k1 = accel(v, w),  v2 = v.clone().addScaledVector(k1, dt / 2);
    const k2 = accel(v2, w), v3 = v.clone().addScaledVector(k2, dt / 2);
    const k3 = accel(v3, w), v4 = v.clone().addScaledVector(k3, dt);
    const k4 = accel(v4, w);
    p = p.clone().addScaledVector(v, dt / 6).addScaledVector(v2, dt / 3).addScaledVector(v3, dt / 3).addScaledVector(v4, dt / 6);
    v = v.clone().addScaledVector(k1, dt / 6).addScaledVector(k2, dt / 3).addScaledVector(k3, dt / 3).addScaledVector(k4, dt / 6);
    t += dt;
    path.push({ t, p: p.clone(), v: v.clone() });
  }
  return path;
}
