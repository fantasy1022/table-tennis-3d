import { describe, expect, it } from 'vitest';
import { TABLE } from '../src/game/constants';
import { AIController, DIFFICULTIES } from '../src/game/AIController';
import { MatchController, MatchEvent, HOME_Z, STEP_IN_Z } from '../src/game/MatchController';
import { BallState, PhysicsEvent, applyTableBounce, computeSpinRpm, onTable, simulate } from '../src/game/PhysicsEngine';
import {
  ServeHand,
  ServeLength,
  ServeSidespin,
  ShotType,
  computeReturn,
  computeServe,
  defaultServeX,
  describeIncomingSpin,
  formatServeTag,
  planContact,
  serveContact,
} from '../src/game/ShotSystem';
import { makeRng, v3 } from '../src/game/math';

const ball = (pos: [number, number, number], vel: [number, number, number], spin: [number, number, number]): BallState => ({
  pos: v3(...pos),
  vel: v3(...vel),
  spin: v3(...spin),
});

const bounces = (evs: PhysicsEvent[]) => evs.filter((e) => e.type === 'bounce');

describe('3D Sidespin Physics (Magnus curve & bounce sideways kick)', () => {
  it('PRO and REV sidespin curve strongly in opposite horizontal directions in flight', () => {
    const flat = simulate(ball([0, 1.5, 1.5], [0, 0.8, -6.5], [0, 0, 0]), 0.45).final.pos.x;
    const pro = simulate(ball([0, 1.5, 1.5], [0, 0.8, -6.5], [0, 160, 0]), 0.45).final.pos.x;
    const rev = simulate(ball([0, 1.5, 1.5], [0, 0.8, -6.5], [0, -160, 0]), 0.45).final.pos.x;

    // Boosted lateral Magnus (~1.45x): unmistakable bend left (-x) for PRO and right (+x) for REV
    expect(pro).toBeLessThan(flat - 0.42);
    expect(rev).toBeGreaterThan(flat + 0.42);
    expect(rev - pro).toBeGreaterThan(0.85);
    expect(Math.abs(pro + rev)).toBeLessThan(0.02);
  });

  it('PRO and REV sidespin kick strongly in opposite sideways directions on table bounce and emit kick telemetry', () => {
    const flat = ball([0, TABLE.height + 0.02, -0.5], [0, -3.2, -5.0], [0, 0, 0]);
    const pro = ball([0, TABLE.height + 0.02, -0.5], [0, -3.2, -5.0], [0, 160, 0]);
    const rev = ball([0, TABLE.height + 0.02, -0.5], [0, -3.2, -5.0], [0, -160, 0]);

    const flatKick = applyTableBounce(flat);
    const proKick = applyTableBounce(pro);
    const revKick = applyTableBounce(rev);

    expect(flatKick).toBeNull();
    expect(proKick).toBeTruthy();
    expect(revKick).toBeTruthy();
    expect(proKick!.x).toBeLessThan(-0.8);
    expect(revKick!.x).toBeGreaterThan(0.8);
    expect(proKick!.mag).toBeGreaterThan(1.0);

    // Boosted lateral bounce kick (~1.45x): > 1.0 m/s sideways kick per bounce, > 2.0 m/s PRO-vs-REV separation
    expect(pro.vel.x).toBeLessThan(flat.vel.x - 1.0);
    expect(rev.vel.x).toBeGreaterThan(flat.vel.x + 1.0);
    expect(rev.vel.x - pro.vel.x).toBeGreaterThan(2.0);
    expect(pro.vel.x).toBeCloseTo(-rev.vel.x, 4);
  });

  it('computeSpinRpm calculates accurate physical RPM and scales monotonically across shot spin rates', () => {
    expect(computeSpinRpm(v3(0, 0, 0))).toBe(0);
    expect(computeSpinRpm(v3(0, 2 * Math.PI, 0))).toBe(60);
    expect(computeSpinRpm(v3(0, 100 * Math.PI, 0))).toBe(3000);
    expect(computeSpinRpm(v3(30, 40, 0))).toBe(Math.round((50 * 60) / (2 * Math.PI)));

    const contact = v3(0, 1.0, 1.6);
    const mk = (shot: 'LOB' | 'HIT' | 'CHOP' | 'TOPSPIN') =>
      computeReturn({
        hitter: 'near',
        contact,
        shot,
        aim: { x: 0, depth: 0 },
        timing: 'PERFECT',
        errorScale: 0,
        rng: makeRng(19),
      });

    const lobRpm = computeSpinRpm(mk('LOB').spin);
    const hitRpm = computeSpinRpm(mk('HIT').spin);
    const chopRpm = computeSpinRpm(mk('CHOP').spin);
    const topRpm = computeSpinRpm(mk('TOPSPIN').spin);
    const proServe = computeServe('near', 'CHOP', serveContact('near', defaultServeX('near', 'FH')), 0, makeRng(19), 0, {
      hand: 'FH',
      sidespin: 'PRO',
      length: 'SHORT',
    });
    const proServeRpm = computeSpinRpm(proServe.spin);

    expect(lobRpm).toBeLessThan(400);
    expect(hitRpm).toBeGreaterThan(lobRpm);
    expect(chopRpm).toBeGreaterThan(hitRpm);
    expect(topRpm).toBeGreaterThan(chopRpm);
    expect(proServeRpm).toBeGreaterThan(topRpm);

    // Below 400 RPM is suppressed from broadcast spin telemetry; >= 400 RPM reports real RPM
    expect(describeIncomingSpin(v3(0, 0, -5), v3(20, 0, 0))).toBeNull();
    const tel = describeIncomingSpin(proServe.vel, proServe.spin);
    expect(tel).toBeTruthy();
    expect(tel!.rpm).toBe(proServeRpm);
    expect(tel!.rpm).toBeGreaterThanOrEqual(1800);
  });
});

