import { BALL, TABLE, Side, other, sideSign } from './constants';
import { V3, v3, clamp, makeRng, clone } from './math';
import { PhysicsEngine, PhysicsEvent } from './PhysicsEngine';
import { RallyReferee, RallyResult, PointReason } from './RallyReferee';
import { MatchFormat, ScoreKeeper, PointOutcome } from './Scoring';
import {
  ContactPlan,
  InternalShot,
  SERVE_HEIGHT,
  ShotType,
  TIMING_WINDOW,
  Timing,
  computeReturn,
  computeServe,
  judgeTiming,
  planContact,
} from './ShotSystem';
import { AIController, ForcedError, DIFFICULTIES, Difficulty, DifficultyId, OPPONENTS, OpponentProfile, PLAYER_PROFILE } from './AIController';

export type Phase = 'idle' | 'serve' | 'toss' | 'rally' | 'point' | 'over';
export type SwingKind = InternalShot | 'SERVE';

export interface SwingState {
  kind: SwingKind;
  forehand: boolean;
  /** Seconds since the swing started. */
  t: number;
  timing?: Timing;
  whiff?: boolean;
}

export interface AthleteState {
  side: Side;
  x: number;
  z: number;
  vx: number;
  vz: number;
  targetX: number;
  targetZ: number;
  /** Planned stroke side for the incoming ball. */
  forehand: boolean;
  swing: SwingState | null;
  /** Seconds since serve toss started (null if not tossing). */
  tossT: number | null;
  /** Celebration timer (s remaining). */
  celebrate: number;
  /** Ready posture: holding the ball to serve. */
  holdingBall: boolean;
}

export interface MatchStats {
  longestRally: number;
  perfectHits: number;
  smashes: number;
  winners: number;
  pointsWon: Record<Side, number>;
  totalHits: number;
}

export type Callout = 'DEUCE' | 'GAME POINT' | 'MATCH POINT' | null;

export type MatchEvent =
  | { type: 'hit'; side: Side; shot: SwingKind; ballShot: InternalShot; timing: Timing | null; pos: V3; speed: number; rally: number }
  | { type: 'bounce'; side: Side; pos: V3; speed: number }
  | { type: 'net'; cord: boolean; pos: V3 }
  | { type: 'floor'; pos: V3 }
  | { type: 'serve-ready'; server: Side; callout: Callout }
  | { type: 'toss'; side: Side }
  | { type: 'whiff'; side: Side }
  | { type: 'point'; winner: Side; reason: PointReason; rally: number }
  | { type: 'let' }
  | { type: 'game'; winner: Side; gameIndex: number }
  | { type: 'match'; winner: Side; stats: MatchStats };

export interface MatchConfig {
  format: MatchFormat;
  difficulty: DifficultyId;
  opponentId: string;
  /** Attract mode: AI plays both sides (lobby background). */
  demo?: boolean;
  seed?: number;
}

interface LivePlan {
  plan: ContactPlan;
  absT: number;
  absBounce: number;
  absLast: number;
  windowStart: number;
}

/** Player paddle offset from body centre (world x, multiplied by the side's right direction). */
export const FOREHAND_OFFSET = 0.42;
export const BACKHAND_OFFSET = 0.26;
export const REACH = 0.95;

/** World +x direction of an athlete's right hand. */
export const rightDir = (s: Side): number => (s === 'near' ? 1 : -1);

const HOME_Z = TABLE.halfLength + 0.6;

/**
 * Orchestrates a match: serve flow, rally, AI, referee, scoring and stats.
 * Completely independent of Three.js; the renderer reads its state and drains its events.
 */
export class MatchController {
  readonly physics = new PhysicsEngine();
  readonly referee = new RallyReferee();
  score: ScoreKeeper;
  config: MatchConfig;
  difficulty: Difficulty;
  opponent: OpponentProfile;
  readonly player = PLAYER_PROFILE;
  athletes: Record<Side, AthleteState>;
  ai: Partial<Record<Side, AIController>> = {};
  phase: Phase = 'idle';
  phaseT = 0;
  now = 0;
  paused = false;
  /** Seconds of hit-stop freeze remaining. */
  hitStop = 0;
  /** Shot that produced the current ball flight (for trail colour). */
  ballShot: InternalShot | null = null;
  /** Player joystick / keys: x = left..right (world), y = short..deep. */
  input = { moveX: 0, moveY: 0 };
  stats: MatchStats = MatchController.emptyStats();
  rally = 0;
  callout: Callout = null;

