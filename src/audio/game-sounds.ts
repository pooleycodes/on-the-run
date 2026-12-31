// Turns what happens in the game into sound. It only watches: the game does not know it is here.
// Ported from the sound code in DriveHuman.ls, DriveCPU1.ls, Bonus.ls and animation.ls.

import { Vector3 } from 'three';
import type { Game } from '../sim/game';
import type { Rival } from '../sim/rivals/rival';
import { Channel } from './channel';
import { EngineSound } from './engine-sound';
import { FILES } from './recordings';

const VOLUME = 0.8;
const SKID_SPEED = 5;
const BRAKE_SPEED = 25;
const KERB_SPEED = 10;
/** Seconds before another crash may cut off the last one, so that scraping along a wall does not buzz. */
const CRASH_GAP = 0.2;
/** The cars fade out in this time while the camera moves to its last position. */
const ENDING_FADE = 3;
const MUTED = 'on-the-run-muted';

const RIVAL_VOLUME = 0.8;
/** Rivals are at their loudest within this distance, in feet, and fade in proportion beyond it. */
const RIVAL_NEAR = 10;
const RIVAL_PAN = 0.5;
const RIVAL_SOUNDS = {
  forward: ['gear-1', 'gear-2', 'gear-3', 'gear-4', 'gear-5', 'full-throttle'],
  reverse: ['reverse'],
  brake: ['brake'],
  air: ['wheel-spin', 'over-rev'],
};

const UP = new Vector3(0, 0, 1);

/** What the last frame looked like, to notice what has changed since. */
const snapshot = ({ car, run, story }: Game) => ({
  step: story.step,
  ending: run.ending,
  body: run.body,
  ...run.collected,
  ground: car.ground,
  isRecovering: car.isRecovering,
});

export class GameSounds {
  private context = new AudioContext();
  private buffers = new Map<string, AudioBuffer>();
  private master = this.context.createGain();
  private cars = this.context.createGain();
  private isLoaded = false;
  private isPaused = false;
  private isFading = false;

  private engine = this.channel(this.cars);
  private tyres = this.channel(this.cars);
  private crash = this.channel(this.cars);
  private kerbs = this.channel(this.cars);
  private pickups = this.channel(this.master);
  private story = this.channel(this.master);
  private rivals = new Map<Rival, { channel: Channel; doing: string }>();

  private engineSound = new EngineSound((name) => this.buffers.get(name)!.duration);
  private before: ReturnType<typeof snapshot> | null = null;
  private wasBraking = false;
  private lastCrash = -Infinity;
  private right = new Vector3();
  private direction = new Vector3();

  isMuted = localStorage.getItem(MUTED) === 'yes';

  constructor() {
    // Several cars, a crash and a train at once would otherwise distort.
    this.cars.connect(this.master);
    this.master.connect(this.context.createDynamicsCompressor()).connect(this.context.destination);
    this.master.gain.value = this.isMuted ? 0 : VOLUME;
    void this.load();

    // Browsers keep a page silent until the first key press, click or tap.
    for (const type of ['keydown', 'pointerup', 'click']) addEventListener(type, () => this.wake(), true);
    document.addEventListener('visibilitychange', () => this.wake());
  }

  setPaused(paused: boolean) {
    this.isPaused = paused;
    this.wake();
  }

  /** Remembered for the next visit. */
  toggleMute() {
    this.isMuted = !this.isMuted;
    localStorage.setItem(MUTED, this.isMuted ? 'yes' : 'no');
    this.master.gain.setTargetAtTime(this.isMuted ? 0 : VOLUME, this.context.currentTime, 0.02);
  }

  reset() {
    for (const channel of [this.engine, this.tyres, this.crash, this.kerbs, this.pickups, this.story]) channel.stop();
    this.stopRivals();
    this.cars.gain.cancelScheduledValues(0);
    this.cars.gain.value = 1;
    this.engineSound.reset();
    this.before = null;
    this.isFading = this.wasBraking = false;
    this.lastCrash = -Infinity;
  }