describe('Layered Serve System (FH/BH × PRO/NONE/REV × SHORT/LONG × 4 shots)', () => {
  const hands: ServeHand[] = ['FH', 'BH'];
  const spins: ServeSidespin[] = ['PRO', 'NONE', 'REV'];
  const lengths: ServeLength[] = ['SHORT', 'LONG'];
  const shots: ShotType[] = ['HIT', 'CHOP', 'TOPSPIN', 'SMASH'];

  it('every combination produces a legal serve with authentic SHORT (2 bounces in) vs LONG (exits baseline)', () => {
    for (const server of ['near', 'far'] as const) {
      const opp = server === 'near' ? 'far' : 'near';
      for (const hand of hands) {
        for (const sidespin of spins) {
          for (const length of lengths) {
            for (const shot of shots) {
              const c = serveContact(server, defaultServeX(server, hand));
              const res = computeServe(server, shot, c, 0, makeRng(11), 0, { hand, sidespin, length });
              const sim = simulate({ pos: c, vel: res.vel, spin: res.spin }, 2.5, { stopOnFloor: true });
              const b = bounces(sim.events);
              const label = `${server} ${hand} ${sidespin} ${length} ${shot}`;

              expect(sim.events.some((e) => e.type === 'net'), `${label} hit net`).toBe(false);
              expect(b.length, `${label} bounce count`).toBeGreaterThanOrEqual(2);
              expect(b[0].type === 'bounce' && b[0].side, `${label} bounce 1`).toBe(server);
              expect(b[1].type === 'bounce' && b[1].side, `${label} bounce 2`).toBe(opp);

              const recvDepth = Math.abs(b[1].pos.z);
              if (length === 'SHORT') {
                expect(recvDepth, `${label} short depth`).toBeGreaterThanOrEqual(0.4);
                expect(recvDepth, `${label} short depth`).toBeLessThanOrEqual(0.65);
                // True 台內短球: 2nd bounce on receiver half (3rd total bounce) stays ON the table
                expect(b.length, `${label} short bounce 3`).toBeGreaterThanOrEqual(3);
                expect(b[2].type === 'bounce' && b[2].side, `${label} bounce 3 side`).toBe(opp);
                expect(onTable(b[2].pos.x, b[2].pos.z), `${label} bounce 3 on table`).toBe(true);
              } else {
                expect(recvDepth, `${label} long depth`).toBeGreaterThanOrEqual(1.02);
                expect(recvDepth, `${label} long depth`).toBeLessThanOrEqual(1.32);
                // True 出台長球: exits past receiver baseline (no 3rd bounce on table)
                expect(b.length, `${label} long exits baseline`).toBe(2);
              }
            }
          }
        }
      }
    }
  });

  it('differentiates FH (higher sidespin, backhand-corner stance) vs BH (faster launch, central stance)', () => {
    expect(defaultServeX('near', 'FH')).toBeCloseTo(-0.45, 2);
    expect(defaultServeX('near', 'BH')).toBeCloseTo(-0.15, 2);

    const fhC = serveContact('near', defaultServeX('near', 'FH'));
    const bhC = serveContact('near', defaultServeX('near', 'BH'));

    const fhPro = computeServe('near', 'CHOP', fhC, 0, makeRng(5), 0, { hand: 'FH', sidespin: 'PRO', length: 'SHORT' });
    const bhPro = computeServe('near', 'CHOP', bhC, 0, makeRng(5), 0, { hand: 'BH', sidespin: 'PRO', length: 'SHORT' });
    expect(Math.abs(fhPro.spin.y) / Math.abs(bhPro.spin.y)).toBeCloseTo(1.25, 2);

    const fhLong = computeServe('near', 'HIT', fhC, 0, makeRng(5), 0, { hand: 'FH', sidespin: 'NONE', length: 'LONG' });
    const bhLong = computeServe('near', 'HIT', bhC, 0, makeRng(5), 0, { hand: 'BH', sidespin: 'NONE', length: 'LONG' });
    expect(bhLong.speed).toBeGreaterThan(fhLong.speed * 1.05);

    expect(formatServeTag('CHOP', { hand: 'FH', sidespin: 'PRO', length: 'SHORT' })).toBe('SERVE • 正手順側下短');
    expect(formatServeTag('SMASH', { hand: 'BH', sidespin: 'REV', length: 'LONG' })).toBe('SERVE • 反手逆側急長');
  });
});

