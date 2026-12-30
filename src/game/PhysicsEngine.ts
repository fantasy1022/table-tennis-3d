import { BALL, NET, PHYS, TABLE, Side, sideOfZ } from './constants';
import { V3, v3, clone, clamp } from './math';

export interface BallState {
  pos: V3;
  vel: V3;
  /** Angular velocity (rad/s), world space. */
  spin: V3;
}

export interface BounceKickInfo {
  /** Normalized world-space lateral kick direction X. */
  x: number;
  /** Normalized world-space lateral kick direction Z. */
  z: number;
  /** Pre-bounce sidespin (rad/s) around +y (+ = PRO, - = REV). */
  spinY: number;
  /** Kick speed impulse magnitude (m/s). */
  mag: number;
}

export type PhysicsEvent =
  | { type: 'bounce'; side: Side; pos: V3; speed: number; t: number; kick?: BounceKickInfo | null }
  | { type: 'net'; cord: boolean; pos: V3; t: number }
  | { type: 'floor'; pos: V3; t: number };

export interface SimOptions {
  /** Treat the table top as an infinite plane & ignore the net (used by the shot solver). */
  infinitePlane?: boolean;
  /** Stop after this many table bounces. */
  maxBounces?: number;
  /** Stop when the ball first touches the floor. */
  stopOnFloor?: boolean;
  /** Record a sample every N ticks (default 1). */
  sampleEvery?: number;
}

export interface SimSample {
  t: number;
  pos: V3;
  vel: V3;
}

export interface SimResult {
  samples: SimSample[];
  events: PhysicsEvent[];
  final: BallState;
}

const TABLE_TOP = TABLE.height;
const R = BALL.radius;
const SUB_DT = 1 / (PHYS.tickHz * PHYS.subSteps);
export const TICK_DT = 1 / PHYS.tickHz;

export const cloneBall = (b: BallState): BallState => ({
  pos: clone(b.pos),
  vel: clone(b.vel),
  spin: clone(b.spin),
});

/** Compute real physical spin rate in revolutions per minute (RPM) from 3D angular velocity (rad/s). */
export function computeSpinRpm(spin: V3): number {
  return Math.round((Math.hypot(spin.x, spin.y, spin.z) * 60) / (2 * Math.PI));
}

/** Acceleration from gravity + quadratic drag + Magnus lift (with boosted lateral sidespin curve). */
export function acceleration(vel: V3, spin: V3, out: V3 = v3()): V3 {
  const speed = Math.hypot(vel.x, vel.y, vel.z);
  const k = PHYS.dragK * speed;
  const m = PHYS.magnusK;
  const ms = m * PHYS.sideMagnusMult;
  // omega x v, amplifying horizontal sidespin (spin.y) Magnus curve while keeping topspin/backspin lift balanced
  const axMagnus = ms * (spin.y * vel.z) - m * (spin.z * vel.y);
  const ayMagnus = m * (spin.z * vel.x - spin.x * vel.z);
  const azMagnus = m * (spin.x * vel.y) - ms * (spin.y * vel.x);
  out.x = -k * vel.x + axMagnus;
  out.y = -PHYS.gravity - k * vel.y + ayMagnus;
  out.z = -k * vel.z + azMagnus;
  return out;
}

/**
 * Table bounce with restitution + friction acting on the contact-point slip velocity.
 * Topspin => contact point slips backwards => friction kicks the ball forward.
 * Backspin => contact point slips forwards => friction brakes the ball.
 * Treats the ball as a thin hollow sphere (I = 2/3 m r^2).
 */