  private plans: Record<Side, LivePlan | null> = { near: null, far: null };
  private queued: { shot: ShotType; aim: { x: number; depth: number }; at: number } | null = null;
  private pendingServe: { shot: ShotType; aimX: number } | null = null;
  private aiServeAt = 0;
  private afterPoint: { outcome: PointOutcome | null; wait: number; gameBreak: boolean } | null = null;
  private lastActivity = 0;
  private events: MatchEvent[] = [];
  private rng: () => number;
  private lastTiming: Timing | null = null;

  constructor(config: MatchConfig) {
    this.config = config;
    this.rng = makeRng(config.seed ?? (Date.now() & 0xffffff));
    this.difficulty = DIFFICULTIES[config.difficulty];
    this.opponent = OPPONENTS.find((o) => o.id === config.opponentId) ?? OPPONENTS[0];
    this.score = new ScoreKeeper(config.format, 'near');
    this.athletes = { near: MatchController.makeAthlete('near'), far: MatchController.makeAthlete('far') };
    this.ai.far = new AIController('far', this.difficulty, this.rng);
    if (config.demo) this.ai.near = new AIController('near', DIFFICULTIES.PRO, this.rng);
  }

  static emptyStats(): MatchStats {
    return { longestRally: 0, perfectHits: 0, smashes: 0, winners: 0, pointsWon: { near: 0, far: 0 }, totalHits: 0 };
  }

  static makeAthlete(side: Side): AthleteState {
    const z = sideSign(side) * HOME_Z;
    return {
      side, x: 0, z, vx: 0, vz: 0, targetX: 0, targetZ: z, forehand: true, swing: null, tossT: null, celebrate: 0, holdingBall: false,
    };
  }

  get demo(): boolean {
    return !!this.config.demo;
  }

  /** True when the player's incoming ball is a smash opportunity. */
  get smashReady(): boolean {
    const p = this.plans.near;
    return !this.demo && this.phase === 'rally' && !!p && p.plan.smashable && this.referee.awaiting !== 'far';
  }

  get server(): Side {
    return this.referee.server;
  }

  start(): void {
    this.startServePhase();
  }

  drainEvents(): MatchEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  private emit(e: MatchEvent): void {
    this.events.push(e);
  }

  // ------------------------------------------------------------------ flow

  private startServePhase(): void {
    const server = this.score.server();
    this.referee.startServe(server);
    this.phase = 'serve';
    this.phaseT = 0;
    this.rally = 0;
    this.ballShot = null;
    this.plans = { near: null, far: null };
    this.queued = null;
    this.pendingServe = null;
    for (const s of ['near', 'far'] as Side[]) {
      const a = this.athletes[s];
      a.swing = null;
      a.tossT = null;
      a.holdingBall = s === server;
      a.targetZ = sideSign(s) * (s === server ? TABLE.halfLength + 0.42 : HOME_Z);
      this.ai[s]?.clear();
    }
    const mp = this.score.matchPointFor();
    const gp = this.score.gamePointFor();
    this.callout = mp ? 'MATCH POINT' : gp ? 'GAME POINT' : this.score.isDeuce() ? 'DEUCE' : null;
    if (this.ai[server]) {
      this.aiServeAt = this.now + 1.1 + this.rng() * 0.7;
      this.athletes[server].targetX = (this.rng() - 0.5) * 0.6;
    }
    this.holdBall();
    this.emit({ type: 'serve-ready', server, callout: this.callout });
  }

  private holdBall(): void {
    const server = this.referee.server;
    const a = this.athletes[server];
    const x = clamp(a.x + rightDir(server) * 0.12, -0.62, 0.62);
    this.physics.reset(v3(x, TABLE.height + 0.2, sideSign(server) * (TABLE.halfLength + 0.15)));
  }

