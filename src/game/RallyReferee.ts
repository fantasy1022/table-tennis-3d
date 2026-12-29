import { Side, other } from './constants';

export type PointReason = 'WINNER' | 'NET' | 'OUT';

export interface RallyResult {
  /** null => let (replay the serve). */
  winner: Side | null;
  reason: PointReason | 'LET';
}

/**
 * Pure rally referee. Feed it hits, bounces, net touches and floor contacts;
 * it decides when a rally ends and who won the point.
 */
export class RallyReferee {
  server: Side = 'near';
  lastHitter: Side | null = null;
  isServe = false;
  /** Bounces since the last hit, in order. */
  bounces: Side[] = [];
  netTouched = false;
  /** Side that is allowed to strike the ball next (after a valid bounce on its half). */
  awaiting: Side | null = null;
  hits = 0;
  result: RallyResult | null = null;

  startServe(server: Side): void {
    this.server = server;
    this.lastHitter = null;
    this.isServe = false;
    this.bounces = [];
    this.netTouched = false;
    this.awaiting = server;
    this.hits = 0;
    this.result = null;
  }

  get over(): boolean {
    return this.result !== null;
  }

  /** Whether `side` may legally strike the ball right now. */
  canHit(side: Side): boolean {
    return !this.over && this.awaiting === side;
  }

  /** Register a strike. Returns false (and ignores it) if the strike is not legal. */
  onHit(side: Side): boolean {
    if (!this.canHit(side)) return false;
    this.isServe = this.hits === 0;
    this.lastHitter = side;
    this.bounces = [];
    this.netTouched = false;
    this.awaiting = null;
    this.hits++;
    return true;
  }

  private end(winner: Side | null, reason: RallyResult['reason']): RallyResult {
    this.result = { winner, reason };
    this.awaiting = null;
    return this.result;
  }

  onNet(): void {
    if (this.lastHitter) this.netTouched = true;
  }

  onBounce(side: Side): RallyResult | null {
    if (this.over || !this.lastHitter) return null;
    const h = this.lastHitter;
    const o = other(h);
    this.bounces.push(side);
    const n = this.bounces.length;
    const failReason: PointReason = this.netTouched ? 'NET' : 'OUT';
    if (this.isServe) {
      if (n === 1) {
        if (side !== h) return this.end(o, 'OUT');
        return null;
      }
      if (n === 2) {
        if (side === h) return this.end(o, failReason);
        if (this.netTouched) return this.end(null, 'LET');
        this.awaiting = o;
        return null;
      }
      // third bounce: receiver failed to return
      return this.end(h, 'WINNER');
    }
    if (n === 1) {
      if (side === h) return this.end(o, failReason);
      this.awaiting = o;
      return null;
    }
    // second bounce after a valid bounce => the receiver failed
    return this.end(h, 'WINNER');
  }

  onFloor(): RallyResult | null {
    if (this.over || !this.lastHitter) return null;
    const h = this.lastHitter;
    const o = other(h);
    const validBounces = this.isServe ? 2 : 1;
    if (this.bounces.length >= validBounces) return this.end(h, 'WINNER');
    return this.end(o, this.netTouched ? 'NET' : 'OUT');
  }

  /** Receiver swung and completely missed / could not reach; the ball is dead for them. */
  onMiss(side: Side): RallyResult | null {
    if (this.over) return null;
    if (this.awaiting === side) return this.end(other(side), 'WINNER');
    return null;
  }
}
