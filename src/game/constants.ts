/**
 * World conventions (shared by physics, gameplay and rendering):
 *  - Units are metres / seconds.
 *  - y is up; the floor is y = 0.
 *  - The table is centred on the origin, its long axis on z.
 *  - The human player (C. Lin, TPE) defends the +z half ("near"), the AI defends the -z half ("far").
 */
export const TABLE = {
  length: 2.74,
  width: 1.525,
  height: 0.76,
  halfLength: 1.37,
  halfWidth: 0.7625,
  thickness: 0.025,
} as const;

export const NET = {
  height: 0.1525,
  /** Net extends 15.25 cm beyond each side line. */
  halfLength: 0.7625 + 0.1525,
  top: TABLE.height + 0.1525,
} as const;

export const BALL = {
  radius: 0.02,
  mass: 0.0027,
  /** Visual scale for broadcast / mobile readability (physics keeps the real 40 mm ball). */
  visualScale: 1.6,
} as const;

export const PHYS = {
  gravity: 9.81,
  /** Quadratic drag constant: a = -k |v| v (0.5 rho Cd A / m). */
  dragK: 0.11,
  /** Magnus constant: a = kM (omega x v). */
  magnusK: 0.0042,
  /** Extra lateral sidespin (spin.y) Magnus multiplier for unmistakable 3D sideways curve. */
  sideMagnusMult: 1.45,
  /** Exponential spin decay per second in flight. */
  spinDecay: 0.25,
  tableRestitution: 0.88,
  tableFriction: 0.2,
  /** Lateral bounce kick coefficient from sidespin (spin.y) in m/s per rad/s. */
  sideBounceKickK: 0.008,
  /** Maximum single-bounce lateral sidespin kick (m/s). */
  sideBounceKickMax: 2.35,
  floorRestitution: 0.55,
  /** Fixed simulation tick. */
  tickHz: 60,
  /** Internal sub-steps per tick (240 Hz integration) for crisp collisions. */
  subSteps: 4,
} as const;

export type Side = 'near' | 'far';
export const other = (s: Side): Side => (s === 'near' ? 'far' : 'near');
/** Sign of z for a side's half of the table. */
export const sideSign = (s: Side): number => (s === 'near' ? 1 : -1);
export const sideOfZ = (z: number): Side => (z >= 0 ? 'near' : 'far');