  private startToss(side: Side, shot: ShotType, aimX: number): void {
    this.phase = 'toss';
    this.phaseT = 0;
    this.pendingServe = { shot, aimX };
    const a = this.athletes[side];
    a.tossT = 0;
    a.holdingBall = false;
    this.physics.launch(v3(0, 2.4, 0), v3());
    this.emit({ type: 'toss', side });
  }

  private executeServe(): void {
    const server = this.referee.server;
    const ps = this.pendingServe ?? { shot: 'HIT' as ShotType, aimX: 0 };
    if (!this.referee.onHit(server)) return;
    const contact = clone(this.physics.ball.pos);
    const errorScale = this.ai[server] ? this.ai[server]!.difficulty.errorScale * 0.5 : 0.6;
    const res = computeServe(server, ps.shot, contact, ps.aimX, this.rng, errorScale);
    this.physics.launch(res.vel, res.spin);
    this.ballShot = ps.shot;
    this.lastTiming = null;
    this.phase = 'rally';
    this.phaseT = 0;
    this.rally = this.referee.hits;
    this.lastActivity = this.now;
    const a = this.athletes[server];
    a.tossT = null;
    a.swing = { kind: 'SERVE', forehand: true, t: 0 };
    this.stats.totalHits++;
    this.emit({ type: 'hit', side: server, shot: 'SERVE', ballShot: ps.shot, timing: null, pos: contact, speed: res.speed, rally: this.rally });
    this.planFor(other(server));
  }

  /** Player shot button. */
  pressShot(shot: ShotType): void {
    if (this.paused || this.demo) return;
    const near = this.athletes.near;
    if (this.phase === 'serve' && this.referee.server === 'near') {
      this.startToss('near', shot, this.input.moveX);
      return;
    }
    if (this.phase !== 'rally') return;
    const lp = this.plans.near;
    const aim = { x: this.input.moveX, depth: this.input.moveY };
    if (!lp || !this.referee.canHit('near') && this.now > lp.absBounce + 0.1) {
      // shadow swing
      if (!near.swing || near.swing.t > 0.3) near.swing = { kind: shot, forehand: near.forehand, t: 0, whiff: true };
      return;
    }
    if (this.now < lp.windowStart) {
      this.queued = { shot, aim, at: lp.windowStart };
      return;
    }
    if (this.now <= lp.absT + TIMING_WINDOW.late) {
      this.executeHit('near', shot, aim);
    } else {
      this.whiff('near', shot);
    }
  }

  private whiff(side: Side, shot: SwingKind): void {
    const a = this.athletes[side];
    a.swing = { kind: shot, forehand: a.forehand, t: 0, whiff: true };
    this.plans[side] = null;
    this.emit({ type: 'whiff', side });
  }

  private executeHit(side: Side, shot: InternalShot, aim: { x: number; depth: number }, forcedError: ForcedError | null = null): void {
    const lp = this.plans[side];
    if (!lp || !this.referee.canHit(side)) return;
    const a = this.athletes[side];
    if (forcedError === 'MISS') {
      this.whiff(side, shot);
      return;
    }
    const ball = this.physics.ball;
    const paddleX = a.x + rightDir(side) * (a.forehand ? FOREHAND_OFFSET : -BACKHAND_OFFSET);
    const timing = judgeTiming(this.now - lp.absT);
    if (Math.abs(ball.pos.x - paddleX) > REACH || ball.pos.y < TABLE.height - 0.15 || ball.pos.y > 2.6) {
      this.whiff(side, shot);
      return;
    }
    this.referee.onHit(side);
    const ai = this.ai[side];
    const contact = clone(ball.pos);
    const res = computeReturn({
      hitter: side,
      contact,
      shot,
      aim,
      timing,
      smashable: lp.plan.smashable,
      errorScale: ai ? ai.difficulty.errorScale : 1,
      paceScale: ai ? ai.difficulty.paceScale : 1,
      forcedError: forcedError as 'NET' | 'LONG' | 'WIDE' | null,
      rng: this.rng,
    });
    this.physics.launch(res.vel, res.spin);
    this.ballShot = shot;
    this.lastTiming = timing;
    this.rally = this.referee.hits;
    this.lastActivity = this.now;
    this.plans[side] = null;
    this.queued = side === 'near' ? null : this.queued;
    ai?.clear();
    a.swing = { kind: shot, forehand: a.forehand, t: 0, timing };
    this.stats.totalHits++;
    if (side === 'near' && !this.demo) {
      if (timing === 'PERFECT') this.stats.perfectHits++;
      if (shot === 'SMASH') this.stats.smashes++;
      if (timing === 'PERFECT' || shot === 'SMASH') this.hitStop = shot === 'SMASH' ? 0.09 : 0.06;
    }
    this.emit({ type: 'hit', side, shot, ballShot: shot, timing, pos: contact, speed: res.speed, rally: this.rally });
    this.planFor(other(side));
  }

