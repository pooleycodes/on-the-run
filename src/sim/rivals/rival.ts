// What the three rival cars share: how they drive, steer, back off and keep out of sight.
// The original repeats this code in DriveCPU1.ls, PallaDaBowlingCPU2.ls and AgguatiCPU3.ls.

import type RAPIER from '@dimforge/rapier3d-compat';
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import type { ChaseCamera } from '../chase-camera';
import type { CityData } from '../city-data';
import type { CityWorld, Impact, Vec } from '../city-world';
import { TIME_STEP } from '../constants';
import type { PlayerCar } from '../player-car';

export interface RivalHandling {
  maxSpeed: number;
  acceleration: number;
  turn: number;
  /** Above this height the car counts as airborne. */
  maxHeight: number;
}

/** The same for all three. */
const GRIP = 0.3;
const DRAG = 0.02;
const BRAKE = 0.1;
const MAX_TILT = MathUtils.degToRad(30);

/** Below this speed the player counts as stopped, so a rival that hits them makes room. */
const PLAYER_STOPPED = 15;
const BACK_OFF_SECONDS = 1.5;
/** Seconds between decisions. Steering is every frame. */
const THINK_EVERY = 1;
/** Havok reports each kind of contact to a rival at most four times a second. */
const IMPACT_GAP = 0.25;

const DOWN = { x: 0, y: 0, z: -1 };
const UP = new Vector3(0, 0, 1);
const PROBE_LIFT = 0.5;
/** Lift when testing for space, so that the road itself does not count as an obstacle. */
const CLEARANCE = 0.3;

export const headingOf = (direction: Vec) =>
  new Quaternion().setFromAxisAngle(UP, Math.atan2(direction.y, direction.x));

export abstract class Rival {
  readonly body: RAPIER.RigidBody;
  readonly position = new Vector3();
  readonly rotation = new Quaternion();
  readonly groundPoint = new Vector3();
  readonly groundNormal = new Vector3(0, 0, 1);
  height = Infinity;
  speed = 0;
  /** Parked off the map until it is needed again. */
  inGarage = false;

  /** Seconds of game time since the start. */
  protected now = 0;
  protected throttle = 0;
  protected braking = false;
  /** Positive is right. */
  protected steer = 0;
  protected reversing = false;
  /** When the car last switched between reversing and not, or found or lost the player. */
  protected moodSince = 0;
  protected readonly start: { position: Vector3; rotation: Quaternion };

  private readonly radius: number;
  private straightBack = false;
  /** Side the target was on when this turn began. Crossing over ends the turn. */
  private turnSide: number | null = null;
  private lastThought = 0;
  private hiddenSince: number | null = null;
  private lastImpact = { building: 0, player: 0 };
  private forward = new Vector3();
  private up = new Vector3();
  private right = new Vector3();

  constructor(
    protected city: CityWorld,
    data: CityData,
    protected player: PlayerCar,
    protected camera: ChaseCamera,
    readonly name: string,
    private handling: RivalHandling,
  ) {
    const source = data.bodies.find((b) => b.name === name)!;
    this.body = city.addBody(source);
    this.body.enableCcd(true);
    this.start = { position: new Vector3(...source.position), rotation: new Quaternion(...source.rotation) };
    let radius = 0;
    for (let i = 0; i < source.vertices.length; i += 3) {
      radius = Math.max(radius, Math.hypot(source.vertices[i], source.vertices[i + 1]));
    }
    this.radius = radius;
  }

  /** False in the garage, and in parts of the city that are not loaded. */
  get isVisible() {
    return !this.inGarage && this.height < Infinity;
  }

  /** What the driver is up to, for the engine sound. */
  get doing(): 'air' | 'brake' | 'forward' | 'reverse' | 'nothing' {
    if (this.height >= this.handling.maxHeight) return 'air';
    if (this.braking) return 'brake';
    return this.throttle > 0 ? 'forward' : this.throttle < 0 ? 'reverse' : 'nothing';
  }

