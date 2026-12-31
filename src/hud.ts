// The gauges, messages and results panel. All plain HTML over the canvas.

import { BODY_MAX, FUEL_MAX } from './sim/constants';
import type { Pickups } from './sim/pickups';
import type { Ending, Run } from './sim/run';

const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;

const TITLES: Record<Ending, string> = {
  escaped: 'You got away!',
  trapped: 'Trapped at the crossing',
  wrecked: 'Car wrecked',
  'out of fuel': 'Out of fuel',
};

/** Below this share a gauge flashes (Overlay.ls). */
const LOW = 0.2;

class Gauge {
  private root: HTMLElement;
  private marker: HTMLElement;
  private shown = -1;

  /** `empty` and `full` are marker positions in percent of the gauge's width. */
  constructor(selector: string, private empty: number, private full: number) {
    this.root = find(selector);
    this.marker = this.root.querySelector<HTMLElement>('.marker')!;
  }

  set(share: number) {
    const percent = Math.ceil(share * 100);
    if (percent === this.shown) return;
    this.shown = percent;
    this.marker.style.left = `${this.empty + (this.full - this.empty) * share}%`;
    this.root.classList.toggle('low', share < LOW);
    this.root.setAttribute('aria-valuenow', String(percent));
  }
}

export class Hud {
  private message = find('#message');
  private results = find('#results');
  // Marker travel from the original's overlay settings, on a gauge 128 pixels wide.
  private fuel = new Gauge('#fuel', (10 / 128) * 100, (120 / 128) * 100);
  private body = new Gauge('#body', (118 / 128) * 100, (8 / 128) * 100);

  constructor(onPlayAgain: () => void) {
    find('#again').addEventListener('click', onPlayAgain);
  }

  update(run: Run) {
    this.fuel.set(run.fuel / FUEL_MAX);
    this.body.set(run.body / BODY_MAX);
  }

  say(text: string) {
    if (this.message.textContent !== text) this.message.textContent = text;
  }

  showResults(run: Run, { total }: Pickups) {
    if (!this.results.hidden) return;
    const minutes = Math.floor(run.seconds / 60);
    const seconds = String(Math.floor(run.seconds % 60)).padStart(2, '0');
    const values: Record<string, string> = {
      title: TITLES[run.ending!],
      'fuel-left': `${Math.round((run.fuel / FUEL_MAX) * 100)}%`,
      'fuel-found': `${run.collected.fuel} of ${total.fuel}`,
      'body-left': `${Math.round((run.body / BODY_MAX) * 100)}%`,
      'repairs-found': `${run.collected.repair} of ${total.repair}`,
      time: `${minutes}:${seconds}`,
      score: run.score.toLocaleString(),
    };
    for (const [name, value] of Object.entries(values)) {
      this.results.querySelector(`[data-value="${name}"]`)!.textContent = value;
    }
    this.results.hidden = false;
    find('#again').focus();
  }

  hideResults() {
    this.results.hidden = true;
  }
}
