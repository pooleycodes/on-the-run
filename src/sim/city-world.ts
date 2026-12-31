// The collision world: the original Havok bodies, plus the visible city for ray checks.
//
// The original kept these apart, and so do we. Cars collide with the Havok bodies, while
// ground probing and the camera look at whatever is visible.

import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { PLAYER, WALLS, cityBodies, type BodyData, type CityData, type Surface } from './city-data';
import {
  ANGULAR_DRAG, GRAVITY, LINEAR_DRAG, METRES_PER_FOOT, MIN_IMPACT, SUB_STEPS, TIME_STEP,
} from './constants';

const SOLID = 1;
const MOVABLE = 2;
const VISIBLE = 4;
const QUERY = 8;
/** The only things rival drivers cannot see through: palazzi and casazze. */
const BUILDING = 16;
/** The player's car, for the wall that only stops the others. */
const PLAYER_CAR = 32;
const ANYTHING_MOVABLE = MOVABLE | PLAYER_CAR;

/** The floor of the tunnel and the canal: a box 3000 feet wide. */
const FLOOR = 'HavocPlane01';
const FLOOR_TILE = 100;
/**
 * Rapier loses precision on convex shapes wider than this, in feet, and now and then reports
 * flat ground as a wall. That throws cars about, so such bodies need another kind of shape.
 */
const TOO_WIDE = 200;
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

export interface Impact {
  /** Name of the body that was hit. */
  name: string;
  /** Closing speed along the contact normal, in metres per second. */
  speed: number;
}

interface Motion {
  linear: Vec;
  angular: Vec;
  centre: Vec;
}

const STILL: Vec = { x: 0, y: 0, z: 0 };
const motionOf = (body: RAPIER.RigidBody): Motion => ({
  linear: body.linvel(),
  angular: body.angvel(),
  centre: body.worldCom(),
});

/** Speed of a point on a moving body, along a direction. */
function speedAlong({ linear, angular, centre }: Motion, point: Vec, direction: Vec) {
  const [x, y, z] = [point.x - centre.x, point.y - centre.y, point.z - centre.z];
  return (
    (linear.x + angular.y * z - angular.z * y) * direction.x +
    (linear.y + angular.z * x - angular.x * z) * direction.y +
    (linear.z + angular.x * y - angular.y * x) * direction.z
  );
}

/**
 * The flat top of a wide body, cut into tiles. An endless plane would be simpler, but Rapier
 * only checks a few points against one, and a car that hits a wall settles with a wheel in it.
 */
function floorOf(body: BodyData) {
  const reach = Math.max(...body.vertices);
  const top = Math.max(...body.vertices.filter((_, i) => i % 3 === 2));
  const tiles = Math.ceil((2 * reach) / FLOOR_TILE);
  const vertices: number[] = [];
  const triangles: number[] = [];
  for (let row = 0; row <= tiles; row++) {
    for (let column = 0; column <= tiles; column++) {
      vertices.push(column * FLOOR_TILE - reach, row * FLOOR_TILE - reach, top);
      if (row === tiles || column === tiles) continue;
      const near = row * (tiles + 1) + column;
      const far = near + tiles + 1;
      triangles.push(near, near + 1, far + 1, near, far + 1, far);
    }
  }
  return meshOf(vertices, triangles);
}

const meshOf = (vertices: number[], triangles: number[]) =>
  RAPIER.ColliderDesc.trimesh(
    new Float32Array(vertices),
    new Uint32Array(triangles),
    RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES, // no snagging on seams between triangles
  );

/** Longest side of a body's bounding box. */
function widthOf({ vertices }: BodyData) {
  const sides = [0, 1, 2].map((axis) => {
    const along = vertices.filter((_, i) => i % 3 === axis);
    return Math.max(...along) - Math.min(...along);
  });
  return Math.max(...sides);
}

export class CityWorld {
  readonly physics: RAPIER.World;
  readonly movable = new Map<string, RAPIER.RigidBody>();
  zone = 0;

  private names = new Map<number, string>();
  private walls = new Map<keyof typeof WALLS, RAPIER.Collider>();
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

    for (const wall of Object.keys(WALLS) as (keyof typeof WALLS)[]) {
      const body = data.bodies.find((b) => b.name === WALLS[wall])!;
      this.walls.set(wall, this.addBody({ ...body, mass: 0 }).collider(0));
    }

