import { Side, sideSign } from './constants';
import { gauss, clamp } from './math';
import {
  ContactPlan,
  InternalShot,
  ReadPenalty,
  ServeHand,
  ServeLength,
  ServeOptions,
  ServeSidespin,
  ShotType,
  TIMING_WINDOW,
} from './ShotSystem';

export type DifficultyId = 'ROOKIE' | 'PRO' | 'WORLD';

export interface Difficulty {
  id: DifficultyId;
  label: string;
  labelEn: string;
  /** Seconds before the AI starts moving toward a new ball. */
  reaction: number;
  /** Lateral footwork speed (m/s). */
  moveSpeed: number;
  /** Std-dev of strike timing (s). */
  timingSigma: number;
  /** Multiplier on execution error. */
  errorScale: number;
  /** Multiplier on shot pace. */
  paceScale: number;
  /** Probability of a weak, high, smashable pop-up return. */
  popupRate: number;
  /** Probability of smashing a high ball. */
  smashSkill: number;
  /** Aim width (0..1): how close to the side lines it targets. */
  aimWidth: number;
  /** Base probability of an unforced error (net / long / wide) per return. */
  errorRate: number;
  /** Probability of failing to get a smash back at all. */
  smashMiss: number;
  /** How accurately the AI compensates for incoming sidespin (0..1). */
  spinReadSkill: number;
  /** Probability of serving a short ball (台內短球). */
  shortServeRate: number;
  /** Probability of adding PRO/REV sidespin to serves. */
  sidespinServeRate: number;
}

export type ForcedError = 'NET' | 'LONG' | 'WIDE' | 'MISS';

export const DIFFICULTIES: Record<DifficultyId, Difficulty> = {
  ROOKIE: {
    id: 'ROOKIE',
    label: '新手',
    labelEn: 'ROOKIE',
    reaction: 0.3,
    moveSpeed: 2.6,
    timingSigma: 0.085,
    errorScale: 1.9,
    paceScale: 0.82,
    popupRate: 0.3,
    smashSkill: 0.25,
    aimWidth: 0.55,
    errorRate: 0.17,
    smashMiss: 0.6,
    spinReadSkill: 0.35,
    shortServeRate: 0.15,
    sidespinServeRate: 0.18,
  },
  PRO: {
    id: 'PRO',
    label: '進階',
    labelEn: 'PRO',
    reaction: 0.2,
    moveSpeed: 3.4,
    timingSigma: 0.06,
    errorScale: 1.25,
    paceScale: 0.95,
    popupRate: 0.17,
    smashSkill: 0.62,
    aimWidth: 0.75,
    errorRate: 0.09,
    smashMiss: 0.42,
    spinReadSkill: 0.68,
    shortServeRate: 0.35,
    sidespinServeRate: 0.5,
  },
  WORLD: {
    id: 'WORLD',
    label: '職業',
    labelEn: 'WORLD CLASS',
    reaction: 0.12,
    moveSpeed: 4.3,
    timingSigma: 0.04,
    errorScale: 0.85,
    paceScale: 1.08,
    popupRate: 0.08,
    smashSkill: 0.94,
    aimWidth: 0.92,
    errorRate: 0.045,
    smashMiss: 0.25,
    spinReadSkill: 0.92,
    shortServeRate: 0.5,
    sidespinServeRate: 0.75,
  },
};

export interface OpponentProfile {
  id: string;
  name: string;
  country: string;
  flag: string;
  /** Kit colours: primary, secondary, accent (hex). */
  kit: [number, number, number];
}

export const PLAYER_PROFILE: OpponentProfile = {
  id: 'LIN', name: 'C. Lin', country: 'TPE', flag: '🇹🇼', kit: [0x1d4ed8, 0x0b1f5c, 0xdc2626],
};

