// Turns the converted models into what the game draws, and the surfaces it probes.
//
// Everything is baked into world coordinates (feet, Z up) and merged by zone and material,
// so a zone costs a handful of draw calls instead of one per building.

import {
  BufferAttribute, BufferGeometry, DoubleSide, FrontSide, Group, Matrix4, Mesh, MeshBasicMaterial,
  MeshLambertMaterial, Quaternion, Vector3, type Material, type MeshStandardMaterial, type Object3D, type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ACTORS, cityBodies, cleanName, zoneLookup, type BodyData, type CityData, type Surface } from '../sim/city-data';

/** The converted models are at a tenth of game scale, with Y up. */
const TO_WORLD = new Matrix4().makeRotationX(Math.PI / 2).scale(new Vector3(10, 10, 10));
const SKY = 'cielo';

/**
 * The original drew the city from one side only, so a wall is not there when seen from behind.
 * The tunnel to the start relies on that: the outside of its mouth hangs across the exit.
 * These are the exceptions. The original marked trees, fences, wagons, the church and some of
 * the skyline as two-sided. The bridge and the canal road have holes without it.
 */
const TWO_SIDED =
  /^(ChiomaAlbero|_?Staccionata|GraficaStaccionata|VagoneMerci|Chiesazz|Murettazz|SkyLine|GraficaStradaCavalcavia|GraficaStradaCanale)/;

/** Signs that the conversion left facing away from the drivers they are for, by object and material. */
const BACKWARDS_SIGNS = [
  ['Palazzo50', 'BluSX'], ['Alberi01', 'BluDX.001'], ['_Murazz04', 'BluDX'], ['Ponte02', 'Blu'],
];

/** Which car model stands in for each parked car. The city file has one of each kind. */
const PARKED: Record<string, string> = {
  AutoParcC03: 'AutoParcC02', AutoParcC04: 'AutoParcC02', AutoParcC05: 'AutoParcC02',
  AutoParcC06: 'AutoParcC02', AutoParcC07: 'AutoParcC02', AutoParcD02: 'AutoParcD01',
  AutoParcE02: 'AutoParcE01',
};

interface Part {
  geometry: BufferGeometry;
  material: Material;
}

export interface CityScene {
  root: Group;
  sky: Object3D;
  surfaces: Surface[];
  /** Visible model of every movable body, in that body's own coordinates. */
  props: Map<string, Group>;
  /** Models the story moves, in their own coordinates. */
  actors: Map<string, Group>;
  showZones(isVisible: (zone: number) => boolean): void;
}

export function buildCity(world: Object3D, cars: Object3D, data: CityData, anisotropy: number): CityScene {
  const materials = new MaterialSet(anisotropy);
  const zoneOf = zoneLookup(data);
  const movable = new Map(cityBodies(data).filter((b) => b.mass > 0).map((b) => [b.name, b]));

  const objects = new Map<string, Part[]>();
  for (const node of world.children) {
    const name = cleanName(node.name);
    const twoSided = TWO_SIDED.test(name) || name === SKY || movable.has(name) || ACTORS.has(name);
    objects.set(name, partsOf(node, materials, TO_WORLD, false, twoSided));
  }
  addMissingHouse(objects, data);
  for (const [name, material] of BACKWARDS_SIGNS) {
    for (const part of objects.get(name) ?? []) if (part.material.name === material) turnRound(part.geometry);
  }

  // Movable things leave the static city and follow their physics body instead.
  const props = new Map<string, Group>();
  splitBarriers(objects, movable, props);
  for (const [name, body] of movable) {
    const parts = objects.get(name);
    if (parts && !props.has(name)) props.set(name, group(parts, poseOf(body).invert()));
    objects.delete(name);
    if (props.has(name)) continue;
    const model = cars.children.find((c) => c.name === (PARKED[name] ?? name));
    if (model) props.set(name, fitCar(model, body, materials));
  }

  const actors = new Map<string, Group>();
  for (const name of ACTORS) {
    actors.set(name, group(objects.get(name)!, poseOf(data.models[name]).invert()));
    objects.delete(name);
  }

  const sky = group(objects.get(SKY) ?? []);
  sky.renderOrder = -1;
  objects.delete(SKY);

  const surfaces: Surface[] = [];
  const batches = new Map<string, { zone: number; material: Material; geometries: BufferGeometry[] }>();
  for (const [name, parts] of objects) {
    const zone = zoneOf(name);
    for (const { geometry, material } of parts) {
      const count = geometry.getAttribute('position').count;
      surfaces.push({
        name,
        zone,
        vertices: geometry.getAttribute('position').array as Float32Array,
        indices: Uint32Array.from({ length: count }, (_, i) => i),
      });
      const key = `${zone}/${material.uuid}`;
      const batch = batches.get(key) ?? { zone, material, geometries: [] };
      batch.geometries.push(geometry);
      batches.set(key, batch);
    }
  }

  const root = new Group();
  const zones = new Map<number, Group>();
  for (const { zone, material, geometries } of batches.values()) {
    if (!zones.has(zone)) {
      zones.set(zone, new Group());
      root.add(zones.get(zone)!);
    }
    const mesh = new Mesh(mergeGeometries(geometries), material);
    mesh.matrixAutoUpdate = false;
    zones.get(zone)!.add(mesh);
  }

  return {
    root, sky, surfaces, props, actors,
    showZones(isVisible) {
      for (const [zone, zoneGroup] of zones) zoneGroup.visible = isVisible(zone);
      for (const [name, model] of [...props, ...actors]) model.visible = isVisible(zoneOf(name));
    },
  };
}