  reset() {
    this.now = this.moodSince = this.lastThought = 0;
    this.lastImpact = { building: -Infinity, player: -Infinity };
    this.reversing = this.straightBack = this.braking = false;
    this.throttle = this.steer = this.speed = 0;
    this.turnSide = this.hiddenSince = null;
    this.place(this.start.position, this.start.rotation);
  }

  /** Runs before the physics step of each game frame. */
  update() {
    this.now += TIME_STEP;
    this.readPose();
    this.probeGround();
    if (this.wait()) return;
    this.levelOut();
    if (this.now - this.lastThought > THINK_EVERY) {
      this.lastThought = this.now;
      this.think();
    }
    this.act();
    if (!this.inGarage) this.drive();
  }

  /** Reacts to what the car ran into during the physics step. */
  collide(impacts: Impact[]) {
    this.readPose();
    for (const { name } of impacts) {
      const kind = /azz/i.test(name) ? 'building' : /player/i.test(name) ? 'player' : null; // palazzo, casazza
      if (!kind || this.now - this.lastImpact[kind] < IMPACT_GAP) continue;
      this.lastImpact[kind] = this.now;
      if (kind === 'building') this.hitBuilding();
      else this.hitPlayer();
    }
  }

  /** Stays put for this frame when it returns true. */
  protected wait() {
    return false;
  }
  /** Decides what to do, once a second. */
  protected abstract think(): void;
  /** Works the pedals and steering, every frame. */
  protected abstract act(): void;

  /** Bumping a building toggles between going at it and backing off. */
  protected hitBuilding() {
    this.setReversing(!this.reversing);
  }

  protected hitPlayer() {
    if (Math.abs(this.player.speed) >= PLAYER_STOPPED) return;
    this.setReversing(true);
    this.straightBack = true;
  }

  protected setReversing(reversing: boolean) {
    if (this.reversing === reversing) return;
    this.reversing = reversing;
    this.changeMood();
  }

  protected changeMood() {
    this.moodSince = this.now;
    this.turnSide = null;
    this.straightBack = false;
  }

  protected restartTimers() {
    this.lastThought = this.now;
    this.hiddenSince = null;
  }

