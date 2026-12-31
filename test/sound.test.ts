import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EngineSound, type EngineInput } from '../src/audio/engine-sound';
import { FILES } from '../src/audio/recordings';

const LENGTH = 2;

/** Runs the engine for a number of frames and lists what it switched to. */
function listen(engine: EngineSound, input: Partial<EngineInput>, frames: number) {
  const cues = [];
  for (let i = 0; i < frames; i++) {
    const cue = engine.update({ throttle: 0, speed: 0, airborne: false, ...input });
    if (cue) cues.push(cue);
  }
  return cues;
}
const names = (cues: { sound: string }[]) => cues.map((c) => c.sound);

describe('engine sound', () => {
  it('idles, then works up through the gears as each recording runs out', () => {
    const engine = new EngineSound(() => LENGTH);
    expect(names(listen(engine, {}, 200))).toEqual(['idle']);
    expect(names(listen(engine, { throttle: 1, speed: 10 }, 400)))
      .toEqual(['gear-1', 'gear-2', 'gear-3', 'gear-4', 'gear-5', 'full-throttle']);
  });

  it('changes up early at speed, and picks a gear to suit when the throttle returns', () => {
    const engine = new EngineSound(() => LENGTH);
    expect(names(listen(engine, { throttle: 1, speed: 45 }, 12))).toEqual(['idle', 'gear-1', 'gear-2', 'gear-3']);
    listen(engine, { throttle: 1, speed: 45 }, 6);
    expect(names(listen(engine, { speed: 40 }, 5))).toEqual(['slow-down']);
    expect(names(listen(engine, { throttle: 1, speed: 35 }, 5))).toEqual(['gear-3']);
  });

  it('slows down for less time from a higher gear', () => {
    const slowDownFrom = (speed: number, frames: number) => {
      const engine = new EngineSound(() => LENGTH);
      listen(engine, { throttle: 1, speed }, frames);
      return listen(engine, { speed }, 5)[0];
    };
    expect(slowDownFrom(10, 6)).toEqual({ sound: 'slow-down', from: expect.closeTo(0.4) });
    expect(slowDownFrom(35, 12)).toEqual({ sound: 'slow-down', from: expect.closeTo(1.2) });
  });

  it('reverses only once the car has stopped, and races in the air', () => {
    const engine = new EngineSound(() => LENGTH);
    expect(names(listen(engine, { throttle: -1, speed: 5 }, 10))).toEqual(['idle']);
    expect(names(listen(engine, { throttle: -1, speed: -1 }, 100))).toEqual(['reverse']);
    expect(names(listen(engine, { throttle: 1, airborne: true }, 100))).toEqual(['wheel-spin', 'over-rev']);
    expect(names(listen(engine, { throttle: 1, speed: 20 }, 3))).toEqual(['gear-2']);
  });
});

it('has a file for every recording', () => {
  const missing = FILES.filter((file) => !existsSync(new URL(`../public/assets/sounds/${file}`, import.meta.url)));
  expect(missing).toEqual([]);
});
