// On-screen controls for phones and tablets: a thumb stick, a brake, pause, restart and sound.

import type { Controls } from './sim/player-car';

/** How far the knob travels from the middle, in pixels. */
const REACH = 52;
const DEAD_ZONE = 0.18;
/** Pulling further down than this reverses. Any other direction drives forward. */
const REVERSE = -0.5;

const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;

/** Turns a stick position into driving. Both axes run from -1 to 1, with y up. */
export function readStick(x: number, y: number): Pick<Controls, 'forward' | 'backward' | 'steer'> {
  if (Math.hypot(x, y) < DEAD_ZONE) return { forward: false, backward: false, steer: 0 };
  const push = Math.max(Math.abs(x) - DEAD_ZONE, 0) / (1 - DEAD_ZONE);
  return { forward: y >= REVERSE, backward: y < REVERSE, steer: Math.sign(x) * push };
}

/** Shows the touch controls when they are needed and feeds them into `controls`. */
export function listenToTouch(controls: Controls, actions: { pause(): void; restart(): void; mute(): void }) {
  const zone = find('#stick-zone');
  const stick = find('#stick');
  const knob = find('#knob');
  const brake = find('#brake');
  let finger: number | null = null;
  let middle = { x: 0, y: 0 };

  const release = () => {
    finger = null;
    stick.style.translate = knob.style.translate = '';
    stick.classList.remove('held');
    Object.assign(controls, readStick(0, 0));
  };
  const move = (event: PointerEvent) => {
    if (event.pointerId !== finger) return;
    let x = (event.clientX - middle.x) / REACH;
    let y = (event.clientY - middle.y) / REACH;
    const length = Math.max(Math.hypot(x, y), 1);
    x /= length;
    y /= length;
    knob.style.translate = `${x * REACH}px ${y * REACH}px`;
    Object.assign(controls, readStick(x, -y));
  };
  zone.addEventListener('pointerdown', (event) => {
    if (finger !== null) return;
    finger = event.pointerId;
    zone.setPointerCapture(finger);
    // The stick jumps to the thumb, so there is no need to look for it.
    const rest = stick.getBoundingClientRect();
    middle = { x: event.clientX, y: event.clientY };
    stick.style.translate =
      `${middle.x - rest.left - rest.width / 2}px ${middle.y - rest.top - rest.height / 2}px`;
    stick.classList.add('held');
    find('#help').hidden = true;
  });
  zone.addEventListener('pointermove', move);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    zone.addEventListener(type, (event) => {
      if (event.pointerId === finger) release();
    });
  }

  const setBrake = (on: boolean) => {
    controls.brake = on;
    brake.classList.toggle('held', on);
  };
  brake.addEventListener('pointerdown', (event) => {
    brake.setPointerCapture(event.pointerId);
    setBrake(true);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    brake.addEventListener(type, () => setBrake(false));
  }
  find('#pause').addEventListener('click', actions.pause);
  find('#restart').addEventListener('click', actions.restart);
  find('#mute').addEventListener('click', actions.mute);
  // A long press would otherwise open the browser's menu.
  addEventListener('contextmenu', (event) => {
    if (document.body.classList.contains('touch')) event.preventDefault();
  });

  // Phones start with the stick. Elsewhere it appears on the first touch, and a key hides it.
  const show = (on: boolean) => {
    if (document.body.classList.contains('touch') === on) return;
    document.body.classList.toggle('touch', on);
    release();
    setBrake(false);
  };
  show(matchMedia('(pointer: coarse)').matches);
  addEventListener('pointerdown', (event) => event.pointerType === 'touch' && show(true), true);
  addEventListener('keydown', () => show(false), true);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || !document.body.classList.contains('touch')) return;
    release();
    setBrake(false);
  });
}
