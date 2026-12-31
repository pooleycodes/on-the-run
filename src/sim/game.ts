// One game frame, in the original's order: car, physics, camera.

import type { CityData, Surface } from './city-data';
import { ChaseCamera } from './chase-camera';
import { CityWorld } from './city-world';
import { Pickups } from './pickups';
import { PlayerCar, type Controls } from './player-car';
import { Run } from './run';

/** Once the tank is empty the car brakes to a stop. */
const STOPPING: Controls = { forward: false, backward: false, left: false, right: false, brake: true };

export class Game {
  readonly city: CityWorld;
  readonly car: PlayerCar;
  readonly camera: ChaseCamera;
  readonly pickups: Pickups;
  run = new Run();

  constructor(data: CityData, surfaces: Surface[]) {
    this.city = new CityWorld(data, surfaces);
    this.car = new PlayerCar(this.city, data);
    this.camera = new ChaseCamera(this.city, this.car);
    this.pickups = new Pickups(data);
  }

  frame(controls: Controls) {
    const { run, car } = this;
    if (run.ending === 'wrecked') return; // the original freezes the world here
    if (!run.ending) run.frames++;

    const throttle = !controls.brake && controls.forward !== controls.backward;
    if (!run.ending && throttle) run.burnFuel();
    car.update(run.ending ? STOPPING : controls);

    const impacts = this.city.step(car.body);
    car.readPose();
    if (!run.ending && !car.isRecovering) run.hit(impacts, car.climb, car.isFlipped);
    if (!run.ending) {
      for (const { kind } of this.pickups.takeNear(car.position)) run.collect(kind);
    }
    this.camera.update();
  }

  /** Starts again from the traffic light with everything back in place. */
  reset() {
    this.run = new Run();
    this.pickups.reset();
    this.city.reset();
    this.car.reset();
    this.camera.reset();
  }
}
