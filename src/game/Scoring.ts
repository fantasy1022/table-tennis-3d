import { Side, other } from './constants';

export type MatchFormat = 'QUICK5' | 'BO3_11';

export interface FormatSpec {
  id: MatchFormat;
  pointsToWin: number;
  gamesToWin: number;
  label: string;
  labelEn: string;
}

export const FORMATS: Record<MatchFormat, FormatSpec> = {
  QUICK5: { id: 'QUICK5', pointsToWin: 5, gamesToWin: 1, label: '快速 5 分局', labelEn: 'QUICK GAME • 5 PTS' },
  BO3_11: { id: 'BO3_11', pointsToWin: 11, gamesToWin: 2, label: '標準 11 分三戰兩勝', labelEn: 'BEST OF 3 • 11 PTS' },
};

export interface PointOutcome {
  gameWinner: Side | null;
  matchWinner: Side | null;
}

/**
 * Pure ITTF scoring: points to N (win by 2), serve changes every 2 points,
 * and every point once both players reach N-1 (deuce). The first server alternates each game.
 */
export class ScoreKeeper {
  readonly spec: FormatSpec;
  points: Record<Side, number> = { near: 0, far: 0 };
  games: Record<Side, number> = { near: 0, far: 0 };
  /** Completed game scores, for the summary. */
  gameHistory: Array<Record<Side, number>> = [];
  gameIndex = 0;
  matchWinner: Side | null = null;

  constructor(format: MatchFormat | FormatSpec, readonly firstServer: Side = 'near') {
    this.spec = typeof format === 'string' ? FORMATS[format] : format;
  }

  get firstServerOfGame(): Side {
    return this.gameIndex % 2 === 0 ? this.firstServer : other(this.firstServer);
  }

  /** Number of service changes so far in the current game. */
  serviceChanges(): number {
    const total = this.points.near + this.points.far;
    const d = this.spec.pointsToWin - 1;
    if (total < 2 * d) return Math.floor(total / 2);
    return d + (total - 2 * d);
  }

  server(): Side {
    return this.serviceChanges() % 2 === 0 ? this.firstServerOfGame : other(this.firstServerOfGame);
  }

  isDeuce(): boolean {
    const d = this.spec.pointsToWin - 1;
    return this.points.near >= d && this.points.near === this.points.far;
  }

  /** Side that wins the game by winning the next point, if any. */
  gamePointFor(): Side | null {
    for (const s of ['near', 'far'] as Side[]) {
      const mine = this.points[s] + 1;
      const theirs = this.points[other(s)];
      if (mine >= this.spec.pointsToWin && mine - theirs >= 2) return s;
    }
    return null;
  }

  /** Side that wins the match by winning the next point, if any. */
  matchPointFor(): Side | null {
    const g = this.gamePointFor();
    if (g && this.games[g] + 1 >= this.spec.gamesToWin) return g;
    return null;
  }

  addPoint(winner: Side): PointOutcome {
    if (this.matchWinner) return { gameWinner: null, matchWinner: this.matchWinner };
    this.points[winner]++;
    const p = this.points[winner];
    const o = this.points[other(winner)];
    if (p >= this.spec.pointsToWin && p - o >= 2) {
      this.games[winner]++;
      this.gameHistory.push({ ...this.points });
      if (this.games[winner] >= this.spec.gamesToWin) {
        this.matchWinner = winner;
        return { gameWinner: winner, matchWinner: winner };
      }
      return { gameWinner: winner, matchWinner: null };
    }
    return { gameWinner: null, matchWinner: null };
  }

  /** Begin the next game (call after a game was won and the match continues). */
  nextGame(): void {
    this.gameIndex++;
    this.points = { near: 0, far: 0 };
  }
}
