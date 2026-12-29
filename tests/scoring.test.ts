import { describe, expect, it } from 'vitest';
import { ScoreKeeper } from '../src/game/Scoring';
import { RallyReferee } from '../src/game/RallyReferee';
import { Side } from '../src/game/constants';

const play = (k: ScoreKeeper, seq: string) => {
  let last = null as ReturnType<ScoreKeeper['addPoint']> | null;
  for (const c of seq) last = k.addPoint(c === 'n' ? 'near' : 'far');
  return last!;
};

describe('ScoreKeeper — 11 point games', () => {
  it('wins a game at 11 with a 2 point margin', () => {
    const k = new ScoreKeeper('BO3_11');
    const o = play(k, 'n'.repeat(11));
    expect(o.gameWinner).toBe('near');
    expect(o.matchWinner).toBeNull();
    expect(k.games.near).toBe(1);
  });

  it('serve alternates every 2 points', () => {
    const k = new ScoreKeeper('BO3_11', 'near');
    const servers: Side[] = [];
    for (let i = 0; i < 8; i++) {
      servers.push(k.server());
      k.addPoint(i % 2 ? 'near' : 'far');
    }
    expect(servers).toEqual(['near', 'near', 'far', 'far', 'near', 'near', 'far', 'far']);
  });

  it('deuce at 10-10: serve alternates every point and a 2 point lead is needed', () => {
    const k = new ScoreKeeper('BO3_11', 'near');
    play(k, 'nf'.repeat(10));
    expect(k.points).toEqual({ near: 10, far: 10 });
    expect(k.isDeuce()).toBe(true);
    const s1 = k.server();
    expect(k.addPoint('near').gameWinner).toBeNull(); // 11-10
    expect(k.gamePointFor()).toBe('near');
    const s2 = k.server();
    expect(s2).not.toBe(s1);
    k.addPoint('far'); // 11-11
    expect(k.isDeuce()).toBe(true);
    expect(k.server()).toBe(s1);
    k.addPoint('far'); // 11-12
    expect(k.addPoint('far').gameWinner).toBe('far'); // 11-13
  });

  it('game point & match point detection', () => {
    const k = new ScoreKeeper('BO3_11');
    play(k, 'n'.repeat(10));
    expect(k.gamePointFor()).toBe('near');
    expect(k.matchPointFor()).toBeNull();
    k.addPoint('near');
    k.nextGame();
    play(k, 'n'.repeat(10));
    expect(k.matchPointFor()).toBe('near');
  });

  it('best of 3: match ends after 2 games and the first server alternates', () => {
    const k = new ScoreKeeper('BO3_11', 'near');
    expect(k.server()).toBe('near');
    play(k, 'f'.repeat(11));
    k.nextGame();
    expect(k.server()).toBe('far');
    play(k, 'n'.repeat(11));
    k.nextGame();
    expect(k.server()).toBe('near');
    const o = play(k, 'n'.repeat(11));
    expect(o.matchWinner).toBe('near');
    expect(k.games).toEqual({ near: 2, far: 1 });
  });
});

describe('ScoreKeeper — quick 5 point game', () => {
  it('single game to 5 ends the match', () => {
    const k = new ScoreKeeper('QUICK5');
    const o = play(k, 'nnnnn');
    expect(o.matchWinner).toBe('near');
  });
  it('deuce at 4-4 requires 2 clear points', () => {
    const k = new ScoreKeeper('QUICK5');
    play(k, 'nfnfnfnf');
    expect(k.isDeuce()).toBe(true);
    expect(k.addPoint('near').matchWinner).toBeNull();
    expect(k.matchPointFor()).toBe('near');
    expect(k.addPoint('near').matchWinner).toBe('near');
  });
  it('quick game serve also alternates every 2 then every 1 at deuce', () => {
    const k = new ScoreKeeper('QUICK5', 'far');
    const servers: Side[] = [];
    for (const c of 'nfnfnfnfnf') {
      servers.push(k.server());
      k.addPoint(c === 'n' ? 'near' : 'far');
    }
    expect(servers).toEqual(['far', 'far', 'near', 'near', 'far', 'far', 'near', 'near', 'far', 'near']);
  });
});

describe('RallyReferee', () => {
  it('legal serve then receiver fails to return => server wins (WINNER)', () => {
    const r = new RallyReferee();
    r.startServe('near');
    expect(r.onHit('near')).toBe(true);
    expect(r.onBounce('near')).toBeNull();
    expect(r.onBounce('far')).toBeNull();
    expect(r.canHit('far')).toBe(true);
    expect(r.onFloor()).toEqual({ winner: 'near', reason: 'WINNER' });
  });

  it('serve that misses own half is a fault', () => {
    const r = new RallyReferee();
    r.startServe('far');
    r.onHit('far');
    expect(r.onBounce('near')).toEqual({ winner: 'near', reason: 'OUT' });
  });

  it('serve touching net then landing correctly is a let', () => {
    const r = new RallyReferee();
    r.startServe('near');
    r.onHit('near');
    r.onBounce('near');
    r.onNet();
    expect(r.onBounce('far')).toEqual({ winner: null, reason: 'LET' });
  });

  it('rally ball into the net => NET point to opponent', () => {
    const r = new RallyReferee();
    r.startServe('near');
    r.onHit('near');
    r.onBounce('near');
    r.onBounce('far');
    r.onHit('far');
    r.onNet();
    expect(r.onBounce('far')).toEqual({ winner: 'near', reason: 'NET' });
  });

  it('rally ball long => OUT', () => {
    const r = new RallyReferee();
    r.startServe('near');
    r.onHit('near');
    r.onBounce('near');
    r.onBounce('far');
    r.onHit('far');
    expect(r.onFloor()).toEqual({ winner: 'near', reason: 'OUT' });
  });

  it('double bounce on receiver half => WINNER for hitter', () => {
    const r = new RallyReferee();
    r.startServe('near');
    r.onHit('near');
    r.onBounce('near');
    r.onBounce('far');
    r.onHit('far');
    r.onBounce('near');
    expect(r.onBounce('near')).toEqual({ winner: 'far', reason: 'WINNER' });
  });

  it('cannot hit before the ball bounces on your side', () => {
    const r = new RallyReferee();
    r.startServe('near');
    r.onHit('near');
    expect(r.onHit('far')).toBe(false);
    r.onBounce('near');
    expect(r.onHit('far')).toBe(false);
  });
});
