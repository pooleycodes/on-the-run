// The camera behind the car: a port of CameraTrack1.ls.
//
// It trails the car and moves a third of the way there each frame. Close to a wall it
// moves along each axis separately and stops short, instead of passing through.

import { Vector3 } from 'three';
import type { CityWorld } from './city-world';
import { TIME_STEP, chase } from './constants';
import type { PlayerCar } from './player-car';

export class ChaseCamera {
  readonly position = new Vector3();
  readonly target = new Vector3();

  private lastCar = new Vector3();
  private nearWall = false;
  private clearFor = 0;

  constructor(
    private city: CityWorld,
    private car: PlayerCar,
  ) {
    this.reset();
  }

  reset() {
    this.position.copy(this.behind(1));
    this.lastCar.copy(this.car.position);
    this.target.copy(this.car.position);
    this.target.z += chase.lookUp;
    this.nearWall = false;
  }

  /** Runs after the physics step of each game frame. */
  update() {
    const car = this.car.position;
    const from = this.position.clone();
    const move = this.behind(1).sub(from).divideScalar(chase.positionSteps);
    move.z = car.z + chase.up - from.z;

    if (this.nearWall) this.moveAlongWalls(from, move);
    else this.moveFreely(from, move);

    this.target.copy(car).sub(this.lastCar).divideScalar(chase.targetSteps).add(this.lastCar);
    this.target.z += chase.lookUp;
    this.lastCar.copy(car);
  }

  private behind(scale: number) {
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
        this.position.copy(this.behind(1 / 4));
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
