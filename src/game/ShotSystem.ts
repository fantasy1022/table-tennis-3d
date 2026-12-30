import { BALL, NET, TABLE, Side, other, sideSign } from './constants';
import { BallState, computeSpinRpm, onTable, simulate } from './PhysicsEngine';
import { V3, v3, clamp, gauss } from './math';

export { computeSpinRpm };

/** Player-facing 4 physical shot buttons. */
export type ShotType = 'HIT' | 'CHOP' | 'TOPSPIN' | 'SMASH';
/** Dynamic over-the-table short-game shots mapped onto the 4 buttons when receiving a short ball. */
export type ShortShotType = 'DROP' | 'PUSH' | 'FLICK';
/** Internal shots additionally include short-game shots and the AI's high "pop-up" return. */
export type InternalShot = ShotType | ShortShotType | 'LOB';
export type Timing = 'PERFECT' | 'GOOD' | 'EARLY' | 'LATE';

export type ServeHand = 'FH' | 'BH';
export type ServeSidespin = 'PRO' | 'NONE' | 'REV';
export type ServeLength = 'SHORT' | 'LONG';
export type ReadPenalty = 'STRETCHED' | 'JAMMED' | null;

export interface ServeOptions {
  hand: ServeHand;
  sidespin: ServeSidespin;
  length: ServeLength;
}

export const DEFAULT_SERVE_OPTIONS: ServeOptions = {
  hand: 'FH',
  sidespin: 'PRO',
  length: 'SHORT',
};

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
  DROP: { speed: 3.1, topspin: -72, depth: 0.49, netMargin: 0.032 },
  PUSH: { speed: 6.4, topspin: -140, depth: 1.16, netMargin: 0.05 },
  FLICK: { speed: 9.6, topspin: 165, depth: 1.04, netMargin: 0.06 },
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

/** Map the 4 ergonomic shot buttons to over-the-table short-game shots. */
export function mapShortGameShot(shot: ShotType): InternalShot {
  switch (shot) {
    case 'CHOP':
      return 'DROP';
    case 'HIT':
      return 'PUSH';
    case 'TOPSPIN':
      return 'FLICK';
    case 'SMASH':
      return 'SMASH';
  }
}

/** Spin vector for a heading: topspin about the axis (up x d), plus sidespin about up (+y = PRO, -y = REV). */
export function spinVector(heading: { x: number; z: number }, topspin: number, sidespin = 0): V3 {
  const l = Math.hypot(heading.x, heading.z) || 1;
  const dx = heading.x / l;
  const dz = heading.z / l;
  return v3(topspin * dz, sidespin, -topspin * dx);
}

/** Extract travel-relative topspin (>0 topspin, <0 backspin) and world sidespin (+y PRO, -y REV). */
export function extractSpinComponents(vel: V3, spin: V3): { topspin: number; sidespin: number } {
  const h = Math.hypot(vel.x, vel.z);
  const topspin = h > 1e-4 ? (spin.x * vel.z - spin.z * vel.x) / h : spin.x;
  return { topspin, sidespin: spin.y };
}

export interface SpinTelegraph {
  label: string;
  kind: 'pro' | 'rev' | 'back' | 'top';
  /** Real physical spin rate in revolutions per minute (RPM). */
  rpm: number;
}

/** Minimum spin rate (RPM) required to display WTT broadcast spin telemetry. */
export const MIN_BROADCAST_SPIN_RPM = 400;

/** Human-readable spin telegraph badge + live RPM for spinny balls (rpm >= 400). */
export function describeIncomingSpin(vel: V3, spin: V3): SpinTelegraph | null {
  const rpm = computeSpinRpm(spin);
  if (rpm < MIN_BROADCAST_SPIN_RPM) return null;
  const { topspin, sidespin } = extractSpinComponents(vel, spin);
  const absSide = Math.abs(sidespin);
  const absTop = Math.abs(topspin);
  if (absSide >= 45) {
    const isPro = sidespin > 0;
    const prefix = isPro ? '↺ 順側' : '↻ 逆側';
    const vert = topspin < -45 ? '下' : topspin > 50 ? '上' : '旋';
    return { label: `${prefix}${vert}`, kind: isPro ? 'pro' : 'rev', rpm };
  }
  if (topspin <= -75) return { label: '↓ 重下旋', kind: 'back', rpm };
  if (topspin >= 95 && absTop >= 95) return { label: '↑ 強上旋', kind: 'top', rpm };
  if (absSide >= 25) {
    const isPro = sidespin > 0;
    return { label: isPro ? '↺ 順側旋' : '↻ 逆側旋', kind: isPro ? 'pro' : 'rev', rpm };
  }
  if (topspin <= -25) return { label: '↓ 下旋', kind: 'back', rpm };
  if (topspin >= 25) return { label: '↑ 上旋', kind: 'top', rpm };
  return null;
}