describe('Spin Reading ("吃旋轉") & Short-Game Shot Behavior', () => {
  it('sidespin deflects uncompensated returns laterally and opposite aim cancels it', () => {
    const contact = v3(0, 0.96, 1.55);
    const proSpin = v3(0, 175, 0);
    const revSpin = v3(0, -175, 0);
    const inVel = v3(0, -1, 5.5);

    const uncompPro = computeReturn({
      hitter: 'near',
      contact,
      shot: 'HIT',
      aim: { x: 0, depth: 0 },
      timing: 'GOOD',
      incomingSpin: proSpin,
      incomingVel: inVel,
      errorScale: 0,
      rng: makeRng(1),
    });
    const uncompRev = computeReturn({
      hitter: 'near',
      contact,
      shot: 'HIT',
      aim: { x: 0, depth: 0 },
      timing: 'GOOD',
      incomingSpin: revSpin,
      incomingVel: inVel,
      errorScale: 0,
      rng: makeRng(1),
    });
    const compPro = computeReturn({
      hitter: 'near',
      contact,
      shot: 'HIT',
      aim: { x: -0.9, depth: 0 },
      timing: 'GOOD',
      incomingSpin: proSpin,
      incomingVel: inVel,
      errorScale: 0,
      rng: makeRng(1),
    });

    expect(uncompPro.target.x).toBeGreaterThan(0.35);
    expect(uncompRev.target.x).toBeLessThan(-0.35);
    expect(Math.abs(compPro.target.x)).toBeLessThan(0.15);
  });

  it('heavy backspin pulls flat HIT & mistimed FLICK down while DROP stays short and safe; heavy topspin pops passive CHOP', () => {
    const contact = v3(0, 0.94, 1.08);
    const heavyBack = v3(-130, 0, 0);
    const heavyTop = v3(150, 0, 0);
    const inVel = v3(0, -0.5, 4.0);

    const hitFlat = computeReturn({
      hitter: 'near',
      contact,
      shot: 'HIT',
      aim: { x: 0, depth: 0 },
      timing: 'GOOD',
      incomingSpin: v3(),
      incomingVel: inVel,
      errorScale: 0,
      rng: makeRng(2),
    });
    const hitVsBack = computeReturn({
      hitter: 'near',
      contact,
      shot: 'HIT',
      aim: { x: 0, depth: 0 },
      timing: 'GOOD',
      incomingSpin: heavyBack,
      incomingVel: inVel,
      errorScale: 0,
      rng: makeRng(2),
    });
    expect(hitVsBack.vel.y).toBeLessThan(hitFlat.vel.y - 0.25);

    const flickPerfect = computeReturn({
      hitter: 'near',
      contact,
      shot: 'FLICK',
      aim: { x: 0, depth: 0 },
      timing: 'PERFECT',
      incomingSpin: heavyBack,
      incomingVel: inVel,
      errorScale: 0,
      rng: makeRng(2),
    });
    const flickLate = computeReturn({
      hitter: 'near',
      contact,
      shot: 'FLICK',
      aim: { x: 0, depth: 0 },
      timing: 'LATE',
      incomingSpin: heavyBack,
      incomingVel: inVel,
      errorScale: 0,
      rng: makeRng(2),
    });
    expect(flickLate.vel.y).toBeLessThan(flickPerfect.vel.y - 0.5);

    // DROP stays short inside opponent's table (triggers 鬥短!)
    const drop = computeReturn({
      hitter: 'near',
      contact,
      shot: 'DROP',
      aim: { x: 0, depth: 1 }, // even while player holds W to step in!
      timing: 'GOOD',
      incomingSpin: heavyBack,
      incomingVel: inVel,
      errorScale: 0,
      rng: makeRng(2),
    });
    const dropPlan = planContact({ pos: contact, vel: drop.vel, spin: drop.spin }, 'far');
    expect(dropPlan).toBeTruthy();
    expect(dropPlan!.isShortBall).toBe(true);

    // PUSH drives deep with heavy backspin
    const push = computeReturn({
      hitter: 'near',
      contact,
      shot: 'PUSH',
      aim: { x: 0, depth: 0 },
      timing: 'GOOD',
      incomingSpin: heavyBack,
      incomingVel: inVel,
      errorScale: 0,
      rng: makeRng(2),
    });
    expect(Math.abs(push.target.z)).toBeGreaterThan(1.0);
    expect(push.spin.x).toBeGreaterThan(80); // near -> far backspin has positive spin.x

    // Heavy topspin pops passive CHOP higher
    const chopFlat = computeReturn({
      hitter: 'near',
      contact: v3(0, 0.98, 1.65),
      shot: 'CHOP',
      aim: { x: 0, depth: 0 },
      timing: 'GOOD',
      incomingSpin: v3(),
      incomingVel: inVel,
      errorScale: 0,
      rng: makeRng(2),
    });
    const chopVsTop = computeReturn({
      hitter: 'near',
      contact: v3(0, 0.98, 1.65),
      shot: 'CHOP',
      aim: { x: 0, depth: 0 },
      timing: 'GOOD',
      incomingSpin: heavyTop,
      incomingVel: inVel,
      errorScale: 0,
      rng: makeRng(2),
    });
    expect(chopVsTop.vel.y).toBeGreaterThan(chopFlat.vel.y + 0.3);
  });

  it('classifies SHORT vs LONG serves accurately in planContact and describes spin telegraph', () => {
    const c = serveContact('far', defaultServeX('far', 'FH'));
    const shortServe = computeServe('far', 'CHOP', c, 0, makeRng(4), 0, { hand: 'FH', sidespin: 'PRO', length: 'SHORT' });
    const longServe = computeServe('far', 'HIT', c, 0, makeRng(4), 0, { hand: 'BH', sidespin: 'REV', length: 'LONG' });

    const shortPlan = planContact({ pos: c, vel: shortServe.vel, spin: shortServe.spin }, 'near');
    const longPlan = planContact({ pos: c, vel: longServe.vel, spin: longServe.spin }, 'near');

    expect(shortPlan?.isShortBall).toBe(true);
    expect(shortPlan!.pos.z).toBeLessThan(TABLE.halfLength);
    expect(longPlan?.isShortBall).toBe(false);
    expect(longPlan!.pos.z).toBeGreaterThan(TABLE.halfLength);

    expect(describeIncomingSpin(shortServe.vel, shortServe.spin)?.label).toBe('↺ 順側下');
    expect(describeIncomingSpin(longServe.vel, longServe.spin)?.label).toContain('↻ 逆側');
  });
});