/** Fits a car model to its physics body. The two share a shape but not an orientation. */
export function fitCar(model: Object3D, body: BodyData, materials: MaterialSet): Group {
  const shape = new Float32Array(body.vertices);
  const target = bounds(shape);
  const size = 10;
  const parts = partsOf(model, materials, new Matrix4(), true);
  const points = mergeGeometries(parts.map((p) => p.geometry)).getAttribute('position').array as Float32Array;

  // Try the four headings, both upright (Z up) and as authored (Y up).
  const fits: { error: number; matrix: Matrix4 }[] = [];
  for (const upright of [true, false]) {
    for (let quarter = 0; quarter < 4; quarter++) {
      const turn = (quarter * Math.PI) / 2;
      const matrix = upright
        ? new Matrix4().makeRotationZ(turn).multiply(new Matrix4().makeRotationX(Math.PI / 2))
        : new Matrix4().makeRotationY(turn);
      matrix.scale(new Vector3(size, size, size));
      const box = bounds(points, matrix);
      const error = box.min.distanceTo(target.min) + box.max.distanceTo(target.max);
      const shift = target.min.clone().add(target.max).sub(box.min).sub(box.max).multiplyScalar(0.5);
      fits.push({ error, matrix: matrix.premultiply(new Matrix4().makeTranslation(shift)) });
    }
  }
  // Many cars are the same size either way round, so close calls go by the shape itself.
  // Some bodies are plain boxes, which cannot tell either: those keep the best size match.
  fits.sort((a, b) => a.error - b.error);
  let best = { matrix: fits[0].matrix, gap: Infinity };
  for (const { error, matrix } of fits) {
    if (error > fits[0].error + 0.5) break;
    const gap = gapBetween(shape, points, matrix);
    if (gap < best.gap - 0.01) best = { matrix, gap };
  }
  return group(parts, best.matrix);
}

/** Average distance from each corner of a shape to the nearest point of a model. */
function gapBetween(shape: Float32Array, points: Float32Array, transform: Matrix4) {
  const placed = new Float32Array(points.length);
  const point = new Vector3();
  for (let i = 0; i < points.length; i += 3) point.fromArray(points, i).applyMatrix4(transform).toArray(placed, i);
  let total = 0;
  for (let i = 0; i < shape.length; i += 3) {
    let nearest = Infinity;
    for (let k = 0; k < placed.length; k += 3) {
      nearest = Math.min(
        nearest,
        (placed[k] - shape[i]) ** 2 + (placed[k + 1] - shape[i + 1]) ** 2 + (placed[k + 2] - shape[i + 2]) ** 2,
      );
    }
    total += Math.sqrt(nearest);
  }
  return (3 * total) / shape.length;
}

/** Converts imported materials to the simple shading the original used. */
export class MaterialSet {
  private made = new Map<string, Material>();

  constructor(private anisotropy: number) {}

  get(source: MeshStandardMaterial, unlit: boolean, twoSided: boolean): Material {
    const key = `${source.uuid}/${unlit}/${twoSided}`;
    const existing = this.made.get(key);
    if (existing) return existing;
    const map: Texture | null = source.map;
    if (map) map.anisotropy = this.anisotropy;
    const options = { map, color: source.color, side: twoSided ? DoubleSide : FrontSide, alphaTest: 0.5 };
    const material = unlit
      ? new MeshBasicMaterial(options)
      : new MeshLambertMaterial({ ...options, flatShading: true });
    material.name = source.name;
    this.made.set(key, material);
    return material;
  }
}

/** The meshes under a node, baked through `transform`. */
function partsOf(node: Object3D, materials: MaterialSet, transform: Matrix4, local = false, twoSided = true): Part[] {
  node.updateMatrixWorld(true);
  const undo = local ? node.matrixWorld.clone().invert() : new Matrix4();
  const unlit = /^(cielo|skyline)/i.test(node.name);
  const parts: Part[] = [];
  node.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    const source: BufferGeometry = child.geometry;
    const plain = new BufferGeometry();
    const count = source.getAttribute('position').count;
    for (const [name, size] of [['position', 3], ['uv', 2]] as const) {
      // Untextured meshes have no uv. Merging needs every mesh to have the same attributes.
      const attribute = source.getAttribute(name);
      const values = new Float32Array(count * size);
      for (let i = 0; attribute && i < count; i++) {
        for (let k = 0; k < size; k++) values[i * size + k] = attribute.getComponent(i, k);
      }
      plain.setAttribute(name, new BufferAttribute(values, size));
    }
    plain.setIndex(source.index);
    const geometry = plain.index ? plain.toNonIndexed() : plain;
    geometry.applyMatrix4(new Matrix4().multiplyMatrices(transform, undo).multiply(child.matrixWorld));
    parts.push({ geometry, material: materials.get(child.material as MeshStandardMaterial, unlit, twoSided) });
  });
  return parts;
}