  /** Runs after every game frame. */
  frame(game: Game) {
    if (!this.isLoaded) return;
    const now = snapshot(game);
    const before = this.before ?? now;
    this.before = now;

    if (now.fuel > before.fuel) this.pickups.play(['fuel']);
    if (now.repair > before.repair) this.pickups.play(['repair']);
    if (now.step !== before.step) {
      if (now.step === 'first gates shut' || now.step === 'last train') this.story.play(['train']);
      if (now.step === 'truck') this.story.play(['truck']);
    }

    if (now.ending) {
      if (!before.ending) this.end(now.ending === 'wrecked' ? 'explosion' : now.ending === 'out of fuel' ? 'stall' : null);
      return;
    }
    if (now.body < before.body && this.context.currentTime - this.lastCrash > CRASH_GAP) {
      this.lastCrash = this.context.currentTime;
      this.crash.play(['crash']);
    }
    if (game.story.isDecided && !this.isFading) {
      this.isFading = true;
      this.cars.gain.setValueAtTime(1, this.context.currentTime);
      this.cars.gain.linearRampToValueAtTime(0, this.context.currentTime + ENDING_FADE);
    }
    this.playCar(game, before);
    this.playRivals(game);
  }

  private playCar({ car, story }: Game, before: ReturnType<typeof snapshot>) {
    if (car.isRecovering) {
      if (before.isRecovering) return;
      this.tyres.stop();
      this.engine.play(['stall']);
      this.engineSound.reset();
      return;
    }
    const { airborne, speed } = car;
    const throttle = story.isCutscene ? 0 : car.throttle;
    const cue = this.engineSound.update({ throttle, speed, airborne });
    if (cue) this.engine.play([cue.sound], cue.from);

    if (car.ground !== before.ground && car.ground !== 'air' && speed > KERB_SPEED && !this.kerbs.isBusy) {
      this.kerbs.play([car.ground === 'pavement' ? 'kerb-up' : 'kerb-down']);
    }

    if (airborne || story.isCutscene) {
      this.tyres.stop();
      return;
    }
    if (!car.braking) this.wasBraking = false;
    else if (!this.wasBraking && Math.abs(speed) > BRAKE_SPEED) {
      this.wasBraking = true;
      this.tyres.play(['brake']);
    }
    if (Math.abs(car.slide) > SKID_SPEED || car.sliding) {
      if (!this.tyres.isBusy && car.ground === 'road') this.tyres.play(['skid']);
    } else if (!this.wasBraking) this.tyres.stop();
  }

  private playRivals({ rivals, car, view, story }: Game) {
    if (story.isCutscene) {
      this.stopRivals();
      return;
    }
    this.right.subVectors(view.target, view.position).cross(UP).normalize();
    for (const rival of rivals) {
      let voice = this.rivals.get(rival);
      if (!voice) this.rivals.set(rival, (voice = { channel: this.channel(this.cars), doing: 'nothing' }));
      if (!rival.isVisible) {
        voice.channel.stop();
        voice.doing = 'nothing';
        continue;
      }
      // While coasting, whatever was playing carries on.
      const { doing } = rival;
      if (doing !== 'nothing' && doing !== voice.doing) {
        voice.doing = doing;
        voice.channel.play(RIVAL_SOUNDS[doing]);
      }
      this.direction.subVectors(rival.position, car.position);
      const distance = this.direction.length();
      const side = this.direction.normalize().dot(this.right);
      voice.channel.place(RIVAL_VOLUME * Math.min(RIVAL_NEAR / distance, 1), RIVAL_PAN * side);
    }
  }

  private stopRivals() {
    for (const voice of this.rivals.values()) {
      voice.channel.stop();
      voice.doing = 'nothing';
    }
  }

  private end(sound: string | null) {
    this.tyres.stop();
    this.crash.stop();
    this.stopRivals();
    if (sound) this.engine.play([sound]);
    else this.engine.stop();
  }

  private channel(output: AudioNode) {
    return new Channel(this.context, this.buffers, output);
  }

  private wake() {
    if (this.isPaused || document.hidden) void this.context.suspend();
    else if (this.context.state !== 'running') void this.context.resume().catch(() => {}); // tries again at the next press
  }

  /** The game starts without waiting for this, and is playable without it. */
  private async load() {
    try {
      await Promise.all(FILES.map(async (file) => {
        const response = await fetch(`assets/sounds/${file}`);
        if (!response.ok) throw new Error(`${file}: ${response.status}`);
        const buffer = await this.context.decodeAudioData(await response.arrayBuffer());
        this.buffers.set(file.replace(/\.\w+$/, ''), buffer);
      }));
      this.isLoaded = true;
    } catch (error) {
      console.warn('Playing without sound.', error);
    }
  }
}