    const ground = this.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.zoneColliders = data.zones.map(() => []);
    for (const surface of surfaces) {
      const desc = RAPIER.ColliderDesc.trimesh(surface.vertices, surface.indices)
        .setCollisionGroups(groups(/azz/i.test(surface.name) ? VISIBLE | BUILDING : VISIBLE, QUERY));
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

    const isHull = moves || (body.convex && widthOf(body) < TOO_WIDE);
    const desc =
      (body.name === FLOOR ? floorOf(body) : null) ??
      (isHull ? RAPIER.ColliderDesc.convexHull(new Float32Array(body.vertices)) : null) ??
      meshOf(body.vertices, body.triangles);
    desc
      .setFriction(body.friction)
      .setRestitution(body.restitution)
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Multiply)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Multiply)
      .setCollisionGroups(
        moves
          ? groups(body.name === PLAYER ? PLAYER_CAR : MOVABLE, SOLID | ANYTHING_MOVABLE | QUERY)
          : groups(SOLID, ANYTHING_MOVABLE),
      );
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

  /** Advances one game frame and lists what each car ran into, in order. */
  step(cars: RAPIER.RigidBody[]): Impact[][] {
    const impacts: Impact[][] = cars.map(() => []);
    const moving = [...cars, ...this.movable.values()].filter((body) => body.isEnabled() && !body.isSleeping());
    for (let i = 0; i < SUB_STEPS; i++) {
      // Speeds have to be read before each step, because the step is what stops the cars.
      const motions = new Map(moving.map((body) => [body.handle, motionOf(body)]));
      this.physics.step();
      cars.forEach((car, c) => this.findImpacts(car, motions, impacts[c]));
    }
    return impacts;
  }

  private findImpacts(body: RAPIER.RigidBody, motions: Map<number, Motion>, impacts: Impact[]) {
    const before = motions.get(body.handle);
    if (!before) return;
    const collider = body.collider(0);
    const position = body.translation() as Vector3;
    const rotation = body.rotation() as Quaternion;
    this.physics.contactPairsWith(collider, (other) => {
      const otherBody = other.parent()!;
      let fastest = 0;
      this.physics.contactPair(collider, other, (manifold, flipped) => {
        const normal = manifold.normal();
        // Not the solver's contacts, because Rapier lists none for meshes.
        for (let i = 0; i < manifold.numContacts(); i++) {
          const local = flipped ? manifold.localContactPoint2(i) : manifold.localContactPoint1(i);
          if (!local) continue;
          const point = new Vector3().copy(local as Vector3).applyQuaternion(rotation).add(position);
          const motion = motions.get(otherBody.handle);
          const closing = Math.abs(speedAlong(before, point, normal) - (motion ? speedAlong(motion, point, normal) : 0));
          // Rapier also lists places that are merely close.
          if (manifold.contactDist(i) <= closing * this.physics.timestep) fastest = Math.max(fastest, closing);
        }
      });
      const speed = fastest * METRES_PER_FOOT;
      if (speed >= MIN_IMPACT) impacts.push({ name: this.names.get(other.handle) ?? '', speed });
    });
  }

  /** Puts up or takes down a wall at a level crossing, as far as the player is concerned. */
  setWall(wall: keyof typeof WALLS, up: boolean) {
    const collider = this.walls.get(wall)!;
    // Rivals can never pass the last crossing, so for them that wall always stands.
    if (wall === 'last crossing') collider.setCollisionGroups(groups(SOLID, up ? ANYTHING_MOVABLE : MOVABLE));
    else collider.setEnabled(up);
  }

  /** Puts everything that can move back where it started. */
  reset() {
    for (const body of this.data.bodies) {
      const rigid = this.movable.get(body.name);
      if (!rigid) continue;
      const [x, y, z] = body.position;
      const [i, j, k, w] = body.rotation;
      rigid.setTranslation({ x, y, z }, true);
      rigid.setRotation({ x: i, y: j, z: k, w }, true);
      rigid.setLinvel(STILL, true);
      rigid.setAngvel(STILL, true);
      if (body.asleep) rigid.sleep();
    }
    this.setZone(1);
  }

  /** Nearest visible or movable object along a unit direction. */
  cast(from: Vec, direction: Vec, maxDistance: number, ignore?: RAPIER.RigidBody): RayHit | null {
    this.ray.origin = from;
    this.ray.dir = direction;
    const hit = this.physics.castRayAndGetNormal(
      this.ray, maxDistance, true, undefined, groups(QUERY, VISIBLE | ANYTHING_MOVABLE), undefined, ignore,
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

  /** True when no building stands between two points. */
  isClear(from: Vec, to: Vec) {
    this.ray.origin = from;
    this.ray.dir = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    return !this.physics.castRay(this.ray, 1, true, undefined, groups(QUERY, BUILDING));
  }

  /** True when a car would fit somewhere without touching anything solid. */
  hasRoom(car: RAPIER.RigidBody, position: Vec, rotation: RAPIER.Rotation) {
    return !this.physics.intersectionWithShape(
      position, rotation, car.collider(0).shape, undefined, groups(MOVABLE, SOLID | ANYTHING_MOVABLE), undefined, car,
    );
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
