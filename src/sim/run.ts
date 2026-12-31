// One attempt at the game: fuel, bodywork, what has been collected and how it ended.
// Ported from getKeys and havok_callback in DriveHuman.ls, Bonus.ls and "Calcolo punti.ls".

import type { Impact } from './city-world';
import {
  BODY_MAX, DAMAGE, FRAMES_PER_SECOND, FUEL_MAX, FUEL_PICKUP, REPAIR_PICKUP, SAFE_FALL,
} from './constants';

export type Ending = 'out of fuel' | 'wrecked' | 'escaped' | 'trapped';
export type PickupKind = 'fuel' | 'repair';

export class Run {
  fuel = FUEL_MAX;
  body = BODY_MAX;
  collected: Record<PickupKind, number> = { fuel: 0, repair: 0 };
  ending: Ending | null = null;
  frames = 0;

  private flipCounted = false;

  /** Uses one frame of fuel. Returns false, and ends the run, when the tank is empty. */
  burnFuel(): boolean {
    if (this.fuel > 0) {
      this.fuel--;
      return true;
    }
    this.ending ??= 'out of fuel';
    return false;
  }

  collect(kind: PickupKind) {
    this.collected[kind]++;
    if (kind === 'fuel') this.fuel = Math.min(this.fuel + FUEL_PICKUP, FUEL_MAX);
    else this.body = Math.min(this.body + REPAIR_PICKUP, BODY_MAX);
  }

  /**
   * Applies one frame of collisions. Like the original, only the first that counts does
   * damage. `climb` is the car's speed along its own roof direction before the hit.
   */
  hit(impacts: Impact[], climb: number, upsideDown: boolean) {
    if (!upsideDown) this.flipCounted = false;
    for (const { name, speed } of impacts) {
      const onGround = /strada|marciapiede|sterrato/i.test(name);
      if (upsideDown) {
        if (!this.flipCounted) this.damage(DAMAGE.flip);
        this.flipCounted = true;
      } else if (/CPU/i.test(name)) this.damage(Math.round(DAMAGE.rival * speed));
      else if (!onGround) this.damage(Math.round(DAMAGE.obstacle * speed));
      else if (climb > -SAFE_FALL) continue;
      else this.damage(DAMAGE.landing);
      return;
    }
  }

  private damage(points: number) {
    this.body = Math.max(this.body - points, 0);
    if (this.body === 0) this.ending ??= 'wrecked';
  }

  /** Which car skin to show: 3 is undamaged, 0 is nearly wrecked. */
  get skin() {
    return Math.min(Math.round(this.body / 25), 3);
  }

  get seconds() {
    return this.frames / FRAMES_PER_SECOND;
  }

  get score() {
    const { fuel, repair } = this.collected;
    return this.fuel + this.body * repair + 121 * (fuel + repair);
  }
}
