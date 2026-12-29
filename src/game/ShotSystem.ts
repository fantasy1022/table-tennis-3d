import { BALL, NET, TABLE, Side, sideSign } from './constants';
import { BallState, simulate } from './PhysicsEngine';
import { V3, v3, clamp, gauss } from './math';

/** Player-facing shot buttons. */
export type ShotType = 'HIT' | 'CHOP' | 'TOPSPIN' | 'SMASH';
/** Internal shots additionally include the AI's high "pop-up" return. */
export type InternalShot = ShotType | 'LOB';
export type Timing = 'PERFECT' | 'GOOD' | 'EARLY' | 'LATE';

export interface ShotProfile {
  /** Horizontal launch speed (m/s). */
  speed: number;
  /** Topspin rate (rad/s); negative = backspin / chop. */
  topspin: number;
  /** Intended landing distance from the net (m). */
  depth: number;
  /** Desired clearance above the net tape (m). */
  netMargin: number;
}

export const SHOT_PROFILES: Record<InternalShot, ShotProfile> = {
  HIT: { speed: 8.6, topspin: 45, depth: 1.0, netMargin: 0.05 },
  CHOP: { speed: 5.6, topspin: -115, depth: 1.0, netMargin: 0.07 },
  TOPSPIN: { speed: 8.2, topspin: 175, depth: 1.05, netMargin: 0.12 },
  SMASH: { speed: 14.5, topspin: 40, depth: 0.95, netMargin: 0.02 },
  LOB: { speed: 5.0, topspin: 10, depth: 0.95, netMargin: 0.2 },
};

export const TIMING_WINDOW = { early: -0.32, late: 0.2, perfect: 0.055, good: 0.13 } as const;

export const TIMING_EFFECT: Record<Timing, { speed: number; aimSigma: number; vySigma: number; pull: number }> = {
  PERFECT: { speed: 1.1, aimSigma: 0.03, vySigma: 0.04, pull: 0 },
  GOOD: { speed: 1.0, aimSigma: 0.08, vySigma: 0.1, pull: 0 },
  EARLY: { speed: 0.93, aimSigma: 0.16, vySigma: 0.26, pull: -0.12 },
  LATE: { speed: 0.88, aimSigma: 0.16, vySigma: 0.26, pull: 0.12 },
};

/** Ball must be this high at contact for a SMASH opportunity. */
export const SMASH_HEIGHT = TABLE.height + 0.36;

export function judgeTiming(dt: number): Timing {
  const a = Math.abs(dt);
  if (a <= TIMING_WINDOW.perfect) return 'PERFECT';
  if (a <= TIMING_WINDOW.good) return 'GOOD';
  return dt < 0 ? 'EARLY' : 'LATE';
}

/** Spin vector for a heading: topspin about the axis (up x d), plus sidespin about up. */
export function spinVector(heading: { x: number; z: number }, topspin: number, sidespin = 0): V3 {
  const l = Math.hypot(heading.x, heading.z) || 1;
  const dx = heading.x / l;
  const dz = heading.z / l;
  return v3(topspin * dz, sidespin, -topspin * dx);
}

// ---------------------------------------------------------------------------
// Trajectory solver
// ---------------------------------------------------------------------------

interface Launch {
  vel: V3;
  spin: V3;
}

function launchFrom(theta: number, vy: number, vh: number, topspin: number): Launch {
  const h = { x: Math.sin(theta), z: Math.cos(theta) };
  return { vel: v3(h.x * vh, vy, h.z * vh), spin: spinVector(h, topspin) };
}

/** Table-plane contact points of a launch (infinite plane, no net). */
function planeBounces(start: V3, l: Launch, count: number): V3[] {
  const res = simulate({ pos: start, vel: l.vel, spin: l.spin }, 3, {
    infinitePlane: true,
    maxBounces: count,
  });
  return res.events.filter((e) => e.type === 'bounce').map((e) => e.pos);
}

function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Damped Newton on a square system with a numeric Jacobian. */
function newton(f: (p: number[]) => number[], p0: number[], eps: number[], iters = 10): { p: number[]; err: number } {
  let p = [...p0];
  let r = f(p);
  let err = Math.hypot(...r);
  for (let it = 0; it < iters && err > 0.004; it++) {
    const J: number[][] = r.map(() => new Array(p.length).fill(0));
    for (let j = 0; j < p.length; j++) {
      const q = [...p];
      q[j] += eps[j];
      const rq = f(q);
      for (let i = 0; i < r.length; i++) J[i][j] = (rq[i] - r[i]) / eps[j];
    }
    const step = solveLinear(J, r.map((x) => -x));
    if (!step) break;
    let lambda = 1;
    let improved = false;
    for (let k = 0; k < 5; k++) {
      const q = p.map((x, i) => x + step[i] * lambda);
      const rq = f(q);
      const e = Math.hypot(...rq);
      if (e < err) {
        p = q;
        r = rq;
        err = e;
        improved = true;
        break;
      }
      lambda *= 0.5;
    }
    if (!improved) break;
  }
  return { p, err };
}

