import { Quaternion, Vector3 } from 'three';
import { beforeAll, beforeEach, expect, test } from 'vitest';
import type { Controls } from '../src/sim/player-car';
import type { Game } from '../src/sim/game';
import { loadGame } from './load-city';

const idle: Controls = { forward: false, backward: false, left: false, right: false, brake: false };
const Z = new Vector3(0, 0, 1);
let game: Game;

const drive = (frames: number, keys: Partial<Controls> = {}) => {
  for (let i = 0; i < frames; i++) game.frame({ ...idle, ...keys });
};
const heading = () => {
  const forward = new Vector3(1, 0, 0).applyQuaternion(game.car.rotation);
  return Math.atan2(forward.y, forward.x);
};

beforeAll(async () => {
  game = await loadGame();
});
beforeEach(() => {
  game.reset();
  drive(30);
});

test('rests on the road at the traffic light', () => {
  expect(game.car.groundName).toBe('GraficaStradaZona01');
  expect(Math.abs(game.car.height)).toBeLessThan(0.05);
  expect(Math.abs(game.car.speed)).toBeLessThan(0.1);
});

test('approaches the top speed the original forces allow', () => {
  drive(75, { forward: true });
  // Engine against script drag and Havok drag settles at 45.5 ft/s.
  expect(game.car.speed).toBeGreaterThan(38);
  expect(game.car.speed).toBeLessThan(46);
});

test('left turns left, and reversing swaps the direction', () => {
  drive(30, { forward: true });
  const before = heading();
  drive(8, { forward: true, left: true });
  expect(heading()).toBeGreaterThan(before + 0.2);

  game.reset();
  drive(60, { backward: true });
  const reversing = heading();
  drive(8, { backward: true, left: true });
  expect(heading()).toBeLessThan(reversing - 0.1);
});

test('the handbrake turns harder than steering, the same way', () => {
  drive(40, { forward: true });
  const before = heading();
  drive(12, { backward: true, right: true });
  expect(heading()).toBeLessThan(before - 0.6);
});

test('the brake stops the car', () => {
  drive(40, { forward: true });
  drive(60, { brake: true });
  expect(Math.abs(game.car.speed)).toBeLessThan(1);
});

test('a flipped car is put back on its wheels', () => {
  const { position } = game.car;
  game.car.place(position.clone().add(new Vector3(0, 0, 2)), new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI));
  drive(90);
  expect(Z.clone().applyQuaternion(game.car.rotation).z).toBeGreaterThan(0.95);
});

test('barriers get knocked over', () => {
  const barrier = game.city.movable.get('Transenna03')!;
  const before = { ...barrier.translation() };
  game.city.setZone(12);
  game.car.place(new Vector3(608, before.y, 0.3), new Quaternion());
  drive(60, { forward: true });
  const after = barrier.translation();
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(2);
});
