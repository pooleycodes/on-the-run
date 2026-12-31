import RAPIER from '@dimforge/rapier3d-compat';
import { AmbientLight, DirectionalLight, PerspectiveCamera, Quaternion, Scene, Vector3, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { listenToKeyboard } from './input';
import { BlobShadow } from './render/blob-shadow';
import { MaterialSet, buildCity, buildCollisionView, fitCar } from './render/city-scene';
import { PLAYER, type CityData } from './sim/city-data';
import { FRAMES_PER_SECOND, chase } from './sim/constants';
import { Game } from './sim/game';
import { createTuningPanel } from './tuning';
import './style.css';

const FRAME = 1 / FRAMES_PER_SECOND;
/** After a stall, drop time instead of trying to catch up. */
const MAX_CATCH_UP = 0.25;

const status = document.querySelector<HTMLElement>('#status')!;
const readout = document.querySelector<HTMLElement>('#readout')!;

/** Two poses to blend between, since the game runs slower than the display. */
class Blend {
  private from = { position: new Vector3(), rotation: new Quaternion() };
  private to = { position: new Vector3(), rotation: new Quaternion() };
  readonly position = new Vector3();
  readonly rotation = new Quaternion();

  push(position: Vector3, rotation?: Quaternion) {
    this.from.position.copy(this.to.position);
    this.from.rotation.copy(this.to.rotation);
    this.to.position.copy(position);
    if (rotation) this.to.rotation.copy(rotation);
    // Respawns and camera cuts should jump, not glide.
    if (this.from.position.distanceTo(position) > 6) {
      this.from.position.copy(position);
      this.from.rotation.copy(this.to.rotation);
    }
  }

  at(t: number) {
    this.position.lerpVectors(this.from.position, this.to.position, t);
    this.rotation.slerpQuaternions(this.from.rotation, this.to.rotation, t);
  }
}

async function start() {
  const loader = new GLTFLoader();
  const [data, world, cars] = await Promise.all([
    fetch('assets/city.json').then((r) => {
      if (!r.ok) throw new Error(`city.json: ${r.status}`);
      return r.json() as Promise<CityData>;
    }),
    loader.loadAsync('assets/world.glb'),
    loader.loadAsync('assets/cars.glb'),
    RAPIER.init(),
  ]);

  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  document.body.prepend(renderer.domElement);

  const scene = new Scene();
  const camera = new PerspectiveCamera(data.cameras.main.fov, 1, chase.near, chase.far);
  camera.up.set(0, 0, 1);
  const resize = () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();

  const sun = new DirectionalLight(0xfff4e0, 1.7);
  sun.position.set(...data.sun);
  scene.add(sun, new AmbientLight(0xe8eeff, 2.2));

  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const city = buildCity(world.scene, cars.scene, data, anisotropy);
  scene.add(city.root, city.sky, ...city.props.values());

  const carModel = fitCar(
    cars.scene.getObjectByName(PLAYER)!,
    data.bodies.find((b) => b.name === PLAYER)!,
    new MaterialSet(anisotropy),
  );
  const shadow = new BlobShadow();
  scene.add(carModel, shadow.mesh);

  const collisionView = buildCollisionView(data);
  collisionView.visible = false;
  scene.add(collisionView);

  const game = new Game(data, city.surfaces);
  const car = new Blend();
  const eye = new Blend();
  const target = new Blend();
  const props = [...city.props].map(([name, model]) => ({ model, body: game.city.movable.get(name)! }));
  const placeProps = (all: boolean) => {
    for (const { model, body } of props) {
      if (!all && body.isSleeping()) continue;
      model.position.copy(body.translation() as Vector3);
      model.quaternion.copy(body.rotation() as Quaternion);
    }
  };
  const record = () => {
    car.push(game.car.position, game.car.rotation);
    eye.push(game.camera.position);
    target.push(game.camera.target);
  };

  let paused = false;
  let shownZone = 0;
  const tuning = createTuningPanel(collisionView);
  const controls = listenToKeyboard({
    KeyR: () => game.reset(),
    KeyT: () => tuning.show(tuning._hidden),
    KeyP: () => {
      paused = !paused;
      status.textContent = paused ? 'Paused' : '';
    },
  });

  placeProps(true);
  record();
  record();
  status.textContent = '';

  let last = performance.now();
  let owed = 0;
  let frameTime = 1 / 60;
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const elapsed = (now - last) / 1000;
    last = now;
    frameTime += (elapsed - frameTime) * 0.05;

    if (!paused) owed = Math.min(owed + elapsed, MAX_CATCH_UP);
    while (owed >= FRAME) {
      game.frame(controls);
      record();
      placeProps(false);
      owed -= FRAME;
    }

    if (shownZone !== game.city.zone) {
      shownZone = game.city.zone;
      city.showZones((zone) => game.city.isZoneVisible(zone));
    }

    const t = owed / FRAME;
    car.at(t);
    eye.at(t);
    target.at(t);
    carModel.position.copy(car.position);
    carModel.quaternion.copy(car.rotation);
    shadow.update(game.car, car.position, car.rotation);
    camera.position.copy(eye.position);
    camera.lookAt(target.position);
    city.sky.position.set(eye.position.x - skyCentre.x, eye.position.y - skyCentre.y, 0);
    renderer.render(scene, camera);

    const mph = Math.round(Math.abs(game.car.speed) * 2);
    readout.textContent = `${mph} mph   zone ${game.city.zone}   ${Math.round(1 / frameTime)} fps   ${renderer.info.render.calls} draws`;
  });

  // Lets automated checks drive the car and read its state.
  if (import.meta.env.DEV) Object.assign(window, { game, controls, renderer, camera });
}

/** The sky box is modelled around this point and follows the camera from there. */
const skyCentre = new Vector3(-21.5, -2306.9, 0);

start().catch((error: unknown) => {
  console.error(error);
  status.textContent = 'The game could not start. Reload the page to try again.';
});
