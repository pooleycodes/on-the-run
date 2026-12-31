// The story, step by step: a port of animation.ls and AttesaSemaforo.ls, with the triggers
// from probeGround in DriveHuman.ls and the final camera move from CameraTrack1.ls.
//
// The first level crossing is walled off. Reaching it shuts its gates and sends you round
// again; coming out of the tunnel then opens it. Beyond it a truck pulls out, and the last
// crossing has to be reached before its gates close.

import { MathUtils, Vector3 } from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { ChaseCamera } from './chase-camera';
import type { CityData } from './city-data';
import type { CityWorld } from './city-world';
import { FRAMES_PER_SECOND } from './constants';
import type { Controls, PlayerCar } from './player-car';
import type { Run } from './run';

export type Step =
  | 'red light'
  | 'first lap'
  | 'first gates closing'
  | 'first gates shut'
  | 'first gates opening'
  | 'second lap'
  | 'truck'
  | 'final stretch'
  | 'last gates closing'
  | 'escaping' // over the tracks in time; the car drives itself while the camera moves
  | 'trapped' // too late; the car brakes while the camera moves
  | 'last train';

/** Real seconds. The story runs on the clock, not on physics time. */
const SECONDS = { firstGates: 4, firstTrain: 10, truck: 4.8, lastGates: 5, camera: 3, lastTrain: 10 };

/**
 * Invisible sheets on the road. Their positions are the original's; their size is stored
 * in a format we cannot read, so each is a strip across the road.
 */
const TRIGGERS = {
  firstCrossing: { x: -96.4, y: -1280.8 },
  tunnelExit: { x: -61.7, y: -1051.4 },
  truck: { x: 120.9, y: -1285.5 },
  lastCrossing: { x: 830.2, y: 175.2 },
};
const TRIGGER_LENGTH = 12;
const TRIGGER_WIDTH = 60;

const TRACKS = 'GraficaBinari01';
const CROSSING_ZONE = 11;
const START_ZONE = 1;
/** Further east than this the car is already on the last tracks. */
const ON_LAST_TRACKS = 940;
/** The road runs out not far beyond the last crossing, so the car stops itself here. */
const END_OF_ROAD = 1030;
const TRUCK_SWING = 12;

const FIRST_TRAIN = { x: 60.9, z: 4.3, from: -1508, to: -1040 };
const LAST_TRAIN = { x: 946.8, z: 2.2, from: 358, to: -30 };

const NOTHING: Controls = { forward: false, backward: false, left: false, right: false, brake: false };
const FORWARD: Controls = { ...NOTHING, forward: true };
const BRAKE: Controls = { ...NOTHING, brake: true };

export interface Shot {
  position: Vector3;
  target: Vector3;
  fov: number;
}

export class Story {
  step: Step = 'red light';
  /** Seconds at the red light. */
  startDelay = 3;
  /** How far down each pair of gates is, from 0 to 1. */
  readonly gates = { first: 0, last: 0 };
  readonly train = { position: new Vector3(), northbound: true, isRunning: false };

  private seconds = 0;
  private escaped = false;
  private truck: RAPIER.RigidBody;
  private truckY = 0;
  /** Where the camera was when the ending began, and where it is now. */
  private cameraFrom: Shot = { position: new Vector3(), target: new Vector3(), fov: 0 };
  private endingView: Shot = { position: new Vector3(), target: new Vector3(), fov: 0 };
  private crossingShot: Shot;
  private endingShot: Shot;

  constructor(
    private city: CityWorld,
    data: CityData,
    private car: PlayerCar,
    private camera: ChaseCamera,
  ) {
    const shot = ({ position, target, fov }: CityData['cameras']['main']) =>
      ({ position: new Vector3(...position), target: new Vector3(...target), fov });
    this.crossingShot = shot(data.cameras.crossing);
    this.endingShot = shot(data.cameras.ending);
    this.truck = city.movable.get('Camion')!;
  }

  reset() {
    this.goTo('red light');
    this.gates.first = this.gates.last = 0;
    this.city.setWall('first crossing', true);
    this.city.setWall('last crossing', false);
    this.placeTrain(FIRST_TRAIN, 0);
  }

  get hasStarted() {
    return this.step !== 'red light';
  }

  /** The world stands still while the first gates open. */
  get isCutscene() {
    return this.step === 'first gates opening';
  }

  /** Won or lost, and out of the player's hands. */
  get isDecided() {
    return this.step === 'escaping' || this.step === 'trapped' || this.step === 'last train';
  }

  /** A camera that replaces the usual one. */
  get shot(): Shot | null {
    if (this.isCutscene) return this.crossingShot;
    return this.isDecided ? this.endingView : null;
  }

  /** What the car does with the player's controls at this point. */
  filter(controls: Controls): Controls {
    if (!this.hasStarted) return NOTHING;
    if (this.step === 'escaping' && this.car.position.x < END_OF_ROAD) return FORWARD;
    return this.isDecided ? BRAKE : controls;
  }

