import { Quaternion, Vector3 } from 'three';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { Game } from '../src/sim/game';
import type { Controls } from '../src/sim/player-car';
import { Run } from '../src/sim/run';
import { loadGame, removeRivals } from './load-city';

describe('rules', () => {
  const hit = (run: Run, name: string, speed: number, climb = 0, upsideDown = false) =>
    run.hit([{ name, speed }], climb, upsideDown);

  test('rivals hurt ten times more than walls', () => {
    const run = new Run();
    hit(run, 'Palazzo07', 10);
    expect(run.body).toBe(98);
    hit(run, 'JeepCPU01', 10);
    expect(run.body).toBe(78);
  });

  test('the road only hurts after a real drop', () => {
    const run = new Run();
    hit(run, '_StradaZona02', 5, -3);
    expect(run.body).toBe(100);
    hit(run, '_StradaZona02', 5, -12);
    expect(run.body).toBe(99);
  });

  test('ignored contacts do not hide a real one in the same frame', () => {
    const run = new Run();
    run.hit([{ name: '_StradaZona02', speed: 2 }, { name: 'Palazzo07', speed: 10 }], 0, false);
    expect(run.body).toBe(98);
  });

  test('each flip hurts once', () => {
    const run = new Run();
    hit(run, '_StradaZona02', 5, 0, true);
    hit(run, '_StradaZona02', 5, 0, true);
    expect(run.body).toBe(88);
    run.hit([], 0, false);
    hit(run, '_StradaZona02', 5, 0, true);
    expect(run.body).toBe(76);
  });

  test('pickups fill up but never past full', () => {
    const run = new Run();
    run.fuel = 1000;
    run.body = 30;
    run.collect('fuel');
    run.collect('repair');
    expect([run.fuel, run.body]).toEqual([1500, 70]);
    run.collect('repair');
    expect(run.body).toBe(100);
    expect(run.score).toBe(1500 + 100 * 2 + 121 * 3);
  });

  test('the car skin gets worse with damage', () => {
    const run = new Run();
    const skins = [100, 60, 30, 5].map((body) => ((run.body = body), run.skin));
    expect(skins).toEqual([3, 2, 1, 0]);
  });
});

describe('in the city', () => {
  const idle: Controls = { forward: false, backward: false, left: false, right: false, brake: false };
  let game: Game;
  const drive = (frames: number, keys: Partial<Controls> = {}) => {
    for (let i = 0; i < frames; i++) game.frame({ ...idle, ...keys });
  };

  beforeAll(async () => {
    game = await loadGame();
    removeRivals(game);
  });
  beforeEach(() => {
    game.reset();
    drive(30);
  });

  test('only the throttle uses fuel, one unit a frame', () => {
    expect(game.run.fuel).toBe(4000);
    drive(20, { forward: true });
    expect(game.run.fuel).toBe(3980);
    drive(20, { brake: true });
    drive(20, { forward: true, backward: true });
    expect(game.run.fuel).toBe(3980);
  });

  test('driving along the road does no damage', () => {
    drive(60, { forward: true });
    expect(game.run.body).toBe(100);
  });

  test('an empty tank ends the run and the car brakes', () => {
    drive(40, { forward: true });
    game.run.fuel = 0;
    drive(60, { forward: true });
    expect(game.run.ending).toBe('out of fuel');
    expect(Math.abs(game.car.speed)).toBeLessThan(1);
  });

  test('driving into a wall does damage that depends on speed', () => {
    const crash = (runUp: number) => {
      game.reset();
      drive(20);
      const { position } = game.car;
      // Face the buildings beside the start.
      game.car.place(position.clone(), new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0));
      drive(runUp, { forward: true });
      drive(60);
      return 100 - game.run.body;
    };
    expect(crash(60)).toBeGreaterThan(crash(8));
  });

  test('a wrecked car freezes the game until restart', () => {
    game.run.body = 1;
    game.run.hit([{ name: 'Palazzo07', speed: 10 }], 0, false);
    expect(game.run.ending).toBe('wrecked');
    const before = game.car.position.clone();
    drive(30, { forward: true });
    expect(game.car.position).toEqual(before);
    game.reset();
    drive(30, { forward: true });
    expect(game.run.ending).toBeNull();
    expect(game.car.position.distanceTo(before)).toBeGreaterThan(5);
  });

  test('every pickup can be collected once', () => {
    expect(game.pickups.total).toEqual({ fuel: 34, repair: 28 });
    for (const { position } of game.pickups.all) {
      game.car.place(position.clone(), new Quaternion());
      drive(1);
      drive(1);
    }
    expect(game.run.collected).toEqual({ fuel: 34, repair: 28 });
  });

  test('restart puts pickups and knocked-over objects back', () => {
    const barrier = game.city.movable.get('Transenna03')!;
    const start = { ...barrier.translation() };
    game.city.setZone(12);
    game.car.place(new Vector3(608, start.y, 0.3), new Quaternion());
    drive(60, { forward: true });
    game.pickups.all[0].taken = true;
    game.reset();
    const now = barrier.translation();
    expect(Math.hypot(now.x - start.x, now.y - start.y, now.z - start.z)).toBeLessThan(0.01);
    expect(game.pickups.all.every((p) => !p.taken)).toBe(true);
    expect(game.run.fuel).toBe(4000);
  });
});