/** Format a crisp broadcast tag for a serve combination (e.g. "SERVE • 正手順側下短"). */
export function formatServeTag(shot: ShotType, opts: ServeOptions): string {
  const hand = opts.hand === 'FH' ? '正手' : '反手';
  const side = opts.sidespin === 'PRO' ? '順側' : opts.sidespin === 'REV' ? '逆側' : '';
  const len = opts.length === 'SHORT' ? '短' : '長';
  if (shot === 'SMASH') {
    return `SERVE • ${hand}${side}急${len}`;
  }
  if (side) {
    const vert = shot === 'CHOP' ? '下' : shot === 'TOPSPIN' ? '上' : '平';
    return `SERVE • ${hand}${side}${vert}${len}`;
  }
  const vert = shot === 'CHOP' ? '下旋' : shot === 'TOPSPIN' ? '上旋' : '不轉';
  return `SERVE • ${hand}${vert}${len}球`;
}

/** Format live serve preview badge inside the serve selector bar. */
export function formatServePreview(opts: ServeOptions): string {
  const hand = opts.hand === 'FH' ? '正手' : '反手';
  const side = opts.sidespin === 'PRO' ? '順側' : opts.sidespin === 'REV' ? '逆側' : '無側旋';
  const len = opts.length === 'SHORT' ? '短球' : '長球';
  return `${hand}${side} • ${len} — 按球路鈕發球`;
}

// ---------------------------------------------------------------------------
// Trajectory solver
// ---------------------------------------------------------------------------

interface Launch {
  vel: V3;
  spin: V3;
}

