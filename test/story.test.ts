import { Quaternion, Vector3 } from 'three';
import { beforeAll, beforeEach, expect, test } from 'vitest';
import type { Game } from '../src/sim/game';
import type { Controls } from '../src/sim/player-car';
import { loadGame, removeRivals } from './load-city';

const idle: Controls = { forward: false, backward: false, left: false, right: false, brake: false };
const EAST = new Quaternion();
let game: Game;

const drive = (frames: number, keys: Partial<Controls> = {}) => {
  for (let i = 0; i < frames; i++) game.frame({ ...idle, ...keys });
};
const placePlayer = (x: number, y: number, zone: number, heading = EAST) => {
  game.city.setZone(zone);
  game.car.place(new Vector3(x, y, 0.3), heading);
  drive(1);
};
/** Shuts the first gates, comes out of the tunnel and watches them open. */
const openFirstCrossing = () => {
  placePlayer(-96, -1284, 11);
  drive(125);
  placePlayer(-62, -1051, 1);
  drive(125);
};

beforeAll(async () => {
  game = await loadGame();
  removeRivals(game);
});
beforeEach(() => {
  game.reset();
  drive(2);
});

test('the first crossing is walled off until its gates have opened', () => {
  placePlayer(0, -1284, 11);
  drive(120, { forward: true });
  expect(game.car.position.x).toBeLessThan(45);

  game.reset();
  drive(2);
  openFirstCrossing();
  expect(game.story.step).toBe('second lap');
  placePlayer(0, -1284, 11);
  drive(120, { forward: true });
  expect(game.car.position.x).toBeGreaterThan(90);
});

test('the gates shut first, and the world waits while they open', () => {
  placePlayer(-96, -1284, 11);
  expect(game.story.step).toBe('first gates closing');
  drive(125);
  expect(game.story.gates.first).toBe(1);

  placePlayer(-62, -1051, 1);
  expect(game.story.isCutscene).toBe(true);
  const { fuel, frames } = game.run;
  const before = game.car.position.clone();
  drive(60, { forward: true });
  expect(game.car.position).toEqual(before);
  expect([game.run.fuel, game.run.frames]).toEqual([fuel, frames]);
  expect(game.view.fov).not.toBe(game.camera.fov);
  drive(65);
  expect(game.story.gates.first).toBe(0);
  expect(game.city.zone).toBe(1);
  expect(game.view).toBe(game.camera);
});

test('the truck pulls across the junction', () => {
  openFirstCrossing();
  const truck = game.city.movable.get('Camion')!;
  const start = truck.translation().y;
  placePlayer(121, -1285, 11);
  expect(game.story.step).toBe('truck');
  drive(150, { brake: true });
  expect(truck.translation().y).toBeCloseTo(start - 12, 0);
  expect(game.story.step).toBe('final stretch');
  game.reset();
  expect(truck.translation().y).toBeCloseTo(start, 1);
});

test('missing the last gates loses, and the wall keeps the car off the tracks', () => {
  game.story.step = 'final stretch';
  placePlayer(830, 176, 14);
  expect(game.story.step).toBe('last gates closing');
  drive(152);
  expect(game.story.step).toBe('trapped');
  const { x } = game.car.position;
  drive(60, { forward: true });
  expect(game.car.position.x - x).toBeLessThan(1);
  drive(335);
  expect(game.run.ending).toBe('trapped');
  // The camera has moved to its place beside the crossing.
  expect(game.view.position.distanceTo(new Vector3(864.68, 122.57, 18.92))).toBeLessThan(0.1);
});

test('once away, nothing more can wreck the car or use fuel', () => {
  game.story.step = 'final stretch';
  placePlayer(830, 176, 14);
  drive(110, { forward: true });
  expect(game.story.isDecided).toBe(true);
  game.run.body = 1;
  const { fuel } = game.run;
  drive(420, { forward: true });
  expect(game.run.ending).toBe('escaped');
  expect(game.run.fuel).toBe(fuel);
  expect(game.car.position.x).toBeGreaterThan(975);
  expect(game.car.position.z).toBeGreaterThan(-1); // not off the end of the road
});
