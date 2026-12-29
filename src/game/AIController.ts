import { Side, sideSign } from './constants';
import { gauss, clamp } from './math';
import { ContactPlan, InternalShot, ShotType, TIMING_WINDOW } from './ShotSystem';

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
}

export type ForcedError = 'NET' | 'LONG' | 'WIDE' | 'MISS';

export const DIFFICULTIES: Record<DifficultyId, Difficulty> = {
  ROOKIE: {
    id: 'ROOKIE', label: '新手', labelEn: 'ROOKIE', reaction: 0.3, moveSpeed: 2.6, timingSigma: 0.085,
    errorScale: 1.9, paceScale: 0.82, popupRate: 0.3, smashSkill: 0.25, aimWidth: 0.55, errorRate: 0.17, smashMiss: 0.6,
  },
  PRO: {
    id: 'PRO', label: '進階', labelEn: 'PRO', reaction: 0.2, moveSpeed: 3.4, timingSigma: 0.06,
    errorScale: 1.25, paceScale: 0.95, popupRate: 0.17, smashSkill: 0.6, aimWidth: 0.75, errorRate: 0.09, smashMiss: 0.42,
  },
  WORLD: {
    id: 'WORLD', label: '職業', labelEn: 'WORLD CLASS', reaction: 0.12, moveSpeed: 4.3, timingSigma: 0.04,
    errorScale: 0.85, paceScale: 1.08, popupRate: 0.09, smashSkill: 0.92, aimWidth: 0.92, errorRate: 0.045, smashMiss: 0.25,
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

/**
 * AI brain: reacts to incoming balls, positions itself and schedules strikes.
 * Rendering-free; driven by MatchController.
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
  onIncoming(now: number, plan: ContactPlan, incomingShot: InternalShot | null, opponentX: number, incomingTiming: string | null = null): void {
    const d = this.difficulty;
    this.reactAt = now + d.reaction * (0.8 + this.rng() * 0.4);
    const idealAt = now + plan.t;
    const earliest = now + plan.bounceT + 0.04;
    const dt = clamp(gauss(this.rng) * d.timingSigma, TIMING_WINDOW.early * 0.8, TIMING_WINDOW.late * 0.8);
    const at = Math.max(earliest, idealAt + dt);
    const shot = this.chooseShot(plan, incomingShot);
    this.strike = { at, shot, aim: this.chooseAim(opponentX), error: this.rollError(incomingShot, shot, incomingTiming) };
  }

  /** Unforced / forced error roll: harder incoming balls and riskier shots err more often. */
  rollError(incoming: InternalShot | null, shot: InternalShot, incomingTiming: string | null = null): ForcedError | null {
    if (incoming === 'SMASH' && this.rng() < this.difficulty.smashMiss) return 'MISS';
    let p = this.difficulty.errorRate;
    if (incoming === 'SMASH') p = p * 2 + 0.08;
    else if (incoming === 'TOPSPIN') p *= 1.35;
    if (incomingTiming === 'PERFECT') p *= 1.5;
    if (shot === 'SMASH') p *= 1.4;
    if (shot === 'LOB') p *= 0.5;
    if (this.rng() >= p) return null;
    const r = this.rng();
    return r < 0.45 ? 'NET' : r < 0.8 ? 'LONG' : 'WIDE';
  }

  chooseShot(plan: ContactPlan, incoming: InternalShot | null): InternalShot {
    const d = this.difficulty;
    const r = this.rng();
    if (plan.smashable && r < d.smashSkill) return 'SMASH';
    if (this.rng() < d.popupRate) return 'LOB';
    const q = this.rng();
    if (incoming === 'CHOP') return q < 0.6 ? 'TOPSPIN' : q < 0.85 ? 'CHOP' : 'HIT';
    if (incoming === 'SMASH') return q < 0.5 ? 'CHOP' : 'HIT';
    return q < 0.4 ? 'HIT' : q < 0.72 ? 'TOPSPIN' : 'CHOP';
  }

  chooseAim(opponentX: number): { x: number; depth: number } {
    const d = this.difficulty;
    // Prefer the side away from the opponent, with some randomness.
    const away = opponentX > 0 ? -1 : 1;
    const base = this.rng() < 0.65 ? away : -away;
    return { x: clamp(base * d.aimWidth * (0.5 + this.rng() * 0.5), -1, 1), depth: (this.rng() - 0.3) * 0.8 };
  }

  chooseServe(): { shot: ShotType; aimX: number } {
    const r = this.rng();
    const shot: ShotType = r < 0.35 ? 'CHOP' : r < 0.65 ? 'HIT' : r < 0.9 ? 'TOPSPIN' : 'SMASH';
    return { shot, aimX: (this.rng() * 2 - 1) * this.difficulty.aimWidth };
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
