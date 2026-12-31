import { MathUtils, Quaternion, Vector3, type Group } from 'three';
import type { CityData } from '../sim/city-data';
import type { Story } from '../sim/story';

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const turn = (axis: Vector3, degrees: number) => new Quaternion().setFromAxisAngle(axis, MathUtils.degToRad(degrees));

/** Which side each gate arm swings to. Facing pairs mirror each other. */
const GATES = [
  { name: 'Sbarra01', pair: 'first', mirrored: false },
  { name: 'Sbarra02', pair: 'first', mirrored: true },
  { name: 'Sbarra03', pair: 'last', mirrored: false },
  { name: 'Sbarra04', pair: 'last', mirrored: true },
] as const;

/** Poses the things the story moves: the traffic light, the gates and the train. */
export class StoryView {
  constructor(
    private actors: Map<string, Group>,
    data: CityData,
  ) {
    for (const [name, actor] of actors) actor.position.set(...data.models[name].position);
  }

  update({ hasStarted, gates, train }: Story) {
    // The light is one box with a lamp on each side, and turns round to change colour.
    this.actors.get('semaforo')!.quaternion.copy(turn(Z, hasStarted ? 90 : 0)).multiply(turn(Y, 90));

    for (const { name, pair, mirrored } of GATES) {
      const raised = 90 * (1 - gates[pair]);
      this.actors.get(name)!.quaternion.copy(turn(X, mirrored ? 180 - raised : raised));
    }

    const model = this.actors.get('Treno')!;
    model.visible = train.isRunning;
    model.position.copy(train.position);
    model.quaternion.copy(turn(Z, train.northbound ? 180 : 0));
  }
}
