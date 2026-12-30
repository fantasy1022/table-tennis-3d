import { BALL, TABLE, Side, other, sideSign } from './constants';
import { V3, v3, clamp, lerp, makeRng, clone } from './math';
import { BounceKickInfo, PhysicsEngine, PhysicsEvent } from './PhysicsEngine';
import { RallyReferee, RallyResult, PointReason } from './RallyReferee';
import { MatchFormat, ScoreKeeper, PointOutcome } from './Scoring';
import {
  ContactPlan,
  DEFAULT_SERVE_OPTIONS,
  InternalShot,
  ReadPenalty,
  SERVE_HEIGHT,
  ServeHand,
  ServeLength,
  ServeOptions,
  ServeSidespin,
  ShotType,
  SpinTelegraph,
  TIMING_WINDOW,
  Timing,
  computeReturn,
  computeServe,
  defaultServeX,
  describeIncomingSpin,
  formatServeTag,
  judgeTiming,
  mapShortGameShot,
  planContact,
} from './ShotSystem';
import {
  AIController,
  ForcedError,
  DIFFICULTIES,
  Difficulty,
  DifficultyId,
  OPPONENTS,
  OpponentProfile,
  PLAYER_PROFILE,
} from './AIController';

export type Phase = 'idle' | 'serve' | 'toss' | 'rally' | 'point' | 'over';
export type SwingKind = InternalShot | 'SERVE';

export interface SwingState {
  kind: SwingKind;
  forehand: boolean;
  /** Seconds since the swing started. */
  t: number;
  timing?: Timing;
  whiff?: boolean;
  serveHand?: ServeHand;
  serveSidespin?: ServeSidespin;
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
  /** Current serve hand stance (for 3D serve posture). */
  serveHand: ServeHand;
  /** Current serve sidespin direction (for 3D serve posture & spin cue). */
  serveSidespin: ServeSidespin;
  /** Normalized forward step-in lunge intensity (0 = baseline, 1 = full over-table step-in). */
  stepIn: number;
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
  | {
      type: 'hit';
      side: Side;
      shot: SwingKind;
      ballShot: InternalShot;
      timing: Timing | null;
      pos: V3;
      speed: number;
      rally: number;
      serveOptions?: ServeOptions;
      serveTag?: string;
      penalty?: ReadPenalty;
      shortGame?: boolean;
    }
  | { type: 'bounce'; side: Side; pos: V3; speed: number; kick?: BounceKickInfo | null }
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
  /** Hide text spin telegraph badge in WORLD difficulty (default true). */
  hideWorldSpinHint?: boolean;
  seed?: number;
}

export interface LivePlan {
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

/** Neutral ready baseline depth (~1.95m). */
export const HOME_Z = TABLE.halfLength + 0.58;
/** Forward step-in depth when stepping into the table for short balls (pelvis clears 1.37m edge while arm reaches over table). */
export const STEP_IN_Z = 1.46;
/** Neutral active rally depth (~1.88m). */
const NEUTRAL_RALLY_Z = 1.88;

const SIDESPIN_ORDER: ServeSidespin[] = ['PRO', 'NONE', 'REV'];

/**
 * Orchestrates a match: layered serve flow, 3D spin & short-game rally, active step-in,
 * AI, referee, scoring and stats. Completely independent of Three.js.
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
  /** Player joystick / keys: x = left..right (world), y = step-back (-1) .. step-in (+1). */
  input = { moveX: 0, moveY: 0 };
  /** Player's currently selected layered serve options. */
  serveOptions: ServeOptions = { ...DEFAULT_SERVE_OPTIONS };
  /** Hide incoming spin text badge on WORLD difficulty (toggleable in lobby & pause menu). */
  hideWorldSpinHint: boolean;
  stats: MatchStats = MatchController.emptyStats();
  rally = 0;
  callout: Callout = null;

  private plans: Record<Side, LivePlan | null> = { near: null, far: null };
  private queued: { shot: ShotType; aim: { x: number; depth: number }; at: number } | null = null;
  private pendingServe: { shot: ShotType; aimX: number; options: ServeOptions } | null = null;
  private aiServeChoice: { shot: ShotType; aimX: number; options: ServeOptions } | null = null;
  private aiServeAt = 0;
  private afterPoint: { outcome: PointOutcome | null; wait: number; gameBreak: boolean } | null = null;
  private lastActivity = 0;
  private events: MatchEvent[] = [];
  private rng: () => number;
  private lastTiming: Timing | null = null;
  private lastPenalty: ReadPenalty = null;
  /** Post-short-ball recovery timer (smoothly steps player back to neutral depth after hitting short ball). */
  private stepInRecoveryT = 0;
  /** Faster recovery boost after a BH serve. */
  private serveRecoveryBoost: Record<Side, number> = { near: 0, far: 0 };