export function applyTableBounce(b: BallState, restitution: number = PHYS.tableRestitution): BounceKickInfo | null {
  const vyIn = b.vel.y;
  b.vel.y = -vyIn * restitution;
  // slip velocity of contact point: v + omega x r_c, r_c = (0,-R,0)
  const ux = b.vel.x + b.spin.z * R;
  const uz = b.vel.z - b.spin.x * R;
  const uMag = Math.hypot(ux, uz);
  if (uMag > 1e-6) {
    // impulse toward rolling (hollow sphere: dv = -(2/5) u), smoothly saturated by Coulomb friction
    const rollDv = 0.4 * uMag;
    const maxDv = Math.max(1e-6, PHYS.tableFriction * (1 + restitution) * Math.abs(vyIn));
    const dv = maxDv * Math.tanh(rollDv / maxDv);
    const dvx = (-ux / uMag) * dv;
    const dvz = (-uz / uMag) * dv;
    b.vel.x += dvx;
    b.vel.z += dvz;
    // angular impulse: dOmega = (r_c x dv) * 3 / (2 R^2), r_c = (0,-R,0)
    // r_c x dv = (-R*dvz, 0, R*dvx)
    const f = 3 / (2 * R);
    b.spin.x += -dvz * f;
    b.spin.z += dvx * f;
  }

  // Table bounce sideways kick from sidespin (spin.y):
  // Couples tilted contact patch / corkscrew grip into horizontal lateral velocity.
  // PRO (spin.y > 0) traveling -z kicks -x (and +z kicks +x); REV (spin.y < 0) kicks opposite.
  let kick: BounceKickInfo | null = null;
  if (Math.abs(b.spin.y) > 1e-3) {
    const hSpeed = Math.hypot(b.vel.x, b.vel.z);
    const latX = hSpeed > 0.1 ? b.vel.z / hSpeed : -1;
    const latZ = hSpeed > 0.1 ? -b.vel.x / hSpeed : 0;
    const normalFactor = 0.45 + 0.55 * Math.min(1, Math.abs(vyIn) / 3.5);
    const sideKick =
      clamp(b.spin.y * PHYS.sideBounceKickK, -PHYS.sideBounceKickMax, PHYS.sideBounceKickMax) * normalFactor;
    const preSpinY = b.spin.y;
    b.vel.x += latX * sideKick;
    b.vel.z += latZ * sideKick;
    b.spin.y *= 0.86;
    const kx = latX * sideKick;
    const kz = latZ * sideKick;
    const mag = Math.hypot(kx, kz);
    if (mag > 1e-4) {
      kick = { x: kx / mag, z: kz / mag, spinY: preSpinY, mag };
    }
  }
  return kick;
}

/** True if (x,z) lies on the playing surface (edges count as in). */
export const onTable = (x: number, z: number): boolean =>
  Math.abs(x) <= TABLE.halfWidth + R * 0.5 && Math.abs(z) <= TABLE.halfLength + R * 0.5;

/**
 * Advance one sub-step. Pure function on the given state; pushes events.
 * Exposed for tests and for the trajectory solver.
 */
export function subStep(b: BallState, t: number, events: PhysicsEvent[], opts: SimOptions = {}): void {
  const a = acceleration(b.vel, b.spin);
  const px = b.pos.x;
  const py = b.pos.y;
  const pz = b.pos.z;
  b.vel.x += a.x * SUB_DT;
  b.vel.y += a.y * SUB_DT;
  b.vel.z += a.z * SUB_DT;
  b.pos.x += b.vel.x * SUB_DT;
  b.pos.y += b.vel.y * SUB_DT;
  b.pos.z += b.vel.z * SUB_DT;
  const decay = Math.exp(-PHYS.spinDecay * SUB_DT);
  b.spin.x *= decay;
  b.spin.y *= decay;
  b.spin.z *= decay;

  // --- Net ---
  if (!opts.infinitePlane) {
    const crossingFwd = pz > R && b.pos.z <= R; // moving toward far side
    const crossingBack = pz < -R && b.pos.z >= -R; // moving toward near side
    if ((crossingFwd || crossingBack) && Math.abs(b.pos.x) <= NET.halfLength) {
      const yBottom = b.pos.y - R;
      if (yBottom < NET.top && b.pos.y > TABLE_TOP) {
        const cord = b.pos.y > NET.top - R * 0.6;
        if (cord) {
          // Net cord: ball clips the tape, loses pace, pops up and trickles over.
          b.vel.z *= 0.35;
          b.vel.x *= 0.6;
          b.vel.y = Math.abs(b.vel.y) * 0.35 + 0.55;
          b.spin.x *= 0.3;
          b.spin.y *= 0.3;
          b.spin.z *= 0.3;
        } else {
          // Ball buried in the mesh: dead, drops back on hitter's side.
          b.pos.z = crossingFwd ? R : -R;
          b.vel.z = -b.vel.z * 0.12;
          b.vel.x *= 0.4;
          b.vel.y *= 0.4;
          b.spin.x *= 0.2;
          b.spin.y *= 0.2;
          b.spin.z *= 0.2;
        }
        events.push({ type: 'net', cord, pos: clone(b.pos), t });
      }
    }
  }

  // --- Table ---
  if (b.vel.y < 0 && b.pos.y - R <= TABLE_TOP && py - R >= TABLE_TOP - 0.012) {
    if (opts.infinitePlane || onTable(b.pos.x, b.pos.z)) {
      // interpolate to the exact contact point
      const f = (py - R - TABLE_TOP) / Math.max(1e-9, py - b.pos.y);
      b.pos.x = px + (b.pos.x - px) * f;
      b.pos.z = pz + (b.pos.z - pz) * f;
      b.pos.y = TABLE_TOP + R;
      const speed = Math.abs(b.vel.y);
      const kick = applyTableBounce(b);
      events.push({ type: 'bounce', side: sideOfZ(b.pos.z), pos: clone(b.pos), speed, t, kick });
    }
  }

  // --- Floor ---
  if (!opts.infinitePlane && b.pos.y - R <= 0 && b.vel.y < 0) {
    b.pos.y = R;
    b.vel.y = -b.vel.y * PHYS.floorRestitution;
    b.vel.x *= 0.7;
    b.vel.z *= 0.7;
    events.push({ type: 'floor', pos: clone(b.pos), t });
  }
}