export const OPPONENTS: OpponentProfile[] = [
  { id: 'SATO', name: 'K. Sato', country: 'JPN', flag: '🇯🇵', kit: [0xf8fafc, 0x111827, 0xe11d48] },
  { id: 'CHEN', name: 'L. Chen', country: 'CHN', flag: '🇨🇳', kit: [0xdc2626, 0x7f1d1d, 0xfacc15] },
  { id: 'LINDHOLM', name: 'T. Lindholm', country: 'SWE', flag: '🇸🇪', kit: [0xfacc15, 0x1e3a8a, 0x2563eb] },
];

export interface StrikeDecision {
  /** Absolute time at which to strike. */
  at: number;
  shot: InternalShot;
  aim: { x: number; depth: number };
  error: ForcedError | null;
}

export interface AIServeChoice {
  shot: ShotType;
  aimX: number;
  options: ServeOptions;
}

/**
 * Tiered AI brain: handles serve variety (FH/BH × PRO/NONE/REV × SHORT/LONG),
 * spin compensation, short-game triangle (DROP / PUSH / FLICK), and punishing pop-ups.
 */
export class AIController {
  private reactAt = 0;
  strike: StrikeDecision | null = null;

  constructor(
    readonly side: Side,
    public difficulty: Difficulty,
    private rng: () => number,
  ) {}

  /** A new incoming ball has been planned for this AI. */
  onIncoming(
    now: number,
    plan: ContactPlan,
    incomingShot: InternalShot | null,
    opponentX: number,
    incomingTiming: string | null = null,
    incomingPenalty: ReadPenalty = null,
  ): void {
    const d = this.difficulty;
    this.reactAt = now + d.reaction * (0.8 + this.rng() * 0.4);
    const idealAt = now + plan.t;
    const earliest = now + plan.bounceT + 0.04;
    const dt = clamp(gauss(this.rng) * d.timingSigma, TIMING_WINDOW.early * 0.8, TIMING_WINDOW.late * 0.8);
    const at = Math.max(earliest, idealAt + dt);
    const shot = this.chooseShot(plan, incomingShot, incomingPenalty);
    this.strike = {
      at,
      shot,
      aim: this.chooseAim(opponentX, plan),
      error: this.rollError(incomingShot, shot, incomingTiming, incomingPenalty),
    };
  }

  /** Unforced / forced error roll: harder incoming balls and riskier shots err more often. */
  rollError(
    incoming: InternalShot | null,
    shot: InternalShot,
    incomingTiming: string | null = null,
    incomingPenalty: ReadPenalty = null,
  ): ForcedError | null {
    // Easy pop-ups from opponent JAMMED/STRETCHED misreads are punished cleanly by PRO/WORLD
    if (incomingPenalty && this.difficulty.id === 'WORLD') return null;
    if (incoming === 'SMASH' && this.rng() < this.difficulty.smashMiss) return 'MISS';
    let p = this.difficulty.errorRate;
    if (incoming === 'SMASH') p = p * 2 + 0.08;
    else if (incoming === 'TOPSPIN' || incoming === 'FLICK') p *= 1.35;
    if (incomingTiming === 'PERFECT') p *= 1.5;
    if (shot === 'SMASH') p *= 1.35;
    if (shot === 'LOB' || shot === 'DROP') p *= 0.5;
    if (this.rng() >= p) return null;
    const r = this.rng();
    return r < 0.45 ? 'NET' : r < 0.8 ? 'LONG' : 'WIDE';
  }