const MISSING = 9; // residual for launches that never come down

/**
 * Solve a rally shot: from `start`, land on the table plane at (target.x, target.z)
 * with fixed horizontal speed `vh` and spin `topspin`.
 */
export function solveRallyShot(start: V3, target: { x: number; z: number }, vh: number, topspin: number) {
  const dx = target.x - start.x;
  const dz = target.z - start.z;
  const dist = Math.hypot(dx, dz);
  const theta0 = Math.atan2(dx, dz);
  const T = dist / (vh * 0.85);
  const gEff = 9.81 + topspin * 0.0042 * vh;
  const vy0 = (TABLE.height + BALL.radius - start.y) / T + 0.5 * gEff * T;
  const f = (p: number[]) => {
    const b = planeBounces(start, launchFrom(p[0], p[1], vh, topspin), 1)[0];
    return b ? [b.x - target.x, b.z - target.z] : [MISSING, MISSING];
  };
  const { p, err } = newton(f, [theta0, vy0], [0.002, 0.02], 10);
  return { launch: launchFrom(p[0], p[1], vh, topspin), err, theta: p[0], vy: p[1] };
}

/** Clearance (m) of the ball bottom above the net tape when it crosses z = 0 (infinite-plane sim). */
export function netClearance(start: V3, l: Launch): number {
  const res = simulate({ pos: start, vel: l.vel, spin: l.spin }, 2, { infinitePlane: true, maxBounces: 2 });
  const s = res.samples;
  for (let i = 1; i < s.length; i++) {
    if (Math.sign(s[i - 1].pos.z) !== Math.sign(s[i].pos.z) && s[i - 1].pos.z !== 0) {
      const f = s[i - 1].pos.z / (s[i - 1].pos.z - s[i].pos.z);
      const y = s[i - 1].pos.y + (s[i].pos.y - s[i - 1].pos.y) * f;
      return y - BALL.radius - NET.top;
    }
  }
  return -1;
}

export interface ReturnRequest {
  hitter: Side;
  contact: V3;
  shot: InternalShot;
  /** World-space aim: x in [-1,1] (left..right in world x), depth in [-1,1] (short..deep). */
  aim: { x: number; depth: number };
  timing: Timing;
  /** Was this a genuine smash opportunity (high ball)? */
  smashable?: boolean;
  /** Extra execution error multiplier (AI difficulty), 1 = baseline. */
  errorScale?: number;
  /** Extra pace multiplier (AI difficulty), 1 = baseline. */
  paceScale?: number;
  /** Deliberately botched shot (AI unforced / forced errors). */
  forcedError?: 'NET' | 'LONG' | 'WIDE' | null;
  rng: () => number;
}

export interface ShotResult {
  vel: V3;
  spin: V3;
  shot: InternalShot;
  timing: Timing;
  target: { x: number; z: number };
  speed: number;
}

/** Compute the outgoing ball for a rally return. */
export function computeReturn(req: ReturnRequest): ShotResult {
  const prof = SHOT_PROFILES[req.shot];
  const eff = TIMING_EFFECT[req.timing];
  const es = req.errorScale ?? 1;
  const dir = -sideSign(req.hitter); // direction of travel in z
  let speed = prof.speed * eff.speed * (req.paceScale ?? 1);
  let topspin = prof.topspin;
  let margin = prof.netMargin;
  if (req.shot === 'SMASH') {
    if (req.smashable) {
      speed *= req.timing === 'PERFECT' ? 1.12 : 1;
    } else {
      // forced smash off a low ball: less pace, riskier
      speed *= 0.72;
      margin = 0.05;
    }
  }
  const fe = req.forcedError ?? null;
  let depth = clamp(prof.depth + req.aim.depth * 0.25, 0.35, 1.28);
  if (fe === 'LONG') depth = TABLE.halfLength + 0.12 + req.rng() * 0.35;
  let tx =
    clamp(req.aim.x, -1, 1) * 0.56 + eff.pull * (req.hitter === 'near' ? 1 : -1) + gauss(req.rng) * eff.aimSigma * es;
  if (fe === 'WIDE') tx = (tx >= 0 ? 1 : -1) * (TABLE.halfWidth + 0.1 + req.rng() * 0.3);
  const tz = dir * depth + gauss(req.rng) * eff.aimSigma * 0.8 * es;
  const target = { x: tx, z: tz };

  let sol = solveRallyShot(req.contact, target, speed, topspin);
  for (let i = 0; i < 8 && netClearance(req.contact, sol.launch) < margin; i++) {
    speed *= 0.9;
    sol = solveRallyShot(req.contact, target, speed, topspin);
  }
  const vel = { ...sol.launch.vel };
  vel.y += gauss(req.rng) * eff.vySigma * es;
  if (fe === 'NET') vel.y -= 0.6 + req.rng() * 0.6;
  return { vel, spin: sol.launch.spin, shot: req.shot, timing: req.timing, target, speed };
}

// ---------------------------------------------------------------------------
// Serve
// ---------------------------------------------------------------------------

