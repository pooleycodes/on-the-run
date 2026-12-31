import { readFileSync } from 'node:fs';
import { Quaternion, Vector3 } from 'three';
import { expect, test } from 'vitest';
import { FUEL_MAX } from '../src/sim/constants';
import { loadGame, removeRivals } from './load-city';

/** Two laps and the final stretch, recorded from a real run of the original's route. */
const route: [number, number][] = JSON.parse(readFileSync(new URL('./route.json', import.meta.url), 'utf8'));

test('the recorded two-lap route plays the whole story and gets away', async () => {
  const game = await loadGame();
  removeRivals(game);
  const { car } = game;
  const zones = new Set<number>();
  const steps = new Set<string>();
  let next = 0;
  let stuck = 0;
  let reversing = 0;
  let lastStuckAt = -1;
  let skipped = 0;
  let noGround = 0;
  let longestDrop = 0;

  for (let frame = 0; frame < 20_000 && next < route.length; frame++) {
    // This is about the city, and the driver is too slow to make the fuel last.
    game.run.fuel = FUEL_MAX;
    steps.add(game.story.step);
    if (game.story.isDecided) break;
    if (game.story.isCutscene) {
      game.frame({ forward: false, backward: false, left: false, right: false, brake: false });
      continue;
    }
    const [x, y] = route[next];
    const to = new Vector3(x - car.position.x, y - car.position.y, 0);
    if (to.length() < 12) {
      next++;
      stuck = 0;
      continue;
    }
    const forward = new Vector3(1, 0, 0).applyQuaternion(car.rotation);
    const turn = Math.atan2(forward.x * to.y - forward.y * to.x, forward.x * to.x + forward.y * to.y);
    const limit = Math.abs(turn) > 0.9 ? 9 : Math.abs(turn) > 0.4 ? 16 : 26;
    const slow = car.speed > limit;
    if (reversing > 0) {
      reversing--;
      game.frame({ forward: false, backward: true, left: turn < 0, right: turn > 0, brake: false });
    } else {
      game.frame({ forward: !slow, backward: false, left: turn > 0.06, right: turn < -0.06, brake: slow });
      stuck = Math.abs(car.speed) < 1.5 ? stuck + 1 : stuck;
    }

    zones.add(game.city.zone);
    noGround = car.ground === 'air' ? noGround + 1 : 0;
    longestDrop = Math.max(longestDrop, noGround);

    if (stuck > 25) {
      // This driver cannot plan around houses. A second failure moves it on.
      if (lastStuckAt === next) {
        const [ax, ay] = route[Math.min(next + 1, route.length - 1)];
        const angle = Math.atan2(ay - y, ax - x);
        car.place(new Vector3(x, y, car.position.z + 1.5), new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle));
        skipped++;
        next++;
      } else reversing = 30;
      lastStuckAt = next;
      stuck = 0;
    }
  }

  for (let i = 0; i < 450 && !game.run.ending; i++) {
    steps.add(game.story.step);
    game.frame({ forward: false, backward: false, left: false, right: false, brake: false });
  }

  expect(next).toBeGreaterThan(route.length - 6);
  expect([...steps]).toEqual([
    'red light', 'first lap', 'first gates closing', 'first gates shut', 'first gates opening',
    'second lap', 'truck', 'final stretch', 'last gates closing', 'escaping', 'last train',
  ]);
  expect(game.run.ending).toBe('escaped');
  expect(car.position.x).toBeGreaterThan(975); // clear of the tracks
  // Usually 1 or 2, but tiny changes send this driver into different corners.
  expect(skipped).toBeLessThanOrEqual(6);
  expect(longestDrop).toBeLessThan(30);
  expect(zones.size).toBeGreaterThanOrEqual(16);
}, 40_000);
