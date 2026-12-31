// Breadcrumbs the player leaves on the road: a port of Trail.ls. The van picks them up.

import { Vector3 } from 'three';

export interface Mark {
  position: Vector3;
  /** Which way the player went from here. */
  direction: Vector3;
  time: number;
}

const MAX_MARKS = 20;
const MIN_SECONDS = 1;
const MIN_DISTANCE = 10;

export class Trail {
  private marks: Mark[] = [];

  drop(position: Vector3, direction: Vector3, time: number) {
    const last = this.marks.at(-1);
    if (last) {
      if (time - last.time < MIN_SECONDS) return;
      if (position.distanceTo(last.position) < MIN_DISTANCE) {
        last.direction.subVectors(position, last.position);
        return;
      }
    }
    this.marks.push({ position: position.clone(), direction: direction.clone(), time });
    if (this.marks.length > MAX_MARKS) this.marks.shift();
  }

  /** Counts back from the newest mark, which is 0. */
  recent(index: number): Mark | undefined {
    return this.marks.at(-1 - index);
  }

  remove(mark: Mark) {
    this.marks = this.marks.filter((m) => m !== mark);
  }

  clear() {
    this.marks = [];
  }
}
