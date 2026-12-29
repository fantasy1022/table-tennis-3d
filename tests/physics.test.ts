import { describe, expect, it } from 'vitest';
import { NET, TABLE } from '../src/game/constants';
import { PhysicsEngine, PhysicsEvent, applyTableBounce, simulate, BallState } from '../src/game/PhysicsEngine';
import { v3, makeRng } from '../src/game/math';
import {
  computeReturn,
  computeServe,
  judgeTiming,
  netClearance,
  planContact,
  serveContact,
  solveRallyShot,
  spinVector,
} from '../src/game/ShotSystem';

const ball = (pos: [number, number, number], vel: [number, number, number], spin: [number, number, number] = [0, 0, 0]): BallState => ({
  pos: v3(...pos),
  vel: v3(...vel),
  spin: v3(...spin),
});

const bounces = (evs: PhysicsEvent[]) => evs.filter((e) => e.type === 'bounce');

describe('PhysicsEngine basics', () => {
  it('free fall under gravity matches g with negligible drag at low speed', () => {
    const r = simulate(ball([5, 3, 5], [0, 0, 0]), 0.3);
    const y = r.final.pos.y;
    expect(y).toBeCloseTo(3 - 0.5 * 9.81 * 0.09, 1);
  });

  it('runs at a 60 Hz fixed timestep regardless of frame dt', () => {
    const a = new PhysicsEngine();
    const b = new PhysicsEngine();
    a.launch(v3(0, 2, -3), v3(), v3(0.3, 1.2, 1.2));
    b.launch(v3(0, 2, -3), v3(), v3(0.3, 1.2, 1.2));
    for (let i = 0; i < 60; i++) a.step(1 / 60);
    for (let i = 0; i < 30; i++) b.step(1 / 30);
    expect(a.ball.pos.z).toBeCloseTo(b.ball.pos.z, 6);
  });

  it('drag slows a fast ball', () => {
    const r = simulate(ball([0, 5, 30], [0, 0, -20]), 0.5);
    expect(Math.abs(r.final.vel.z)).toBeLessThan(15);
  });

  it('topspin dips the ball faster than a flat shot; backspin floats', () => {
    const h = { x: 0, z: -1 };
    const flat = simulate(ball([5, 2.0, 1.6], [0, 1.5, -8]), 0.35).final.pos.y;
    const top = simulate({ pos: v3(5, 2.0, 1.6), vel: v3(0, 1.5, -8), spin: spinVector(h, 150) }, 0.35).final.pos.y;
    const back = simulate({ pos: v3(5, 2.0, 1.6), vel: v3(0, 1.5, -8), spin: spinVector(h, -150) }, 0.35).final.pos.y;
    expect(top).toBeLessThan(flat - 0.05);
    expect(back).toBeGreaterThan(flat + 0.05);
  });
});

describe('Table bounce', () => {
  it('detects bounce on far half then near half', () => {
    const r = simulate(ball([0, 1.1, 1.6], [0, 1.0, -7]), 1.2);
    const b = bounces(r.events);
    expect(b[0]?.type === 'bounce' && b[0].side).toBe('far');
    const r2 = simulate(ball([0, 1.1, -1.6], [0, 1.0, 7]), 1.2);
    const b2 = bounces(r2.events);
    expect(b2[0]?.type === 'bounce' && b2[0].side).toBe('near');
  });

  it('restitution reverses vertical velocity with loss', () => {
    const b = ball([0, TABLE.height + 0.02, 0.5], [0, -3, 0]);
    applyTableBounce(b);
    expect(b.vel.y).toBeGreaterThan(2.3);
    expect(b.vel.y).toBeLessThan(3);
  });

  it('topspin kicks forward on bounce, backspin brakes', () => {
    const h = { x: 0, z: -1 };
    const top = ball([0, 0.78, -0.5], [0, -3, -6]);
    top.spin = spinVector(h, 150);
    const back = ball([0, 0.78, -0.5], [0, -3, -6]);
    back.spin = spinVector(h, -150);
    const flat = ball([0, 0.78, -0.5], [0, -3, -6]);
    applyTableBounce(top);
    applyTableBounce(back);
    applyTableBounce(flat);
    expect(-top.vel.z).toBeGreaterThan(-flat.vel.z);
    expect(-back.vel.z).toBeLessThan(-flat.vel.z);
  });

  it('ball landing beyond the end line does not bounce on the table (out)', () => {
    const r = simulate(ball([0, 1.1, 1.6], [0, 1.0, -14]), 1.2, { stopOnFloor: true });
    expect(bounces(r.events).length).toBe(0);
    expect(r.events.some((e) => e.type === 'floor')).toBe(true);
  });

  it('ball outside the side line misses the table', () => {
    const r = simulate(ball([1.2, 1.0, 1.0], [0, 0, -5]), 1.2, { stopOnFloor: true });
    expect(bounces(r.events).length).toBe(0);
  });
});