  private planFor(side: Side): void {
    const plan = planContact(this.physics.ball, side);
    if (!plan) {
      this.plans[side] = null;
      return;
    }
    const lp: LivePlan = {
      plan,
      absT: this.now + plan.t,
      absBounce: this.now + plan.bounceT,
      absLast: this.now + plan.lastT,
      windowStart: Math.max(this.now + plan.t + TIMING_WINDOW.early, this.now + plan.bounceT + 0.04),
    };
    this.plans[side] = lp;
    const a = this.athletes[side];
    const rel = (plan.pos.x - a.x) * rightDir(side);
    a.forehand = rel > -0.18;
    this.ai[side]?.onIncoming(this.now, plan, this.ballShot, this.athletes[other(side)].x, this.lastTiming);
  }

  private endPoint(result: RallyResult): void {
    this.phase = 'point';
    this.phaseT = 0;
    this.plans = { near: null, far: null };
    this.queued = null;
    this.ai.near?.clear();
    this.ai.far?.clear();
    if (result.winner === null) {
      this.emit({ type: 'let' });
      this.afterPoint = { outcome: null, wait: 1.4, gameBreak: false };
      return;
    }
    const w = result.winner;
    const outcome = this.score.addPoint(w);
    this.stats.pointsWon[w]++;
    this.stats.longestRally = Math.max(this.stats.longestRally, this.rally);
    if (w === 'near' && result.reason === 'WINNER') this.stats.winners++;
    this.athletes[w].celebrate = 1.3;
    this.emit({ type: 'point', winner: w, reason: result.reason as PointReason, rally: this.rally });
    this.afterPoint = { outcome, wait: 2.1, gameBreak: false };
  }

  // ------------------------------------------------------------------ update

  update(dt: number): void {
    if (this.paused || this.phase === 'idle') return;
    dt = Math.min(dt, 0.05);
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      return;
    }
    this.now += dt;
    this.phaseT += dt;

