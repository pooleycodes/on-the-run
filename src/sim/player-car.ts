// The player's car: a port of driveController and probeGround from DriveHuman.ls.
//
// Every frame the original adds a handful of impulses to a sliding Havok body. There are
// no wheels. All reads happen before any impulse is applied, so they are summed here and
// applied together.

import type RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { PLAYER, type CityData } from './city-data';
import type { CityWorld } from './city-world';
import { FLIP_DELAY, FLIP_RECOVERY, LOST_DELAY, TIME_STEP, handling } from './constants';

export interface Controls {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  brake: boolean;
  /** Analogue steering from -1 (left) to 1 (right). Used instead of the keys unless it is 0. */
  steer?: number;
}

export type Ground = 'road' | 'pavement' | 'air';

const PROBE_LIFT = 0.5;
const DOWN = { x: 0, y: 0, z: -1 };

export class PlayerCar {
  readonly body: RAPIER.RigidBody;
  readonly position = new Vector3();
  readonly rotation = new Quaternion();
  readonly groundPoint = new Vector3();
  readonly groundNormal = new Vector3(0, 0, 1);

  ground: Ground = 'road';
  groundName = '';
  height = Infinity;
  /** Forward speed in feet per second of game time. */
  speed = 0;
  /** Sideways speed. */
  slide = 0;
  /** A handbrake turn. */
  sliding = false;
  /** 1 forwards, -1 backwards, 0 off. */
  throttle = 0;
  braking = false;
  /** Speed along the car's own roof direction. Negative while falling. */
  climb = 0;

  private lastGround: Ground = 'road';
  private flippedFor = 0;
  private lostFor = 0;
  private lastSafe = new Vector3();
  private lastSafeRotation = new Quaternion();
  private recovering = 0;
  private start: { position: Vector3; rotation: Quaternion };

  private forward = new Vector3();
  private up = new Vector3();
  private right = new Vector3();
  private velocity = new Vector3();
  private spin = new Vector3();
  private impulse = new Vector3();
  private torque = new Vector3();

  constructor(
    private city: CityWorld,
    data: CityData,
  ) {
    const source = data.bodies.find((b) => b.name === PLAYER)!;
    this.body = city.addBody(source);
    this.body.enableCcd(true);
    this.start = {
      position: new Vector3(...source.position),
      rotation: new Quaternion(...source.rotation),
    };
    this.readPose();
  }

  /** Unit vector the car is pointing along. */
  get heading() {
    return new Vector3(1, 0, 0).applyQuaternion(this.rotation);
  }

  get isFlipped() {
    return this.flippedFor > 0;
  }

  get airborne() {
    return this.height >= handling.maxHeight;
  }

  get isRecovering() {
    return this.recovering > 0;
  }

  reset() {
    this.place(this.start.position, this.start.rotation);
  }

