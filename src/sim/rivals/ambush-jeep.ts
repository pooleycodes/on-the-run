// The second jeep: a port of AgguatiCPU3.ls. It has nine hiding places along the route. At
// each it waits for the player, chases them through that part of town, then drives off and
// moves on to the next.

import { MathUtils, Quaternion, Vector3 } from 'three';
import type { ChaseCamera } from '../chase-camera';
import type { CityData } from '../city-data';
import type { CityWorld } from '../city-world';
import { TIME_STEP } from '../constants';
import type { PlayerCar } from '../player-car';
import { Rival } from './rival';

interface Ambush {
  name: string;
  at: [number, number, number];
  heading: number;
  /** Where it drives when it gives up. */
  escape: [number, number, number];
  /** Strikes when the player gets here. */
  strike(player: Vector3): boolean;
  /** Gives up when the player gets here. */
  leave(player: Vector3): boolean;
}

const AMBUSHES: Ambush[] = [
  {
    name: 'side street', at: [-496, -797, 0.5], heading: 90, escape: [-443, -889, 0.5],
    strike: ({ x, y }) => x < -490 || (x < -440 && y > -750),
    leave: ({ y }) => y < -885,
  },
  {
    name: 'square', at: [-479.5, -1100, 0.5], heading: 270, escape: [-479, -1197, 0.5],
    strike: ({ x, y }) => x > -543 && x < -393 && y < -1107 && y > -1200,
    leave: ({ x, y }) => y > -1070 && x < -465,
  },
  {
    name: 'dead end', at: [-446, -1295, 0.5], heading: 270, escape: [-479, -1197, 0.5],
    strike: ({ y }) => y > -1340,
    leave: ({ x, y }) => y > -1070 && x < -465,
  },
  {
    name: 'upper tunnel', at: [34, -1162, 0.5], heading: 270, escape: [34, -1162, 0.5],
    strike: ({ x }) => x > 25,
    leave: ({ x, y }) => x > -140 && y > -1000,
  },
  {
    name: 'lower tunnel', at: [-380, -1210, -14], heading: 180, escape: [-380, -1210, -14],
    strike: ({ y }) => y < -1100,
    leave: ({ z }) => z > -1,
  },
  {
    name: 'east road', at: [350, -1280, 0.5], heading: 180, escape: [100, -1280, 5],
    strike: ({ x }) => x > 100,
    leave: ({ y }) => y < -1360,
  },
  {
    name: 'car park', at: [305, -1390, 0.5], heading: 30, escape: [305, -1390, 5],
    strike: ({ y }) => y < -1380,
    leave: ({ x }) => x > 670,
  },
  {
    name: 'canal', at: [705, -561, -14], heading: 270, escape: [705, -561, -14],
    strike: ({ y }) => y > -1700,
    leave: ({ y }) => y > 0,
  },
  {
    name: 'finale', at: [770, 79, 0.5], heading: 90, escape: [940, 176, 0.5],
    strike: ({ y }) => y > 75,
    leave: () => false,
  },
];
const [SIDE_STREET, SQUARE, DEAD_END, UPPER_TUNNEL] = [0, 1, 2, 3];

const HIDDEN_SECONDS = 4;
const ESCAPE_BACK_OFF = 1;
const MAX_CREEP = 2.5;

export class AmbushJeep extends Rival {
  state: 'waiting' | 'chasing' | 'leaving' | 'garage' = 'waiting';
  /** Index of the current hiding place. */
  spot = 0;
  private escape = new Vector3();
  private nextLook = 0;

  constructor(city: CityWorld, data: CityData, player: PlayerCar, camera: ChaseCamera) {
    super(city, data, player, camera, 'JeepCPU02', { maxSpeed: 170, acceleration: 0.06, turn: 0.6, maxHeight: 1 });
  }

  override reset() {
    super.reset();
    this.hideAt(0);
  }

  get spotName() {
    return AMBUSHES[this.spot].name;
  }

  hideAt(spot: number) {
    const { at, heading, escape } = AMBUSHES[spot];
    this.spot = spot;
    this.escape.set(...escape);
    this.place(new Vector3(...at), new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), MathUtils.degToRad(heading)));
    this.enter('waiting');
  }

  protected override wait() {
    if (this.state === 'garage') {
      if (this.now < this.nextLook) return true;
      this.nextLook = this.now + 1;
      const next = this.nextSpot();
      if (next !== null) this.hideAt(next);
      return true;
    }
    if (this.state === 'waiting') this.watch();
    return this.inGarage;
  }

  protected think() {
    if (this.state === 'chasing') {
      if (AMBUSHES[this.spot].leave(this.player.position)) this.enter('leaving');
      else this.turnUnseen(this.player.position);
    } else if (this.state === 'leaving' && this.hiddenFor(HIDDEN_SECONDS)) this.retire();
  }

  protected act() {
    if (this.state === 'chasing') this.goTo(this.player.position, this.isFacingOff() ? 10 : 1);
    else if (this.state === 'leaving') this.goTo(this.escape, 1, ESCAPE_BACK_OFF);
    else {
      this.throttle = this.steer = 0;
      this.braking = true;
    }
  }

  protected override hitBuilding() {
    if (this.state !== 'waiting') super.hitBuilding();
  }

  /** Being hit while hiding springs the ambush early. */
  protected override hitPlayer() {
    if (this.state === 'waiting') this.enter('chasing');
    else super.hitPlayer();
  }

  private watch() {
    const player = this.player.position;
    const struck = AMBUSHES[this.spot].strike(player);
    if (this.spot === SIDE_STREET) this.watchSideStreet(struck);
    else if (this.spot === SQUARE) {
      if (struck && !this.isHidden()) this.enter('chasing');
      else if (player.z > 0 && player.y < -1345 && player.x > -460 && player.x < -430) this.hideAt(DEAD_END);
    } else if (struck) this.enter('chasing');
  }

  /** Here it keeps level with the player behind the houses, then shoots out ahead of them. */
  private watchSideStreet(struck: boolean) {
    const { x, y } = this.player.position;
    const creep = Math.max(Math.min((y - this.position.y) / 5, MAX_CREEP), -MAX_CREEP);
    if (struck) {
      this.body.setLinvel({ x: 0, y: creep / TIME_STEP, z: 0 }, true);
      this.enter('chasing');
    } else if (x < -460) {
      this.body.setTranslation({ x: this.position.x, y: this.position.y + creep, z: this.position.z }, true);
    } else if (x < -440 && y < -900) this.retire();
  }

  private nextSpot(): number | null {
    const { y, z } = this.player.position;
    if (this.spot === SIDE_STREET) return y < -1000 ? SQUARE : null;
    if (this.spot === SQUARE || this.spot === DEAD_END) return y < -1000 ? UPPER_TUNNEL : null;
    if (this.spot === UPPER_TUNNEL) return z < -10 ? this.spot + 1 : null;
    return this.spot + 1 < AMBUSHES.length ? this.spot + 1 : null;
  }

  private retire() {
    this.enter('garage');
    this.goToGarage();
    this.nextLook = this.now + 1;
  }

  private enter(state: AmbushJeep['state']) {
    this.state = state;
    this.reversing = false;
    this.changeMood();
    this.restartTimers();
  }

  /** Heading in opposite directions, when it steers ten times harder to come about. */
  private isFacingOff() {
    return this.velocity().dot(this.player.body.linvel() as Vector3) < 0;
  }
}
