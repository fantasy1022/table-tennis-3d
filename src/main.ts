import * as THREE from 'three';
import './style.css';
import { MatchController, MatchEvent } from './game/MatchController';
import { InputController } from './game/InputController';
import { OPPONENTS, PLAYER_PROFILE } from './game/AIController';
import { ArenaBuilder } from './scene/ArenaBuilder';
import { PlayerRig } from './scene/PlayerRig';
import { BallFX } from './scene/BallFX';
import { CameraDirector, CameraMode } from './scene/CameraDirector';
import { SoundEngine } from './audio/SoundEngine';
import { BroadcastHUD, LobbySelection } from './ui/BroadcastHUD';
import {
  ServeHand,
  ServeLength,
  ServeSidespin,
  ShotType,
  computeServe,
  computeSpinRpm,
  defaultServeX,
  serveContact,
} from './game/ShotSystem';
import { makeRng } from './game/math';

class TableTennisApp {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private cameraDirector: CameraDirector;
  private arena: ArenaBuilder;
  private ballFX: BallFX;
  private nearRig: PlayerRig;
  private farRig: PlayerRig;
  private sound = new SoundEngine();
  private hud: BroadcastHUD;
  private input: InputController;

  private match: MatchController;
  private inLobby = true;
  private lastSelection: LobbySelection;
  private lastTime = performance.now();

  constructor(container: HTMLElement) {
    // 1. WebGL Renderer (broadcast lighting, crisp shadows, ACES filmic tone mapping)
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    // 2. Scene & dark atmospheric arena fog
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060a14);
    this.scene.fog = new THREE.FogExp2(0x060a14, 0.042);