describe('Net', () => {
  it('a low ball is stopped by the net and falls back on the hitter side', () => {
    const r = simulate(ball([0, TABLE.height + 0.08, 0.8], [0, 0, -6]), 1.5, { stopOnFloor: true });
    const net = r.events.find((e) => e.type === 'net');
    expect(net).toBeTruthy();
    expect(net?.type === 'net' && net.cord).toBe(false);
    const b = bounces(r.events);
    expect(b.every((e) => e.type === 'bounce' && e.side === 'near')).toBe(true);
  });

  it('a ball clipping the tape is a net cord and loses pace', () => {
    const r = simulate(ball([0, NET.top + 0.03, 0.5], [0, 0, -6]), 1.5, { stopOnFloor: true });
    const net = r.events.find((e) => e.type === 'net');
    expect(net?.type === 'net' && net.cord).toBe(true);
  });

  it('a high ball clears the net', () => {
    const r = simulate(ball([0, 1.05, 1.6], [0, 1.0, -7]), 1.5, { stopOnFloor: true });
    expect(r.events.some((e) => e.type === 'net')).toBe(false);
  });
});

describe('Shot solver', () => {
  it('rally solver lands on target', () => {
    const start = v3(0.2, 1.0, 1.7);
    const sol = solveRallyShot(start, { x: -0.4, z: -1.0 }, 8, 60);
    expect(sol.err).toBeLessThan(0.02);
    expect(netClearance(start, sol.launch)).toBeGreaterThan(0);
  });

  it('all shot types return legally from a normal contact with perfect timing', () => {
    for (const shot of ['HIT', 'CHOP', 'TOPSPIN', 'SMASH'] as const) {
      const rng = makeRng(7);
      const res = computeReturn({
        hitter: 'near',
        contact: v3(0, shot === 'SMASH' ? 1.25 : 0.98, 1.65),
        shot,
        aim: { x: 0.5, depth: 0 },
        timing: 'PERFECT',
        smashable: shot === 'SMASH',
        rng,
      });
      const r = simulate({ pos: v3(0, shot === 'SMASH' ? 1.25 : 0.98, 1.65), vel: res.vel, spin: res.spin }, 2, { stopOnFloor: true });
      const first = bounces(r.events)[0];
      expect(first && first.type === 'bounce' && first.side, shot).toBe('far');
      expect(r.events.some((e) => e.type === 'net' && !e.cord), shot).toBe(false);
    }
  });

  it('smash is faster than a drive, chop slowest', () => {
    const rng = makeRng(1);
    const c = v3(0, 1.25, 1.65);
    const mk = (shot: 'HIT' | 'CHOP' | 'SMASH') =>
      computeReturn({ hitter: 'near', contact: c, shot, aim: { x: 0, depth: 0 }, timing: 'GOOD', smashable: true, rng });
    const sp = (r: { vel: { x: number; y: number; z: number } }) => Math.hypot(r.vel.x, r.vel.y, r.vel.z);
    expect(sp(mk('SMASH'))).toBeGreaterThan(sp(mk('HIT')));
    expect(sp(mk('HIT'))).toBeGreaterThan(sp(mk('CHOP')));
  });

  it('serve bounces on server half then receiver half', () => {
    for (const server of ['near', 'far'] as const) {
      for (const shot of ['HIT', 'CHOP', 'TOPSPIN', 'SMASH'] as const) {
        const c = serveContact(server, 0.2);
        const res = computeServe(server, shot, c, -0.5, makeRng(3), 0);
        const r = simulate({ pos: c, vel: res.vel, spin: res.spin }, 2, { stopOnFloor: true });
        const b = bounces(r.events).map((e) => (e.type === 'bounce' ? e.side : ''));
        expect(b.slice(0, 2), `${server} ${shot}`).toEqual([server, server === 'near' ? 'far' : 'near']);
      }
    }
  });

  it('planContact finds an ideal contact after the bounce on the receiver half', () => {
    const c = serveContact('far', 0);
    const res = computeServe('far', 'HIT', c, 0, makeRng(3), 0);
    const plan = planContact({ pos: c, vel: res.vel, spin: res.spin }, 'near');
    expect(plan).toBeTruthy();
    expect(plan!.t).toBeGreaterThan(plan!.bounceT);
    expect(plan!.pos.z).toBeGreaterThan(0.5);
  });

  it('timing judgement windows', () => {
    expect(judgeTiming(0)).toBe('PERFECT');
    expect(judgeTiming(0.1)).toBe('GOOD');
    expect(judgeTiming(-0.2)).toBe('EARLY');
    expect(judgeTiming(0.18)).toBe('LATE');
  });
});
