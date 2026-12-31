// The collision world: the original Havok bodies, plus the visible city for ray checks.
//
// The original kept these apart, and so do we. Cars collide with the Havok bodies, while
// ground probing and the camera look at whatever is visible.

import RAPIER from '@dimforge/rapier3d-compat';
import { cityBodies, type BodyData, type CityData, type Surface } from './city-data';
import { ANGULAR_DRAG, GRAVITY, LINEAR_DRAG, SUB_STEPS, TIME_STEP } from './constants';

const SOLID = 1;
const MOVABLE = 2;
const VISIBLE = 4;
const QUERY = 8;
const groups = (member: number, collidesWith: number) => (member << 16) | collidesWith;

export interface Vec {
  x: number;
  y: number;
  z: number;
}

export interface RayHit {
  name: string;
  distance: number;
  point: Vec;
  normal: Vec;
}

export class CityWorld {
  readonly physics: RAPIER.World;
  readonly movable = new Map<string, RAPIER.RigidBody>();
  zone = 0;

  private names = new Map<number, string>();
  private zoneColliders: RAPIER.Collider[][] = [];
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });

  constructor(
    private data: CityData,
    surfaces: Surface[],
  ) {
    this.physics = new RAPIER.World({ x: 0, y: 0, z: GRAVITY });
    this.physics.timestep = TIME_STEP / SUB_STEPS;

    for (const body of cityBodies(data)) {
      const rigid = this.addBody(body);
      if (body.mass > 0) this.movable.set(body.name, rigid);
    }

    const ground = this.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.zoneColliders = data.zones.map(() => []);
    for (const surface of surfaces) {
      const desc = RAPIER.ColliderDesc.trimesh(surface.vertices, surface.indices)
        .setCollisionGroups(groups(VISIBLE, QUERY));
      const collider = this.physics.createCollider(desc, ground);
      this.names.set(collider.handle, surface.name);
      if (surface.zone > 0) this.zoneColliders[surface.zone - 1].push(collider);
    }
    this.physics.step(); // ray checks need one step before they see the colliders
    this.setZone(1);
  }

  addBody(body: BodyData): RAPIER.RigidBody {
    const moves = body.mass > 0;
    const [x, y, z] = body.position;
    const [i, j, k, w] = body.rotation;
    const rigid = this.physics.createRigidBody(
      (moves ? RAPIER.RigidBodyDesc.dynamic() : RAPIER.RigidBodyDesc.fixed())
        .setTranslation(x, y, z)
        .setRotation({ x: i, y: j, z: k, w }),
    );

    const vertices = new Float32Array(body.vertices);
    const desc =
      (moves || body.convex ? RAPIER.ColliderDesc.convexHull(vertices) : null) ??
      RAPIER.ColliderDesc.trimesh(
        vertices,
        new Uint32Array(body.triangles),
        RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES, // no snagging on seams between triangles
      );
    desc
      .setFriction(body.friction)
      .setRestitution(body.restitution)
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Multiply)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Multiply)
      .setCollisionGroups(moves ? groups(MOVABLE, SOLID | MOVABLE | QUERY) : groups(SOLID, MOVABLE));
    if (moves) desc.setMass(body.mass);
    const collider = this.physics.createCollider(desc, rigid);
    this.names.set(collider.handle, body.name);

    if (moves) {
      const inertia = rigid.principalInertia();
      rigid.setLinearDamping(LINEAR_DRAG / body.mass);
      rigid.setAngularDamping(ANGULAR_DRAG / Math.max(inertia.x, inertia.y, inertia.z));
      if (body.asleep) rigid.sleep();
    }
    return rigid;
  }

  /** Advances one game frame. */
  step() {
    for (let i = 0; i < SUB_STEPS; i++) this.physics.step();
  }

  /** Nearest visible or movable object along a unit direction. */
  cast(from: Vec, direction: Vec, maxDistance: number, ignore?: RAPIER.RigidBody): RayHit | null {
    this.ray.origin = from;
    this.ray.dir = direction;
    const hit = this.physics.castRayAndGetNormal(
      this.ray, maxDistance, true, undefined, groups(QUERY, VISIBLE | MOVABLE), undefined, ignore,
    );
    if (!hit) return null;
    const distance = hit.timeOfImpact;
    return {
      name: this.names.get(hit.collider.handle) ?? '',
      distance,
      point: this.ray.pointAt(distance),
      normal: hit.normal,
    };
  }

  isZoneVisible(zone: number) {
    return zone === 0 || zone === this.zone || this.data.neighbours[this.zone - 1].includes(zone);
  }

  /** Shows a zone and its neighbours, as ZoneManager.ls does. Returns true on a change. */
  setZone(zone: number): boolean {
    if (zone === this.zone || zone < 1 || zone > this.zoneColliders.length) return false;
    this.zone = zone;
    this.zoneColliders.forEach((colliders, i) => {
      const visible = this.isZoneVisible(i + 1);
      for (const collider of colliders) if (collider.isEnabled() !== visible) collider.setEnabled(visible);
    });
    return true;
  }
}