  constructor(config: MatchConfig) {
    this.config = config;
    this.hideWorldSpinHint = config.hideWorldSpinHint ?? true;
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
      side,
      x: 0,
      z,
      vx: 0,
      vz: 0,
      targetX: 0,
      targetZ: z,
      forehand: true,
      swing: null,
      tossT: null,
      celebrate: 0,
      holdingBall: false,
      serveHand: 'FH',
      serveSidespin: 'PRO',
      stepIn: 0,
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

  /** True when receiving a 台內短球 and the shot buttons transform into DROP / PUSH / FLICK. */
  get shortGameMode(): boolean {
    const p = this.plans.near;
    return !this.demo && this.phase === 'rally' && !!p && p.plan.isShortBall && this.referee.awaiting !== 'far';
  }

  /** Current spin telegraph badge for incoming ball to the human player (respecting WORLD hide setting). */
  get incomingSpinTelegraph(): SpinTelegraph | null {
    if (this.demo || this.phase !== 'rally') return null;
    if (this.difficulty.id === 'WORLD' && this.hideWorldSpinHint) return null;
    const p = this.plans.near;
    if (!p || this.referee.awaiting === 'far') return null;
    return describeIncomingSpin(this.physics.ball.vel, this.physics.ball.spin);
  }

  /**
   * WTT broadcast real-time spin telemetry for any ball in flight with notable spin (rpm >= 400),
   * whether served or struck by either player. Respects the WORLD hide-text-hint setting.
   */
  get broadcastSpinTelemetry(): SpinTelegraph | null {
    if (this.demo || this.phase !== 'rally' || !this.physics.active) return null;
    if (this.difficulty.id === 'WORLD' && this.hideWorldSpinHint) return null;
    return describeIncomingSpin(this.physics.ball.vel, this.physics.ball.spin);
  }

  get server(): Side {
    return this.referee.server;
  }

  // ------------------------------------------------------------------ serve option controls

  setServeHand(hand: ServeHand): void {
    this.serveOptions.hand = hand;
    this.athletes.near.serveHand = hand;
  }

  toggleServeHand(): ServeHand {
    const next: ServeHand = this.serveOptions.hand === 'FH' ? 'BH' : 'FH';
    this.setServeHand(next);
    return next;
  }

  setServeSidespin(sidespin: ServeSidespin): void {
    this.serveOptions.sidespin = sidespin;
    this.athletes.near.serveSidespin = sidespin;
  }

  shiftServeSidespin(delta: -1 | 1): ServeSidespin {
    const idx = SIDESPIN_ORDER.indexOf(this.serveOptions.sidespin);
    const next = SIDESPIN_ORDER[clamp(idx + delta, 0, SIDESPIN_ORDER.length - 1)];
    this.setServeSidespin(next);
    return next;
  }

  setServeLength(length: ServeLength): void {
    this.serveOptions.length = length;
  }

  toggleServeLength(): ServeLength {
    const next: ServeLength = this.serveOptions.length === 'SHORT' ? 'LONG' : 'SHORT';
    this.setServeLength(next);
    return next;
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
    this.aiServeChoice = null;
    this.lastPenalty = null;
    this.stepInRecoveryT = 0;
    this.serveRecoveryBoost = { near: 0, far: 0 };

    for (const s of ['near', 'far'] as Side[]) {
      const a = this.athletes[s];
      a.swing = null;
      a.tossT = null;
      a.holdingBall = s === server;
      a.stepIn = 0;
      a.targetZ = sideSign(s) * (s === server ? TABLE.halfLength + 0.42 : HOME_Z);
      this.ai[s]?.clear();
    }

    const mp = this.score.matchPointFor();
    const gp = this.score.gamePointFor();
    this.callout = mp ? 'MATCH POINT' : gp ? 'GAME POINT' : this.score.isDeuce() ? 'DEUCE' : null;

    if (this.ai[server]) {
      this.aiServeChoice = this.ai[server]!.chooseServe();
      this.aiServeAt = this.now + 1.05 + this.rng() * 0.65;
      const hand = this.aiServeChoice.options.hand;
      this.athletes[server].serveHand = hand;
      this.athletes[server].serveSidespin = this.aiServeChoice.options.sidespin;
      this.athletes[server].targetX = clamp(defaultServeX(server, hand) + (this.rng() - 0.5) * 0.16, -0.62, 0.62);
    } else {
      this.athletes[server].serveHand = this.serveOptions.hand;
      this.athletes[server].serveSidespin = this.serveOptions.sidespin;
      this.athletes[server].targetX = defaultServeX(server, this.serveOptions.hand);
    }

    this.holdBall();
    this.emit({ type: 'serve-ready', server, callout: this.callout });
  }

  private holdBall(): void {
    const server = this.referee.server;
    const a = this.athletes[server];
    const hand = a.serveHand;
    // FH holds ball visibly out to the left side; BH holds it slightly left of center
    const offset = hand === 'FH' ? -rightDir(server) * 0.28 : -rightDir(server) * 0.14;
    const x = clamp(a.x + offset, -0.68, 0.68);
    this.physics.reset(v3(x, TABLE.height + 0.26, sideSign(server) * (TABLE.halfLength + 0.18)));
  }

  private startToss(side: Side, shot: ShotType, aimX: number, options: ServeOptions): void {
    this.phase = 'toss';
    this.phaseT = 0;
    this.pendingServe = { shot, aimX, options: { ...options } };
    const a = this.athletes[side];
    a.serveHand = options.hand;
    a.serveSidespin = options.sidespin;
    a.tossT = 0;
    a.holdingBall = false;
    this.physics.launch(v3(0, 2.4, 0), v3());
    this.emit({ type: 'toss', side });
  }

  private executeServe(): void {
    const server = this.referee.server;
    const ps = this.pendingServe ?? { shot: 'HIT' as ShotType, aimX: 0, options: { ...this.serveOptions } };
    if (!this.referee.onHit(server)) return;
    const contact = clone(this.physics.ball.pos);
    const errorScale = this.ai[server] ? this.ai[server]!.difficulty.errorScale * 0.45 : 0.45;
    const res = computeServe(server, ps.shot, contact, ps.aimX, this.rng, errorScale, ps.options);
    this.physics.launch(res.vel, res.spin);
    this.ballShot = ps.shot;
    this.lastTiming = null;
    this.lastPenalty = null;
    this.phase = 'rally';
    this.phaseT = 0;
    this.rally = this.referee.hits;
    this.lastActivity = this.now;

    const a = this.athletes[server];
    a.tossT = null;
    a.swing = {
      kind: 'SERVE',
      forehand: ps.options.hand === 'FH',
      t: 0,
      serveHand: ps.options.hand,
      serveSidespin: ps.options.sidespin,
    };
    // Backhand serve recovers noticeably faster into neutral ready stance
    if (ps.options.hand === 'BH') {
      this.serveRecoveryBoost[server] = 0.55;
    }

    this.stats.totalHits++;
    const hideTag = server === 'far' && this.difficulty.id === 'WORLD' && this.hideWorldSpinHint;
    const serveTag = hideTag ? 'SERVE • 發球' : formatServeTag(ps.shot, ps.options);
    this.emit({
      type: 'hit',
      side: server,
      shot: 'SERVE',
      ballShot: ps.shot,
      timing: null,
      pos: contact,
      speed: res.speed,
      rally: this.rally,
      serveOptions: { ...ps.options },
      serveTag,
    });
    this.planFor(other(server));
  }

  /** Player shot button. */
  pressShot(shot: ShotType): void {
    if (this.paused || this.demo) return;
    const near = this.athletes.near;
    if (this.phase === 'serve' && this.referee.server === 'near') {
      this.startToss('near', shot, this.input.moveX, this.serveOptions);
      return;
    }
    if (this.phase !== 'rally') return;
    const lp = this.plans.near;
    const aim = { x: this.input.moveX, depth: this.input.moveY };
    if (!lp || (!this.referee.canHit('near') && this.now > lp.absBounce + 0.1)) {
      // shadow swing
      if (!near.swing || near.swing.t > 0.3) near.swing = { kind: shot, forehand: near.forehand, t: 0, whiff: true };
      return;
    }
    if (this.now < lp.windowStart) {
      this.queued = { shot, aim, at: lp.windowStart };
      return;
    }
    if (this.now <= lp.absT + TIMING_WINDOW.late) {
      const actualShot = lp.plan.isShortBall ? mapShortGameShot(shot) : shot;
      this.executeHit('near', actualShot, aim);
    } else {
      this.whiff('near', lp.plan.isShortBall ? mapShortGameShot(shot) : shot);
    }
  }

  private whiff(side: Side, shot: SwingKind): void {
    const a = this.athletes[side];
    a.swing = { kind: shot, forehand: a.forehand, t: 0, whiff: true };
    this.plans[side] = null;
    this.emit({ type: 'whiff', side });
  }

  private executeHit(
    side: Side,
    shot: InternalShot,
    aim: { x: number; depth: number },
    forcedError: ForcedError | null = null,
  ): void {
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

    // Active Z-axis depth reading evaluation for human players
    let readPenalty: ReadPenalty = null;
    const ai = this.ai[side];
    if (!ai) {
      const dzFromBall = (a.z - ball.pos.z) * sideSign(side);
      if (lp.plan.isShortBall) {
        if (dzFromBall > 1.08) {
          // Stayed far back on a short ball -> complete whiff!
          this.whiff(side, shot);
          return;
        }
        if ((Math.abs(a.z) > 1.66 && dzFromBall > 0.68) || dzFromBall > 0.9) {
          // Didn't step in enough -> stretched desperate lunge pop-up!
          readPenalty = 'STRETCHED';
        }
      } else {
        // Long ball: rushing too far into the table gets jammed (頂拍)!
        if (Math.abs(a.z) < 1.62 && dzFromBall < 0.22) {
          readPenalty = 'JAMMED';
        }
      }
    }

    this.referee.onHit(side);
    const contact = clone(ball.pos);
    const incomingSpin = clone(ball.spin);
    const incomingVel = clone(ball.vel);
    const res = computeReturn({
      hitter: side,
      contact,
      shot,
      aim,
      timing,
      smashable: lp.plan.smashable,
      incomingSpin,
      incomingVel,
      readPenalty,
      forehand: a.forehand,
      errorScale: ai ? ai.difficulty.errorScale : 1,
      paceScale: ai ? ai.difficulty.paceScale : 1,
      forcedError: forcedError as 'NET' | 'LONG' | 'WIDE' | null,
      rng: this.rng,
    });
    this.physics.launch(res.vel, res.spin);
    this.ballShot = shot;
    this.lastTiming = timing;
    this.lastPenalty = readPenalty;
    this.rally = this.referee.hits;
    this.lastActivity = this.now;
    this.plans[side] = null;
    this.queued = side === 'near' ? null : this.queued;
    ai?.clear();
    a.swing = { kind: shot, forehand: a.forehand, t: 0, timing };

    // Smoothly trigger recovery step-back after hitting an over-the-table short ball
    if (side === 'near' && !ai && lp.plan.isShortBall) {
      this.stepInRecoveryT = 0.55;
    }

    this.stats.totalHits++;
    if (side === 'near' && !this.demo) {
      if (timing === 'PERFECT' && !readPenalty) this.stats.perfectHits++;
      if (shot === 'SMASH') this.stats.smashes++;
      if ((timing === 'PERFECT' && !readPenalty) || shot === 'SMASH' || (shot === 'FLICK' && timing === 'PERFECT')) {
        this.hitStop = shot === 'SMASH' ? 0.09 : 0.055;
      }
    }
    this.emit({
      type: 'hit',
      side,
      shot,
      ballShot: shot,
      timing,
      pos: contact,
      speed: res.speed,
      rally: this.rally,
      penalty: readPenalty,
      shortGame: lp.plan.isShortBall,
    });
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
    this.ai[side]?.onIncoming(
      this.now,
      plan,
      this.ballShot,
      this.athletes[other(side)].x,
      this.lastTiming,
      this.lastPenalty,
    );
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
    if (this.stepInRecoveryT > 0) this.stepInRecoveryT = Math.max(0, this.stepInRecoveryT - dt);
    this.serveRecoveryBoost.near = Math.max(0, this.serveRecoveryBoost.near - dt);
    this.serveRecoveryBoost.far = Math.max(0, this.serveRecoveryBoost.far - dt);

    switch (this.phase) {
      case 'serve': {
        this.holdBall();
        const server = this.referee.server;
        if (this.ai[server] && this.now >= this.aiServeAt) {
          const c = this.aiServeChoice ?? this.ai[server]!.chooseServe();
          this.startToss(server, c.shot, c.aimX, c.options);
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
    if (e.type === 'bounce') this.emit({ type: 'bounce', side: e.side, pos: e.pos, speed: e.speed, kick: e.kick ?? null });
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
      const lp = this.plans.near;
      const actualShot = lp && lp.plan.isShortBall ? mapShortGameShot(q.shot) : q.shot;
      this.executeHit('near', actualShot, q.aim);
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
      const recoveryBoost = this.serveRecoveryBoost[s] > 0 ? 1.38 : 1.0;

      if (this.phase === 'serve' || this.phase === 'toss') {
        if (manual && this.phase === 'serve' && this.referee.server === s) {
          a.serveHand = this.serveOptions.hand;
          a.serveSidespin = this.serveOptions.sidespin;
          const baseX = defaultServeX(s, this.serveOptions.hand);
          a.targetX = clamp(baseX + this.input.moveX * 0.35, -0.62, 0.62);
          a.targetZ = sg * (TABLE.halfLength + 0.42);
        } else if (manual) {
          a.targetX = clamp(this.input.moveX * 0.5, -0.5, 0.5);
          a.targetZ = sg * HOME_Z;
        } else if (this.referee.server !== s) {
          a.targetX = 0;
          a.targetZ = sg * HOME_Z;
        }
      } else if (manual) {
        // Human player during rally / point:
        // X-Axis: light helpful lateral assist blended with player A/D / joystick left-right
        if (lp && this.phase === 'rally') {
          const off = rightDir(s) * (a.forehand ? FOREHAND_OFFSET : -BACKHAND_OFFSET);
          a.targetX = lp.plan.pos.x - off + this.input.moveX * 0.28;
        } else {
          a.targetX = clamp(this.input.moveX * 0.95, -1.15, 1.15);
        }

        // Z-Axis: NO automatic forward pull onto short balls!
        // Player actively pushes W / Up (moveY > 0) to step forward into the table (1.95m -> 1.25m).
        if (this.phase === 'rally') {
          if (this.input.moveY > 0.05 && this.stepInRecoveryT <= 0.15) {
            a.targetZ = lerp(HOME_Z, STEP_IN_Z, clamp(this.input.moveY, 0, 1));
          } else if (this.input.moveY < -0.05) {
            a.targetZ = lerp(HOME_Z, 2.48, clamp(-this.input.moveY, 0, 1));
          } else {
            // Neutral ready depth (also smoothly steps back after over-the-table short hit!)
            a.targetZ = NEUTRAL_RALLY_Z;
          }
        } else {
          a.targetZ = HOME_Z;
        }
      } else if (lp && ai!.canMove(this.now)) {
        // AI footwork: actively steps in on short balls, tracks baseline on long balls
        const off = rightDir(s) * (a.forehand ? FOREHAND_OFFSET : -BACKHAND_OFFSET);
        a.targetX = lp.plan.pos.x - off;
        if (lp.plan.isShortBall) {
          a.targetZ = sg * clamp(Math.abs(lp.plan.pos.z) + 0.44, STEP_IN_Z, 1.68);
        } else {
          a.targetZ = clamp(
            lp.plan.pos.z + sg * 0.42,
            sg > 0 ? TABLE.halfLength + 0.3 : -2.7,
            sg > 0 ? 2.7 : -(TABLE.halfLength + 0.3),
          );
        }
      } else if (this.phase === 'rally' || this.phase === 'point') {
        a.targetX = a.targetX * 0.98;
        a.targetZ = sg * HOME_Z;
      }

      const speedX = (manual ? 4.3 : ai!.difficulty.moveSpeed) * recoveryBoost;
      const dx = a.targetX - a.x;
      const desiredVx = clamp(dx * 9.5, -speedX, speedX);
      a.vx += clamp(desiredVx - a.vx, -32 * dt, 32 * dt);
      a.x = clamp(a.x + a.vx * dt, -2.4, 2.4);

      const speedZ = (manual ? 3.8 : Math.min(3.5, ai!.difficulty.moveSpeed * 0.95)) * recoveryBoost;
      const dz = a.targetZ - a.z;
      const desiredVz = clamp(dz * 8.5, -speedZ, speedZ);
      a.vz += clamp(desiredVz - a.vz, -28 * dt, 28 * dt);
      a.z += a.vz * dt;

      // Normalized step-in lunge intensity (0 at neutral baseline, 1 at full step-in)
      const absZ = Math.abs(a.z);
      a.stepIn = this.phase === 'rally' ? clamp((1.84 - absZ) / (1.84 - STEP_IN_Z), 0, 1) : 0;

      if (a.swing) {
        a.swing.t += dt;
        const maxDur = a.swing.kind === 'SERVE' && a.swing.serveHand === 'BH' ? 0.58 : 0.9;
        if (a.swing.t > maxDur) a.swing = null;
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
