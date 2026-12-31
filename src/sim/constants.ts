// Numbers from the original game. Units are feet, seconds and kilograms; Z is up.

/** Physics time per game frame (Starting.ls: havok.timeStep, havok.subSteps). */
export const TIME_STEP = 0.04;
export const SUB_STEPS = 6;

/**
 * Game frames per real second. The original timeline is set to 30 fps while each frame
 * advances physics by 0.04 s, so the game runs 1.2x faster than its own clock.
 */
export const FRAMES_PER_SECOND = 30;

export const GRAVITY = -32;

/** havok.dragParameters: force and torque per unit of velocity, on every body. */
export const LINEAR_DRAG = 100;
export const ANGULAR_DRAG = 100;

/** Player handling (DriveHuman.ls). Gains are applied once per game frame. */
export const handling = {
  maxSpeed: 248,
  maxReverseSpeed: (248 * 2) / 3,
  minSpeed: 2,
  maxTurnSpeed: 3,
  acceleration: 0.02,
  reverseAcceleration: 0.02,
  brake: 0.1,
  turn: 0.4,
  turnReturn: 0.4,
  grip: 0.3,
  drag: 0.02,
  /** Upward kick when the surface changes, such as mounting a kerb. */
  kerbHop: 20,
  antiRoll: 0.2,
  /** Above this height the car counts as airborne. */
  maxHeight: 1,
  /** Pressing reverse above this speed starts a handbrake slide. */
  handbrakeSpeed: 20,
  handbrakeTurn: 25,
};

/** Seconds upside down before the car is put back on its wheels. */
export const FLIP_DELAY = 1;
/** Seconds without control afterwards. The original waits up to 4; that feels broken. */
export const FLIP_RECOVERY = 0.6;

/** Seconds with no city below the car before it is returned to the last good spot. */
export const LOST_DELAY = 1.5;

/** Chase camera (CameraTrack1.ls). */
export const chase = {
  back: 9,
  up: 4,
  lookUp: 2,
  positionSteps: 3,
  targetSteps: 6,
  warning: 4,
  danger: 1.2,
  dangerUp: 0.8,
  maxDistance: 15,
  near: 1,
  far: 1000,
};

/** Fuel and bodywork (the original's settings text). */
export const FUEL_MAX = 4000;
export const BODY_MAX = 100;
export const FUEL_PICKUP = 500;
export const REPAIR_PICKUP = 40;

/** Damage points. The first two are per metre per second of impact speed. */
export const DAMAGE = { rival: 2, obstacle: 0.2, landing: 1, flip: 12 };
/** Impacts slower than this, in metres per second, are ignored. */
export const MIN_IMPACT = 1;
/** Falling slower than this onto the ground, in feet per second, does no damage. */
export const SAFE_FALL = 8;
export const METRES_PER_FOOT = 0.3048;

/** Pickups float this far above their recorded spot (Bonus.ls). */
export const PICKUP_HEIGHT = 1.5;
/**
 * The original tests a sphere around the car, 2.2 ft in radius, against one around the
 * pickup. The pickup's size is in a mesh format we cannot read, so 1.8 ft is an estimate.
 */
export const PICKUP_REACH = 2.2 + 1.8;
