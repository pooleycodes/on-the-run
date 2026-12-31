// Shrinks the textures in the city and car models to WebP.
//
//   node tools/compress-models.mjs <folder with world.glb and cars.glb>

import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, prune } from '@gltf-transform/functions';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const source = process.argv[2];
if (!source) {
  console.error('usage: node tools/compress-models.mjs <folder with world.glb and cars.glb>');
  process.exit(1);
}
/** Most of the originals were 256 or 512 pixels wide, so this still leaves them enlarged. */
const MAX_SIZE = 1024;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const name of ['world.glb', 'cars.glb']) {
  const from = join(source, name);
  const to = fileURLToPath(new URL(`../public/assets/${name}`, import.meta.url));
  const doc = await io.read(from);
  await doc.transform(
    dedup(),
    prune({ keepLeaves: true }),
  );
  // glTF Transform has its own step for this, but it ignores the quality setting.
  doc.createExtension(EXTTextureWebP).setRequired(true);
  await Promise.all(doc.getRoot().listTextures().map(async (texture) => {
    const small = await sharp(texture.getImage())
      .resize({ width: MAX_SIZE, height: MAX_SIZE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 72, effort: 6 })
      .toBuffer();
    texture.setImage(small).setMimeType('image/webp');
  }));
  await io.write(to, doc);
  const mb = async (p) => ((await stat(p)).size / 1e6).toFixed(1);
  console.log(`${name}: ${await mb(from)} MB -> ${await mb(to)} MB`);
}
