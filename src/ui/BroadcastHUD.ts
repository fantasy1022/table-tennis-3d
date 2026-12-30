import { DIFFICULTIES, DifficultyId, OPPONENTS } from '../game/AIController';
import { FORMATS, MatchFormat } from '../game/Scoring';
import { MatchController, MatchStats } from '../game/MatchController';
import {
  ReadPenalty,
  ServeHand,
  ServeLength,
  ServeOptions,
  ServeSidespin,
  ShotType,
  Timing,
  formatServePreview,
} from '../game/ShotSystem';
import { CameraModeMeta } from '../scene/CameraDirector';

export interface LobbySelection {
  format: MatchFormat;
  difficulty: DifficultyId;
  opponentId: string;
  hideWorldSpinHint: boolean;
}

export interface HUDCallbacks {
  onStartMatch: (sel: LobbySelection) => void;
  onRematch: () => void;
  onBackToLobby: () => void;
  onResume: () => void;
  onCameraCycle: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onServeHand: (hand: ServeHand) => void;
  onServeSidespin: (spin: ServeSidespin) => void;
  onServeLength: (length: ServeLength) => void;
  onToggleHideWorldSpinHint: (hide: boolean) => void;
}

const NORMAL_LABELS: Record<ShotType, { en: string; zh: string }> = {
  CHOP: { en: 'CHOP', zh: '削球' },
  TOPSPIN: { en: 'TOPSPIN', zh: '拉弧圈' },
  SMASH: { en: 'SMASH', zh: '扣殺' },
  HIT: { en: 'HIT', zh: '快攻' },
};

const SHORT_LABELS: Record<ShotType, { en: string; zh: string }> = {
  CHOP: { en: 'DROP', zh: '擺短' },
  TOPSPIN: { en: 'FLICK', zh: '挑打/擰拉' },
  SMASH: { en: 'SMASH', zh: '扣殺' },
  HIT: { en: 'PUSH', zh: '劈長' },
};

/**
 * Broadcast-style TV HUD & Touch/Desktop Controls UI.
 * Features Layered Serve Panel, incoming Spin Telegraph, Short-Game dynamic buttons,
 * and Traditional Chinese menus paired with crisp English TV-broadcast cards.
 */
export class BroadcastHUD {
  readonly root: HTMLElement;
  readonly joystickBase: HTMLElement;
  readonly joystickThumb: HTMLElement;
  readonly shotButtons: Record<ShotType, HTMLButtonElement>;

  private hudLayer: HTMLElement;
  private lobbyOverlay: HTMLElement;
  private pauseOverlay: HTMLElement;
  private resultOverlay: HTMLElement;

  // Scoreboard elements
  private sbGameLabel: HTMLElement;
  private sbNearFlag: HTMLElement;
  private sbNearName: HTMLElement;
  private sbNearServe: HTMLElement;
  private sbNearGames: HTMLElement;
  private sbNearPts: HTMLElement;
  private sbFarFlag: HTMLElement;
  private sbFarName: HTMLElement;
  private sbFarServe: HTMLElement;
  private sbFarGames: HTMLElement;
  private sbFarPts: HTMLElement;

  // Top-center banners & telegraphs
  private rallyBadge: HTMLElement;
  private spinBadge: HTMLElement;
  private spinLabelEl: HTMLElement;
  private spinRpmEl: HTMLElement;
  private shortCueEl: HTMLElement;
  private bannerEl: HTMLElement;
  private bannerTitle: HTMLElement;
  private bannerSub: HTMLElement;
  private bannerTimer = 0;

  // Timing popup & Layered Serve Panel
  private timingEl: HTMLElement;
  private timingTimer = 0;
  private servePanelEl: HTMLElement;
  private servePreviewEl: HTMLElement;

  // Short-game shot container & mini-tag
  private shotsWrapEl: HTMLElement;
  private shortModeTagEl: HTMLElement;
  private inShortGameUI = false;

  // Top-right action buttons
  private camBtnLabel: HTMLElement;
  private muteBtn: HTMLButtonElement;

  // Spin hint toggle checkboxes (synced across lobby & pause menu)
  private hideSpinChecks: HTMLInputElement[] = [];

