import {
  DoubleSide, InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Texture,
} from 'three';
import type { Pickups } from '../sim/pickups';
import type { PickupKind } from '../sim/run';

/** Width of a pickup in feet. An estimate: the original size is not readable. */
const SIZE = 2.5;
const SECONDS_PER_TURN = 2.5;

/** The spinning cards. Each kind is a single draw call. */
export class PickupView {
  readonly meshes: InstancedMesh[] = [];
  private kinds: PickupKind[] = ['fuel', 'repair'];
  private matrix = new Matrix4();

  constructor(
    private pickups: Pickups,
    textures: Record<PickupKind, Texture>,
  ) {
    const card = new PlaneGeometry(SIZE, SIZE).rotateX(Math.PI / 2); // stand it up: Z is up
    for (const kind of this.kinds) {
      textures[kind].colorSpace = SRGBColorSpace;
      const material = new MeshBasicMaterial({ map: textures[kind], alphaTest: 0.5, side: DoubleSide });
      const mesh = new InstancedMesh(card, material, pickups.total[kind]);
      mesh.frustumCulled = false; // they are spread over the whole city
      this.meshes.push(mesh);
    }
  }

  update(seconds: number) {
    this.matrix.makeRotationZ((seconds / SECONDS_PER_TURN) * 2 * Math.PI);
    this.kinds.forEach((kind, i) => {
      const mesh = this.meshes[i];
      let count = 0;
      for (const pickup of this.pickups.all) {
        if (pickup.kind !== kind || pickup.taken) continue;
        mesh.setMatrixAt(count++, this.matrix.setPosition(pickup.position));
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    });
  }
}