  chooseShot(plan: ContactPlan, incomingShot: InternalShot | null, incomingPenalty: ReadPenalty = null): InternalShot {
    const d = this.difficulty;
    const r = this.rng();

    // Punish high / JAMMED / STRETCHED pop-ups with smashes!
    if (plan.smashable) {
      const smashProb = incomingPenalty ? Math.min(0.98, d.smashSkill + 0.18) : d.smashSkill;
      if (r < smashProb) return 'SMASH';
    }

    // Over-the-table short-game triangle (擺短 / 劈長 / 挑打)
    if (plan.isShortBall) {
      const q = this.rng();
      if (d.id === 'ROOKIE') {
        if (q < 0.35) return 'DROP';
        if (q < 0.72) return 'PUSH';
        return 'LOB';
      }
      if (d.id === 'PRO') {
        // Actively responds to player DROP with DROP / PUSH (true 鬥短 rallies)
        if (incomingShot === 'DROP') {
          if (q < 0.48) return 'DROP';
          if (q < 0.86) return 'PUSH';
          return 'FLICK';
        }
        if (q < 0.42) return 'DROP';
        if (q < 0.8) return 'PUSH';
        return 'FLICK';
      }
      // WORLD CLASS: sharp tactical short-game triangle
      if (q < 0.32) return 'DROP';
      if (q < 0.62) return 'PUSH';
      return 'FLICK';
    }

    if (this.rng() < d.popupRate) return 'LOB';
    const q = this.rng();
    if (incomingShot === 'CHOP' || incomingShot === 'PUSH') return q < 0.62 ? 'TOPSPIN' : q < 0.86 ? 'CHOP' : 'HIT';
    if (incomingShot === 'SMASH') return q < 0.5 ? 'CHOP' : 'HIT';
    return q < 0.4 ? 'HIT' : q < 0.72 ? 'TOPSPIN' : 'CHOP';
  }

  chooseAim(opponentX: number, plan?: ContactPlan): { x: number; depth: number } {
    const d = this.difficulty;
    const away = opponentX > 0 ? -1 : 1;
    const base = this.rng() < 0.65 ? away : -away;
    let aimX = base * d.aimWidth * (0.5 + this.rng() * 0.5);

    // Compensate for incoming sidespin proportionally to difficulty skill
    if (plan && Math.abs(plan.incomingSpin.y) > 20) {
      const counter = -sideSign(this.side) * (plan.incomingSpin.y / 160) * 0.85 * d.spinReadSkill;
      aimX += counter;
    }

    return { x: clamp(aimX, -1, 1), depth: (this.rng() - 0.3) * 0.8 };
  }

  chooseServe(): AIServeChoice {
    const d = this.difficulty;
    const isShort = this.rng() < d.shortServeRate;
    const length: ServeLength = isShort ? 'SHORT' : 'LONG';

    const hasSidespin = this.rng() < d.sidespinServeRate;
    const sidespin: ServeSidespin = !hasSidespin ? 'NONE' : this.rng() < 0.55 ? 'PRO' : 'REV';

    let hand: ServeHand;
    let shot: ShotType;

    if (d.id === 'ROOKIE') {
      hand = this.rng() < 0.65 ? 'FH' : 'BH';
      const r = this.rng();
      shot = r < 0.4 ? 'HIT' : r < 0.78 ? 'CHOP' : 'TOPSPIN';
    } else if (d.id === 'PRO') {
      hand = isShort ? (this.rng() < 0.7 ? 'FH' : 'BH') : this.rng() < 0.45 ? 'FH' : 'BH';
      const r = this.rng();
      shot = isShort
        ? r < 0.58 ? 'CHOP' : r < 0.85 ? 'HIT' : 'TOPSPIN'
        : r < 0.3 ? 'CHOP' : r < 0.55 ? 'HIT' : r < 0.85 ? 'TOPSPIN' : 'SMASH';
    } else {
      // WORLD: deceptive FH short heavy sidespin + surprise BH fast long serves
      if (isShort) {
        hand = this.rng() < 0.78 ? 'FH' : 'BH';
        const r = this.rng();
        shot = r < 0.58 ? 'CHOP' : r < 0.82 ? 'TOPSPIN' : 'HIT';
      } else {
        hand = this.rng() < 0.68 ? 'BH' : 'FH';
        const r = this.rng();
        shot = r < 0.42 ? 'SMASH' : r < 0.78 ? 'TOPSPIN' : 'HIT';
      }
    }

    return {
      shot,
      aimX: (this.rng() * 2 - 1) * d.aimWidth,
      options: { hand, sidespin, length },
    };
  }

  /** Whether the AI has reacted and may move. */
  canMove(now: number): boolean {
    return now >= this.reactAt;
  }

  clear(): void {
    this.strike = null;
  }

  /** z the AI likes to stand at. */
  homeZ(): number {
    return sideSign(this.side) * 2.05;
  }
}
