// Reads the original game file (FFXRunner6.dir) and writes the collision world,
// zone tables, cameras and triggers to public/assets/city.json.
//
//   node tools/extract-physics.mjs path/to/ffx_runner/original_files/director/FFXRunner6.dir
//
// The .dir holds the city twice: as a Shockwave 3D scene (node names, matrices and
// Havok properties are uncompressed; meshes are not) and as "MAX_exported_world", the
// Havok bodies with plain vertices and triangles. Units are feet, Z is up.

import { readFileSync, writeFileSync } from 'node:fs';

const input = process.argv[2];
if (!input) {
  console.error('usage: node tools/extract-physics.mjs <FFXRunner6.dir>');
  process.exit(1);
}
const OUT = new URL('../public/assets/city.json', import.meta.url);
const file = readFileSync(input);

// --- container ---------------------------------------------------------------

function* chunks(buf) {
  const map = buf.indexOf('pamm', 0, 'latin1');
  const base = map + 8;
  const headerLength = buf.readUInt16LE(base);
  const entryLength = buf.readUInt16LE(base + 2);
  const used = buf.readInt32LE(base + 8);
  for (let i = 0; i < used; i++) {
    const e = base + headerLength + i * entryLength;
    const id = buf.toString('latin1', e, e + 4).split('').reverse().join('');
    const length = buf.readInt32LE(e + 4);
    const start = buf.readInt32LE(e + 8) + 8;
    yield { id, data: buf.subarray(start, start + length) };
  }
}

let scene, havok, config;
for (const { id, data } of chunks(file)) {
  if (id === 'XMED') {
    if (data.toString('latin1', 0, 4) === '3DEM' && data.length > (scene?.length ?? 0)) scene = data;
    if (data.subarray(0, 40).includes('MAX_exported_world')) havok = data;
  }
  if (id === 'STXT' && data.includes('zoneList')) config = data.toString('latin1');
}
if (!scene || !havok || !config) throw new Error('Not the file we expected: scene, physics or config is missing');

// --- scene nodes -------------------------------------------------------------

const KINDS = { 0xffffff70: 'group', 0xffffff71: 'light', 0xffffff72: 'model', 0xffffff74: 'view' };

function readNodes(buf) {
  const nodes = new Map();
  let p = buf.indexOf('IFX\0', 0, 'latin1');
  while (p + 8 <= buf.length) {
    const kind = KINDS[buf.readUInt32LE(p)];
    const size = buf.readUInt32LE(p + 4);
    const d = buf.subarray(p + 8, p + 8 + size);
    p += 8 + ((size + 3) & ~3);
    if (!kind) continue;
    let q = 0;
    const text = () => {
      const n = d.readUInt16LE(q);
      q += 2 + n;
      return d.toString('latin1', q - n, q);
    };
    const name = text();
    text(); // parent
    const props = Object.fromEntries([...text().matchAll(/(\w+) = ([^\r\n]*)/g)].map((m) => [m[1], m[2]]));
    const matrix = Array.from({ length: 16 }, (_, i) => d.readFloatLE(q + i * 4));
    q += 64;
    nodes.set(name, { kind, props, matrix, fov: kind === 'view' ? d.readFloatLE(q + 12) : undefined });
  }
  return nodes;
}

const number = (s) => (s === undefined ? 0 : parseFloat(s.replace(',', '.')));

// --- Havok bodies ------------------------------------------------------------

function readBodies(buf) {
  const magic = Buffer.from([0xa9, 0xee, 0x9f, 0x01, 0x45, 0x30, 0x05, 0x05]);
  const bodies = new Map();
  for (let at = buf.indexOf(magic); at >= 0; at = buf.indexOf(magic, at + 8)) {
    let p = at + 8;
    const end = buf.indexOf(0, p);
    const name = buf.toString('latin1', p, end);
    p = end + 1;
    const nv = buf.readUInt32LE(p);
    const vertices = Array.from({ length: nv * 3 }, (_, i) => buf.readFloatLE(p + 4 + i * 4));
    p += 4 + nv * 12;
    const nt = buf.readUInt32LE(p);
    const triangles = Array.from({ length: nt * 3 }, (_, i) => buf.readUInt32LE(p + 4 + i * 4));
    bodies.set(name, { vertices, triangles });
  }
  return bodies;
}

/**
 * Surface settings from the rigid body records that follow the meshes. Every value there
 * has a four-byte tag in front of it.
 */
function readSurfaceSettings(buf) {
  const BODY = Buffer.from('9977e303', 'hex');
  const RESTITUTION = Buffer.from('f96ec708', 'hex');
  const FRICTION = Buffer.from('0e675500', 'hex');
  const settings = new Map();
  for (let at = buf.indexOf(BODY); at >= 0; at = buf.indexOf(BODY, at + 4)) {
    const end = buf.indexOf(0, at + 4);
    settings.set(buf.toString('latin1', at + 4, end), {
      restitution: buf.readFloatLE(buf.indexOf(RESTITUTION, end) + 4),
      friction: buf.readFloatLE(buf.indexOf(FRICTION, end) + 4),
    });
  }
  return settings;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a) => Math.sqrt(dot(a, a));
const round = (v, digits = 4) => +v.toFixed(digits);

/**
 * Position and rotation quaternion (xyzw) of a Director matrix. Scale is dropped because
 * the Havok vertices already include it. 3ds Max stores a mirrored object as a rotation
 * with all three axes negated, and the vertices follow that too.
 */
