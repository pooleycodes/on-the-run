// Reads the gauges, pickup pictures and car damage skins from the original game file and
// writes them to public/assets as WebP.
//
//   node tools/extract-pictures.mjs path/to/ffx_runner/original_files/director/FFXRunner6.dir

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import sharp from 'sharp';
import { chunks, isScene, sceneBlocks } from './director-file.mjs';

const input = process.argv[2];
if (!input) {
  console.error('usage: node tools/extract-pictures.mjs <FFXRunner6.dir>');
  process.exit(1);
}
const all = [...chunks(readFileSync(input))];

async function save(image, name) {
  const { size } = await image.webp({ quality: 88, effort: 6 }).toFile(
    fileURLToPath(new URL(`../public/assets/${name}.webp`, import.meta.url)),
  );
  console.log(`${name}.webp: ${(size / 1024).toFixed(1)} KB`);
}

// --- bitmaps in the cast: the gauges -----------------------------------------

/** Director's run-length packing. Data that would not shrink is stored as is. */
function unpack(data, size) {
  if (data.length >= size) return data.subarray(0, size);
  const out = Buffer.alloc(size);
  let to = 0;
  for (let p = 0; p < data.length && to < size; ) {
    const n = data[p++];
    if (n >= 128) {
      out.fill(data[p++], to, to + 257 - n);
      to += 257 - n;
    } else {
      data.copy(out, to, p, p + n + 1);
      p += n + 1;
      to += n + 1;
    }
  }
  return out;
}

const parts = new Map(); // cast member chunk -> its bitmap and transparency chunks
{
  const { data } = all.find((c) => c.id === 'KEY*');
  for (let i = 0; i < data.readUInt32LE(8); i++) {
    const at = 12 + i * 12;
    const id = data.toString('latin1', at + 8, at + 12).split('').reverse().join('');
    const owner = data.readInt32LE(at + 4);
    parts.set(owner, { ...parts.get(owner), [id]: all[data.readInt32LE(at)]?.data });
  }
}

function castBitmap(name) {
  const label = Buffer.concat([Buffer.from([name.length]), Buffer.from(name)]);
  const member = all.find((c) => c.id === 'CASt' && c.data.readUInt32BE(0) === 1 && c.data.includes(label));
  const spec = member.data.subarray(12 + member.data.readUInt32BE(4));
  const height = spec.readInt16BE(6) - spec.readInt16BE(2);
  const width = spec.readInt16BE(8) - spec.readInt16BE(4);
  const { BITD, ALFA } = parts.get(member.index);
  // Each row holds all its alpha bytes, then all red, green and blue. The real
  // transparency is in its own chunk.
  const colour = unpack(BITD, width * height * 4);
  const alpha = unpack(ALFA, width * height);
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const to = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) pixels[to + k] = colour[(y * 4 + k + 1) * width + x];
      pixels[to + 3] = alpha[y * width + x];
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 4 } });
}

// The top half of both gauge pictures is empty.
const lowerHalf = { left: 0, top: 64, width: 128, height: 64 };
await save(castBitmap('PowerBar').extract(lowerHalf), 'gauge-fuel');
await save(castBitmap('EnergyBar').extract(lowerHalf), 'gauge-body');
await save(castBitmap('Power'), 'gauge-marker');

// --- textures in the 3D scene: pickups and car skins --------------------------

const TEXTURE = 0xffffff21;
const scene = all.filter(isScene).reduce((a, b) => (b.data.length > a.data.length ? b : a)).data;
const textures = new Map(); // name -> { jpeg, alpha }
for (const { type, data } of sceneBlocks(scene)) {
  if (type !== TEXTURE) continue;
  const end = 2 + data.readUInt16LE(0);
  const name = data.toString('latin1', 2, end).split('&')[0];
  const entry = textures.get(name) ?? {};
  // 1 is a JPEG. 3 is zlib-packed transparency after width, height and length.
  if (data[end] === 1) entry.jpeg = data.subarray(end + 1);
  if (data[end] === 3) entry.alpha = inflateSync(data.subarray(end + 13));
  textures.set(name, entry);
}

async function cutOut(name) {
  const { jpeg, alpha } = textures.get(name);
  const { data, info } = await sharp(jpeg).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  if (alpha.length !== width * height) throw new Error(`${name}: transparency does not match the picture`);
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      data.copy(pixels, i * 4, i * 3, i * 3 + 3);
      pixels[i * 4 + 3] = alpha[(height - 1 - y) * width + x]; // stored bottom row first
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 4 } });
}

await save(await cutOut('BenzaMap'), 'pickup-fuel');
await save(await cutOut('MeccMap'), 'pickup-repair');
// Skin 4 is the undamaged car, which cars.glb already has. 1 is close to wrecked.
for (const skin of [1, 2, 3]) await save(sharp(textures.get(`AutoPlayerMap${skin}`).jpeg), `car-damage-${skin}`);
