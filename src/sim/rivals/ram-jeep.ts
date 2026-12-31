// The first jeep: a port of PallaDaBowlingCPU2.ls ("bowling ball"). It waits on the flyover
// near the start and drops on the player. After that it comes from behind the camera, pulls
// alongside and swerves in.

import { Quaternion, Vector3 } from 'three';
import type { ChaseCamera } from '../chase-camera';
import type { CityData } from '../city-data';
import type { CityWorld } from '../city-world';
import { TIME_STEP } from '../constants';
import type { PlayerCar } from '../player-car';
import { Rival } from './rival';

const FLYOVER = new Vector3(-33, -823, 16);
/** The jeep lines itself up once the player is past the first of these, and drops at the second. */
const LINE_UP_Y = -880;
const DROP_Y = -830;
const MAX_CREEP = 2.5;

const HIDDEN_SECONDS = 8;
const GARAGE_SECONDS = 8;
const RETRY_SECONDS = 1;
const MIN_PLAYER_SPEED = 20;
const BEHIND_CAMERA = 5;
const DOWN = { x: 0, y: 0, z: -1 };

export class RamJeep extends Rival {
  state: 'flyover' | 'garage' | 'chasing' | 'pulling up' | 'alongside' | 'ahead' = 'flyover';
  private attackAt = 0;
  /** Side of the player it is attacking: 1 is left, -1 right. */
  private flank: 1 | -1 = 1;

  constructor(city: CityWorld, data: CityData, player: PlayerCar, camera: ChaseCamera) {
    super(city, data, player, camera, 'JeepCPU01', { maxSpeed: 150, acceleration: 0.04, turn: 0.5, maxHeight: 1 });
  }

  override reset() {
    super.reset();
    this.state = 'flyover';
    this.place(FLYOVER, new Quaternion());
  }

  protected override wait() {
    if (this.state === 'flyover') {
      const { x, y } = this.player.position;
      const creep = Math.max(Math.min((x - this.position.x) / 5, MAX_CREEP), -MAX_CREEP);
      if (y > DROP_Y) {
        this.body.setLinvel({ x: creep / TIME_STEP, y: 0, z: 0 }, true);
        this.enter('chasing');
      } else if (y > LINE_UP_Y) {
        this.body.setTranslation({ x: this.position.x + creep, y: this.position.y, z: this.position.z }, true);
      }
      return true;
    }
    if (this.state !== 'garage') return false;
    if (this.now > this.attackAt && this.player.speed > MIN_PLAYER_SPEED && !this.appearBehind()) {
      this.attackAt = this.now + RETRY_SECONDS;
    }
    return true;
  }

  protected think() {
    if (this.hiddenFor(HIDDEN_SECONDS)) {
      this.enter('garage');
      this.attackAt = this.now + GARAGE_SECONDS;
      this.goToGarage();
    } else if (this.state === 'chasing') this.turnUnseen(this.player.position);
  }

  protected act() {
    if (this.state === 'chasing') this.goTo(this.player.position);
    else if (this.state !== 'garage') this.attack();
  }

  protected override hitBuilding() {
    if (this.state === 'chasing') super.hitBuilding();
    else if (this.state !== 'flyover') this.enter('chasing');
  }

  protected override hitPlayer() {
    if (this.state === 'chasing') super.hitPlayer();
  }

  private enter(state: RamJeep['state']) {
    this.state = state;
    this.reversing = false;
    this.changeMood();
    this.restartTimers();
  }

  private appearBehind() {
    const spot = this.camera.behind(BEHIND_CAMERA);
    const ground = this.city.cast(spot, DOWN, 1000);
    if (!ground || !/strada|marciapiede|sterrato/i.test(ground.name)) return false;
    const { x, y, z } = ground.point;
    const speed = this.player.body.linvel();
    if (!this.city.hasRoom(this.body, { x, y, z: z + 1 }, this.player.rotation)) return false;
    this.place(new Vector3(x, y, z + 0.2), this.player.rotation);
    this.body.setLinvel(speed, true);
    this.enter('pulling up');
    return true;
  }

  private attack() {
    if (this.state === 'pulling up') {
      const offset = (flank: 1 | -1) => Math.abs(this.look(this.flankOf(flank)).side);
      this.flank = offset(1) <= offset(-1) ? 1 : -1;
    }
    const { side, angle } = this.look(this.flankOf(this.flank));
    this.matchPlayer();
    this.throttle = this.state === 'ahead' ? 0 : 1;
    this.braking = this.state === 'ahead';
    this.steer = side;
    if (this.state === 'pulling up' && angle > 90) this.state = 'alongside';
    else if (this.state === 'alongside' && angle > 120) this.state = 'ahead';
    else if (this.state === 'ahead' && angle < 60) this.state = 'alongside';
  }

  /** Borrows the player's turning, and half their speed along the main axis, to stay with them. */
  private matchPlayer() {
    const theirs = this.player.body.linvel();
    const ours = this.body.linvel();
    const forward = new Vector3(1, 0, 0).applyQuaternion(this.rotation);
    const axis = Math.abs(forward.x) > Math.abs(forward.y) ? 'x' : 'y';
    ours[axis] = (ours[axis] + theirs[axis]) / 2;
    this.body.setLinvel(ours, true);
    const spin = this.body.angvel();
    this.body.setAngvel({ x: spin.x, y: spin.y, z: this.player.body.angvel().z }, true);
  }

  /** A point beside the player that swings in and out, which is what makes the jeep swerve. */
  private flankOf(flank: 1 | -1) {
    const swing = 2.25 - 2 * Math.sin((2 * Math.PI * this.now) / 3);
    return new Vector3(0, flank * swing, 0).applyQuaternion(this.player.rotation).add(this.player.position);
  }
}
