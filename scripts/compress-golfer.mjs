// Golfer for the web: WebP textures (2K colour/normal, 1K roughness; phones get
// half of each) and meshopt geometry + animation.
//   node scripts/compress-golfer.mjs [in.glb] [outDir]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, textureCompress, dedup, prune } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import { mkdirSync, statSync } from 'node:fs';

const src = process.argv[2] ?? 'reference/assets-out/golfer/golfer.glb';
const out = process.argv[3] ?? 'public/models/golfer';
mkdirSync(out, { recursive: true });
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

for (const [suffix, k] of [['', 1], ['_mobile', 0.5]]) {
  const doc = await io.read(src);
  await doc.transform(
    dedup(), prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /baseColor/, resize: [2048 * k, 2048 * k], quality: 86 }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /normal/, resize: [2048 * k, 2048 * k], quality: 92 }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /metallicRoughness|occlusion/, resize: [1024 * k, 1024 * k], quality: 85 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  const p = `${out}/golfer${suffix}.glb`;
  await io.write(p, doc);
  console.log(p, (statSync(p).size / 1e6).toFixed(2), 'MB');
}
