import { Quaternion, Vector3 } from 'three';
import { beforeAll, beforeEach, expect, test } from 'vitest';
import type { Controls } from '../src/sim/player-car';
import type { Game } from '../src/sim/game';
import { readStick } from '../src/touch';
import { loadGame, removeRivals } from './load-city';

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
  removeRivals(game);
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

test('the thumb stick steers in proportion, and matches the keys at full push', () => {
  const turnWith = (keys: Partial<Controls>) => {
    game.reset();
    drive(40, { forward: true });
    const before = heading();
    drive(15, { forward: true, ...keys });
    return before - heading();
  };
  const [slight, full, key] = [turnWith({ steer: 0.3 }), turnWith({ steer: 1 }), turnWith({ right: true })];
  expect(slight).toBeGreaterThan(0.05);
  expect(slight).toBeLessThan(full * 0.6);
  expect(full).toBeCloseTo(key, 5);
});

test('the thumb stick drives forward unless it is pulled down', () => {
  expect(readStick(0.1, 0.1)).toEqual({ forward: false, backward: false, steer: 0 });
  expect(readStick(0, 1)).toMatchObject({ forward: true, backward: false });
  expect(readStick(1, 0)).toEqual({ forward: true, backward: false, steer: 1 });
  expect(readStick(-1, 0).steer).toBe(-1);
  expect(readStick(0, -1)).toMatchObject({ forward: false, backward: true });
  expect(readStick(0.1, 1).steer).toBeCloseTo(0);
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

test('the flat tunnel floor is never mistaken for a wall', () => {
  // Rapier did that now and then with the original floor, a box 3000 feet wide.
  const west = new Quaternion().setFromAxisAngle(Z, Math.PI);
  let worstKick = 0;
  for (const lane of [-1205, -1206, -1207, -1208, -1209]) {
    game.reset();
    game.city.setZone(18);
    game.car.place(new Vector3(-400, lane, -14.9), west);
    drive(10);
    for (let i = 0; i < 160; i++) {
      drive(1, { forward: true, left: i % 40 < 2, right: i % 40 >= 20 && i % 40 < 22 });
      worstKick = Math.max(worstKick, Math.abs(game.car.body.linvel().z));
    }
    expect(game.car.position.x).toBeLessThan(-550); // got well down the tunnel
  }
  expect(worstKick).toBeLessThan(1);
});

test('a hard landing on the street does damage, and so does a tunnel wall', () => {
  // Both are meshes, which report their contacts differently from the simpler shapes.
  const { car } = game;
  car.place(car.position.clone().setZ(12), car.rotation.clone());
  drive(40);
  expect(car.height).toBeLessThan(0.1);
  expect(game.run.body).toBeLessThan(100);

  game.reset();
  game.city.setZone(18);
  car.place(new Vector3(-450, -1207, -14.9), new Quaternion().setFromAxisAngle(Z, Math.PI));
  drive(60, { forward: true });
  expect(game.run.body).toBe(100);
  drive(25, { forward: true, left: true });
  expect(game.run.body).toBeLessThan(100);
});

test('the car sits level on the tunnel floor after hitting the walls', () => {
  const { car } = game;
  for (const angle of [-0.5, -0.25, 0.25, 0.5]) {
    game.reset();
    game.city.setZone(18);
    car.place(new Vector3(-450, -1207, -14.9), new Quaternion().setFromAxisAngle(Z, Math.PI + angle));
    drive(50, { forward: true });
    drive(20, { backward: true });
    drive(30, { forward: true, left: angle < 0, right: angle > 0 });
    drive(40);
    expect(new Vector3(0, 0, 1).applyQuaternion(car.rotation).z).toBeGreaterThan(0.995); // within 6 degrees
  }
});
