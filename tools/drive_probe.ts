// Drive outcome on the scanned hole, same code path as Game.buildTrack (flight, two bounces, roll).
//   npx tsx tools/drive_probe.ts [aimDeg]
import { Vector3 } from 'three';
import { simulate } from '../src/scene/physics/ballFlight';
import { heightAt, surfaceAt, course } from '../src/scene/world/Terrain';
import { YD, pin } from '../src/data/hole';
import { teeShots } from '../src/data/shots';

const BALL_R = 0.02135;
const yd = (m: number) => m / YD;
const aim = Number(process.argv[2] ?? 0);
const shot = { ...teeShots.driver.shot, startDeg: teeShots.driver.shot.startDeg + aim };
const from = new Vector3(0, heightAt(0, 0) + BALL_R + 0.02, 0);
const ground = new Vector3(from.x, heightAt(from.x, from.z), from.z);
const path = simulate(shot, (x, z) => heightAt(x + ground.x, z + ground.z) - ground.y);
const land = path[path.length - 1]!.p.clone().add(ground);
const pos = land.clone(), v = path[path.length - 1]!.v.clone();
const dt = 1 / 120, g = 9.81; let bounces = 0, rolling = false; const rest = [0.35, 0.2];
for (let i = 0; i < 120 * 20; i++) {
  const surf = surfaceAt(yd(pos.x), yd(-pos.z));
  const gy = heightAt(pos.x, pos.z) + BALL_R;
  if (!rolling) {
    if (pos.y <= gy + 1e-3 && v.y <= 0) {
      if (surf === 'sand') break;
      if (bounces < 2 && Math.abs(v.y) > 0.8) {
        v.y = -v.y * rest[bounces]!;
        const keep = surf === 'rough' || surf === 'forest' ? 0.2 : bounces === 0 ? 0.3 : 0.5;
        v.x *= keep; v.z *= keep; bounces++;
      } else { rolling = true; v.y = 0; }
    }
    if (!rolling) { v.y -= g * dt; pos.addScaledVector(v, dt); pos.y = Math.max(pos.y, gy); }
  }
  if (rolling) {
    const mu = surf === 'green' || surf === 'fringe' ? 0.13 : surf === 'fairway' || surf === 'tee' ? 0.18 : surf === 'cut' ? 0.3 : 0.6;
    const sp = Math.hypot(v.x, v.z), ns = sp - mu * g * dt;
    if (ns <= 0.03 || surf === 'sand') break;
    v.x *= ns / sp; v.z *= ns / sp; pos.x += v.x * dt; pos.z += v.z * dt; pos.y = heightAt(pos.x, pos.z) + BALL_R;
  }
}
const P = new Vector3(pin.x * YD, 0, -pin.d * YD); P.y = heightAt(P.x, P.z);
const f = (p: Vector3) => `x ${yd(p.x).toFixed(1)} d ${yd(-p.z).toFixed(1)} yd (y ${p.y.toFixed(2)} m)`;
console.log('aim', aim, 'start', shot.startDeg, '| carry', yd(Math.hypot(land.x, land.z)).toFixed(1), 'yd, lands', f(land), surfaceAt(yd(land.x), yd(-land.z)));
console.log('rest', f(pos), surfaceAt(yd(pos.x), yd(-pos.z)), '| to pin', yd(pos.distanceTo(P)).toFixed(1), 'yd | total', yd(Math.hypot(pos.x, pos.z)).toFixed(1), 'yd');
console.log('pin', f(P), 'green game', course.green.game, 'bearing', course.bearing);
