// Which engine recording to play: a port of soundController from DriveHuman.ls.
//
// The original never bends the pitch. It has a recording of the car pulling away in each
// gear and one of it slowing down, and cuts between them as the speed changes. Its rules
// for grass are left out, because no surface in the game ever counted as grass.

import { FRAMES_PER_SECOND } from '../sim/constants';

const GEARS = ['gear-1', 'gear-2', 'gear-3', 'gear-4', 'gear-5'] as const;
type Gear = (typeof GEARS)[number];
export type EngineSoundName = Gear | 'idle' | 'full-throttle' | 'slow-down' | 'reverse' | 'wheel-spin' | 'over-rev';

/** Above these speeds the next gear takes over. It also does so when the recording runs out. */
const TOP_SPEED = [17, 28, 41, 55];
/** How much of the slowing down to play when letting go in each gear. */
const SLOW_DOWN = [0.8, 0.6, 0.4, 0.2, 1];
/** Seconds before the end of a recording when the next one may start. */
const OVERLAP = 0.15;
/** Frames before the sound may change again. */
const SETTLE = 2;

export interface EngineInput {
  /** 1 forwards, -1 backwards, 0 off. */
  throttle: number;
  speed: number;
  airborne: boolean;
}

export interface Cue {
  sound: EngineSoundName;
  /** Seconds into the recording to start at. */
  from: number;
}

export class EngineSound {
  private playing: EngineSoundName | null = null;
  /** Seconds into the current recording. */
  private position = 0;
  private settling = 0;

  constructor(private lengthOf: (sound: EngineSoundName) => number) {}

  reset() {
    this.playing = null;
  }

  /** Runs once a game frame. Returns what to switch to, or null to leave the sound alone. */
  update(input: EngineInput): Cue | null {
    if (!this.playing) return this.start('idle');
    this.position += 1 / FRAMES_PER_SECOND;
    if (this.settling > 0) {
      this.settling--;
      return null;
    }
    return input.airborne ? this.inTheAir(input) : this.onTheGround(input);
  }

  private inTheAir({ throttle }: EngineInput): Cue | null {
    switch (this.playing) {
      case 'idle':
        return throttle ? this.start('wheel-spin') : null;
      case 'over-rev':
        return throttle ? null : this.start('slow-down');
      case 'wheel-spin':
        if (!throttle) return this.start('slow-down', this.position / this.lengthOf('wheel-spin'));
        return this.isEnding ? this.start('over-rev') : null;
      case 'slow-down':
        if (throttle) return this.start('wheel-spin');
        return this.isEnding ? this.start('idle') : null;
      default:
        return this.start(throttle ? 'wheel-spin' : 'slow-down');
    }
  }

  private onTheGround({ throttle, speed }: EngineInput): Cue | null {
    const backwards = throttle < 0 && speed <= 0;
    switch (this.playing) {
      case 'idle':
        if (throttle > 0) return this.start('gear-1');
        return backwards ? this.start('reverse') : null;
      case 'reverse':
        if (throttle > 0) return this.start('gear-1');
        return throttle ? null : this.start('idle');
      case 'full-throttle':
        return throttle > 0 ? null : this.start('slow-down');
      case 'wheel-spin':
      case 'over-rev':
        return this.start(throttle ? gearFor(speed) : 'slow-down');
      case 'slow-down':
        if (throttle > 0) return this.start(gearFor(speed));
        if (backwards) return this.start('reverse');
        return this.isEnding ? this.start('idle') : null;
      default: {
        const gear = GEARS.indexOf(this.playing as Gear);
        if (throttle <= 0) return this.start('slow-down', SLOW_DOWN[gear]);
        const tooFast = Math.abs(speed) > (TOP_SPEED[gear] ?? Infinity);
        return this.isEnding || tooFast ? this.start(GEARS[gear + 1] ?? 'full-throttle') : null;
      }
    }
  }

  private get isEnding() {
    return this.lengthOf(this.playing!) - this.position < OVERLAP;
  }

  /** Plays the last `share` of a recording. */
  private start(sound: EngineSoundName, share = 1): Cue {
    this.playing = sound;
    this.position = this.lengthOf(sound) * (1 - Math.min(share, 1));
    this.settling = SETTLE;
    return { sound, from: this.position };
  }
}

function gearFor(speed: number): Gear {
  const gear = TOP_SPEED.findIndex((top) => Math.abs(speed) <= top);
  return GEARS[gear < 0 ? GEARS.length - 1 : gear];
}