    switch (this.phase) {
      case 'serve': {
        this.holdBall();
        const server = this.referee.server;
        if (this.ai[server] && this.now >= this.aiServeAt) {
          const c = this.ai[server]!.chooseServe();
          this.startToss(server, c.shot, c.aimX);
        }
        break;
      }
      case 'toss': {
        this.physics.step(dt);
        const b = this.physics.ball;
        if (b.vel.y < 0 && b.pos.y <= SERVE_HEIGHT + 0.01) this.executeServe();
        break;
      }
      case 'rally':
      case 'point': {
        const evs = this.physics.step(dt);
        for (const e of evs) this.handlePhysics(e);
        if (this.phase === 'rally') this.rallyTick();
        else if (this.afterPoint) {
          this.afterPoint.wait -= dt;
          if (this.afterPoint.wait <= 0) this.advanceAfterPoint();
        }
        break;
      }
      default:
        break;
    }
    this.moveAthletes(dt);
  }

  private advanceAfterPoint(): void {
    const ap = this.afterPoint!;
    const o = ap.outcome;
    if (o?.matchWinner) {
      this.afterPoint = null;
      this.phase = 'over';
      this.emit({ type: 'match', winner: o.matchWinner, stats: this.stats });
      return;
    }
    if (o?.gameWinner && !ap.gameBreak) {
      this.emit({ type: 'game', winner: o.gameWinner, gameIndex: this.score.gameIndex });
      this.afterPoint = { outcome: o, wait: 2.4, gameBreak: true };
      return;
    }
    if (o?.gameWinner) this.score.nextGame();
    this.afterPoint = null;
    this.startServePhase();
  }

  private handlePhysics(e: PhysicsEvent): void {
    this.lastActivity = this.now;
    if (e.type === 'bounce') this.emit({ type: 'bounce', side: e.side, pos: e.pos, speed: e.speed });
    if (e.type === 'net') this.emit({ type: 'net', cord: e.cord, pos: e.pos });
    if (e.type === 'floor' && this.phase === 'rally') this.emit({ type: 'floor', pos: e.pos });
    if (this.phase !== 'rally') return;
    let r: RallyResult | null = null;
    if (e.type === 'bounce') r = this.referee.onBounce(e.side);
    else if (e.type === 'net') this.referee.onNet();
    else if (e.type === 'floor') r = this.referee.onFloor();
    if (r) this.endPoint(r);
  }

  private rallyTick(): void {
    // Queued player shot (pressed early) fires at the start of the window.
    if (this.queued && this.now >= this.queued.at) {
      const q = this.queued;
      this.queued = null;
      this.executeHit('near', q.shot, q.aim);
    }
    for (const s of ['near', 'far'] as Side[]) {
      const ai = this.ai[s];
      const lp = this.plans[s];
      if (ai?.strike && lp && this.now >= ai.strike.at) this.executeHit(s, ai.strike.shot, ai.strike.aim, ai.strike.error);
      // ball passed without a strike
      if (lp && this.now > lp.absLast + 0.05) this.plans[s] = null;
    }
    // Failsafe: dead ball.
    const b = this.physics.ball;
    if (this.now - this.lastActivity > 3.5 || Math.abs(b.pos.z) > 9 || Math.abs(b.pos.x) > 9) {
      const r = this.referee.onFloor();
      if (r) this.endPoint(r);
    }
  }

  private moveAthletes(dt: number): void {
    for (const s of ['near', 'far'] as Side[]) {
      const a = this.athletes[s];
      const lp = this.plans[s];
      const sg = sideSign(s);
      const ai = this.ai[s];
      const manual = !ai;
      if (this.phase === 'serve' || this.phase === 'toss') {
        if (manual && this.phase === 'serve' && this.referee.server === s) a.targetX = clamp(this.input.moveX * 0.6, -0.6, 0.6);
        else if (manual) a.targetX = clamp(this.input.moveX * 0.5, -0.5, 0.5);
        else if (this.referee.server !== s) a.targetX = 0;
      } else if (lp && (manual || ai!.canMove(this.now))) {
        const off = rightDir(s) * (a.forehand ? FOREHAND_OFFSET : -BACKHAND_OFFSET);
        a.targetX = lp.plan.pos.x - off + (manual ? this.input.moveX * 0.22 : 0);
        a.targetZ = clamp(lp.plan.pos.z + sg * 0.42, sg > 0 ? TABLE.halfLength + 0.3 : -2.7, sg > 0 ? 2.7 : -(TABLE.halfLength + 0.3));
      } else if (this.phase === 'rally' || this.phase === 'point') {
        a.targetX = manual ? clamp(this.input.moveX * 0.9, -1.1, 1.1) : a.targetX * 0.98;
        a.targetZ = sg * HOME_Z;
      }
      const speed = manual ? 4.2 : ai!.difficulty.moveSpeed;
      const dx = a.targetX - a.x;
      const desiredVx = clamp(dx * 9, -speed, speed);
      a.vx += clamp(desiredVx - a.vx, -30 * dt, 30 * dt);
      a.x = clamp(a.x + a.vx * dt, -2.4, 2.4);
      const dz = a.targetZ - a.z;
      const desiredVz = clamp(dz * 6, -2.5, 2.5);
      a.vz += clamp(desiredVz - a.vz, -20 * dt, 20 * dt);
      a.z += a.vz * dt;
      if (a.swing) {
        a.swing.t += dt;
        if (a.swing.t > 0.9) a.swing = null;
      }
      if (a.tossT !== null) a.tossT += dt;
      if (a.celebrate > 0) a.celebrate = Math.max(0, a.celebrate - dt);
    }
  }

  /** Planned contact info for HUD/assist visualisation. */
  planOf(side: Side): LivePlan | null {
    return this.plans[side];
  }

  /** Ball radius used for rendering. */
  static readonly ballVisualRadius = BALL.radius * BALL.visualScale;
}