function decompose(m) {
  const cols = [m.slice(0, 3), m.slice(4, 7), m.slice(8, 11)];
  const mirror = dot(cross(cols[0], cols[1]), cols[2]) < 0 ? -1 : 1;
  const [x, y, z] = cols.map((c) => c.map((v) => (v * mirror) / length(c)));
  const trace = x[0] + y[1] + z[2];
  let q;
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1);
    q = [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4];
  } else if (x[0] > y[1] && x[0] > z[2]) {
    const s = 2 * Math.sqrt(1 + x[0] - y[1] - z[2]);
    q = [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  } else if (y[1] > z[2]) {
    const s = 2 * Math.sqrt(1 + y[1] - x[0] - z[2]);
    q = [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  } else {
    const s = 2 * Math.sqrt(1 + z[2] - x[0] - y[1]);
    q = [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s];
  }
  return { position: m.slice(12, 15), rotation: q };
}

/** True when every vertex lies behind every face, for either winding. */
function isConvex(vertices, triangles) {
  const v = (i) => vertices.slice(i * 3, i * 3 + 3);
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [v(triangles[t]), v(triangles[t + 1]), v(triangles[t + 2])];
    const n = cross(sub(b, a), sub(c, a));
    const size = length(n);
    if (size < 1e-6) continue;
    let front = 0;
    let behind = 0;
    for (let i = 0; i < vertices.length / 3; i++) {
      const d = dot(sub(v(i), a), n) / size;
      if (d > 0.02) front++;
      if (d < -0.02) behind++;
    }
    if (front && behind) return false;
  }
  return true;
}

// --- config text -------------------------------------------------------------

/** Value of `key = [...]` in the config, as text with balanced brackets. */
function listText(key) {
  const start = config.indexOf('[', config.search(new RegExp(`(^|\\r)${key}\\s*=`)));
  let depth = 0;
  for (let i = start; i < config.length; i++) {
    if (config[i] === '[') depth++;
    if (config[i] === ']' && --depth === 0) return config.slice(start, i + 1);
  }
  throw new Error(`${key} not found in the config text`);
}

// The Blender conversion replaced the special characters in object names. Use the same
// spelling everywhere so bodies, zones and models can be matched by name.
const clean = (name) => name.replace(/['+-]/g, '_').replace(/_+$/, '');

// --- output ------------------------------------------------------------------

const nodes = readNodes(scene);
const surfaces = readSurfaceSettings(havok);
const bodies = [];
for (const [name, { vertices, triangles }] of readBodies(havok)) {
  const node = nodes.get(name);
  const { position, rotation } = decompose(node.matrix);
  const rounded = vertices.map((v) => round(v));
  bodies.push({
    name: clean(name),
    mass: number(node.props.Mass),
    friction: round(surfaces.get(name).friction),
    restitution: round(surfaces.get(name).restitution),
    asleep: node.props.Inactive === '1',
    convex: isConvex(rounded, triangles),
    position: position.map((v) => round(v)),
    rotation: rotation.map((v) => round(v, 6)),
    vertices: rounded,
    triangles,
  });
}

// 'HavocPlane01 is an infinite floor at z = -15, under the tunnels and the canal. It has no
// mesh, so it becomes a slab large enough to cover the map.
{
  const corners = [];
  for (const z of [-10, 0]) for (const y of [-1500, 1500]) for (const x of [-1500, 1500]) corners.push(x, y, z);
  bodies.push({
    name: 'HavocPlane01',
    mass: 0,
    friction: 0.3,
    restitution: 0.3,
    asleep: false,
    convex: true,
    position: [150, -600, -15],
    rotation: [0, 0, 0, 1],
    vertices: corners,
    triangles: [],
  });
}

const view = (name) => ({
  position: nodes.get(name).matrix.slice(12, 15).map((v) => round(v)),
  target: nodes.get(`${name}.Target`).matrix.slice(12, 15).map((v) => round(v)),
  fov: round(nodes.get(name).fov, 3),
});
const sun = nodes.get('LuceSole').matrix.slice(12, 15);
const sunTarget = nodes.get('LuceSole.Target').matrix.slice(12, 15);

const models = {};
for (const [name, node] of nodes) {
  if (node.kind !== 'model') continue;
  const { position, rotation } = decompose(node.matrix);
  models[clean(name)] = { position: position.map((v) => round(v)), rotation: rotation.map((v) => round(v, 6)) };
}

const zones = JSON.parse(listText('zoneList')).map((zone) => zone.map(clean));
const neighbours = JSON.parse(listText('zoneOn'));
const bonuses = [...listText('bonusList').matchAll(/#type:\s*#(\w+),\s*#pos:\s*vector\(([^)]*)\)/g)].map((m) => ({
  type: m[1],
  position: m[2].split(',').map(Number),
}));

const city = {
  bodies,
  models,
  zones,
  neighbours,
  bonuses,
  sun: sub(sun, sunTarget).map((v) => round(v)),
  cameras: { main: view('MainCamera'), crossing: view('CameraPL1'), ending: view('LastCamera') },
};
writeFileSync(OUT, JSON.stringify(city));

console.log(
  `${bodies.length} bodies (${bodies.filter((b) => b.mass > 0).length} movable, ${bodies.filter((b) => !b.convex).length} concave), ` +
    `${zones.length} zones, ${neighbours.length} neighbour lists, ${bonuses.length} pickups`,
);
