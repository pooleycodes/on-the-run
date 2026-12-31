// Reads the chunks of a Director file (.dir). Shared by the extract tools.

/** Every chunk with its index, four-letter id and contents. */
export function* chunks(buf) {
  const map = buf.indexOf('pamm', 0, 'latin1');
  const base = map + 8;
  const headerLength = buf.readUInt16LE(base);
  const entryLength = buf.readUInt16LE(base + 2);
  const used = buf.readInt32LE(base + 8);
  for (let index = 0; index < used; index++) {
    const e = base + headerLength + index * entryLength;
    const id = buf.toString('latin1', e, e + 4).split('').reverse().join('');
    const length = buf.readInt32LE(e + 4);
    const start = buf.readInt32LE(e + 8) + 8;
    yield { index, id, data: buf.subarray(start, start + length) };
  }
}

/** The blocks of the largest Shockwave 3D scene in the file: the city. */
export function* sceneBlocks(scene) {
  let p = scene.indexOf('IFX\0', 0, 'latin1');
  while (p + 8 <= scene.length) {
    const type = scene.readUInt32LE(p);
    const size = scene.readUInt32LE(p + 4);
    yield { type, data: scene.subarray(p + 8, p + 8 + size) };
    p += 8 + ((size + 3) & ~3);
  }
}

/** Picks the city scene out of the file's chunks. */
export const isScene = ({ id, data }) => id === 'XMED' && data.toString('latin1', 0, 4) === '3DEM';