    // 3. Camera & Broadcast Director
    this.camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 80);
    this.cameraDirector = new CameraDirector(this.camera);

    // 4. 3D Arena & Ball VFX
    this.arena = new ArenaBuilder();
    this.scene.add(this.arena.group);

    this.ballFX = new BallFX();
    this.scene.add(this.ballFX.group);

    // 5. Rigged 3D Human Athletes (smooth SkinnedMesh national team athletes + optional Mixamo GLB hook)
    this.nearRig = new PlayerRig('near', PLAYER_PROFILE);
    this.farRig = new PlayerRig('far', OPPONENTS[0]);
    this.scene.add(this.nearRig.group, this.farRig.group);
    void Promise.all([this.nearRig.init(), this.farRig.init()]);

    // 6. Broadcast HUD
    this.hud = new BroadcastHUD(container, {
      onStartMatch: (sel) => this.startMatch(sel),
      onRematch: () => this.startMatch(this.lastSelection),
      onBackToLobby: () => this.enterLobby(),
      onResume: () => this.setPaused(false),
      onCameraCycle: () => this.cycleCamera(),
      onToggleMute: () => this.toggleMute(),
      onTogglePause: () => this.togglePause(),
      onServeHand: (h) => this.setServeHand(h),
      onServeSidespin: (s) => this.setServeSidespin(s),
      onServeLength: (l) => this.setServeLength(l),
      onToggleHideWorldSpinHint: (hide) => {
        this.lastSelection.hideWorldSpinHint = hide;
        this.match.hideWorldSpinHint = hide;
      },
    });
    this.lastSelection = { ...this.hud.selection };
    this.hud.setCameraLabel(this.cameraDirector.meta);

    // 7. Input Controller (Desktop WASD/Arrows/J/K/L/Space/F/Q/E/R/C/M/Esc + Mobile Joystick/Shot buttons)
    this.input = new InputController({
      onShot: (shot) => this.handleShot(shot),
      onCameraCycle: () => this.cycleCamera(),
      onToggleMute: () => this.toggleMute(),
      onTogglePause: () => this.togglePause(),
      onToggleServeHand: () => this.toggleServeHand(),
      onShiftServeSidespin: (delta) => this.shiftServeSidespin(delta),
      onToggleServeLength: () => this.toggleServeLength(),
      onFirstGesture: () => this.sound.unlock(),
    });
    this.input.bindJoystick(this.hud.joystickBase, this.hud.joystickThumb);
    (Object.keys(this.hud.shotButtons) as ShotType[]).forEach((shot) => {
      this.input.bindShotButton(this.hud.shotButtons[shot], shot);
    });

    // 8. Live AI-vs-AI attract match running behind the pre-match lobby
    this.match = this.createDemoMatch();
    this.match.start();
    this.hud.showLobby();

    window.addEventListener('resize', this.handleResize);

    // Expose lightweight diagnostic handle for automated browser verification
    (window as unknown as Record<string, unknown>).__TT3D__ = {
      getState: () => ({
        inLobby: this.inLobby,
        cameraMode: this.cameraDirector.mode,
        phase: this.match.phase,
        server: this.match.server,
        rally: this.match.rally,
        serveOptions: { ...this.match.serveOptions },
        shortGameMode: this.match.shortGameMode,
        incomingSpin: this.match.incomingSpinTelegraph,
        broadcastSpin: this.match.broadcastSpinTelemetry,
        ballSpinRpm: computeSpinRpm(this.match.physics.ball.spin),
        nearZ: this.match.athletes.near.z,
        nearStepIn: this.match.athletes.near.stepIn,
        ballPos: { ...this.match.physics.ball.pos },
        ballSpin: { ...this.match.physics.ball.spin },
        nearGLB: this.nearRig.loadedGLB,
        farGLB: this.farRig.loadedGLB,
        nearRigReady: this.nearRig.ready,
        farRigReady: this.farRig.ready,
        athleteModel: this.nearRig.modelKind,
        score: { points: this.match.score.points, games: this.match.score.games },
      }),
      setCameraMode: (m: CameraMode) => {
        this.cameraDirector.setMode(m, true);
        this.hud.setCameraLabel(this.cameraDirector.meta);
      },
      pressShot: (s: ShotType) => this.handleShot(s),
      setServeOptions: (opts: { hand?: ServeHand; sidespin?: ServeSidespin; length?: ServeLength }) => {
        if (opts.hand) this.setServeHand(opts.hand);
        if (opts.sidespin) this.setServeSidespin(opts.sidespin);
        if (opts.length) this.setServeLength(opts.length);
      },
      setInput: (mx: number, my: number) => {
        this.input.moveX = mx;
        this.input.moveY = my;
      },
      stepFrames: (n: number, dt = 1 / 60) => {
        for (let i = 0; i < n; i++) {
          this.match.input.moveX = this.input.moveX;
          this.match.input.moveY = this.input.moveY;
          this.match.update(dt);
          this.processMatchEvents(this.match.drainEvents());
          this.nearRig.update(dt, this.match.athletes.near);
          this.farRig.update(dt, this.match.athletes.far);
          this.ballFX.update(dt, this.match, this.camera);
          this.cameraDirector.update(
            dt,
            this.match.physics.ball.pos,
            this.match.athletes.near.x,
            this.inLobby,
            this.match.athletes.near.stepIn,
          );
          if (!this.inLobby) this.hud.syncMatch(this.match, dt);
        }
        this.renderer.render(this.scene, this.camera);
      },
      /** Launch an authentic legal short heavy-spin serve from far to near for deterministic visual inspection. */
      triggerIncomingShortBall: () => {
        this.match.score.points.near = 1;
        this.match.score.points.far = 1;
        this.match.referee.startServe('far');
        this.match.referee.onHit('far');
        const c = serveContact('far', defaultServeX('far', 'FH'));
        const srv = computeServe('far', 'CHOP', c, 0, makeRng(9), 0, {
          hand: 'FH',
          sidespin: 'PRO',
          length: 'SHORT',
        });
        this.match.physics.reset(c);
        this.match.phase = 'rally';
        this.match.rally = 1;
        this.match.ballShot = 'CHOP';
        this.match.athletes.far.holdingBall = false;
        this.match.athletes.near.holdingBall = false;
        this.match.athletes.near.x = 0;
        this.match.athletes.near.z = 1.95;
        this.match.physics.launch(srv.vel, srv.spin, c);
        const mcAny = this.match as unknown as { planFor: (side: 'near' | 'far') => void };
        mcAny.planFor('near');
        this.hud.showBanner('SERVE • 正手順側下短', this.match.opponent.name, 'default', 2.0);
      },
    };

    requestAnimationFrame(this.loop);
  }

  private createDemoMatch(): MatchController {
    return new MatchController({
      format: 'BO3_11',
      difficulty: 'PRO',
      opponentId: this.lastSelection.opponentId,
      hideWorldSpinHint: this.lastSelection.hideWorldSpinHint,
      demo: true,
    });
  }

  private enterLobby(): void {
    this.inLobby = true;
    this.ballFX.clearTrail();
    this.match = this.createDemoMatch();
    this.farRig.setKit(this.match.opponent);
    this.match.start();
    this.hud.showLobby();
  }

  private startMatch(sel: LobbySelection): void {
    this.sound.unlock();
    this.lastSelection = { ...sel };
    this.inLobby = false;
    this.ballFX.clearTrail();
    this.match = new MatchController({
      format: sel.format,
      difficulty: sel.difficulty,
      opponentId: sel.opponentId,
      hideWorldSpinHint: sel.hideWorldSpinHint,
    });
    this.farRig.setKit(this.match.opponent);
    this.match.start();
    this.hud.showMatchHUD();
    this.hud.syncServeOptions(this.match.serveOptions);
    this.hud.showBanner('GAME 1 • LOVE ALL', `${this.match.player.name} vs ${this.match.opponent.name}`, 'default', 1.8);
  }

  private canAdjustServe(): boolean {
    return !this.inLobby && !this.match.paused && this.match.phase === 'serve' && this.match.server === 'near';
  }

  private setServeHand(hand: ServeHand): void {
    if (!this.canAdjustServe()) return;
    this.match.setServeHand(hand);
    this.hud.syncServeOptions(this.match.serveOptions);
  }

  private toggleServeHand(): void {
    if (!this.canAdjustServe()) return;
    this.match.toggleServeHand();
    this.hud.syncServeOptions(this.match.serveOptions);
  }

  private setServeSidespin(spin: ServeSidespin): void {
    if (!this.canAdjustServe()) return;
    this.match.setServeSidespin(spin);
    this.hud.syncServeOptions(this.match.serveOptions);
  }

  private shiftServeSidespin(delta: -1 | 1): void {
    if (!this.canAdjustServe()) return;
    this.match.shiftServeSidespin(delta);
    this.hud.syncServeOptions(this.match.serveOptions);
  }

  private setServeLength(length: ServeLength): void {
    if (!this.canAdjustServe()) return;
    this.match.setServeLength(length);
    this.hud.syncServeOptions(this.match.serveOptions);
  }

  private toggleServeLength(): void {
    if (!this.canAdjustServe()) return;
    this.match.toggleServeLength();
    this.hud.syncServeOptions(this.match.serveOptions);
  }

  private handleShot(shot: ShotType): void {
    if (this.inLobby || this.match.paused) return;
    this.match.pressShot(shot);
  }

  private cycleCamera(): void {
    this.sound.unlock();
    this.cameraDirector.cycleMode();
    this.hud.setCameraLabel(this.cameraDirector.meta);
  }

  private toggleMute(): void {
    this.sound.unlock();
    const muted = this.sound.toggleMute();
    this.hud.setMuted(muted);
  }

  private togglePause(): void {
    if (this.inLobby || this.match.phase === 'over') return;
    this.setPaused(!this.match.paused);
  }

  private setPaused(paused: boolean): void {
    this.match.paused = paused;
    this.hud.setPaused(paused);
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private processMatchEvents(events: MatchEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'toss':
          if (!this.inLobby) this.sound.playToss();
          break;

        case 'hit':
          this.ballFX.spawnHitBurst(ev.pos, ev.ballShot, ev.timing === 'PERFECT' && !ev.penalty);
          if (!this.inLobby) {
            this.sound.playPaddleHit(ev.ballShot, ev.timing, ev.shot === 'SERVE');
            if (ev.shot === 'SERVE' && ev.serveTag) {
              const serverName = ev.side === 'near' ? this.match.player.name : this.match.opponent.name;
              this.hud.showBanner(ev.serveTag, serverName, 'default', 1.45);
            }
            if (ev.side === 'near' && (ev.timing || ev.penalty)) {
              this.hud.showTiming(ev.timing ?? 'GOOD', ev.ballShot === 'SMASH', ev.penalty ?? null);
            }
            if (ev.ballShot === 'SMASH') {
              this.cameraDirector.triggerImpact(1.0);
            } else if (ev.side === 'near' && ev.timing === 'PERFECT' && !ev.penalty) {
              this.cameraDirector.triggerImpact(0.55);
            }
          }
          break;

        case 'bounce':
          this.ballFX.spawnBounceRing(ev.pos, this.match.ballShot === 'SMASH', ev.kick);
          if (!this.inLobby) this.sound.playTableBounce(ev.speed);
          break;

        case 'net':
          this.arena.triggerNetShake(ev.cord ? 0.7 : 1.0);
          if (!this.inLobby) this.sound.playNetClip(ev.cord);
          break;

        case 'let':
          if (!this.inLobby) this.hud.showBanner('LET • REPLAY SERVE', '擦網重發', 'gold', 1.4);
          break;

        case 'point': {
          if (this.inLobby) break;
          const winnerName = ev.winner === 'near' ? this.match.player.name : this.match.opponent.name;
          const isPlayer = ev.winner === 'near';
          this.sound.playPoint(isPlayer, ev.rally >= 8 || ev.reason === 'WINNER');
          this.hud.showBanner(
            `POINT • ${ev.reason}`,
            `${winnerName}${ev.rally >= 4 ? ` • ${ev.rally} SHOTS` : ''}`,
            isPlayer ? 'win' : 'lose',
            1.8,
          );
          break;
        }

        case 'serve-ready':
          if (!this.inLobby && ev.callout) {
            this.hud.showBanner(ev.callout, ev.callout === 'DEUCE' ? '平分延長 • WIN BY 2' : '關鍵分', 'gold', 1.6);
          }
          break;

        case 'game': {
          if (this.inLobby) break;
          const wName = ev.winner === 'near' ? this.match.player.name : this.match.opponent.name;
          this.sound.playPoint(ev.winner === 'near', true);
          this.hud.showBanner(`GAME ${ev.gameIndex + 1} • ${wName}`, '局數獲勝', 'gold', 2.2);
          break;
        }

        case 'match':
          if (this.inLobby) {
            this.match = this.createDemoMatch();
            this.match.start();
          } else {
            this.sound.playPoint(ev.winner === 'near', true);
            this.hud.showMatchResult(this.match, ev.winner, ev.stats);
          }
          break;
      }
    }
  }

  private loop = (now: number): void => {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    // Feed live player input into match controller
    this.match.input.moveX = this.input.moveX;
    this.match.input.moveY = this.input.moveY;

    // Step simulation & drain gameplay events
    this.match.update(dt);
    this.processMatchEvents(this.match.drainEvents());

    // Update 3D world
    this.arena.update(dt);
    this.arena.updateScoreboard({
      nearPoints: this.match.score.points.near,
      farPoints: this.match.score.points.far,
      nearGames: this.match.score.games.near,
      farGames: this.match.score.games.far,
      nearCode: this.match.player.country,
      farCode: this.match.opponent.country,
    });

    this.nearRig.update(dt, this.match.athletes.near);
    this.farRig.update(dt, this.match.athletes.far);
    this.ballFX.update(dt, this.match, this.camera);
    this.cameraDirector.update(
      dt,
      this.match.physics.ball.pos,
      this.match.athletes.near.x,
      this.inLobby,
      this.match.athletes.near.stepIn,
    );

    // Update HUD
    if (!this.inLobby) {
      this.hud.syncMatch(this.match, dt);
    }

    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(this.loop);
  };
}

const root = document.getElementById('app');
if (root) {
  new TableTennisApp(root);
}