export const SERVE_HEIGHT = TABLE.height + 0.2;
export const SERVE_Z = TABLE.halfLength + 0.12;

const SERVE_PROFILES: Record<ShotType, { vh: number; topspin: number; own: number; opp: number }> = {
  HIT: { vh: 5.2, topspin: 30, own: 0.85, opp: 1.0 },
  CHOP: { vh: 4.2, topspin: -90, own: 0.65, opp: 0.75 },
  TOPSPIN: { vh: 5.0, topspin: 120, own: 0.8, opp: 1.05 },
  SMASH: { vh: 7.0, topspin: 50, own: 1.1, opp: 1.18 },
};

export function serveContact(server: Side, x: number): V3 {
  return v3(clamp(x, -0.6, 0.6), SERVE_HEIGHT, sideSign(server) * SERVE_Z);
}

/**
 * Solve a legal serve: first bounce on server's half, second on receiver's half at the aimed spot.
 */
export function computeServe(
  server: Side,
  shot: ShotType,
  contact: V3,
  aimX: number,
  rng: () => number,
  errorScale = 1,
): ShotResult {
  const prof = SERVE_PROFILES[shot];
  const s = sideSign(server);
  const target = { x: clamp(aimX, -1, 1) * 0.5 + gauss(rng) * 0.04 * errorScale, z: -s * prof.opp };
  const topspin = prof.topspin;
  const theta0 = Math.atan2(target.x - contact.x, target.z - contact.z);
  let best: { l: Launch; vh: number; clear: number } | null = null;
  // Move the first bounce back toward the server's end line until the serve clears the net.
  for (let own = prof.own; own <= 1.3; own += 0.1) {
    const z1 = s * own;
    const f = (p: number[]) => {
      const b = planeBounces(contact, launchFrom(p[0], p[1], p[2], topspin), 2);
      if (b.length < 2) return [MISSING, MISSING, MISSING];
      return [b[0].z - z1, b[1].x - target.x, b[1].z - target.z];
    };
    const { p, err } = newton(f, [theta0, -1.2, prof.vh], [0.002, 0.02, 0.02], 14);
    const l = launchFrom(p[0], p[1], p[2], topspin);
    const clear = err < 0.05 ? netClearance(contact, l) : -1;
    if (!best || clear > best.clear) best = { l, vh: p[2], clear };
    if (clear >= 0.025) break;
  }
  const l = best!.l;
  l.vel.y += gauss(rng) * 0.03 * errorScale;
  return { vel: l.vel, spin: l.spin, shot, timing: 'GOOD', target, speed: best!.vh };
}

// ---------------------------------------------------------------------------
// Contact planning (used by player assist & AI)
// ---------------------------------------------------------------------------

export interface ContactPlan {
  /** Seconds from now until the ideal contact. */
  t: number;
  pos: V3;
  vel: V3;
  /** Seconds from now until the bounce on the receiver's half. */
  bounceT: number;
  /** Seconds from now after which the ball is no longer playable. */
  lastT: number;
  smashable: boolean;
  apex: number;
}

/**
 * Find the ideal contact point for `side` given the current ball state.
 * Returns null if the ball will not bounce on that side's half.
 */
export function planContact(ball: BallState, side: Side): ContactPlan | null {
  const s = sideSign(side);
  const res = simulate(ball, 2.6, { stopOnFloor: true });
  const bounce = res.events.find((e) => e.type === 'bounce' && e.side === side);
  if (!bounce) return null;
  // the bounce must be the first event after which the ball travels toward this side's end
  const samples = res.samples.filter((p) => p.t > bounce.t + 0.03);
  if (samples.length === 0) return null;
  let apexSample = samples[0];
  for (const p of samples) {
    if (p.pos.y > apexSample.pos.y) apexSample = p;
    if (p.vel.y < 0) break;
  }
  const apex = apexSample.pos.y;
  let ideal = samples[samples.length - 1];
  let last = ideal;
  const highBall = apex >= SMASH_HEIGHT && Math.abs(apexSample.pos.z) < 2.6;
  if (highBall) {
    // strike at the apex, or on the way down if it kicked up very high
    ideal = apexSample;
    if (apex > SMASH_HEIGHT + 0.3) {
      for (const p of samples) {
        if (p.t > apexSample.t && p.pos.y <= SMASH_HEIGHT + 0.3) {
          ideal = p;
          break;
        }
      }
    }
  } else {
    for (const p of samples) {
      if (p.pos.z * s >= TABLE.halfLength + 0.22 || (p.vel.y < 0 && p.pos.y <= TABLE.height + 0.14)) {
        ideal = p;
        break;
      }
    }
  }
  for (const p of samples) {
    if (p.t < ideal.t) continue;
    last = p;
    if (p.pos.y <= TABLE.height - 0.12 || p.pos.z * s > TABLE.halfLength + 1.4) break;
  }
  return {
    t: ideal.t,
    pos: ideal.pos,
    vel: ideal.vel,
    bounceT: bounce.t,
    lastT: last.t,
    smashable: highBall,
    apex,
  };
}
