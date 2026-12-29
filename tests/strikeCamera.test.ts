import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate } from '../src/scene/physics/ballFlight';
import { strikeCamera, toScreenPct } from '../src/scene/footage/strikeCamera';

// Expected screen positions from the footage brief, percent from left / top.
const expected: [t: number, x: number, y: number][] = [
  [0, 36.8, 93.1], [0.5, 35.7, 41.7], [1, 36.0, 35.4], [2, 36.8, 32.7],
  [3.44, 37.9, 37.2], [5, 38.8, 48.7], [6.7, 39.7, 66.8],
];

test('shot 04 ball projection matches the brief within 0.5%', () => {
  const path = simulate({ mph: 162, launchDeg: 12, rpm: 2600, axisDeg: 7, startDeg: -9 });
  const cam = strikeCamera();
  for (const [t, ex, ey] of expected) {
    const s = path.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
    const [x, y] = toScreenPct(cam, s.p);
    assert.ok(Math.abs(x - ex) <= 0.5 && Math.abs(y - ey) <= 0.5, `t=${t}: got ${x.toFixed(2)}, ${y.toFixed(2)}; want ${ex}, ${ey}`);
  }
});