  place(position: Vector3, rotation: Quaternion) {
    this.body.setTranslation(position, true);
    this.body.setRotation(rotation, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.flippedFor = 0;
    this.lostFor = 0;
    this.recovering = 0;
    this.readPose();
  }

  /** Runs before the physics step of each game frame. */
  update(controls: Controls) {
    this.readPose();
    this.probeGround();
    this.returnIfLost();
    if (this.recovering > 0) this.recovering -= TIME_STEP;
    else this.drive(controls);
  }

  readPose() {
    this.position.copy(this.body.translation() as Vector3);
    this.rotation.copy(this.body.rotation() as Quaternion);
  }

  private probeGround() {
    this.lastGround = this.ground;
    const from = { x: this.position.x, y: this.position.y, z: this.position.z + PROBE_LIFT };
    const hit = this.city.cast(from, DOWN, 1000, this.body);
    if (!hit) {
      this.ground = 'air';
      this.groundName = '';
      this.height = Infinity;
      return;
    }
    this.groundName = hit.name;
    this.height = hit.distance - PROBE_LIFT;
    this.groundPoint.copy(hit.point as Vector3);
    this.groundNormal.copy(hit.normal as Vector3);
    this.ground = /marciapiede/i.test(hit.name) ? 'pavement' : 'road';

    const zone = /zona(\d\d)$/i.exec(hit.name);
    if (zone) this.city.setZone(Number(zone[1]));
  }

  /** Not in the original: puts the car back if it ends up somewhere with no city below it. */
  private returnIfLost() {
    if (this.ground !== 'air') {
      this.lostFor = 0;
      if (this.height < 0.1 && this.up.set(0, 0, 1).applyQuaternion(this.rotation).z > 0.9) {
        this.lastSafe.copy(this.position);
        this.lastSafeRotation.copy(this.rotation);
      }
    } else if ((this.lostFor += TIME_STEP) > LOST_DELAY) {
      this.place(this.lastSafe, this.lastSafeRotation);
    }
  }

  private drive(input: Controls) {
    const h = handling;
    const { forward, up, right, velocity, spin, impulse, torque } = this;
    forward.set(1, 0, 0).applyQuaternion(this.rotation);
    up.set(0, 0, 1).applyQuaternion(this.rotation);
    right.crossVectors(forward, up);
    velocity.copy(this.body.linvel() as Vector3);
    spin.copy(this.body.angvel() as Vector3);
    impulse.set(0, 0, 0);
    torque.set(0, 0, 0);

    // Opposite keys cancel out, and the brake overrides the throttle.
    const throttle = input.brake || input.forward === input.backward ? 0 : input.forward ? 1 : -1;
    const steer = -(input.steer ?? 0) || Number(input.left) - Number(input.right);

    this.speed = velocity.dot(forward);
    this.climb = velocity.dot(up);
    this.slide = velocity.dot(right);
    this.throttle = throttle;
    this.braking = input.brake;
    const share = Math.min(Math.abs(this.speed) / h.maxSpeed, 1);
    const grip = this.ground === 'air' ? 0 : h.grip;

    torque.addScaledVector(forward, -h.antiRoll * spin.dot(forward));
    torque.addScaledVector(right, Math.min(-h.antiRoll * spin.dot(right), 0));

    if (this.ground !== this.lastGround) impulse.addScaledVector(up, h.kerbHop * share);

    this.sliding = false;
    if (!this.airborne) {
      this.sliding = throttle < 0 && this.speed > h.handbrakeSpeed;

      if (throttle > 0) impulse.addScaledVector(forward, (h.maxSpeed - this.speed) * h.acceleration * grip);
      if (throttle < 0 && !this.sliding) {
        impulse.addScaledVector(forward, (-h.maxReverseSpeed - this.speed) * h.reverseAcceleration * grip);
      }
      if (input.brake) impulse.addScaledVector(forward, -this.speed * h.brake);

      const yaw = spin.dot(up);
      // Half a push of the stick turns the car half as fast.
      const maxYaw = Math.min(Math.abs(this.speed), (1 - share) * h.maxTurnSpeed) * Math.abs(steer);
      const canTurn = Math.abs(yaw) < maxYaw;
      if (canTurn && steer !== 0) {
        if (this.sliding) {
          // The original kicks 25x harder here and flips the steering, because it treats a
          // slide as reversing. We steer the way the key points and stop at the turn limit.
          const inertia = this.yawInertia();
          const wanted = steer * Math.min(maxYaw, Math.abs(yaw) + (h.turn * h.handbrakeTurn) / inertia);
          torque.addScaledVector(up, (wanted - yaw) * inertia);
        } else {
          torque.addScaledVector(up, steer * h.turn * (throttle < 0 ? -1 : 1));
        }
      }
      if (!input.brake && !this.sliding) impulse.addScaledVector(right, -this.slide * grip);
      if (!canTurn || steer === 0) torque.addScaledVector(up, -yaw * h.turnReturn);
      if (velocity.length() > h.minSpeed) impulse.addScaledVector(velocity, -h.drag);
    }

    const mass = this.body.mass();
    this.body.applyImpulse(impulse.multiplyScalar(mass), true);
    this.body.applyTorqueImpulse(torque.multiplyScalar(mass), true);

    if (up.z > 0.5) this.flippedFor = 0;
    else if ((this.flippedFor += TIME_STEP) > FLIP_DELAY) this.standUp();
  }

  /** Yaw inertia per kilogram. */
  private yawInertia() {
    return this.body.principalInertia().z / this.body.mass();
  }

  /** Puts a flipped car back on its wheels, facing the way it was pointing. */
  private standUp() {
    const heading = Math.atan2(this.forward.y, this.forward.x);
    this.place(
      this.position.clone().add(new Vector3(0, 0, 3)),
      new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), heading),
    );
    this.recovering = FLIP_RECOVERY;
  }
}