  // Selection state
  selection: LobbySelection = {
    format: 'BO3_11',
    difficulty: 'PRO',
    opponentId: OPPONENTS[0].id,
    hideWorldSpinHint: true,
  };

  constructor(container: HTMLElement, private readonly cb: HUDCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'tt-ui';
    this.root.innerHTML = this.buildMarkup();
    container.appendChild(this.root);

    this.hudLayer = this.q('.tt-hud');
    this.lobbyOverlay = this.q('.tt-lobby');
    this.pauseOverlay = this.q('.tt-pause');
    this.resultOverlay = this.q('.tt-result');

    this.sbGameLabel = this.q('[data-sb="game"]');
    this.sbNearFlag = this.q('[data-sb="near-flag"]');
    this.sbNearName = this.q('[data-sb="near-name"]');
    this.sbNearServe = this.q('[data-sb="near-serve"]');
    this.sbNearGames = this.q('[data-sb="near-games"]');
    this.sbNearPts = this.q('[data-sb="near-pts"]');
    this.sbFarFlag = this.q('[data-sb="far-flag"]');
    this.sbFarName = this.q('[data-sb="far-name"]');
    this.sbFarServe = this.q('[data-sb="far-serve"]');
    this.sbFarGames = this.q('[data-sb="far-games"]');
    this.sbFarPts = this.q('[data-sb="far-pts"]');

    this.rallyBadge = this.q('.tt-rally-pill');
    this.spinBadge = this.q('.tt-spin-badge');
    this.spinLabelEl = this.q('[data-spin-label]');
    this.spinRpmEl = this.q('[data-spin-rpm]');
    this.shortCueEl = this.q('.tt-short-cue');
    this.bannerEl = this.q('.tt-banner');
    this.bannerTitle = this.q('.tt-banner-title');
    this.bannerSub = this.q('.tt-banner-sub');

    this.timingEl = this.q('.tt-timing');
    this.servePanelEl = this.q('.tt-serve-panel');
    this.servePreviewEl = this.q('.tt-serve-preview');

    this.shotsWrapEl = this.q('.tt-shots-wrap');
    this.shortModeTagEl = this.q('.tt-short-mode-tag');

    this.camBtnLabel = this.q('[data-cam-label]');
    this.muteBtn = this.q('[data-action="mute"]') as HTMLButtonElement;

    this.joystickBase = this.q('.tt-joy-base');
    this.joystickThumb = this.q('.tt-joy-thumb');

    this.shotButtons = {
      HIT: this.q('[data-shot="HIT"]') as HTMLButtonElement,
      CHOP: this.q('[data-shot="CHOP"]') as HTMLButtonElement,
      TOPSPIN: this.q('[data-shot="TOPSPIN"]') as HTMLButtonElement,
      SMASH: this.q('[data-shot="SMASH"]') as HTMLButtonElement,
    };

    this.hideSpinChecks = Array.from(this.root.querySelectorAll<HTMLInputElement>('[data-toggle="hide-world-spin"]'));

    this.wireInteractions();
    this.syncLobbySelections();
  }

