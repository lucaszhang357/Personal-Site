// Probe: where do the tee shots finish on the real heightfield?
import { simulate, type Shot } from '../src/scene/physics/ballFlight';
import { heightAt, surfaceAt } from '../src/scene/world/Terrain';
import { YD } from '../src/data/hole';
const oy = heightAt(0, 0);
const g = (x: number, z: number) => heightAt(x, z) - oy;
const shots: Record<string, Shot> = {
  driver: { mph: 162, launchDeg: 12, rpm: 2600, axisDeg: 7, startDeg: -9 },
  dhy: { mph: Number(process.argv[2] ?? 138), launchDeg: 12, rpm: 3800, axisDeg: 5, startDeg: Number(process.argv[3] ?? -10) },
};
for (const [k, s] of Object.entries(shots)) {
  const p = simulate(s, g); const l = p[p.length - 1]!;
  const x = l.p.x / YD, d = -l.p.z / YD;
  console.log(k, 'lands x', x.toFixed(1), 'd', d.toFixed(1), surfaceAt(x, d), 't', l.t.toFixed(2), 'teeH', oy.toFixed(2));
}
for (const [x, d] of [[-26, 273], [-27.5, 264], [-40, 230]]) console.log(x, d, surfaceAt(x!, d!));
