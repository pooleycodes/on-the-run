import { Vector3 } from 'three';
import type { CityData } from './city-data';
import { PICKUP_HEIGHT, PICKUP_REACH } from './constants';
import type { PickupKind } from './run';

export interface Pickup {
  kind: PickupKind;
  position: Vector3;
  taken: boolean;
}

/** Middle of the car's collision sphere, above its origin on the road. */
const CAR_MIDDLE = 0.74;

export class Pickups {
  readonly all: Pickup[];
  readonly total: Record<PickupKind, number> = { fuel: 0, repair: 0 };
  private car = new Vector3();

  constructor(data: CityData) {
    this.all = data.bonuses.map(({ type, position: [x, y, z] }) => ({
      kind: type === 'benz' ? 'fuel' : 'repair',
      position: new Vector3(x, y, z + PICKUP_HEIGHT),
      taken: false,
    }));
    for (const { kind } of this.all) this.total[kind]++;
  }

  reset() {
    for (const pickup of this.all) pickup.taken = false;
  }

  /** Takes and returns whatever the car is touching. */
  takeNear(car: Vector3): Pickup[] {
    this.car.copy(car).setZ(car.z + CAR_MIDDLE);
    const near = this.all.filter((p) => !p.taken && p.position.distanceTo(this.car) < PICKUP_REACH);
    for (const pickup of near) pickup.taken = true;
    return near;
  }
}
