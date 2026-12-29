import { describe, expect, it } from 'vitest';
import { MatchController, MatchEvent } from '../src/game/MatchController';

function run(mc: MatchController, seconds: number, onTick?: (mc: MatchController) => void) {
  const events: MatchEvent[] = [];
  for (let i = 0; i < seconds * 60 && mc.phase !== 'over'; i++) {
    onTick?.(mc);
    mc.update(1 / 60);
    events.push(...mc.drainEvents());
  }
  return events;
}

describe('MatchController (AI vs AI demo)', () => {
  it('plays a full quick game to completion with legal scoring', () => {
    const mc = new MatchController({ format: 'QUICK5', difficulty: 'PRO', opponentId: 'CHEN', demo: true, seed: 42 });
    mc.start();
    const ev = run(mc, 600);
    expect(mc.phase).toBe('over');
    const points = ev.filter((e) => e.type === 'point');
    expect(points.length).toBeGreaterThanOrEqual(5);
    const hits = ev.filter((e) => e.type === 'hit');
    expect(hits.length).toBeGreaterThan(points.length * 1.5);
    const match = ev.find((e) => e.type === 'match');
    expect(match).toBeTruthy();
    expect(mc.stats.longestRally).toBeGreaterThanOrEqual(2);
  });
});

describe('MatchController (human player)', () => {
  it('a player who presses HIT at the ideal moment returns the ball and wins rallies', () => {
    const mc = new MatchController({ format: 'QUICK5', difficulty: 'ROOKIE', opponentId: 'SATO', seed: 7 });
    mc.start();
    let pressedFor = -1;
    const ev = run(mc, 900, (m) => {
      if (m.phase === 'serve' && m.server === 'near' && m.phaseT > 0.5) m.pressShot('HIT');
      const p = m.planOf('near');
      if (p && m.now >= p.absT - 0.01 && pressedFor !== p.absT) {
        pressedFor = p.absT;
        m.pressShot(p.plan.smashable ? 'SMASH' : 'TOPSPIN');
      }
    });
    expect(mc.phase).toBe('over');
    const playerHits = ev.filter((e) => e.type === 'hit' && e.side === 'near' && e.shot !== 'SERVE');
    expect(playerHits.length).toBeGreaterThan(3);
    const perfect = playerHits.filter((e) => e.type === 'hit' && e.timing === 'PERFECT').length;
    expect(perfect).toBeGreaterThan(playerHits.length * 0.6);
    expect(mc.score.matchWinner).toBe('near');
  });

  it('a player who never swings loses every point on receive', () => {
    const mc = new MatchController({ format: 'QUICK5', difficulty: 'WORLD', opponentId: 'LINDHOLM', seed: 3 });
    mc.start();
    run(mc, 600, (m) => {
      if (m.phase === 'serve' && m.server === 'near' && m.phaseT > 0.5) m.pressShot('HIT');
    });
    expect(mc.score.matchWinner).toBe('far');
  });
});
