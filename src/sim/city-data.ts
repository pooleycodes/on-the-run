// Shape of public/assets/city.json, written by tools/extract-physics.mjs.

export type Triple = [number, number, number];
export type Quad = [number, number, number, number];

export interface BodyData {
  name: string;
  /** Zero means the body never moves. */
  mass: number;
  friction: number;
  restitution: number;
  asleep: boolean;
  convex: boolean;
  position: Triple;
  rotation: Quad;
  vertices: number[];
  triangles: number[];
}

export interface CityData {
  bodies: BodyData[];
  models: Record<string, { position: Triple; rotation: Quad }>;
  /** Object names per zone. Zone numbers in names start at 1. */
  zones: string[][];
  /** For each zone, the numbers of the zones that stay visible with it. */
  neighbours: number[][];
  bonuses: { type: string; position: Triple }[];
  sun: Triple;
  cameras: Record<'main' | 'crossing' | 'ending', { position: Triple; target: Triple; fov: number }>;
}

/** A visible object, in world coordinates. Ground checks and the camera use these. */
export interface Surface {
  name: string;
  /** Zone number, or 0 when the object is always present. */
  zone: number;
  vertices: Float32Array;
  indices: Uint32Array;
}

/** Same spelling as `clean` in tools/extract-physics.mjs. */
export const cleanName = (name: string) => name.replace(/['+-]/g, '_').replace(/_+$/, '');

export function zoneLookup(data: CityData): (name: string) => number {
  const zones = new Map<string, number>();
  data.zones.forEach((names, i) => names.forEach((name) => zones.set(name, i + 1)));
  // The conversion split a few objects and gave the extra parts a three-digit suffix.
  return (name) => zones.get(name) ?? zones.get(name.replace(/\d{3}$/, '')) ?? 0;
}

export const PLAYER = 'AutoPlayer';
const RIVALS = ['FurgoneCPU', 'JeepCPU01', 'JeepCPU02'];
/** Left out for now: the level-crossing walls the story controls. */
const LATER = ['?Ipercubo01', '?Ipercubo02'];
const NOT_CITY = new Set([PLAYER, ...RIVALS, ...LATER]);

/** Everything except the cars that drive themselves or are driven. */
export const cityBodies = (data: CityData) => data.bodies.filter((body) => !NOT_CITY.has(body.name));