  protected goTo(point: Vector3, urgency = 1, backOffSeconds = BACK_OFF_SECONDS) {
    const { side, angle, distance } = this.look(point);
    this.braking = false;
    this.throttle = 0;
    this.turnSide ??= Math.sign(side);
    const sameSide = Math.sign(side) === this.turnSide;

    if (this.reversing) {
      if (this.now - this.moodSince < backOffSeconds && (this.straightBack || sameSide)) {
        this.throttle = -1;
        if (!this.straightBack) this.steer = side;
        return;
      }
      this.steer = 0;
      this.setReversing(false);
      return;
    }

    this.steer = sameSide ? side * urgency : 0;
    if (!sameSide) {
      this.turnSide = null;
      this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
    if (angle < 45) this.throttle = 1;
    else if (distance > 100) this.throttle = this.speed < 20 ? 1 : 0;
    else if (angle < 90) this.throttle = this.speed < 10 ? 1 : 0;
    else this.setReversing(true);
  }

  /** Where a point is from the driver's seat. `side` runs from -1 (left) to 1 (right). */
  protected look(point: Vector3) {
    this.findAxes();
    const direction = point.clone().sub(this.position);
    const distance = direction.length();
    direction.normalize();
    return {
      distance,
      side: this.right.dot(direction),
      angle: MathUtils.radToDeg(direction.angleTo(this.forward)),
    };
  }

  /** Swings the car round to face a point, if the player cannot see it happen. */
  protected turnUnseen(point: Vector3) {
    const { angle, distance } = this.look(point);
    if (angle <= 45 || distance <= 20 || !this.isHidden()) return;
    const direction = point.clone().sub(this.position).normalize();
    if (this.moveTo(this.position, headingOf(direction), CLEARANCE, direction, this.velocity().length())) {
      this.setReversing(false);
    }
  }

  /** Moves the car if there is room for it, and sends it off in a direction. */
  protected moveTo(position: Vector3, rotation: Quaternion, lift: number, direction?: Vector3, speed = 0) {
    const raised = position.clone();
    raised.z += lift;
    if (!this.city.hasRoom(this.body, raised, rotation)) return false;
    this.place(position, rotation);
    if (direction) this.body.setLinvel(direction.clone().setLength(speed), true);
    return true;
  }

  protected place(position: Vector3, rotation: Quaternion) {
    this.inGarage = false;
    this.body.setEnabled(true);
    this.body.setTranslation(position, true);
    this.body.setRotation(rotation, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.readPose();
    this.probeGround();
  }

  protected goToGarage() {
    this.inGarage = true;
    this.body.setEnabled(false);
  }

  /** Out of the camera's view. Something merely behind a building still counts as seen. */
  protected isHidden(position = this.position) {
    return this.camera.isOutOfView(position, this.radius);
  }

  /** True once the car has been out of view for a while. Checked when thinking. */
  protected hiddenFor(seconds: number) {
    if (!this.isHidden()) this.hiddenSince = null;
    else this.hiddenSince ??= this.now;
    return this.hiddenSince !== null && this.now - this.hiddenSince > seconds;
  }

  protected velocity() {
    return new Vector3().copy(this.body.linvel() as Vector3);
  }

  private readPose() {
    this.position.copy(this.body.translation() as Vector3);
    this.rotation.copy(this.body.rotation() as Quaternion);
  }

  private findAxes() {
    this.forward.set(1, 0, 0).applyQuaternion(this.rotation);
    this.up.set(0, 0, 1).applyQuaternion(this.rotation);
    this.right.crossVectors(this.forward, this.up);
  }

  private probeGround() {
    const from = { x: this.position.x, y: this.position.y, z: this.position.z + PROBE_LIFT };
    const hit = this.city.cast(from, DOWN, 1000, this.body);
    this.height = hit ? hit.distance - PROBE_LIFT : Infinity;
    if (!hit) return;
    this.groundPoint.copy(hit.point as Vector3);
    this.groundNormal.copy(hit.normal as Vector3);
  }

  /** Rivals never flip: their pitch and roll are held within 30 degrees. */
  private levelOut() {
    const tilt = new Euler().setFromQuaternion(this.rotation, 'ZYX');
    if (Math.abs(tilt.x) <= MAX_TILT && Math.abs(tilt.y) <= MAX_TILT) return;
    tilt.x = MathUtils.clamp(tilt.x, -MAX_TILT, MAX_TILT);
    tilt.y = MathUtils.clamp(tilt.y, -MAX_TILT, MAX_TILT);
    this.rotation.setFromEuler(tilt);
    this.body.setRotation(this.rotation, true);
  }

  private drive() {
    if (this.height >= this.handling.maxHeight) return;
    const { maxSpeed, acceleration, turn } = this.handling;
    this.findAxes();
    const { forward, up, right } = this;
    const velocity = this.velocity();
    this.speed = velocity.dot(forward);
    const impulse = new Vector3();

    if (this.throttle > 0) impulse.addScaledVector(forward, (maxSpeed - this.speed) * acceleration * GRIP);
    if (this.throttle < 0) impulse.addScaledVector(forward, (-maxSpeed / 2 - this.speed) * acceleration * GRIP);
    if (this.braking) impulse.addScaledVector(forward, -this.speed * BRAKE);
    else impulse.addScaledVector(right, -velocity.dot(right) * GRIP);
    impulse.addScaledVector(velocity, -DRAG);

    const yaw = up.dot(this.body.angvel() as Vector3);
    const torque = up.clone().multiplyScalar(this.steer === 0 ? -yaw * turn : -this.steer * turn);

    const mass = this.body.mass();
    this.body.applyImpulse(impulse.multiplyScalar(mass), true);
    this.body.applyTorqueImpulse(torque.multiplyScalar(mass), true);
  }
}