  /** Runs once a frame, before the car. */
  update(run: Run) {
    if (run.ending) return;
    this.seconds += 1 / FRAMES_PER_SECOND;

    switch (this.step) {
      case 'red light':
        if (this.seconds >= this.startDelay) this.goTo('first lap');
        break;

      case 'first lap':
        if (this.isAt('firstCrossing')) this.goTo('first gates closing');
        break;

      case 'first gates closing':
        this.gates.first = this.progress(SECONDS.firstGates);
        if (this.isOver(SECONDS.firstGates)) this.goTo('first gates shut');
        break;

      case 'first gates shut':
        this.placeTrain(FIRST_TRAIN, Math.min(this.seconds / SECONDS.firstTrain, 1));
        // Zone 2 is past the start. It means the player came home some other way, where the
        // original would have left the crossing shut for good.
        if ((this.isAt('tunnelExit') && this.car.height < 1) || this.city.zone === 2) {
          this.goTo('first gates opening');
          this.city.setZone(CROSSING_ZONE);
          this.placeTrain(LAST_TRAIN, 0);
        }
        break;

      case 'first gates opening':
        this.gates.first = 1 - this.progress(SECONDS.firstGates);
        if (this.isOver(SECONDS.firstGates)) {
          this.city.setWall('first crossing', false);
          this.city.setZone(START_ZONE);
          this.goTo('second lap');
        }
        break;

      case 'second lap':
        if (this.isAt('truck')) {
          this.truckY = this.truck.translation().y;
          this.goTo('truck');
        }
        break;

      case 'truck': {
        const { x, z } = this.truck.translation();
        const y = this.truckY + TRUCK_SWING * (1 - 2 * this.progress(SECONDS.truck));
        this.truck.setTranslation({ x, y, z }, true);
        if (this.isOver(SECONDS.truck)) this.goTo('final stretch');
        break;
      }

      case 'final stretch':
        if (this.isAt('lastCrossing')) this.goTo('last gates closing');
        break;

      case 'last gates closing':
        this.gates.last = this.progress(SECONDS.lastGates);
        if (this.car.groundName === TRACKS) this.decide('escaping');
        else if (this.isOver(SECONDS.lastGates)) {
          this.decide('trapped');
          if (this.car.position.x > ON_LAST_TRACKS) this.car.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
          else this.city.setWall('last crossing', true);
        }
        break;

      case 'escaping':
      case 'trapped':
        this.gates.last = Math.min(this.gates.last + 1 / (FRAMES_PER_SECOND * SECONDS.lastGates), 1);
        this.moveCamera(this.progress(SECONDS.camera));
        if (this.isOver(SECONDS.camera)) this.goTo('last train');
        break;

      case 'last train':
        this.gates.last = Math.min(this.gates.last + 1 / (FRAMES_PER_SECOND * SECONDS.lastGates), 1);
        this.placeTrain(LAST_TRAIN, this.progress(SECONDS.lastTrain));
        if (this.isOver(SECONDS.lastTrain)) run.ending = this.escaped ? 'escaped' : 'trapped';
        break;
    }
  }

  private decide(step: 'escaping' | 'trapped') {
    this.escaped = step === 'escaping';
    this.cameraFrom.position.copy(this.camera.position);
    this.cameraFrom.target.copy(this.camera.target);
    this.cameraFrom.fov = this.camera.fov;
    this.moveCamera(0);
    this.goTo(step);
  }

  private goTo(step: Step) {
    this.step = step;
    this.seconds = 0;
  }

  private isOver(length: number) {
    return this.seconds >= length;
  }

  /** Eases in and out, like the original's default tween. */
  private progress(length: number) {
    return MathUtils.smoothstep(this.seconds, 0, length);
  }

  private isAt(name: keyof typeof TRIGGERS) {
    const { x, y } = TRIGGERS[name];
    const { position } = this.car;
    return position.z > -1
      && Math.abs(position.x - x) < TRIGGER_LENGTH / 2 && Math.abs(position.y - y) < TRIGGER_WIDTH / 2;
  }

  private placeTrain(path: typeof FIRST_TRAIN, share: number) {
    this.train.position.set(path.x, MathUtils.lerp(path.from, path.to, share), path.z);
    this.train.northbound = path.to > path.from;
    // Before and after, it would be standing somewhere off the map.
    this.train.isRunning = share > 0 && share < 1;
  }

  private moveCamera(share: number) {
    const { cameraFrom: from, endingShot: to, endingView: now } = this;
    now.position.lerpVectors(from.position, to.position, share);
    now.target.lerpVectors(from.target, to.target, share);
    // The original kept the usual wide lens. This one belongs to the camera it moves to.
    now.fov = MathUtils.lerp(from.fov, to.fov, share);
  }
}
