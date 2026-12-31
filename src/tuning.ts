import GUI from 'lil-gui';
import type { Object3D } from 'three';
import { DAMAGE, handling } from './sim/constants';

/** Sliders for adjusting the handling while driving. T shows and hides them. */
export function createTuningPanel(collisionView: Object3D): GUI {
  const gui = new GUI({ title: 'Handling (T to hide)' });
  gui.add(handling, 'maxSpeed', 100, 400, 1).name('engine speed');
  gui.add(handling, 'acceleration', 0.005, 0.06, 0.001);
  gui.add(handling, 'grip', 0, 1, 0.01);
  gui.add(handling, 'drag', 0, 0.08, 0.001);
  gui.add(handling, 'brake', 0, 0.4, 0.01);
  gui.add(handling, 'turn', 0.05, 1.5, 0.01).name('steering');
  gui.add(handling, 'turnReturn', 0.05, 1, 0.01).name('steering return');
  gui.add(handling, 'maxTurnSpeed', 1, 6, 0.1).name('turn limit');
  gui.add(handling, 'handbrakeTurn', 1, 50, 1).name('handbrake turn');
  gui.add(handling, 'kerbHop', 0, 60, 1).name('kerb hop');
  gui.add(DAMAGE, 'rival', 0, 4, 0.1).name('rival damage');
  gui.add(collisionView, 'visible').name('show collisions');
  gui.add({ reset: () => gui.reset() }, 'reset').name('back to original');
  gui.domElement.style.top = '130px'; // below the gauge
  gui.hide();
  return gui;
}