/** Makes a flat sign readable from its other side. */
function turnRound(geometry: BufferGeometry) {
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const across = Array.from({ length: uv.count }, (_, i) => uv.getX(i));
  const span = Math.min(...across) + Math.max(...across);
  for (let i = 0; i < uv.count; i++) uv.setX(i, span - uv.getX(i));
  // Swapping two corners of each triangle makes it face the other way.
  for (const { array, itemSize } of [position, uv]) {
    for (let i = 0; i < position.count; i += 3) {
      for (let k = 0; k < itemSize; k++) {
        const [a, b] = [(i + 1) * itemSize + k, (i + 2) * itemSize + k];
        [array[a], array[b]] = [array[b], array[a]];
      }
    }
  }
}

function group(parts: Part[], transform = new Matrix4()): Group {
  const result = new Group();
  for (const { geometry, material } of parts) {
    result.add(new Mesh(geometry.clone().applyMatrix4(transform), material));
  }
  return result;
}

function poseOf({ position, rotation }: Pick<BodyData, 'position' | 'rotation'>) {
  return new Matrix4().compose(new Vector3(...position), new Quaternion(...rotation), new Vector3(1, 1, 1));
}

function bounds(points: Float32Array, transform = new Matrix4()) {
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  const point = new Vector3();
  for (let i = 0; i < points.length; i += 3) {
    point.fromArray(points, i).applyMatrix4(transform);
    min.min(point);
    max.max(point);
  }
  return { min, max };
}

/** One house was lost in the conversion. It is the same model as its neighbour. */
function addMissingHouse(objects: Map<string, Part[]>, data: CityData) {
  const source = objects.get('CasazzD01');
  const [from, to] = [data.models.CasazzD01, data.models.CasazzD10];
  if (!source || !from || !to) return;
  const move = poseOf(to).multiply(poseOf(from).invert());
  objects.set('CasazzD10', source.map((p) => ({ ...p, geometry: p.geometry.clone().applyMatrix4(move) })));
}

/** The conversion merged all 19 barriers into one object. Gives each its own triangles back. */
function splitBarriers(objects: Map<string, Part[]>, movable: Map<string, BodyData>, props: Map<string, Group>) {
  const merged = objects.get('Transenna16');
  const barriers = [...movable.values()].filter((b) => b.name.startsWith('Transenna'));
  if (!merged || !barriers.length) return;
  for (const barrier of barriers) props.set(barrier.name, new Group());

  for (const { geometry, material } of merged) {
    const position = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');
    const picked = new Map(barriers.map((b) => [b, { position: [] as number[], uv: [] as number[] }]));
    for (let i = 0; i < position.count; i += 3) {
      const x = (position.getX(i) + position.getX(i + 1) + position.getX(i + 2)) / 3;
      const y = (position.getY(i) + position.getY(i + 1) + position.getY(i + 2)) / 3;
      const distance = (b: BodyData) => Math.hypot(b.position[0] - x, b.position[1] - y);
      const nearest = barriers.reduce((a, b) => (distance(b) < distance(a) ? b : a));
      const out = picked.get(nearest)!;
      for (let v = i; v < i + 3; v++) {
        out.position.push(position.getX(v), position.getY(v), position.getZ(v));
        out.uv.push(uv.getX(v), uv.getY(v));
      }
    }
    for (const [barrier, values] of picked) {
      if (!values.position.length) continue;
      const part = new BufferGeometry();
      part.setAttribute('position', new BufferAttribute(new Float32Array(values.position), 3));
      part.setAttribute('uv', new BufferAttribute(new Float32Array(values.uv), 2));
      part.applyMatrix4(poseOf(barrier).invert());
      props.get(barrier.name)!.add(new Mesh(part, material));
    }
  }
  objects.delete('Transenna16');
}

/** Wireframe of the collision bodies, for checking them against the visible city. */
export function buildCollisionView(data: CityData): Group {
  const view = new Group();
  const material = new MeshBasicMaterial({ color: 0x00ff88, wireframe: true });
  for (const body of cityBodies(data)) {
    if (!body.triangles.length) continue; // the floor under the map
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(body.vertices), 3));
    geometry.setIndex(body.triangles);
    view.add(new Mesh(geometry.applyMatrix4(poseOf(body)), material));
  }
  return view;
}
