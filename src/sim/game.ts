// One game frame, in the original's order: car, physics, camera.

import type { CityData, Surface } from './city-data';
import { ChaseCamera } from './chase-camera';
import { CityWorld } from './city-world';
import { PlayerCar, type Controls } from './player-car';

export class Game {
  readonly city: CityWorld;
  readonly car: PlayerCar;
  readonly camera: ChaseCamera;

  constructor(data: CityData, surfaces: Surface[]) {
    this.city = new CityWorld(data, surfaces);
    this.car = new PlayerCar(this.city, data);
    this.camera = new ChaseCamera(this.city, this.car);
  }

  frame(controls: Controls) {
    this.car.update(controls);
    this.city.step();
    this.car.readPose();
    this.camera.update();
  }

  reset() {
    this.car.reset();
    this.camera.reset();
  }
}
