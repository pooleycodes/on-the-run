import { Euler, Quaternion, Vector3 } from 'three';
import { beforeAll, beforeEach, expect, test } from 'vitest';
import type { Game } from '../src/sim/game';
import type { Controls } from '../src/sim/player-car';
import type { Rival } from '../src/sim/rivals/rival';
import { loadGame } from './load-city';

const idle: Controls = { forward: false, backward: false, left: false, right: false, brake: false };
const NORTH = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
const SOUTH = NORTH.clone().invert();
let game: Game;

const drive = (frames: number, keys: Partial<Controls> = {}, each?: () => void) => {
  for (let i = 0; i < frames; i++) {
    game.frame({ ...idle, ...keys });
    each?.();
  }
};
/** Puts the player somewhere, with that part of the city loaded. */
const placePlayer = (x: number, y: number, z: number, zone: number, heading = NORTH) => {
  game.city.setZone(zone);
  game.car.place(new Vector3(x, y, z), heading);
  game.camera.reset();
};
const distance = (rival: Rival) => rival.position.distanceTo(game.car.position);

beforeAll(async () => {
  game = await loadGame();
});
beforeEach(() => game.reset());

test('nobody moves until the light turns green', () => {
  game.story.startDelay = 3;
  const cars = [game.car, ...game.rivals];
  const before = cars.map((c) => c.position.clone());
  drive(85, { forward: true });
  cars.forEach((c, i) => expect(c.position.distanceTo(before[i])).toBeLessThan(1));
  expect(game.run.fuel).toBe(4000);
  expect(game.run.frames).toBe(0);
  drive(35, { forward: true });
  expect(game.car.position.distanceTo(before[0])).toBeGreaterThan(5);
  expect(game.van.position.distanceTo(before[1])).toBeGreaterThan(5);
  game.story.startDelay = 0;
});

test('the van chases and rams a parked player', () => {
  drive(1, { brake: true });
  drive(240);
  expect(game.run.body).toBeLessThan(100);
  expect(distance(game.van)).toBeLessThan(40);
});

test('a van that lost the player reappears on their trail, out of view', () => {
  drive(1, { forward: true });
  // Strand it across town, behind plenty of buildings.
  game.van.body.setTranslation({ x: -696, y: -1206, z: -14 }, true);
  let jump = 0;
  let seen = false;
  const last = game.van.position.clone();
  drive(150, { forward: true }, () => {
    if (game.van.position.distanceTo(last) > 100) {
      jump++;
      seen ||= !game.camera.isOutOfView(game.van.position, 0);
    }
    last.copy(game.van.position);
  });
  expect(jump).toBeGreaterThan(0);
  expect(seen).toBe(false);
  expect(distance(game.van)).toBeLessThan(120);
});

test('the first jeep drops off the flyover, then later pulls up from behind', () => {
  expect(game.ramJeep.position.z).toBeGreaterThan(14);
  drive(1, { brake: true });
  expect(game.ramJeep.state).toBe('flyover');
  placePlayer(-17, -815, 0.5, 2);
  drive(2);
  expect(game.ramJeep.state).toBe('chasing');

  // Leave it behind for good, and it comes back alongside once the player is moving.
  placePlayer(-12, -997, 0.5, 1);
  game.ramJeep.body.setTranslation({ x: -446, y: -1295, z: 0.5 }, true);
  const states = new Set<string>();
  for (let i = 0; i < 40 && !states.has('pulling up'); i++) {
    placePlayer(-12, -997, 0.5, 1);
    drive(45, { forward: true }, () => states.add(game.ramJeep.state));
    game.run.body = 100;
  }
  expect(states).toContain('garage');
  expect(states).toContain('pulling up');
});

test('every hiding place holds the jeep where it was put', () => {
  drive(1, { brake: true });
  for (let spot = 0; spot < 9; spot++) {
    game.ambushJeep.hideAt(spot);
    const { body, position } = game.ambushJeep;
    const start = position.clone();
    for (let i = 0; i < 30; i++) game.city.step([body]);
    const now = body.translation();
    // The last one starts against a wall, which nudges it clear.
    expect(Math.hypot(now.x - start.x, now.y - start.y), game.ambushJeep.spotName).toBeLessThan(1.5);
    expect(Math.abs(now.z - start.z), game.ambushJeep.spotName).toBeLessThan(1.5);
  }
});

test('the ambusher strikes, gives up, and moves on to the square', () => {
  const jeep = game.ambushJeep;
  drive(1, { brake: true });
  expect(jeep.spotName).toBe('side street');
  placePlayer(-501, -719, 7, 5);
  drive(2);
  expect(jeep.state).toBe('chasing');
  placePlayer(-446, -935, 0.5, 7);
  drive(45);
  expect(jeep.state).toBe('leaving');
  // Out of sight for long enough, it hides again further along.
  for (let i = 0; i < 20 && jeep.spotName !== 'square'; i++) {
    placePlayer(-478, -1040, 0.5, 8, SOUTH);
    game.run.body = 100;
    drive(30);
  }
  expect(jeep.spotName).toBe('square');
});

test('rivals stay upright and in the city during a rough drive', () => {
  drive(1200, { forward: true }, () => {
    game.run.body = 100;
    for (const rival of game.rivals) {
      const tilt = new Euler().setFromQuaternion(rival.rotation, 'ZYX');
      expect(Math.max(Math.abs(tilt.x), Math.abs(tilt.y))).toBeLessThan(1.2);
      expect(rival.position.z).toBeGreaterThan(-20);
      expect(rival.position.z).toBeLessThan(60);
    }
  });
});

test('restart puts the rivals back', () => {
  const start = game.rivals.map((r) => r.position.clone());
  drive(300, { forward: true });
  game.reset();
  game.rivals.forEach((r, i) => expect(r.position.distanceTo(start[i])).toBeLessThan(0.01));
  expect([game.van.state, game.ramJeep.state, game.ambushJeep.state]).toEqual(['lost', 'flyover', 'waiting']);
});
