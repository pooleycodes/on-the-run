// The camera behind the car: a port of CameraTrack1.ls.
//
// It trails the car and moves a third of the way there each frame. Close to a wall it
// moves along each axis separately and stops short, instead of passing through.

import { MathUtils, Vector3 } from 'three';
import type { CityWorld } from './city-world';
import { TIME_STEP, chase } from './constants';
import type { PlayerCar } from './player-car';

const UP = new Vector3(0, 0, 1);

export class ChaseCamera {
  readonly position = new Vector3();
  readonly target = new Vector3();
  /** Width over height of the picture. Rivals use it to stay out of view. */
  aspect = 16 / 9;

  private lastCar = new Vector3();
  private nearWall = false;
  private clearFor = 0;

  constructor(
    private city: CityWorld,
    private car: PlayerCar,
    /** Vertical field of view in degrees. */
    readonly fov: number,
  ) {
    this.reset();
  }

  reset() {
    this.position.copy(this.behindCar(1));
    this.lastCar.copy(this.car.position);
    this.target.copy(this.car.position);
    this.target.z += chase.lookUp;
    this.nearWall = false;
  }

  /** Runs after the physics step of each game frame. */
  update() {
    const car = this.car.position;
    const from = this.position.clone();
    const move = this.behindCar(1).sub(from).divideScalar(chase.positionSteps);
    move.z = car.z + chase.up - from.z;

    if (this.nearWall) this.moveAlongWalls(from, move);
    else this.moveFreely(from, move);

    this.target.copy(car).sub(this.lastCar).divideScalar(chase.targetSteps).add(this.lastCar);
    this.target.z += chase.lookUp;
    this.lastCar.copy(car);
  }

  /** True when a thing of this size at this spot is entirely outside the picture. */
  isOutOfView(spot: Vector3, radius: number) {
    const forward = this.target.clone().sub(this.position).normalize();
    const right = new Vector3().crossVectors(forward, UP).normalize();
    const up = new Vector3().crossVectors(right, forward);
    const slope = Math.tan(MathUtils.degToRad(this.fov / 2));
    // Like the original, tests four points around it.
    return [[radius, 0], [-radius, 0], [0, radius], [0, -radius]].every(([x, y]) => {
      const offset = new Vector3(x, y, 0).add(spot).sub(this.position);
      const depth = offset.dot(forward);
      if (depth < chase.near) return true;
      return Math.abs(offset.dot(up)) > depth * slope || Math.abs(offset.dot(right)) > depth * slope * this.aspect;
    });
  }

  /** A point this far behind the camera, along its line of sight. */
  behind(distance: number) {
    return this.position.clone().sub(this.target).setLength(distance).add(this.position);
  }

  private behindCar(scale: number) {
    return new Vector3(-chase.back, 0, chase.up)
      .multiplyScalar(scale)
      .applyQuaternion(this.car.rotation)
      .add(this.car.position);
  }

  private moveFreely(from: Vector3, move: Vector3) {
    const distance = move.length();
    const wall = this.distanceAlong(from, move, distance + chase.warning);
    if (wall < distance + chase.warning) {
      this.nearWall = true;
      this.clearFor = 0;
      if (wall < distance + chase.danger) return;
    }
    this.position.add(move);
  }

  private moveAlongWalls(from: Vector3, move: Vector3) {
    let blocked = false;
    for (const axis of ['x', 'y', 'z'] as const) {
      const margin = axis === 'z' ? chase.dangerUp : chase.danger;
      const part = new Vector3();
      part[axis] = move[axis];
      const size = Math.abs(move[axis]);
      const wall = this.distanceAlong(from, part, size + margin);
      if (wall < size + margin) {
        move[axis] = Math.sign(move[axis]) * (wall - margin);
        blocked = true;
      }
    }
    this.position.copy(from).add(move);
    if (blocked) {
      this.clearFor = 0;
      if (this.position.distanceTo(this.car.position) > chase.maxDistance) {
        this.position.copy(this.behindCar(1 / 4));
      }
    } else if ((this.clearFor += TIME_STEP) > 1) {
      this.nearWall = false;
    }
  }

  private distanceAlong(from: Vector3, move: Vector3, max: number) {
    const length = move.length();
    if (length < 1e-6) return Infinity;
    const direction = move.clone().divideScalar(length);
    return this.city.cast(from, direction, max, this.car.body)?.distance ?? Infinity;
  }
}
