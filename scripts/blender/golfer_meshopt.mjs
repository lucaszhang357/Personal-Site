// Golfer GLB -> meshopt-compressed GLB (quantized geometry + animation, EXT_meshopt_compression).
// Textures are left as-is (JPEG/PNG); KTX2 belongs to the web compression step.
//   node scripts/blender/golfer_meshopt.mjs reference/assets-out/golfer/golfer.glb reference/assets-out/golfer/golfer.meshopt.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const [src, dst] = process.argv.slice(2);
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(src);
await doc.transform(dedup(), prune({ keepLeaves: true }), resample({ tolerance: 1e-5 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(dst, doc);
const root = doc.getRoot();
console.log('animations', root.listAnimations().map((a) => `${a.getName()}:${a.listChannels().length}ch`).join(' '),
  'skins', root.listSkins().length, 'joints', root.listSkins()[0]?.listJoints().length,
  'textures', root.listTextures().map((t) => `${t.getName() || t.getURI()} ${t.getSize()?.join('x')} ${t.getMimeType()}`).join(', '));
