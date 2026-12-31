import type { Controls } from './sim/player-car';

const KEYS: Record<string, Exclude<keyof Controls, 'steer'>> = {
  ArrowUp: 'forward', KeyW: 'forward',
  ArrowDown: 'backward', KeyS: 'backward',
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  Space: 'brake',
};

/** Keyboard state. `actions` run once per press. */
export function listenToKeyboard(actions: Record<string, () => void>): Controls {
  const held = new Set<string>();
  const controls: Controls = { forward: false, backward: false, left: false, right: false, brake: false };
  const refresh = () => {
    for (const name of Object.values(KEYS)) controls[name] = false;
    for (const code of held) controls[KEYS[code]] = true;
  };
  addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.code in KEYS) {
      event.preventDefault();
      held.add(event.code);
      refresh();
    } else if (event.code in actions && !event.repeat) {
      actions[event.code]();
    }
  });
  addEventListener('keyup', (event) => {
    held.delete(event.code);
    refresh();
  });
  // Key releases are lost when the window loses focus, which would leave the car driving.
  addEventListener('blur', () => {
    held.clear();
    refresh();
  });
  return controls;
}