  private q(sel: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`HUD element missing: ${sel}`);
    return el;
  }

  private buildMarkup(): string {
    const formatBtns = (Object.keys(FORMATS) as MatchFormat[])
      .map(
        (id) => `
      <button type="button" class="tt-opt" data-pick-format="${id}">
        <span class="tt-opt-main">${FORMATS[id].label}</span>
        <span class="tt-opt-sub">${FORMATS[id].labelEn}</span>
      </button>`,
      )
      .join('');

    const diffBtns = (Object.keys(DIFFICULTIES) as DifficultyId[])
      .map(
        (id) => `
      <button type="button" class="tt-opt" data-pick-diff="${id}">
        <span class="tt-opt-main">${DIFFICULTIES[id].label}</span>
        <span class="tt-opt-sub">${DIFFICULTIES[id].labelEn}</span>
      </button>`,
      )
      .join('');

    const oppBtns = OPPONENTS.map(
      (o) => `
      <button type="button" class="tt-opt tt-opt-opp" data-pick-opp="${o.id}">
        <span class="tt-opt-flag">${o.flag}</span>
        <span class="tt-opt-main">${o.name}</span>
        <span class="tt-opt-sub">${o.country}</span>
      </button>`,
    ).join('');

    return `
      <!-- IN-MATCH BROADCAST HUD -->
      <div class="tt-hud hidden">
        <!-- Top-Left Broadcast Scoreboard -->
        <div class="tt-scoreboard">
          <div class="tt-sb-header">
            <span class="tt-sb-event">MEN'S SINGLES</span>
            <span class="tt-sb-game" data-sb="game">GAME 1</span>
            <span class="tt-sb-col">G</span>
            <span class="tt-sb-col tt-sb-col-pts">PTS</span>
          </div>
          <div class="tt-sb-row tt-sb-far">
            <span class="tt-sb-flag" data-sb="far-flag">🇯🇵</span>
            <span class="tt-sb-name" data-sb="far-name">K. Sato</span>
            <span class="tt-sb-serve" data-sb="far-serve"></span>
            <span class="tt-sb-games" data-sb="far-games">0</span>
            <span class="tt-sb-pts" data-sb="far-pts">0</span>
          </div>
          <div class="tt-sb-row tt-sb-near">
            <span class="tt-sb-flag" data-sb="near-flag">🇹🇼</span>
            <span class="tt-sb-name" data-sb="near-name">C. Lin</span>
            <span class="tt-sb-serve" data-sb="near-serve"></span>
            <span class="tt-sb-games" data-sb="near-games">0</span>
            <span class="tt-sb-pts" data-sb="near-pts">0</span>
          </div>
        </div>

        <!-- Top-Center Arena Badge + Rally + Spin/Short Telegraph + Point Banner -->
        <div class="tt-top-center">
          <div class="tt-arena-tag">TAIPEI ARENA • LIVE</div>
          <div class="tt-telegraph-row">
            <div class="tt-rally-pill hidden">RALLY • 0 SHOTS</div>
            <div class="tt-spin-badge hidden">
              <span class="tt-spin-label" data-spin-label>↺ 順側下</span>
              <span class="tt-spin-sep">•</span>
              <span class="tt-spin-rpm"><strong data-spin-rpm>0</strong><small>RPM</small></span>
            </div>
            <div class="tt-short-cue hidden">SHORT • 進台 W/↑</div>
          </div>
          <div class="tt-banner hidden">
            <div class="tt-banner-title">POINT • WINNER</div>
            <div class="tt-banner-sub">C. Lin</div>
          </div>
        </div>

        <!-- Top-Right Broadcast Controls -->
        <div class="tt-top-right">
          <button type="button" class="tt-pill-btn" data-action="cam" title="切換視角 (C)">
            <svg class="tt-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
            <span data-cam-label>BROADCAST</span>
            <kbd>C</kbd>
          </button>
          <button type="button" class="tt-pill-btn tt-icon-only" data-action="mute" title="音效開關 (M)" aria-label="Mute">
            <svg class="tt-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
          </button>
          <button type="button" class="tt-pill-btn tt-icon-only" data-action="pause" title="暫停 / 選單 (ESC)" aria-label="Pause">
            <svg class="tt-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="8" y1="5" x2="8" y2="19"/><line x1="16" y1="5" x2="16" y2="19"/></svg>
          </button>
        </div>

        <!-- Center Floating Timing / Penalty Judgment -->
        <div class="tt-timing hidden">PERFECT!</div>

        <!-- Bottom-Center Compact Layered Serve Selector Panel -->
        <div class="tt-serve-panel hidden" role="group" aria-label="發球選項">
          <div class="tt-serve-rows">
            <div class="tt-serve-group">
              <span class="tt-sg-label">手勢 <kbd>F</kbd></span>
              <div class="tt-seg">
                <button type="button" class="tt-seg-btn" data-serve-hand="FH">正手 FH</button>
                <button type="button" class="tt-seg-btn" data-serve-hand="BH">反手 BH</button>
              </div>
            </div>
            <div class="tt-serve-group">
              <span class="tt-sg-label">側旋 <kbd>Q</kbd><kbd>E</kbd></span>
              <div class="tt-seg">
                <button type="button" class="tt-seg-btn" data-serve-spin="PRO">↺ 順側</button>
                <button type="button" class="tt-seg-btn" data-serve-spin="NONE">• 無旋</button>
                <button type="button" class="tt-seg-btn" data-serve-spin="REV">↻ 逆側</button>
              </div>
            </div>
            <div class="tt-serve-group">
              <span class="tt-sg-label">長短 <kbd>R</kbd></span>
              <div class="tt-seg">
                <button type="button" class="tt-seg-btn" data-serve-len="SHORT">短球</button>
                <button type="button" class="tt-seg-btn" data-serve-len="LONG">長球</button>
              </div>
            </div>
          </div>
          <div class="tt-serve-preview">正手順側 • 短球 — 按球路鈕發球</div>
        </div>

        <!-- Bottom-Left Virtual Joystick -->
        <div class="tt-joy-wrap">
          <div class="tt-joy-base" aria-label="移動與瞄準搖桿">
            <span class="tt-joy-arrow tt-ja-up">▲</span>
            <span class="tt-joy-arrow tt-ja-dn">▼</span>
            <span class="tt-joy-arrow tt-ja-lt">◀</span>
            <span class="tt-joy-arrow tt-ja-rt">▶</span>
            <div class="tt-joy-thumb">MOVE</div>
          </div>
        </div>

        <!-- Bottom-Right 4 Circular Shot Buttons (Dynamic Short-Game Mode Support) -->
        <div class="tt-shots-wrap">
          <div class="tt-short-mode-tag hidden">台內模式 SHORT GAME</div>
          <button type="button" class="tt-shot-btn tt-shot-chop" data-shot="CHOP">
            <span class="tt-shot-en">CHOP</span>
            <span class="tt-shot-zh">削球</span>
            <kbd>K</kbd>
          </button>
          <button type="button" class="tt-shot-btn tt-shot-topspin" data-shot="TOPSPIN">
            <span class="tt-shot-en">TOPSPIN</span>
            <span class="tt-shot-zh">拉弧圈</span>
            <kbd>L</kbd>
          </button>
          <button type="button" class="tt-shot-btn tt-shot-smash" data-shot="SMASH">
            <span class="tt-shot-en">SMASH</span>
            <span class="tt-shot-zh">扣殺</span>
            <kbd>SPACE</kbd>
          </button>
          <button type="button" class="tt-shot-btn tt-shot-hit" data-shot="HIT">
            <span class="tt-shot-en">HIT</span>
            <span class="tt-shot-zh">快攻</span>
            <kbd>J</kbd>
          </button>
        </div>
      </div>

      <!-- PRE-MATCH BROADCAST LOBBY OVERLAY -->
      <div class="tt-overlay tt-lobby">
        <div class="tt-card tt-lobby-card">
          <div class="tt-lobby-head">
            <div class="tt-kicker">WTT GRAND SMASH • TAIPEI ARENA</div>
            <h1 class="tt-title">TABLE TENNIS <span>3D</span></h1>
            <p class="tt-subtitle">台北小巨蛋職業桌球賽 • C. Lin 🇹🇼 代表出戰</p>
          </div>

          <div class="tt-lobby-grid">
            <div class="tt-section">
              <div class="tt-section-label">賽制選擇 • MATCH FORMAT</div>
              <div class="tt-opt-row tt-opt-2">${formatBtns}</div>
            </div>

            <div class="tt-section">
              <div class="tt-section-label">對手強度 • DIFFICULTY</div>
              <div class="tt-opt-row tt-opt-3">${diffBtns}</div>
            </div>

            <div class="tt-section">
              <div class="tt-section-label">選擇對手 • OPPONENT</div>
              <div class="tt-opt-row tt-opt-3">${oppBtns}</div>
            </div>

            <label class="tt-toggle-row">
              <input type="checkbox" data-toggle="hide-world-spin" checked />
              <span class="tt-toggle-track"><span class="tt-toggle-knob"></span></span>
              <span class="tt-toggle-text">
                <strong>職業難度隱藏旋轉文字提示</strong>
                <small>WORLD CLASS 隱藏方向與 RPM 讀數，純以球體自轉與弧線判讀</small>
              </span>
            </label>

            <div class="tt-controls-guide">
              <span><strong>移動 / 進台：</strong>W/↑ 踏入台內接短球 • A/D 瞄準抵消側旋</span>
              <span><strong>發球組合：</strong>F 正反手 • Q/E 順逆側旋 • R 長短球</span>
              <span><strong>擊球 / 台內：</strong>J 快攻/劈長 • K 削球/擺短 • L 弧圈/挑打 • Space 扣殺</span>
            </div>
          </div>

          <button type="button" class="tt-cta-btn" data-action="start">
            <span>開始比賽</span>
            <span class="tt-cta-en">START MATCH</span>
          </button>
        </div>
      </div>

      <!-- PAUSE OVERLAY -->
      <div class="tt-overlay tt-pause hidden">
        <div class="tt-card tt-modal-card">
          <div class="tt-kicker">MATCH PAUSED</div>
          <h2 class="tt-modal-title">比賽暫停</h2>
          <label class="tt-toggle-row tt-toggle-pause">
            <input type="checkbox" data-toggle="hide-world-spin" checked />
            <span class="tt-toggle-track"><span class="tt-toggle-knob"></span></span>
            <span class="tt-toggle-text">
              <strong>職業難度隱藏旋轉文字提示</strong>
              <small>WORLD CLASS 隱藏旋轉標籤與 RPM 讀數</small>
            </span>
          </label>
          <div class="tt-modal-actions">
            <button type="button" class="tt-cta-btn" data-action="resume">繼續比賽 • RESUME</button>
            <button type="button" class="tt-sec-btn" data-action="rematch">重新開局 • RESTART</button>
            <button type="button" class="tt-sec-btn" data-action="lobby">返回大廳 • MAIN MENU</button>
          </div>
        </div>
      </div>

      <!-- END-OF-MATCH SUMMARY OVERLAY -->
      <div class="tt-overlay tt-result hidden">
        <div class="tt-card tt-modal-card tt-result-card">
          <div class="tt-kicker" data-res="kicker">FULL TIME • TAIPEI ARENA</div>
          <h2 class="tt-modal-title" data-res="headline">勝利 VICTORY</h2>
          <div class="tt-res-score" data-res="score">2 - 0</div>
          <div class="tt-res-games" data-res="games"></div>
          <div class="tt-res-stats" data-res="stats"></div>
          <div class="tt-modal-actions tt-modal-row">
            <button type="button" class="tt-cta-btn" data-action="rematch">再戰一場 • REMATCH</button>
            <button type="button" class="tt-sec-btn" data-action="lobby">返回大廳 • MENU</button>
          </div>
        </div>
      </div>
    `;
  }

  private wireInteractions(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-pick-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selection.format = btn.dataset.pickFormat as MatchFormat;
        this.syncLobbySelections();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-pick-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selection.difficulty = btn.dataset.pickDiff as DifficultyId;
        this.syncLobbySelections();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-pick-opp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selection.opponentId = btn.dataset.pickOpp!;
        this.syncLobbySelections();
      });
    });

    this.hideSpinChecks.forEach((chk) => {
      chk.addEventListener('change', () => {
        this.selection.hideWorldSpinHint = chk.checked;
        this.syncHideSpinToggles(chk.checked);
        this.cb.onToggleHideWorldSpinHint(chk.checked);
      });
    });

    // Layered serve selector buttons
    this.root.querySelectorAll<HTMLButtonElement>('[data-serve-hand]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.cb.onServeHand(btn.dataset.serveHand as ServeHand);
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-serve-spin]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.cb.onServeSidespin(btn.dataset.serveSpin as ServeSidespin);
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-serve-len]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.cb.onServeLength(btn.dataset.serveLen as ServeLength);
      });
    });

    this.q('[data-action="start"]').addEventListener('click', () => {
      this.cb.onStartMatch({ ...this.selection });
    });
    this.q('[data-action="cam"]').addEventListener('click', () => this.cb.onCameraCycle());
    this.q('[data-action="mute"]').addEventListener('click', () => this.cb.onToggleMute());
    this.q('[data-action="pause"]').addEventListener('click', () => this.cb.onTogglePause());
    this.q('[data-action="resume"]').addEventListener('click', () => this.cb.onResume());
    this.root.querySelectorAll('[data-action="rematch"]').forEach((el) =>
      el.addEventListener('click', () => this.cb.onRematch()),
    );
    this.root.querySelectorAll('[data-action="lobby"]').forEach((el) =>
      el.addEventListener('click', () => this.cb.onBackToLobby()),
    );
  }

  private syncHideSpinToggles(checked: boolean): void {
    this.hideSpinChecks.forEach((c) => {
      c.checked = checked;
    });
  }

  private syncLobbySelections(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-pick-format]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.pickFormat === this.selection.format);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-pick-diff]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.pickDiff === this.selection.difficulty);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-pick-opp]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.pickOpp === this.selection.opponentId);
    });
    this.syncHideSpinToggles(this.selection.hideWorldSpinHint);
  }

  syncServeOptions(opts: ServeOptions): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-serve-hand]').forEach((b) => {
      b.classList.toggle('active', b.dataset.serveHand === opts.hand);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-serve-spin]').forEach((b) => {
      b.classList.toggle('active', b.dataset.serveSpin === opts.sidespin);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-serve-len]').forEach((b) => {
      b.classList.toggle('active', b.dataset.serveLen === opts.length);
    });
    this.servePreviewEl.textContent = formatServePreview(opts);
  }

  private setShortGameModeUI(active: boolean): void {
    if (active === this.inShortGameUI) return;
    this.inShortGameUI = active;
    this.shotsWrapEl.classList.toggle('short-game-mode', active);
    this.shortModeTagEl.classList.toggle('hidden', !active);
    const map = active ? SHORT_LABELS : NORMAL_LABELS;
    (Object.keys(this.shotButtons) as ShotType[]).forEach((shot) => {
      const btn = this.shotButtons[shot];
      const en = btn.querySelector('.tt-shot-en');
      const zh = btn.querySelector('.tt-shot-zh');
      if (en && shot !== 'SMASH') en.textContent = map[shot].en;
      if (zh) zh.textContent = map[shot].zh;
    });
  }

  showLobby(): void {
    this.lobbyOverlay.classList.remove('hidden');
    this.hudLayer.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.resultOverlay.classList.add('hidden');
  }

  showMatchHUD(): void {
    this.lobbyOverlay.classList.add('hidden');
    this.hudLayer.classList.remove('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.resultOverlay.classList.add('hidden');
  }

  setPaused(paused: boolean): void {
    this.pauseOverlay.classList.toggle('hidden', !paused);
  }

  setCameraLabel(meta: CameraModeMeta): void {
    this.camBtnLabel.textContent = meta.label;
  }

  setMuted(muted: boolean): void {
    this.muteBtn.innerHTML = muted
      ? '<svg class="tt-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>'
      : '<svg class="tt-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
    this.muteBtn.classList.toggle('muted', muted);
  }

  showBanner(title: string, subtitle = '', tone: 'default' | 'gold' | 'win' | 'lose' = 'default', duration = 1.9): void {
    this.bannerTitle.textContent = title;
    this.bannerSub.textContent = subtitle;
    this.bannerSub.classList.toggle('hidden', !subtitle);
    this.bannerEl.className = `tt-banner tone-${tone}`;
    this.bannerTimer = duration;
  }

  showTiming(timing: Timing, isSmash = false, penalty: ReadPenalty = null): void {
    if (penalty === 'STRETCHED') {
      this.timingEl.textContent = 'STRETCHED!';
      this.timingEl.className = 'tt-timing timing-penalty';
    } else if (penalty === 'JAMMED') {
      this.timingEl.textContent = 'JAMMED • 頂拍!';
      this.timingEl.className = 'tt-timing timing-penalty';
    } else {
      this.timingEl.textContent = isSmash && timing === 'PERFECT' ? 'PERFECT SMASH!' : timing === 'PERFECT' ? 'PERFECT!' : timing;
      this.timingEl.className = `tt-timing timing-${timing.toLowerCase()}${isSmash ? ' is-smash' : ''}`;
    }
    void this.timingEl.offsetWidth;
    this.timingEl.classList.add('pop');
    this.timingTimer = penalty ? 0.95 : 0.72;
  }

  showMatchResult(mc: MatchController, winner: 'near' | 'far', stats: MatchStats): void {
    const won = winner === 'near';
    this.q('[data-res="kicker"]').textContent = `FULL TIME • ${mc.score.spec.labelEn}`;
    const headline = this.q('[data-res="headline"]');
    headline.textContent = won ? '🏆 比賽獲勝 • VICTORY' : '比賽結束 • DEFEAT';
    headline.className = `tt-modal-title ${won ? 'win' : 'lose'}`;
    this.q('[data-res="score"]').textContent =
      `${mc.player.flag} ${mc.player.name}  ${mc.score.games.near} - ${mc.score.games.far}  ${mc.opponent.name} ${mc.opponent.flag}`;

    const gamesHtml = mc.score.gameHistory
      .map((g, idx) => `<span class="tt-game-chip">G${idx + 1}: <strong>${g.near}-${g.far}</strong></span>`)
      .join('');
    this.q('[data-res="games"]').innerHTML = gamesHtml;

    this.q('[data-res="stats"]').innerHTML = `
      <div class="tt-stat"><span>最長來回 LONGEST RALLY</span><strong>${stats.longestRally} SHOTS</strong></div>
      <div class="tt-stat"><span>完美擊球 PERFECT HITS</span><strong>${stats.perfectHits}</strong></div>
      <div class="tt-stat"><span>強力扣殺 SMASHES</span><strong>${stats.smashes}</strong></div>
      <div class="tt-stat"><span>致勝球 WINNERS</span><strong>${stats.winners}</strong></div>
    `;
    this.resultOverlay.classList.remove('hidden');
  }

  syncMatch(mc: MatchController, dt: number): void {
    // Scoreboard
    this.sbGameLabel.textContent = `GAME ${mc.score.gameIndex + 1}`;
    this.sbNearFlag.textContent = mc.player.flag;
    this.sbNearName.textContent = mc.player.name;
    this.sbNearGames.textContent = String(mc.score.games.near);
    this.sbNearPts.textContent = String(mc.score.points.near);
    this.sbNearServe.classList.toggle('serving', mc.server === 'near');

    this.sbFarFlag.textContent = mc.opponent.flag;
    this.sbFarName.textContent = mc.opponent.name;
    this.sbFarGames.textContent = String(mc.score.games.far);
    this.sbFarPts.textContent = String(mc.score.points.far);
    this.sbFarServe.classList.toggle('serving', mc.server === 'far');

    // Rally badge
    if (mc.phase === 'rally' && mc.rally > 0) {
      this.rallyBadge.textContent = `RALLY • ${mc.rally} ${mc.rally === 1 ? 'SHOT' : 'SHOTS'}`;
      this.rallyBadge.classList.remove('hidden');
    } else {
      this.rallyBadge.classList.add('hidden');
    }

    // WTT broadcast real-time spin telemetry badge (direction + RPM >= 400; respects WORLD hide toggle)
    const spinTel = mc.broadcastSpinTelemetry;
    if (spinTel) {
      this.spinLabelEl.textContent = spinTel.label;
      this.spinRpmEl.textContent = spinTel.rpm.toLocaleString('en-US');
      this.spinBadge.className = `tt-spin-badge spin-${spinTel.kind}`;
    } else {
      this.spinBadge.classList.add('hidden');
    }

    // Short ball cue & dynamic short-game shot buttons
    const shortMode = mc.shortGameMode;
    this.shortCueEl.classList.toggle('hidden', !shortMode);
    this.setShortGameModeUI(shortMode);

    // Layered serve selector panel (visible only when human player is serving)
    const waitingPlayerServe = !mc.demo && mc.phase === 'serve' && mc.server === 'near';
    this.servePanelEl.classList.toggle('hidden', !waitingPlayerServe);
    if (waitingPlayerServe) {
      this.syncServeOptions(mc.serveOptions);
    }

    // Radiant golden pulse on SMASH button when opportunity arises
    const smashBtn = this.shotButtons.SMASH;
    const smashReady = mc.smashReady;
    smashBtn.classList.toggle('smash-ready', smashReady);
    const smashEn = smashBtn.querySelector('.tt-shot-en');
    if (smashEn) smashEn.textContent = smashReady ? 'SMASH!' : 'SMASH';

    // Banner timer
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.bannerEl.classList.add('hidden');
    }

    // Timing timer
    if (this.timingTimer > 0) {
      this.timingTimer -= dt;
      if (this.timingTimer <= 0) this.timingEl.classList.add('hidden');
    }
  }
}
