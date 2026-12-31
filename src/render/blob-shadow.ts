import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, Vector3 } from 'three';

const UP = new Vector3(0, 0, 1);

interface Shaded {
  height: number;
  groundPoint: Vector3;
  groundNormal: Vector3;
}

/** The soft dark patch under the car. The original used a flat textured quad as well. */
export class BlobShadow {
  readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private tilt = new Quaternion();

  constructor() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d')!;
    const gradient = context.createRadialGradient(32, 32, 8, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(0,0,0,0.65)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
    this.mesh = new Mesh(
      new PlaneGeometry(5.4, 3.2),
      new MeshBasicMaterial({ map: new CanvasTexture(canvas), transparent: true, depthWrite: false }),
    );
  }

  update(car: Shaded, position: Vector3, rotation: Quaternion) {
    this.mesh.visible = car.height < 12;
    if (!this.mesh.visible) return;
    const forward = new Vector3(1, 0, 0).applyQuaternion(rotation);
    this.mesh.position.set(position.x, position.y, car.groundPoint.z).addScaledVector(car.groundNormal, 0.06);
    this.mesh.quaternion
      .setFromAxisAngle(UP, Math.atan2(forward.y, forward.x))
      .premultiply(this.tilt.setFromUnitVectors(UP, car.groundNormal));
    this.mesh.material.opacity = 1 - Math.min(Math.max(car.height, 0) / 12, 1);
  }
}
