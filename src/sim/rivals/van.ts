// The van: a port of DriveCPU1.ls. It hunts the player for the whole game. When it loses
// sight of them it drives to where it last saw them, and if that fails it reappears on
// their trail, just out of view.

import { Vector3 } from 'three';
import type { ChaseCamera } from '../chase-camera';
import type { CityData } from '../city-data';
import type { CityWorld } from '../city-world';
import type { PlayerCar } from '../player-car';
import type { Trail } from '../trail';
import { Rival, headingOf } from './rival';

const EYES = 3;
const STUCK_SECONDS = 4;
const ARRIVED = 8;
const DROP_HEIGHT = 2;

export class Van extends Rival {
  state: 'following' | 'searching' | 'returning' | 'lost' = 'lost';
  /** Where the player was when last seen. */
  private target = new Vector3();
  private nextMark = 0;

  constructor(
    city: CityWorld, data: CityData, player: PlayerCar, camera: ChaseCamera,
    private trail: Trail,
  ) {
    super(city, data, player, camera, 'FurgoneCPU', { maxSpeed: 120, acceleration: 0.1, turn: 0.2, maxHeight: 2 });
  }

  override reset() {
    super.reset();
    this.state = 'lost';
    this.nextMark = 0;
  }

  protected think() {
    if (this.throttle > 0 && this.speed < 1 && this.now - this.moodSince > STUCK_SECONDS) this.setReversing(true);

    if (this.state === 'following' || this.state === 'searching') {
      if (this.seesPlayer()) this.follow();
      else if (this.state === 'following' || this.reversing) this.search();
      else {
        this.state = 'returning';
        return;
      }
      this.turnUnseen(this.target);
    } else if (this.state === 'returning') {
      if (this.seesPlayer()) this.follow();
      // Not in the original, where it could sit stranded once its part of the city unloaded.
      else if (this.height === Infinity) this.giveUp();
      else if (this.isHidden() && this.isHidden(this.target) && this.moveTo(this.target, this.rotation, DROP_HEIGHT)) {
        this.giveUp();
      }
    }
  }

  protected act() {
    if (this.state === 'lost') {
      this.throttle = this.steer = 0;
      this.pickUpTrail();
      return;
    }
    if (this.state === 'following') this.target.copy(this.behindPlayer());
    this.goTo(this.target);
    if (this.state === 'returning' && this.look(this.target).distance <= ARRIVED) this.giveUp();
  }

  protected override hitBuilding() {
    if (this.state !== 'lost') super.hitBuilding();
  }

  protected override hitPlayer() {
    if (this.state !== 'lost') super.hitPlayer();
  }

  private follow() {
    if (this.state !== 'following' || this.reversing) {
      this.reversing = false;
      this.changeMood();
    }
    this.state = 'following';
  }

  private search() {
    this.state = 'searching';
    this.reversing = false;
    this.changeMood();
  }

  private giveUp() {
    this.state = 'lost';
    this.nextMark = 0;
    this.reversing = false;
    this.changeMood();
  }

  /** Looks for the player, then tries one mark per frame, from the newest back. */
  private pickUpTrail() {
    if (this.nextMark === 0) {
      if (this.seesPlayer()) this.follow();
      else this.nextMark = 1;
      return;
    }
    const mark = this.trail.recent(this.nextMark++);
    if (!mark) {
      this.nextMark = 0;
      return;
    }
    if (!this.isHidden() || !this.isHidden(mark.position)) return;
    if (this.moveTo(mark.position, headingOf(mark.direction), DROP_HEIGHT, mark.direction, this.velocity().length())) {
      this.trail.remove(mark);
      this.follow();
    }
  }

  /** The point it aims for, which drifts in and out (Target.ls). */
  private behindPlayer() {
    const gap = 2.5 + 2 * Math.sin((2 * Math.PI * this.now) / 3);
    return new Vector3(-gap, 0, 0).applyQuaternion(this.player.rotation).add(this.player.position);
  }

  /** Only buildings block the view. */
  private seesPlayer() {
    const eyes = this.position.clone();
    eyes.z += EYES;
    return this.city.isClear(eyes, this.player.position);
  }
}
