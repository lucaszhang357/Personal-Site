/**
 * Dev only: line the drawn ball up with generated footage. Open
 * /?calibrate in `npm run dev`. Drag the horizon, the ball at rest and the
 * landing point onto the clip; Save writes src/data/footage-calibration.json.
 */
import { teeShots } from '../../data/shots';
import { calibrationFor, footage, impactTime, shots } from '../../data/footage';
import { applyCal, coverRect, fitCalibration, strikeTrack, type Calibration } from './map';
import type { Cinema } from './Cinema';

type Handle = 'rest' | 'land' | 'horizon';

export async function calibrate(cinema: Cinema, root: HTMLElement) {
  if (!footage['04-strike']) {
    alert('No 04-strike footage yet. Add it to reference/footage/ and run npm run footage.');
    return;
  }
  const track = strikeTrack(teeShots.driver.shot);
  let cal: Calibration = calibrationFor('04-strike');
  document.body.classList.add('cinema-on'); // hide the HUD over the handles
  await cinema.enter('04-strike');

  // Show the clip at the contact frame so the ball at rest is still visible.
  const video = root.querySelector('video');
  if (video && !cinema.stillsOnly && footage['04-strike']!.video) {
    video.style.opacity = '1';
    video.currentTime = Math.max(0, impactTime('04-strike') - 0.04);
  }

  const style = document.createElement('style');
  style.textContent = `
    .calib { position: absolute; left: 1rem; top: 4rem; z-index: 3; background: #f6efdc; color: #1b1f1e; padding: .75rem 1rem; font: 13px/1.4 system-ui; max-width: 26rem; }
    .calib p { margin: 0 0 .4rem; } .calib-json { font-family: ui-monospace, monospace; word-break: break-all; }
    .calib-h { position: absolute; z-index: 2; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%; border: 2px solid #e0201b; background: rgb(224 32 27 / .2); cursor: grab; touch-action: none; }
    .calib-line { left: 0 !important; width: 100%; height: 12px; margin: -6px 0 0; border-radius: 0; border: 0; border-top: 2px dashed #e0201b; background: transparent; cursor: ns-resize; }`;
  root.append(style);
  const panel = document.createElement('div');
  panel.className = 'calib';
  panel.innerHTML = `
    <p><b>Calibrate 04</b>: drag the three handles onto the clip.</p>
    <p class="calib-json"></p>
    <p><button type="button" data-save>Save</button> <button type="button" data-reset>Reset</button> <button type="button" data-close>Close</button></p>`;
  root.append(panel);

  const clip = {
    rest: applyCal(cal, ...track.model.rest),
    land: applyCal(cal, ...track.model.land),
    horizonY: applyCal(cal, 0, track.model.horizonY)[1],
  };
  const handles: Record<Handle, HTMLElement> = {
    rest: mk('Ball at rest'),
    land: mk('Landing point'),
    horizon: mk('Horizon', true),
  };
  function mk(label: string, line = false) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = line ? 'calib-h calib-line' : 'calib-h';
    el.setAttribute('aria-label', label);
    el.title = label;
    root.append(el);
    return el;
  }

  const rect = () => {
    const c = footage['04-strike']!;
    const tier = matchMedia('(max-width: 720px), (orientation: portrait)').matches ? 'mobile' : 'desktop';
    const [fx, fy] = shots['04-strike'].focus[tier];
    return coverRect(c.width, c.height, root.clientWidth, root.clientHeight, fx, fy);
  };
  const toPx = (x: number, y: number) => { const r = rect(); return [r.x + (x / 100) * r.w, r.y + (y / 100) * r.h] as const; };
  const toPct = (px: number, py: number) => { const r = rect(); return [((px - r.x) / r.w) * 100, ((py - r.y) / r.h) * 100] as const; };

  const render = () => {
    cal = fitCalibration(track.model, clip);
    const [rx, ry] = toPx(...clip.rest);
    const [lx, ly] = toPx(...clip.land);
    const [, hy] = toPx(0, clip.horizonY);
    Object.assign(handles.rest.style, { left: `${rx}px`, top: `${ry}px` });
    Object.assign(handles.land.style, { left: `${lx}px`, top: `${ly}px` });
    Object.assign(handles.horizon.style, { top: `${hy}px` });
    panel.querySelector('.calib-json')!.textContent = JSON.stringify(cal);
    cinema.drawStrike(track, cal, track.flightTime + 10, true);
  };

  for (const [k, el] of Object.entries(handles) as [Handle, HTMLElement][]) {
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const [x, y] = toPct(ev.clientX, ev.clientY);
        if (k === 'horizon') clip.horizonY = y;
        else clip[k] = [x, y];
        render();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', () => el.removeEventListener('pointermove', move), { once: true });
    });
  }
  panel.querySelector('[data-save]')!.addEventListener('click', async () => {
    const res = await fetch('/__footage/calibration', { method: 'POST', body: JSON.stringify({ '04-strike': cal }) });
    panel.querySelector('.calib-json')!.textContent = res.ok ? `Saved ${JSON.stringify(cal)}` : 'Save failed: copy this JSON into src/data/footage-calibration.json';
  });
  panel.querySelector('[data-reset]')!.addEventListener('click', () => {
    clip.rest = [...track.model.rest];
    clip.land = [...track.model.land];
    clip.horizonY = track.model.horizonY;
    render();
  });
  panel.querySelector('[data-close]')!.addEventListener('click', async () => {
    panel.remove();
    style.remove();
    Object.values(handles).forEach((h) => h.remove());
    await cinema.leave();
    document.body.classList.remove('cinema-on');
  });
  addEventListener('resize', render);
  render();
}
