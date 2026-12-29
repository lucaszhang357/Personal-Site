import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate, type Shot } from '../src/scene/physics/ballFlight';

const YD = 0.9144;
function stats(shot: Shot) {
  const path = simulate(shot);
  const last = path[path.length - 1]!;
  let apex = path[0]!;
  for (const s of path) if (s.p.y > apex.p.y) apex = s;
  return {
    carry: Math.hypot(last.p.x, last.p.z) / YD,
    x: last.p.x / YD,
    d: -last.p.z / YD,
    apex: apex.p.y / YD,
    apexT: apex.t,
    flight: last.t,
  };
}
const near = (a: number, b: number, tol: number, what: string) =>
  assert.ok(Math.abs(a - b) <= tol, `${what}: got ${a.toFixed(2)}, want ${b} ± ${tol}`);

test('drive {162, 12, 2600, 7, -9}', () => {
  const s = stats({ mph: 162, launchDeg: 12, rpm: 2600, axisDeg: 7, startDeg: -9 });
  near(s.carry, 265.6, 1, 'carry yd'); near(s.x, -27.5, 1, 'x yd'); near(s.d, 264.2, 1, 'd yd');
  near(s.apex, 32.1, 1, 'apex yd'); near(s.apexT, 3.44, 0.1, 'apex s'); near(s.flight, 6.75, 0.1, 'flight s');
});

test('pitch {53, 50, 6800, 0, 60.7}', () => {
  const s = stats({ mph: 53, launchDeg: 50, rpm: 6800, axisDeg: 0, startDeg: 60.7 });
  near(s.carry, 42.2, 1, 'carry yd'); near(s.x, 36.8, 1, 'x yd'); near(s.d, 20.7, 1, 'd yd');
  near(s.apex, 15.2, 1, 'apex yd'); near(s.apexT, 1.49, 0.1, 'apex s'); near(s.flight, 3.07, 0.1, 'flight s');
});
