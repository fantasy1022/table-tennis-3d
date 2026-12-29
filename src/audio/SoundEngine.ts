import { InternalShot, Timing } from '../game/ShotSystem';

/**
 * Procedural Web Audio API sound engine for broadcast table tennis.
 * Zero external audio assets; auto-unlocks cleanly on the first user gesture.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted = false;

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.noiseBuf = this.makeNoiseBuffer(this.ctx, 2.0);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  private ready(): AudioContext | null {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return null;
    return this.ctx;
  }

  private makeNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  /** Crisp hollow paddle impact tuned per shot type and timing judgment. */
  playPaddleHit(shot: InternalShot, timing: Timing | null, isServe = false): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    const baseFreq =
      shot === 'SMASH'
        ? 620
        : shot === 'FLICK'
          ? 560
          : shot === 'TOPSPIN'
            ? 520
            : shot === 'DROP'
              ? 350
              : shot === 'PUSH'
                ? 410
                : shot === 'CHOP'
                  ? 390
                  : isServe
                    ? 440
                    : 470;
    const gainPeak = shot === 'SMASH' ? 0.42 : shot === 'DROP' ? 0.16 : timing === 'PERFECT' ? 0.34 : 0.24;

    // 1. Hollow ping-pong ball pop (short woody sine/triangle ping)
    const osc = ctx.createOscillator();
    osc.type = shot === 'SMASH' ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(baseFreq * 1.45, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.62, now + 0.055);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(baseFreq * 2.1, now);
    filter.Q.setValueAtTime(2.6, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(gainPeak, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0008, now + (shot === 'SMASH' ? 0.09 : 0.06));

    osc.connect(filter);
    filter.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);

    // 2. Rubber snap / wood blade transient click
    if (this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(shot === 'CHOP' ? 2400 : 1850, now);
      bp.Q.setValueAtTime(shot === 'CHOP' ? 3.5 : 1.8, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(shot === 'SMASH' ? 0.35 : 0.18, now + 0.002);
      ng.gain.exponentialRampToValueAtTime(0.0008, now + (shot === 'CHOP' ? 0.065 : 0.035));
      n.connect(bp);
      bp.connect(ng);
      ng.connect(ctx.destination);
      n.start(now);
      n.stop(now + 0.08);
    }

    // 3. Subtle golden harmonic ping on PERFECT or SMASH
    if (shot === 'SMASH' || timing === 'PERFECT') {
      const chime = ctx.createOscillator();
      chime.type = 'sine';
      chime.frequency.setValueAtTime(shot === 'SMASH' ? 1180 : 980, now);
      chime.frequency.exponentialRampToValueAtTime(shot === 'SMASH' ? 1680 : 1320, now + 0.09);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.001, now);
      cg.gain.linearRampToValueAtTime(shot === 'SMASH' ? 0.14 : 0.085, now + 0.006);
      cg.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
      chime.connect(cg);
      cg.connect(ctx.destination);
      chime.start(now);
      chime.stop(now + 0.15);
    }
  }

  /** Crisp hollow table bounce ("tok"). */
  playTableBounce(speed: number): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const vol = Math.min(0.28, Math.max(0.05, speed * 0.045));

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1060 + Math.random() * 70, now);
    osc.frequency.exponentialRampToValueAtTime(590, now + 0.032);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.042);

    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  /** Net cord / mesh clip. */
  playNetClip(cord: boolean): void {
    const ctx = this.ready();
    if (!ctx || !this.noiseBuf) return;
    const now = ctx.currentTime;

    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(cord ? 920 : 420, now);
    f.Q.setValueAtTime(4.0, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(cord ? 0.18 : 0.14, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    n.connect(f);
    f.connect(g);
    g.connect(ctx.destination);
    n.start(now);
    n.stop(now + 0.1);
  }

  /** Soft toss swoosh. */
  playToss(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.11);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.05, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  /** Broadcast point chime + stadium applause burst. */
  playPoint(playerWon: boolean, bigMoment = false): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Broadcast dual-tone chime
    const notes = playerWon ? [587.3, 880] : [440, 349.2];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.085;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.11, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.28);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });

    // Stadium crowd cheer/applause envelope
    if (this.noiseBuf) {
      const dur = bigMoment ? 1.55 : 0.95;
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(playerWon ? 1150 : 820, now);
      bp.Q.setValueAtTime(0.9, now);

      const g = ctx.createGain();
      const peak = bigMoment ? 0.18 : playerWon ? 0.12 : 0.07;
      g.gain.setValueAtTime(0.001, now + 0.05);
      g.gain.linearRampToValueAtTime(peak, now + 0.24);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);

      n.connect(bp);
      bp.connect(g);
      g.connect(ctx.destination);
      n.start(now + 0.05);
      n.stop(now + dur + 0.05);
    }
  }
}