/** Run a prediction / offline simulation from a state (does not mutate the input). */
export function simulate(start: BallState, duration: number, opts: SimOptions = {}): SimResult {
  const b = cloneBall(start);
  const events: PhysicsEvent[] = [];
  const samples: SimSample[] = [{ t: 0, pos: clone(b.pos), vel: clone(b.vel) }];
  const every = opts.sampleEvery ?? 1;
  const ticks = Math.ceil(duration * PHYS.tickHz);
  let bounces = 0;
  outer: for (let i = 1; i <= ticks; i++) {
    for (let s = 0; s < PHYS.subSteps; s++) {
      const before = events.length;
      const t = (i - 1) * TICK_DT + (s + 1) * SUB_DT;
      subStep(b, t, events, opts);
      for (let e = before; e < events.length; e++) {
        const ev = events[e];
        if (ev.type === 'bounce') bounces++;
        if (opts.maxBounces !== undefined && bounces >= opts.maxBounces) break outer;
        if (opts.stopOnFloor && ev.type === 'floor') break outer;
      }
      if (opts.infinitePlane && b.pos.y < TABLE_TOP - 0.5) break outer;
    }
    if (i % every === 0) samples.push({ t: i * TICK_DT, pos: clone(b.pos), vel: clone(b.vel) });
  }
  return { samples, events, final: b };
}

/**
 * Live physics world: owns the ball and advances it with a 60 Hz fixed-timestep accumulator.
 */
export class PhysicsEngine {
  ball: BallState = { pos: v3(0, 1, 1.5), vel: v3(), spin: v3() };
  /** When false the ball is held (serve) and not integrated. */
  active = false;
  time = 0;
  private acc = 0;

  reset(pos: V3): void {
    this.ball = { pos: clone(pos), vel: v3(), spin: v3() };
    this.active = false;
    this.acc = 0;
  }

  launch(vel: V3, spin: V3, pos?: V3): void {
    if (pos) this.ball.pos = clone(pos);
    this.ball.vel = clone(vel);
    this.ball.spin = clone(spin);
    this.active = true;
  }

  /** Advance by real dt; returns the events that occurred. Interpolation alpha in `alpha`. */
  step(dt: number): PhysicsEvent[] {
    const events: PhysicsEvent[] = [];
    if (!this.active) {
      this.acc = 0;
      return events;
    }
    this.acc += Math.min(dt, 0.1);
    while (this.acc >= TICK_DT) {
      this.tick(events);
      this.acc -= TICK_DT;
    }
    return events;
  }

  /** One fixed 60 Hz tick. */
  tick(events: PhysicsEvent[] = []): PhysicsEvent[] {
    for (let s = 0; s < PHYS.subSteps; s++) {
      this.time += SUB_DT;
      subStep(this.ball, this.time, events);
    }
    return events;
  }

  predict(duration: number, opts: SimOptions = {}): SimResult {
    return simulate(this.ball, duration, opts);
  }
}
