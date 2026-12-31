import RAPIER from '@dimforge/rapier3d-compat';
import { AmbientLight, DirectionalLight, PerspectiveCamera, Quaternion, Scene, TextureLoader, Vector3, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GameSounds } from './audio/game-sounds';
import { Hud } from './hud';
import { listenToKeyboard } from './input';
import { BlobShadow } from './render/blob-shadow';
import { MaterialSet, buildCity, buildCollisionView, fitCar } from './render/city-scene';
import { PickupView } from './render/pickup-view';
import { PlayerModel } from './render/player-model';
import { StoryView } from './render/story-view';
import { PLAYER, type CityData } from './sim/city-data';
import { FRAMES_PER_SECOND, chase } from './sim/constants';
import { Game } from './sim/game';
import { listenToTouch } from './touch';
import { createTuningPanel } from './tuning';
import './style.css';

const FRAME = 1 / FRAMES_PER_SECOND;
/** After a stall, drop time instead of trying to catch up. */
const MAX_CATCH_UP = 0.25;

/** Seconds between the run ending and the results. A wreck fades out in that time. */
const RESULTS_DELAY = 1.5;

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
  const sounds = new GameSounds();
  const loader = new GLTFLoader();
  const picture = (name: string) => new TextureLoader().loadAsync(`assets/${name}.webp`);
  const physics = RAPIER.init(); // loads alongside the city
  const [data, world, cars, fuelCard, repairCard, ...damagedSkins] = await Promise.all([
    fetch('assets/city.json').then((r) => {
      if (!r.ok) throw new Error(`city.json: ${r.status}`);
      return r.json() as Promise<CityData>;
    }),
    loader.loadAsync('assets/world.glb'),
    loader.loadAsync('assets/cars.glb'),
    picture('pickup-fuel'),
    picture('pickup-repair'),
    picture('car-damage-1'),
    picture('car-damage-2'),
    picture('car-damage-3'),
  ]);
  await physics;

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
  scene.add(city.root, city.sky, ...city.props.values(), ...city.actors.values());

  const carMaterials = new MaterialSet(anisotropy);
  const player = new PlayerModel(
    fitCar(
      cars.scene.getObjectByName(PLAYER)!,
      data.bodies.find((b) => b.name === PLAYER)!,
      carMaterials,
    ),
    damagedSkins,
  );
  const shadow = new BlobShadow();
  scene.add(player.group, shadow.mesh);

  const collisionView = buildCollisionView(data);
  collisionView.visible = false;
  scene.add(collisionView);

  const game = new Game(data, city.surfaces);
  const story = new StoryView(city.actors, data);
  const rivals = game.rivals.map((rival) => {
    // The city file has one jeep model for both jeeps.
    const source = cars.scene.getObjectByName(rival.name) ?? cars.scene.getObjectByName('JeepCPU01')!;
    const model = fitCar(source, data.bodies.find((b) => b.name === rival.name)!, carMaterials);
    const view = { rival, model, shadow: new BlobShadow(), pose: new Blend() };
    scene.add(model, view.shadow.mesh);
    return view;
  });
  const pickups = new PickupView(game.pickups, { fuel: fuelCard, repair: repairCard });
  scene.add(...pickups.meshes);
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
  const fov = { from: data.cameras.main.fov, to: data.cameras.main.fov };
  const record = () => {
    fov.from = fov.to;
    fov.to = game.view.fov;
    if (Math.abs(fov.to - fov.from) > 5) fov.from = fov.to; // a cut
    car.push(game.car.position, game.car.rotation);
    for (const { rival, pose } of rivals) pose.push(rival.position, rival.rotation);
    eye.push(game.view.position);
    target.push(game.view.target);
  };

  let paused = false;
  let endedFor = 0;
  let shownZone = 0;
  const setPaused = (value: boolean) => {
    paused = value;
    hud.say(paused ? 'Paused' : '');
    sounds.setPaused(paused);
  };
  const restart = () => {
    game.reset();
    sounds.reset();
    endedFor = 0;
    setPaused(false);
    hud.hideResults();
    placeProps(true);
    record();
    record(); // twice, so nothing glides back from where it was
  };
  const hud = new Hud(restart);
  const tuning = createTuningPanel(collisionView);
  const togglePause = () => {
    if (!game.run.ending) setPaused(!paused);
  };
  const muteButton = document.querySelector('#mute')!;
  const showMuted = () => muteButton.setAttribute('aria-pressed', String(sounds.isMuted));
  const mute = () => {
    sounds.toggleMute();
    showMuted();
  };
  showMuted();
  const controls = listenToKeyboard({
    KeyR: restart,
    KeyT: () => tuning.show(tuning._hidden),
    KeyP: togglePause,
    KeyM: mute,
  });
  listenToTouch(controls, { pause: togglePause, restart, mute });

  restart();
  document.querySelector<HTMLElement>('#hud')!.hidden = false;

  let last = performance.now();
  let owed = 0;
  let frameTime = 1 / 60;
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const elapsed = (now - last) / 1000;
    last = now;
    frameTime += (elapsed - frameTime) * 0.05;

    if (!paused) owed = Math.min(owed + elapsed, MAX_CATCH_UP);
    if (game.run.ending) endedFor += elapsed;
    if (endedFor > RESULTS_DELAY) hud.showResults(game.run, game.pickups);
    game.camera.aspect = camera.aspect;
    while (owed >= FRAME) {
      game.frame(controls);
      sounds.frame(game);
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
    player.group.position.copy(car.position);
    player.group.quaternion.copy(car.rotation);
    player.setSkin(game.run.skin);
    const wrecked = game.run.ending === 'wrecked';
    player.setOpacity(wrecked ? Math.max(1 - endedFor / RESULTS_DELAY, 0) : 1);
    shadow.update(game.car, car.position, car.rotation);
    if (wrecked) shadow.mesh.visible = false;
    for (const { rival, model, shadow, pose } of rivals) {
      pose.at(t);
      model.visible = rival.isVisible;
      model.position.copy(pose.position);
      model.quaternion.copy(pose.rotation);
      shadow.update(rival, pose.position, pose.rotation);
      if (!rival.isVisible) shadow.mesh.visible = false;
    }
    if (!paused) pickups.update(now / 1000);
    story.update(game.story);
    const lens = fov.from + (fov.to - fov.from) * t;
    if (camera.fov !== lens) {
      camera.fov = lens;
      camera.updateProjectionMatrix();
    }
    camera.position.copy(eye.position);
    camera.lookAt(target.position);
    city.sky.position.set(eye.position.x - skyCentre.x, eye.position.y - skyCentre.y, 0);
    renderer.render(scene, camera);

    hud.update(game.run);
    if (!paused) hud.say(game.story.hasStarted ? '' : 'Wait for green');
    const mph = `${Math.round(Math.abs(game.car.speed) * 2)} mph`;
    const details = `zone ${game.city.zone} · ${Math.round(1 / frameTime)} fps · ${renderer.info.render.calls} draws`;
    readout.textContent = tuning._hidden ? mph : `${mph}\n${details}`;
  });

  // Lets automated checks drive the car and read its state.
  if (import.meta.env.DEV) Object.assign(window, { game, controls, renderer, camera, sounds });
}

/** The sky box is modelled around this point and follows the camera from there. */
const skyCentre = new Vector3(-21.5, -2306.9, 0);

start().catch((error: unknown) => {
  console.error(error);
  document.querySelector('#message')!.textContent = 'The game could not start. Reload the page to try again.';
});