describe('Active Step-In Footwork, Misread Penalties & World Spin Hint Toggle', () => {
  function setupFarServe(mc: MatchController, length: ServeLength, sidespin: ServeSidespin = 'PRO') {
    mc.start();
    mc.referee.startServe('far');
    mc.referee.onHit('far');
    const c = serveContact('far', defaultServeX('far', 'FH'));
    const srv = computeServe('far', 'CHOP', c, 0, makeRng(9), 0, { hand: 'FH', sidespin, length });
    mc.physics.launch(srv.vel, srv.spin, c);
    mc.phase = 'rally';
    mc.rally = 1;
    mc.ballShot = 'CHOP';
    mc.athletes.near.z = HOME_Z;
    mc.athletes.near.x = 0;
    (mc as unknown as { planFor: (side: 'near' | 'far') => void }).planFor('near');
  }

  it('stepping in (moveY = 1) on a short ball reaches cleanly and executes DROP; staying back causes STRETCHED/whiff', () => {
    // 1. Clean step-in with moveY = 1
    const mcIn = new MatchController({ format: 'QUICK5', difficulty: 'PRO', opponentId: 'SATO', seed: 10 });
    setupFarServe(mcIn, 'SHORT');
    expect(mcIn.shortGameMode).toBe(true);
    mcIn.input.moveY = 1;

    const eventsIn: MatchEvent[] = [];
    let struck = false;
    for (let i = 0; i < 120; i++) {
      const lp = mcIn.planOf('near');
      if (!struck && lp && mcIn.now >= lp.absT - 0.01) {
        struck = true;
        mcIn.pressShot('CHOP'); // maps to DROP in short-game mode!
      }
      mcIn.update(1 / 60);
      eventsIn.push(...mcIn.drainEvents());
    }
    const nearHitIn = eventsIn.find((e) => e.type === 'hit' && e.side === 'near');
    expect(nearHitIn).toBeTruthy();
    expect(nearHitIn?.type === 'hit' && nearHitIn.shot).toBe('DROP');
    expect(nearHitIn?.type === 'hit' && nearHitIn.penalty).toBeNull();
    expect(mcIn.athletes.near.z).toBeLessThan(HOME_Z - 0.2);

    // 2. Staying back (moveY = 0) does NOT auto-pull into the table and triggers STRETCHED or whiff
    const mcBack = new MatchController({ format: 'QUICK5', difficulty: 'PRO', opponentId: 'SATO', seed: 10 });
    setupFarServe(mcBack, 'SHORT');
    mcBack.input.moveY = 0;

    const eventsBack: MatchEvent[] = [];
    let struckBack = false;
    for (let i = 0; i < 120; i++) {
      const lp = mcBack.planOf('near');
      if (!struckBack && lp && mcBack.now >= lp.absT - 0.01) {
        struckBack = true;
        mcBack.pressShot('CHOP');
      }
      mcBack.update(1 / 60);
      eventsBack.push(...mcBack.drainEvents());
    }
    const hitBack = eventsBack.find((e) => e.type === 'hit' && e.side === 'near');
    const whiffBack = eventsBack.find((e) => e.type === 'whiff' && e.side === 'near');
    expect(
      (hitBack?.type === 'hit' && hitBack.penalty === 'STRETCHED') || Boolean(whiffBack),
    ).toBe(true);
  });

  it('rushing too far forward (moveY = 1) on a deep long ball triggers JAMMED penalty', () => {
    const mc = new MatchController({ format: 'QUICK5', difficulty: 'PRO', opponentId: 'SATO', seed: 12 });
    setupFarServe(mc, 'LONG', 'NONE');
    expect(mc.shortGameMode).toBe(false);
    mc.athletes.near.z = STEP_IN_Z + 0.05;
    mc.input.moveY = 1;

    const events: MatchEvent[] = [];
    let struck = false;
    for (let i = 0; i < 120; i++) {
      const lp = mc.planOf('near');
      if (!struck && lp && mc.now >= lp.absT - 0.01) {
        struck = true;
        mc.pressShot('HIT');
      }
      mc.update(1 / 60);
      events.push(...mc.drainEvents());
    }
    const hit = events.find((e) => e.type === 'hit' && e.side === 'near');
    expect(hit).toBeTruthy();
    expect(hit?.type === 'hit' && hit.penalty).toBe('JAMMED');
  });

  it('WORLD difficulty hides text spin telegraph & RPM telemetry by default and shows them when toggle is disabled', () => {
    const mc = new MatchController({ format: 'QUICK5', difficulty: 'WORLD', opponentId: 'CHEN', seed: 15 });
    setupFarServe(mc, 'SHORT', 'PRO');
    expect(mc.hideWorldSpinHint).toBe(true);
    expect(mc.incomingSpinTelegraph).toBeNull();
    expect(mc.broadcastSpinTelemetry).toBeNull();

    mc.hideWorldSpinHint = false;
    expect(mc.incomingSpinTelegraph?.label).toBe('↺ 順側下');
    expect(mc.broadcastSpinTelemetry?.label).toBe('↺ 順側下');
    expect(mc.broadcastSpinTelemetry!.rpm).toBeGreaterThanOrEqual(1800);
  });

  it('broadcastSpinTelemetry displays live RPM when human player serves a heavy sidespin serve', () => {
    const mc = new MatchController({ format: 'QUICK5', difficulty: 'PRO', opponentId: 'SATO', seed: 21 });
    mc.start();
    mc.setServeHand('FH');
    mc.setServeSidespin('REV');
    mc.setServeLength('LONG');
    mc.pressShot('TOPSPIN');
    for (let i = 0; i < 60 && mc.phase !== 'rally'; i++) mc.update(1 / 60);
    expect(mc.phase).toBe('rally');
    const tel = mc.broadcastSpinTelemetry;
    expect(tel).toBeTruthy();
    expect(tel!.label).toBe('↻ 逆側上');
    expect(tel!.kind).toBe('rev');
    expect(tel!.rpm).toBeGreaterThanOrEqual(1800);
  });
});

