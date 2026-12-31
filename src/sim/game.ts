// One game frame, in the original's order: story, player, rivals, physics, camera.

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
import { Story, type Shot } from './story';
import { Trail } from './trail';

/** Once the run is over the car brakes to a stop. */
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
  readonly story: Story;
  run = new Run();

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
    this.story = new Story(this.city, data, this.car, this.camera);
    this.rivals = [this.van, this.ramJeep, this.ambushJeep];
    this.reset();
  }

  frame(controls: Controls) {
    const { run, car, story } = this;
    if (run.ending === 'wrecked') return; // the original freezes the world here
    story.update(run);
    if (story.isCutscene) return;
    const inPlay = story.hasStarted && !story.isDecided && !run.ending;
    if (inPlay) run.frames++;
    this.time += TIME_STEP;

    const input = run.ending ? STOPPING : story.filter(controls);
    if (inPlay && !input.brake && input.forward !== input.backward) run.burnFuel();
    car.update(run.ending ? STOPPING : input);

    if (car.ground === 'road') this.trail.drop(car.position, car.heading, this.time);
    if (story.hasStarted) for (const rival of this.rivals) rival.update();

    const [impacts, ...theirs] = this.city.step([car.body, ...this.rivals.map((r) => r.body)]);
    car.readPose();
    this.rivals.forEach((rival, i) => rival.collide(theirs[i]));
    if (inPlay && !run.ending && !car.isRecovering) run.hit(impacts, car.climb, car.isFlipped);
    if (inPlay && !run.ending) {
      for (const { kind } of this.pickups.takeNear(car.position)) run.collect(kind);
    }
    if (!story.isDecided) this.camera.update();
  }

  /** Where to look from this frame. */
  get view(): Shot {
    return this.story.shot ?? this.camera;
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
    this.story.reset();
    for (const rival of this.rivals) rival.reset();
  }
}
