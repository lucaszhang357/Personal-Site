/**
 * Shot 04 camera, from the footage brief: full-frame 35 mm locked tripod,
 * 9 m behind the ball, 1.2 m right of the line, 1.4 m high, tilted up 5.4°.
 * Projects simulate() samples to screen percentages over the clip.
 */
import { MathUtils, PerspectiveCamera, Vector3 } from 'three';

export function strikeCamera(aspect = 16 / 9) {
  const cam = new PerspectiveCamera(32.3, aspect, 0.05, 2000);
  cam.position.set(1.2, 1.4, 9);
  cam.rotation.set(MathUtils.degToRad(5.4), 0, 0);
  cam.updateMatrixWorld(true);
  return cam;
}

/** World point -> [percent from left, percent from top]. */
export function toScreenPct(cam: PerspectiveCamera, p: Vector3): [number, number] {
  const v = p.clone().project(cam);
  return [((v.x + 1) / 2) * 100, ((1 - v.y) / 2) * 100];
}