function launchFrom(theta: number, vy: number, vh: number, topspin: number, sidespin = 0): Launch {
  const h = { x: Math.sin(theta), z: Math.cos(theta) };
  return { vel: v3(h.x * vh, vy, h.z * vh), spin: spinVector(h, topspin, sidespin) };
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
 * with fixed horizontal speed `vh`, `topspin`, and optional `sidespin`.
 */
export function solveRallyShot(start: V3, target: { x: number; z: number }, vh: number, topspin: number, sidespin = 0) {
  const dx = target.x - start.x;
  const dz = target.z - start.z;
  const dist = Math.hypot(dx, dz);
  const theta0 = Math.atan2(dx, dz);
  const T = dist / (vh * 0.85);
  const gEff = 9.81 + topspin * 0.0042 * vh;
  const vy0 = (TABLE.height + BALL.radius - start.y) / T + 0.5 * gEff * T;
  const f = (p: number[]) => {
    const b = planeBounces(start, launchFrom(p[0], p[1], vh, topspin, sidespin), 1)[0];
    return b ? [b.x - target.x, b.z - target.z] : [MISSING, MISSING];
  };
  const { p, err } = newton(f, [theta0, vy0], [0.002, 0.02], 10);
  return { launch: launchFrom(p[0], p[1], vh, topspin, sidespin), err, theta: p[0], vy: p[1] };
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
  /** Incoming ball spin at contact (used for semi-realistic "吃旋轉" deflection & lift/drop). */
  incomingSpin?: V3;
  /** Incoming ball velocity at contact (used to project topspin/backspin along travel axis). */
  incomingVel?: V3;
  /** Depth-read footwork penalty (STRETCHED on short ball or JAMMED on long ball). */
  readPenalty?: ReadPenalty;
  /** Whether the hitter is using forehand or backhand (e.g. backhand FLICK banana sidespin). */
  forehand?: boolean;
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

/** Compute the outgoing ball for a rally return, incorporating 3D spin reading & footwork penalties. */
export function computeReturn(req: ReturnRequest): ShotResult {
  const prof = SHOT_PROFILES[req.shot];
  const eff = TIMING_EFFECT[req.timing];
  const es = req.errorScale ?? 1;
  const dir = -sideSign(req.hitter); // direction of travel in z
  let speed = prof.speed * eff.speed * (req.paceScale ?? 1);
  let topspin = prof.topspin;
  let sidespin = 0;
  let margin = prof.netMargin;
  let vyBias = 0;

  if (req.shot === 'FLICK') {
    // Backhand banana flick (擰拉) imparts strong sidespin; forehand flick imparts mild counter-sidespin.
    sidespin = (req.forehand === false ? 85 : -35) * sideSign(req.hitter);
  }

  if (req.shot === 'SMASH') {
    if (req.smashable) {
      speed *= req.timing === 'PERFECT' ? 1.12 : 1;
    } else {
      speed *= 0.72;
      margin = 0.05;
    }
  }

  // Incoming spin analysis ("吃旋轉")
  const inVel = req.incomingVel ?? v3(0, 0, sideSign(req.hitter) * 5);
  const { topspin: inTop, sidespin: inSide } = req.incomingSpin
    ? extractSpinComponents(inVel, req.incomingSpin)
    : { topspin: 0, sidespin: 0 };

  // 1. Sidespin lateral deflection: incoming spin.y pushes return laterally unless compensated by opposite aim.x
  let spinDeflectX = 0;
  if (Math.abs(inSide) > 15) {
    const timingMult = req.timing === 'PERFECT' ? 0.85 : req.timing === 'GOOD' ? 1.0 : 1.18;
    const shotAbsorb = req.shot === 'DROP' ? 0.72 : req.shot === 'LOB' ? 0.6 : 1.0;
    spinDeflectX = sideSign(req.hitter) * (inSide / 160) * 0.5 * timingMult * shotAbsorb;
  }

  // 2. Vertical spin reaction: heavy backspin pulls HIT / mistimed FLICK down; heavy topspin pops passive CHOP up
  if (inTop < -60) {
    const excess = clamp((-inTop - 60) / 80, 0, 1.5);
    if (req.shot === 'HIT') {
      vyBias -= excess * (req.timing === 'PERFECT' ? 0.12 : req.timing === 'GOOD' ? 0.42 : 0.78);
    } else if (req.shot === 'FLICK') {
      // Aggressive over-the-table flick requires PERFECT (or tight GOOD) timing against heavy backspin
      vyBias -= excess * (req.timing === 'PERFECT' ? 0.04 : req.timing === 'GOOD' ? 0.24 : 0.88);
    } else if (req.shot === 'PUSH') {
      if (req.timing === 'EARLY') vyBias += 0.28;
      else if (req.timing === 'LATE') vyBias -= 0.34;
    }
  } else if (inTop > 80) {
    const excess = clamp((inTop - 80) / 90, 0, 1.5);
    if (req.shot === 'CHOP' || req.shot === 'DROP') {
      vyBias += excess * (req.timing === 'PERFECT' ? 0.14 : req.timing === 'GOOD' ? 0.55 : 0.92);
      if (req.timing !== 'PERFECT') {
        margin = Math.max(margin, 0.22);
        speed *= 0.86;
      }
    }
  } else if (req.shot === 'PUSH' && (req.timing === 'EARLY' || req.timing === 'LATE')) {
    vyBias += req.timing === 'EARLY' ? 0.22 : -0.22;
  }

  // 3. Depth-read footwork penalties (STRETCHED lunge on short ball / JAMMED on long ball)
  if (req.readPenalty === 'STRETCHED') {
    speed = Math.min(speed * 0.65, 4.9);
    topspin = 12;
    sidespin = 0;
    margin = Math.max(margin, 0.28);
    vyBias += 0.35;
  } else if (req.readPenalty === 'JAMMED') {
    speed = Math.min(speed * 0.62, 5.1);
    topspin = 15;
    sidespin = 0;
    margin = Math.max(margin, 0.26);
    vyBias += 0.4;
  }

  const fe = req.forcedError ?? null;
  let depth: number;
  if (req.shot === 'DROP' && !req.readPenalty) {
    // Keep 擺短 cleanly inside the short zone even while player holds W to step in!
    depth = clamp(prof.depth + req.aim.depth * 0.05, 0.43, 0.58);
  } else if (req.shot === 'PUSH' && !req.readPenalty) {
    depth = clamp(prof.depth + req.aim.depth * 0.12, 1.02, 1.28);
  } else {
    depth = clamp(prof.depth + req.aim.depth * 0.25, 0.35, 1.28);
  }
  if (fe === 'LONG') depth = TABLE.halfLength + 0.12 + req.rng() * 0.35;

  const aimSpan = req.shot === 'DROP' ? 0.44 : 0.56;
  let tx =
    clamp(req.aim.x, -1, 1) * aimSpan +
    spinDeflectX +
    eff.pull * (req.hitter === 'near' ? 1 : -1) +
    gauss(req.rng) * eff.aimSigma * es;
  if (fe === 'WIDE') tx = (tx >= 0 ? 1 : -1) * (TABLE.halfWidth + 0.1 + req.rng() * 0.3);
  const tz = dir * depth + gauss(req.rng) * eff.aimSigma * 0.8 * es;
  const target = { x: tx, z: tz };

  let sol = solveRallyShot(req.contact, target, speed, topspin, sidespin);
  for (let i = 0; i < 8 && netClearance(req.contact, sol.launch) < margin; i++) {
    speed *= 0.9;
    sol = solveRallyShot(req.contact, target, speed, topspin, sidespin);
  }
  const vel = { ...sol.launch.vel };
  vel.y += vyBias + gauss(req.rng) * eff.vySigma * es;
  if (fe === 'NET') vel.y -= 0.6 + req.rng() * 0.6;
  return { vel, spin: sol.launch.spin, shot: req.shot, timing: req.timing, target, speed };
}

// ---------------------------------------------------------------------------
// Layered Serve System (FH/BH × PRO/NONE/REV × SHORT/LONG × 4 shot buttons)
// ---------------------------------------------------------------------------

export const SERVE_HEIGHT = TABLE.height + 0.2;
export const SERVE_Z = TABLE.halfLength + 0.12;

interface ServeSpec {
  vh: number;
  topspin: number;
  sidespin: number;
  ownStart: number;
  ownMax: number;
  opp: number;
}

const SERVE_SPECS: Record<ServeLength, Record<ShotType, ServeSpec>> = {
  SHORT: {
    HIT: { vh: 2.8, topspin: 18, sidespin: 120, ownStart: 0.44, ownMax: 0.78, opp: 0.48 },
    CHOP: { vh: 2.7, topspin: -105, sidespin: 140, ownStart: 0.44, ownMax: 0.76, opp: 0.48 },
    TOPSPIN: { vh: 2.75, topspin: 55, sidespin: 132, ownStart: 0.4, ownMax: 0.74, opp: 0.47 },
    SMASH: { vh: 2.95, topspin: 28, sidespin: 108, ownStart: 0.42, ownMax: 0.76, opp: 0.48 },
  },
  LONG: {
    HIT: { vh: 5.4, topspin: 32, sidespin: 120, ownStart: 0.9, ownMax: 1.3, opp: 1.12 },
    CHOP: { vh: 4.8, topspin: -102, sidespin: 140, ownStart: 0.86, ownMax: 1.28, opp: 1.09 },
    TOPSPIN: { vh: 5.3, topspin: 128, sidespin: 132, ownStart: 0.88, ownMax: 1.3, opp: 1.14 },
    SMASH: { vh: 7.0, topspin: 55, sidespin: 108, ownStart: 1.06, ownMax: 1.32, opp: 1.2 },
  },
};

/** Default serve X position by serve hand: FH stands near backhand corner (-0.45 for near), BH more central (-0.15). */
export function defaultServeX(server: Side, hand: ServeHand): number {
  const right = server === 'near' ? 1 : -1;
  return -right * (hand === 'FH' ? 0.45 : 0.15);
}

export function serveContact(server: Side, x: number): V3 {
  return v3(clamp(x, -0.62, 0.62), SERVE_HEIGHT, sideSign(server) * SERVE_Z);
}

/**
 * Solve a legal serve for any combination of FH/BH × PRO/NONE/REV × SHORT/LONG × shotButton.
 * - FH excels at heavier sidespin (~1.25× BH).
 * - BH launches faster (~1.12× FH) with a flatter trajectory and quicker recovery.
 * - SHORT serves land shallow (0.42–0.62m) so bounce 2 on receiver's half stays ON the table.
 * - LONG serves land deep (1.05–1.28m) so the ball exits past the receiver's endline.
 */
export function computeServe(
  server: Side,
  shot: ShotType,
  contact: V3,
  aimX: number,
  rng: () => number,
  errorScale = 1,
  options?: Partial<ServeOptions>,
): ShotResult {
  const opts: ServeOptions = {
    hand: options?.hand ?? 'FH',
    sidespin: options?.sidespin ?? 'NONE',
    length: options?.length ?? 'LONG',
  };
  const spec = SERVE_SPECS[opts.length][shot];
  const s = sideSign(server);
  const oppSide = other(server);

  // Authentic FH vs BH differentiation
  const sideDir = opts.sidespin === 'PRO' ? 1 : opts.sidespin === 'REV' ? -1 : 0;
  const sideMult = opts.hand === 'FH' ? 1.25 : 1.0;
  const sidespin = sideDir * spec.sidespin * sideMult;
  const topspin = spec.topspin;

  // For SHORT serves with strong sidespin, keep aim inside a safe lateral corridor
  // so bounce 1, bounce 2, and the sideways-kicked bounce 3 all stay cleanly ON the table.
  const aimSpan = opts.length === 'SHORT' ? 0.3 : 0.48;
  let sideSafeOffset = 0;
  if (opts.length === 'SHORT' && sideDir !== 0) {
    // Bounce 3 kicks toward -s * sideDir; pull slightly away from whichever sideline is threatened
    if (sideDir > 0) {
      sideSafeOffset = s * 0.2;
    } else {
      // REV from FH corner (contact.x * s < -0.25) needs target near center so bounce 1 doesn't clip left edge
      sideSafeOffset = contact.x * s < -0.25 ? s * 0.08 : -s * 0.16;
    }
  }
  const targetX = clamp(clamp(aimX, -1, 1) * aimSpan + sideSafeOffset + gauss(rng) * 0.03 * errorScale, -0.5, 0.5);

  // BH uses slightly deeper first-bounce & target geometry for ~1.12x faster launch speed
  const bhBoost = opts.hand === 'BH';
  const oppBase =
    opts.length === 'SHORT'
      ? clamp(spec.opp + (bhBoost ? 0.05 : 0.0), 0.47, 0.6)
      : clamp(spec.opp + (bhBoost ? 0.1 : -0.04), 1.05, 1.26);

  const ownCandidates: number[] = [];
  if (opts.length === 'SHORT') {
    const startOwn = bhBoost ? spec.ownStart + 0.14 : spec.ownStart;
    const maxOwn = bhBoost ? spec.ownMax + 0.2 : spec.ownMax;
    for (let o = startOwn; o <= maxOwn + 1e-6; o += 0.06) ownCandidates.push(o);
    ownCandidates.push(0.38, 0.32, 0.92, 1.04, 1.14, 1.22);
  } else {
    const startOwn = bhBoost ? Math.min(1.24, spec.ownStart + 0.24) : Math.max(0.74, spec.ownStart - 0.12);
    const maxOwn = bhBoost ? 1.32 : Math.min(1.06, spec.ownMax - 0.14);
    for (let o = startOwn; o <= maxOwn + 1e-6; o += 0.06) ownCandidates.push(o);
    ownCandidates.push(1.12, 1.2, 0.82, 0.72);
  }

  let best: { l: Launch; vh: number; score: number; targetZ: number; targetX: number } | null = null;
  let bestScore = -Infinity;
  const oppOffsets = opts.length === 'SHORT' ? [0, -0.04, 0.04, -0.06] : [0, 0.04, -0.04];
  const txCandidates =
    opts.length === 'SHORT'
      ? [
          targetX,
          clamp(targetX - s * sideDir * 0.18, -0.44, 0.44),
          clamp(targetX + s * sideDir * 0.24, -0.44, 0.44),
          clamp(s * sideDir * 0.26, -0.44, 0.44),
          0,
        ]
      : [targetX];

  outerServe: for (const tx of txCandidates) {
    for (const oppOff of oppOffsets) {
      const oppDepth =
        opts.length === 'SHORT' ? clamp(oppBase + oppOff, 0.43, 0.6) : clamp(oppBase + oppOff, 1.05, 1.28);
      const targetZ = -s * oppDepth;
      const theta0 = Math.atan2(tx - contact.x, targetZ - contact.z);

      for (const own of ownCandidates) {
        const z1 = s * own;
        const d1 = Math.abs(contact.z - z1);
        const d2 = Math.abs(z1 - targetZ);
        const gEff = Math.max(6.0, 9.81 + topspin * 0.0042 * spec.vh);
        const apexH = opts.length === 'SHORT' ? 0.215 : bhBoost ? 0.22 : 0.29;
        const vyPost = Math.sqrt(2 * gEff * apexH);
        const t2 = (2 * vyPost) / gEff;
        const initVh = clamp(d2 / Math.max(0.15, t2), 1.6, 11.5);
        const t1 = d1 / initVh;
        const initVy = (TABLE.height + BALL.radius - contact.y + 0.5 * gEff * t1 * t1) / Math.max(0.04, t1);

        const f = (p: number[]) => {
          const b = planeBounces(contact, launchFrom(p[0], p[1], p[2], topspin, sidespin), 2);
          if (b.length < 2) return [MISSING, MISSING, MISSING];
          return [b[0].z - z1, b[1].x - tx, b[1].z - targetZ];
        };

        // Try analytical branch + downward-strike branch + soft-lift branch if needed
        const guesses: [number, number, number][] = [
          [theta0, initVy, initVh],
          [theta0, -2.2, Math.max(2.2, spec.vh)],
        ];
        if (opts.length === 'SHORT') guesses.push([theta0, 1.4, 2.3]);

        for (const guess of guesses) {
          const { p, err } = newton(f, guess, [0.002, 0.02, 0.02], 16);
          if (err > 0.06 || p[2] < 1.2 || p[2] > 14) continue;

          const l = launchFrom(p[0], p[1], p[2], topspin, sidespin);
          const clear = netClearance(contact, l);
          if (clear < 0.015) continue;

          // Full physical verification (net + real table bounds + bounce 2/3 length check)
          const sim = simulate({ pos: contact, vel: l.vel, spin: l.spin }, 2.4, { stopOnFloor: true });
          const hitNet = sim.events.some((e) => e.type === 'net');
          if (hitNet) continue;
          const bcs = sim.events.filter((e) => e.type === 'bounce');
          if (bcs.length < 2) continue;
          if (bcs[0].type !== 'bounce' || bcs[0].side !== server) continue;
          if (bcs[1].type !== 'bounce' || bcs[1].side !== oppSide) continue;

          const recvDepth = Math.abs(bcs[1].pos.z);
          let lengthValid = false;
          if (opts.length === 'SHORT') {
            const hasBounce3 =
              bcs.length >= 3 && bcs[2].type === 'bounce' && bcs[2].side === oppSide && onTable(bcs[2].pos.x, bcs[2].pos.z);
            lengthValid = recvDepth >= 0.42 && recvDepth <= 0.62 && hasBounce3;
          } else {
            const noBounce3 = bcs.length === 2;
            lengthValid = recvDepth >= 1.02 && recvDepth <= 1.32 && noBounce3;
          }

          const desiredClear = bhBoost ? 0.032 : 0.065;
          const score = (lengthValid ? 100 : 0) - Math.abs(clear - desiredClear) * 20 - err * 10;
          if (score > bestScore) {
            bestScore = score;
            best = { l, vh: Math.hypot(l.vel.x, l.vel.z), score, targetZ, targetX: tx };
          }
          if (lengthValid && clear >= 0.02 && clear <= 0.14) break outerServe;
        }
      }
      if (bestScore >= 95) break outerServe;
    }
  }

  // Fallback safe solve if extreme combination ever missed
  if (!best) {
    const fallbackZ = -s * (opts.length === 'SHORT' ? 0.5 : 1.12);
    const sol = solveRallyShot(contact, { x: targetX, z: fallbackZ }, spec.vh, topspin, sidespin);
    best = { l: sol.launch, vh: spec.vh, score: 0, targetZ: fallbackZ, targetX };
  }

  const l = { vel: { ...best.l.vel }, spin: { ...best.l.spin } };
  if (errorScale > 0) {
    l.vel.y += gauss(rng) * (opts.length === 'SHORT' ? 0.015 : 0.03) * errorScale;
  }
  return {
    vel: l.vel,
    spin: l.spin,
    shot,
    timing: 'GOOD',
    target: { x: best.targetX, z: best.targetZ },
    speed: Math.hypot(l.vel.x, l.vel.y, l.vel.z),
  };
}

// ---------------------------------------------------------------------------
// Contact planning & Long/Short Ball Depth Classification
// ---------------------------------------------------------------------------

export interface ContactPlan {
  /** Seconds from now until the ideal contact. */
  t: number;
  pos: V3;
  vel: V3;
  /** Seconds from now until the first bounce on the receiver's half. */
  bounceT: number;
  /** Exact table landing position of the first bounce on the receiver's half. */
  bouncePos: V3;
  /** Seconds from now after which the ball is no longer playable. */
  lastT: number;
  smashable: boolean;
  apex: number;
  /** True when the ball is a 台內短球 (shallow bounce + 2nd bounce stays on table). */
  isShortBall: boolean;
  /** Projected 2nd bounce position on the receiver's half (null if ball exits baseline). */
  secondBouncePos: V3 | null;
  /** Ball spin vector at the planned contact point. */
  incomingSpin: V3;
}

/**
 * Find the ideal contact point & long/short classification for `side` given the current ball state.
 * Returns null if the ball will not bounce on that side's half.
 */
export function planContact(ball: BallState, side: Side): ContactPlan | null {
  const s = sideSign(side);
  const res = simulate(ball, 2.6, { stopOnFloor: true });
  const sideBounces = res.events.filter((e) => e.type === 'bounce' && e.side === side);
  const bounce = sideBounces[0];
  if (!bounce || bounce.type !== 'bounce') return null;

  const secondBounce = sideBounces[1]?.type === 'bounce' ? sideBounces[1] : null;
  const bounceDepth = Math.abs(bounce.pos.z);

  // Depth classification:
  // 台內短球: first bounce lands shallow (< 0.78m from net) AND projected 2nd bounce stays on table (<= halfLength + 0.05)
  let isShortBall = false;
  if (bounceDepth < 0.78 && secondBounce && Math.abs(secondBounce.pos.z) <= TABLE.halfLength + 0.05) {
    isShortBall = true;
  }

  const maxValidT = secondBounce ? secondBounce.t - 0.025 : 2.6;
  const samples = res.samples.filter((p) => p.t > bounce.t + 0.03 && p.t <= maxValidT);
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
    ideal = apexSample;
    if (apex > SMASH_HEIGHT + 0.3) {
      for (const p of samples) {
        if (p.t > apexSample.t && p.pos.y <= SMASH_HEIGHT + 0.3) {
          ideal = p;
          break;
        }
      }
    }
  } else if (isShortBall) {
    // Ideal over-the-table strike point for short ball: near apex inside/over table (|z| ≈ 0.80–1.25m)
    ideal = apexSample;
    for (const p of samples) {
      if (p.t >= apexSample.t && Math.abs(p.pos.z) >= 0.85 && Math.abs(p.pos.z) <= 1.25) {
        ideal = p;
        break;
      }
    }
  } else {
    // Long ball: exits past baseline; strike behind endline (|z| >= 1.55m)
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
    if (isShortBall) {
      if (secondBounce && p.t >= secondBounce.t - 0.03) break;
    } else if (p.pos.y <= TABLE.height - 0.12 || p.pos.z * s > TABLE.halfLength + 1.4) {
      break;
    }
  }

  // Approximate spin at contact (accounting for exponential airborne spin decay)
  const decay = Math.exp(-0.25 * ideal.t);
  const incomingSpin = v3(ball.spin.x * decay, ball.spin.y * decay, ball.spin.z * decay);

  return {
    t: ideal.t,
    pos: ideal.pos,
    vel: ideal.vel,
    bounceT: bounce.t,
    bouncePos: bounce.pos,
    lastT: last.t,
    smashable: highBall,
    apex,
    isShortBall,
    secondBouncePos: secondBounce ? secondBounce.pos : null,
    incomingSpin,
  };
}
