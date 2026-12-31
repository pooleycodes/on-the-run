import { readFileSync } from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { ACTORS, cleanName, zoneLookup, type CityData, type Surface } from '../src/sim/city-data';
import { Game } from '../src/sim/game';

const asset = (name: string) => new URL(`../public/assets/${name}`, import.meta.url).pathname;

/** The same surfaces the browser builds from world.glb, minus the re-created missing houses. */
async function loadSurfaces(data: CityData): Promise<Surface[]> {
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(asset('world.glb'));
  const zoneOf = zoneLookup(data);
  const movable = new Set(data.bodies.filter((b) => b.mass > 0).map((b) => b.name));
  const surfaces: Surface[] = [];
  for (const node of doc.getRoot().getDefaultScene()!.listChildren()) {
    const name = cleanName(node.getName().replace('.', ''));
    if (name === 'cielo' || movable.has(name) || ACTORS.has(name)) continue;
    const m = node.getWorldMatrix();
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      const p = primitive.getAttribute('POSITION')!.getArray()!;
      const vertices = new Float32Array(p.length);
      for (let i = 0; i < p.length; i += 3) {
        const at = (r: number) => 10 * (m[r] * p[i] + m[4 + r] * p[i + 1] + m[8 + r] * p[i + 2] + m[12 + r]);
        vertices.set([at(0), -at(2), at(1)], i);
      }
      surfaces.push({ name, zone: zoneOf(name), vertices, indices: new Uint32Array(primitive.getIndices()!.getArray()!) });
    }
  }
  return surfaces;
}

/** Takes the rivals out, for tests that are about something else. */
export function removeRivals(game: Game) {
  for (const { body } of game.rivals.splice(0)) body.setEnabled(false);
}

export async function loadGame(): Promise<Game> {
  await RAPIER.init();
  const data: CityData = JSON.parse(readFileSync(asset('city.json'), 'utf8'));
  const game = new Game(data, await loadSurfaces(data));
  game.story.startDelay = 0; // most tests want to drive straight away
  return game;
}