describe('Tiered AI Serve Variety & Short-Game Decisions', () => {
  it('increases short-serve and sidespin variety cleanly across ROOKIE < PRO < WORLD', () => {
    const sample = (id: 'ROOKIE' | 'PRO' | 'WORLD') => {
      const ai = new AIController('far', DIFFICULTIES[id], makeRng(101));
      let shortCount = 0;
      let spinCount = 0;
      const n = 250;
      for (let i = 0; i < n; i++) {
        const s = ai.chooseServe();
        if (s.options.length === 'SHORT') shortCount++;
        if (s.options.sidespin !== 'NONE') spinCount++;
      }
      return { shortRate: shortCount / n, spinRate: spinCount / n };
    };

    const rookie = sample('ROOKIE');
    const pro = sample('PRO');
    const world = sample('WORLD');

    expect(rookie.shortRate).toBeLessThan(0.26);
    expect(pro.shortRate).toBeGreaterThan(rookie.shortRate + 0.1);
    expect(world.shortRate).toBeGreaterThan(pro.shortRate + 0.05);

    expect(rookie.spinRate).toBeLessThan(0.3);
    expect(pro.spinRate).toBeGreaterThan(rookie.spinRate + 0.15);
    expect(world.spinRate).toBeGreaterThan(pro.spinRate + 0.12);
  });

  it('PRO & WORLD respond to short balls with DROP/PUSH/FLICK and WORLD punishes pop-ups with SMASH', () => {
    const proAi = new AIController('far', DIFFICULTIES.PRO, makeRng(55));
    const worldAi = new AIController('far', DIFFICULTIES.WORLD, makeRng(55));

    const shortPlan = {
      t: 0.4,
      pos: v3(0, 0.9, -1.0),
      vel: v3(0, 0, -2.5),
      bounceT: 0.25,
      bouncePos: v3(0, 0.78, -0.5),
      lastT: 0.6,
      smashable: false,
      apex: 0.95,
      isShortBall: true,
      secondBouncePos: v3(0, 0.78, -1.2),
      incomingSpin: v3(0, 120, 0),
    };

    const proShots = new Set<string>();
    for (let i = 0; i < 60; i++) proShots.add(proAi.chooseShot(shortPlan, 'DROP'));
    expect(proShots.has('DROP')).toBe(true);
    expect(proShots.has('PUSH')).toBe(true);

    const popupPlan = { ...shortPlan, isShortBall: false, smashable: true, apex: 1.3 };
    let worldSmashes = 0;
    for (let i = 0; i < 50; i++) {
      if (worldAi.chooseShot(popupPlan, 'HIT', 'JAMMED') === 'SMASH') worldSmashes++;
    }
    expect(worldSmashes).toBeGreaterThan(45);
  });
});
