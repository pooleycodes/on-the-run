// One game frame, in the original's order: player, rivals, physics, camera.

import type { CityData, Surface } from './city-data';
import { ChaseCamera } from './chase-camera';
import { CityWorld } from './city-world';
import { TIME_STEP } from './constants';
import { Pickups } from './pickups';
import { PlayerCar, type Controls } from './player-car';
import { AmbushJeep } from './rivals/ambush-jeep';
import { RamJeep } from './rivals/ram-jeep';
import type { Rival } from './rivals/rival';
import { Van } from './rivals/van';
import { Run } from './run';
import { Trail } from './trail';

/** Once the tank is empty the car brakes to a stop. */
const STOPPING: Controls = { forward: false, backward: false, left: false, right: false, brake: true };

export class Game {
  readonly city: CityWorld;
  readonly car: PlayerCar;
  readonly camera: ChaseCamera;
  readonly pickups: Pickups;
  readonly van: Van;
  readonly ramJeep: RamJeep;
  readonly ambushJeep: AmbushJeep;
  readonly rivals: Rival[];
  run = new Run();
  /** Rivals hold still until the player first touches the controls. The traffic light will do this later. */
  started = false;

  private trail = new Trail();
  private time = 0;

  constructor(data: CityData, surfaces: Surface[]) {
    this.city = new CityWorld(data, surfaces);
    this.car = new PlayerCar(this.city, data);
    this.camera = new ChaseCamera(this.city, this.car, data.cameras.main.fov);
    this.pickups = new Pickups(data);
    this.van = new Van(this.city, data, this.car, this.camera, this.trail);
    this.ramJeep = new RamJeep(this.city, data, this.car, this.camera);
    this.ambushJeep = new AmbushJeep(this.city, data, this.car, this.camera);
    this.rivals = [this.van, this.ramJeep, this.ambushJeep];
    this.reset();
  }

  frame(controls: Controls) {
    const { run, car } = this;
    if (run.ending === 'wrecked') return; // the original freezes the world here
    this.started ||= Object.values(controls).some(Boolean);
    if (this.started && !run.ending) run.frames++;
    this.time += TIME_STEP;

    const throttle = !controls.brake && controls.forward !== controls.backward;
    if (!run.ending && throttle) run.burnFuel();
    car.update(run.ending ? STOPPING : controls);

    if (car.ground === 'road') this.trail.drop(car.position, car.heading, this.time);
    if (this.started) for (const rival of this.rivals) rival.update();

    const [impacts, ...theirs] = this.city.step([car.body, ...this.rivals.map((r) => r.body)]);
    car.readPose();
    this.rivals.forEach((rival, i) => rival.collide(theirs[i]));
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
    this.trail.clear();
    this.time = 0;
    this.started = false;
    for (const rival of this.rivals) rival.reset();
  }
}
