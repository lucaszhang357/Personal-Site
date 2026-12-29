import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCal, coverRect, fitCalibration, pctToPx, sampleAt, strikeTrack } from '../src/scene/footage/map';

const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

test('coverRect matches CSS object-fit: cover with object-position', () => {
  // 16:9 into a wide box: fills width, crops height, centred.
  let r = coverRect(1920, 1080, 1440, 900);
  near(r.w, 1600); near(r.h, 900); near(r.x, -80); near(r.y, 0);
  // Portrait phone, focus 30% from the left: offset = (390 - w) * 0.3.
  r = coverRect(1920, 1080, 390, 844, 30, 50);
  near(r.h, 844); near(r.w, 1920 * (844 / 1080)); near(r.x, (390 - r.w) * 0.3);
  const [px, py] = pctToPx(r, 50, 50);
  near(py, 422); near(px, r.x + r.w / 2);
});

test('the shot 04 ball at rest stays on screen on a phone at focus 33%', () => {
  const r = coverRect(1920, 1080, 390, 844, 33, 50);
  const [x] = pctToPx(r, 36.8, 93.1);
  assert.ok(x > 20 && x < 370, `ball at ${x}px`);
});

test('fitCalibration recovers a known scale and shift', () => {
  const { model } = strikeTrack({ mph: 162, launchDeg: 12, rpm: 2600, axisDeg: 7, startDeg: -9 });
  const truth = { s: 1.08, tx: -2.5, ty: 1.75 };
  const m = (x: number, y: number) => applyCal(truth, x, y);
  const clip = { rest: m(...model.rest), land: m(...model.land), horizonY: m(0, model.horizonY)[1] };
  const c = fitCalibration(model, clip);
  near(c.s, truth.s, 1e-6); near(c.tx, truth.tx, 1e-6); near(c.ty, truth.ty, 1e-6);
});

test('strikeTrack lands where the brief says, and sampleAt interpolates', () => {
  const tr = strikeTrack({ mph: 162, launchDeg: 12, rpm: 2600, axisDeg: 7, startDeg: -9 });
  near(tr.flightTime, 6.75, 0.1);
  const apex = sampleAt(tr.samples, 3.44);
  near(apex.x, 37.9, 0.5); near(apex.y, 37.2, 0.5);
  assert.ok(tr.model.horizonY > 50 && tr.model.horizonY < 75, `horizon ${tr.model.horizonY}`);
});
