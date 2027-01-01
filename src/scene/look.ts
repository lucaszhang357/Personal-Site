/**
 * Every look setting lives in src/data/look.json (exposure, sun, sky, contrast,
 * saturation, shadows, AO, grass, tree tints). Edit it while `npm run dev`
 * runs and the open page re-applies it without a reload.
 *
 * Overrides for sweeps and shot sheets: `?look={"exposure":1.1,"sun":{"strength":1.2}}`
 * (URL-encoded JSON, deep-merged over the file). In the console: `game.setLook({...})`.
 */
import base from '../data/look.json';

export type Look = typeof base;
type Sub = (l: Look) => void;

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function merge(dst: Record<string, unknown>, src: Record<string, unknown>) {
  for (const [k, v] of Object.entries(src)) {
    const d = dst[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && d && typeof d === 'object' && !Array.isArray(d)) merge(d as Record<string, unknown>, v as Record<string, unknown>);
    else dst[k] = v;
  }
}

function urlOverride(): Record<string, unknown> | null {
  if (typeof location === 'undefined') return null;
  const raw = new URLSearchParams(location.search).get('look');
  if (!raw) return null;
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { console.warn('look: bad ?look JSON'); return null; }
}

export const look: Look = clone(base);
const over = urlOverride();
if (over) merge(look as unknown as Record<string, unknown>, over);

const subs = new Set<Sub>();
/** Call `f` now and on every change. */
export function onLook(f: Sub) { subs.add(f); f(look); return () => subs.delete(f); }
export function setLook(partial: Record<string, unknown>) {
  merge(look as unknown as Record<string, unknown>, partial);
  for (const f of subs) f(look);
}

if (import.meta.hot) {
  import.meta.hot.accept('../data/look.json', (m) => {
    if (!m) return;
    const next = clone((m as unknown as { default: Look }).default);
    if (over) merge(next as unknown as Record<string, unknown>, over);
    setLook(next as unknown as Record<string, unknown>);
  });
}
