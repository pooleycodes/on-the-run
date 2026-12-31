import { Mesh, SRGBColorSpace, type Group, type MeshLambertMaterial, type Texture } from 'three';

/** The player's car, with the original's damage skins and its fade-out when wrecked. */
export class PlayerModel {
  private materials = new Set<MeshLambertMaterial>();
  private bodywork: MeshLambertMaterial;
  private skins: Texture[];

  /** `damaged` holds the skins from nearly wrecked to lightly damaged. */
  constructor(
    readonly group: Group,
    damaged: Texture[],
  ) {
    group.traverse((child) => {
      if (child instanceof Mesh) this.materials.add(child.material as MeshLambertMaterial);
    });
    this.bodywork = [...this.materials].find((m) => m.name === 'AutoPlayer')!;
    const clean = this.bodywork.map!;
    for (const skin of damaged) {
      skin.colorSpace = SRGBColorSpace;
      skin.flipY = clean.flipY;
      skin.wrapS = clean.wrapS;
      skin.wrapT = clean.wrapT;
      skin.anisotropy = clean.anisotropy;
    }
    this.skins = [...damaged, clean];
  }

  setSkin(index: number) {
    this.bodywork.map = this.skins[index];
  }

  setOpacity(opacity: number) {
    this.group.visible = opacity > 0;
    for (const material of this.materials) {
      const transparent = opacity < 1;
      if (material.transparent !== transparent) {
        material.transparent = transparent;
        material.alphaTest = transparent ? 0 : 0.5;
        material.needsUpdate = true;
      }
      material.opacity = opacity;
    }
  }
}
