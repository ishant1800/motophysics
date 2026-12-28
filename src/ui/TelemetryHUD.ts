import type { BikeState } from '../physics/BikeController.ts';
import type { CheckpointState } from '../physics/PhysicsWorld.ts';
import type { TrickSnapshot } from '../core/TrickTracker.ts';
import {
  formatDelta,
  formatRaceTime,
  type MedalTargetTimes,
  type MedalTier,
  type RaceSnapshot,
} from '../core/RaceManager.ts';
import type { RenderQuality } from '../render/SceneManager.ts';
import type { SceneTheme } from '../render/Theme.ts';

const SPEEDO_MAX_KMH = 110;
const SPEEDO_RADIUS = 50;
const SPEEDO_ARC_FRACTION = 0.75;
const SPEEDO_CIRCUMFERENCE = 2 * Math.PI * SPEEDO_RADIUS;
const SPEEDO_ARC_LENGTH = SPEEDO_CIRCUMFERENCE * SPEEDO_ARC_FRACTION;

export interface LevelCardSummary {
  id: string;
  name: string;
  checkpointCount: number;
  bestTime: number | null;
  medal: MedalTier;
  targetTimes: MedalTargetTimes | null;
}

export interface RaceProgressData {
  player: number;
  ghost: number | null;
  checkpoints: number[];
}

export interface TelemetryHUDCallbacks {
  onToggleAudio: () => boolean;
  initialAudioEnabled: boolean;
  onToggleQuality: () => RenderQuality;
  initialQuality: RenderQuality;
  onSwitchTheme: (theme: SceneTheme) => void;
  onSelectLevel: (levelId: string) => void;
  onPlay: () => void;
  onRaceAgain: () => void;
  onNextLevel: () => void;
  onResume: () => void;
  onRestartFromPause: () => void;
  onOpenLevelSelect: () => void;
}

const MEDAL_LABELS: Record<MedalTier, string> = {
  gold: 'GOLD',
  silver: 'SILVER',
  bronze: 'BRONZE',
  none: 'NO MEDAL',
};

function detectTouchPrimary(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    if (window.matchMedia?.('(pointer: coarse)').matches) return true;
    if (navigator.maxTouchPoints > 0 && !window.matchMedia?.('(pointer: fine)').matches) {
      return true;
    }
  } catch {
    // Ignore media query errors
  }
  return false;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export class TelemetryHUD {
  private readonly root: HTMLDivElement;
  private readonly theme: SceneTheme;
  private readonly callbacks: TelemetryHUDCallbacks;

  private readonly speedEl: HTMLElement;
  private readonly pitchEl: HTMLElement;
  private readonly airtimeEl: HTMLElement;
  private readonly checkpointEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly comboBestEl: HTMLElement;
  private readonly flipsEl: HTMLElement;
  private readonly fpsEl: HTMLElement;
  private readonly frontFill: HTMLElement;
  private readonly rearFill: HTMLElement;
  private readonly frontVal: HTMLElement;
  private readonly rearVal: HTMLElement;

  private readonly audioBtn: HTMLButtonElement;
  private readonly qualityBtn: HTMLButtonElement;
  private readonly titleAudioBtn: HTMLButtonElement;
  private readonly titleQualityBtn: HTMLButtonElement;
  private readonly themeNeonBtn: HTMLButtonElement;
  private readonly themeDayBtn: HTMLButtonElement;
  private readonly playBtn: HTMLButtonElement;
  private readonly resumeBtn: HTMLButtonElement;
  private readonly pauseRestartBtn: HTMLButtonElement;
  private readonly pauseLevelsBtn: HTMLButtonElement;
  private readonly nextLevelBtn: HTMLButtonElement;
  private readonly raceAgainBtn: HTMLButtonElement;
  private readonly finishLevelsBtn: HTMLButtonElement;

  private readonly levelGridEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly speedoValueEl: HTMLElement | null;
  private readonly speedoArcEl: SVGElement | null;

  private readonly timerPillEl: HTMLElement;
  private readonly timerLevelEl: HTMLElement;
  private readonly timerValueEl: HTMLElement;
  private readonly timerCpEl: HTMLElement;
  private readonly progressWrapEl: HTMLElement;
  private readonly progressTicksEl: HTMLElement;
  private readonly progressFillEl: HTMLElement;
  private readonly progressGhostDotEl: HTMLElement;
  private readonly progressPlayerDotEl: HTMLElement;
  private readonly splitToastEl: HTMLElement;
  private readonly countdownEl: HTMLElement;

  private readonly titleOverlayEl: HTMLElement;
  private readonly pauseOverlayEl: HTMLElement;
  private readonly finishOverlayEl: HTMLElement;
  private readonly finishLevelNameEl: HTMLElement;
  private readonly finishTimeEl: HTMLElement;
  private readonly finishBestEl: HTMLElement;
  private readonly finishTrickEl: HTMLElement;
  private readonly finishMedalBadgeEl: HTMLElement;
  private readonly finishNextMedalEl: HTMLElement;
  private readonly finishPbBadgeEl: HTMLElement;
  private readonly finishSplitsEl: HTMLElement;

  private lastFinishKey = '';
  private lastTicksKey = '';
  private currentLevelName = '';
  private hasNextLevel = true;

  constructor(
    container: HTMLElement,
    callbacks: TelemetryHUDCallbacks,
    theme: SceneTheme = 'neon',
    initialLevels: LevelCardSummary[] = [],
    initialLevelId = 'level-1',
  ) {
    this.theme = theme;
    this.callbacks = callbacks;
    const isNeon = theme === 'neon';
    const isTouch = detectTouchPrimary();

    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.dataset.theme = theme;
    this.root.dataset.raceState = 'TITLE';
    this.root.dataset.paused = 'false';
    this.root.dataset.touch = String(isTouch);

    const radialSpeedoHtml = isNeon
      ? `
      <div class="hud-speedo" aria-label="Speedometer">
        <svg viewBox="0 0 128 128" class="hud-speedo-svg">
          <defs>
            <linearGradient id="neonSpeedGrad" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="#00f0ff" />
              <stop offset="55%" stop-color="#a855f7" />
              <stop offset="100%" stop-color="#ff3b1f" />
            </linearGradient>
          </defs>
          <circle
            cx="64" cy="64" r="${SPEEDO_RADIUS}"
            class="hud-speedo-track"
            stroke-dasharray="${SPEEDO_ARC_LENGTH.toFixed(2)} ${SPEEDO_CIRCUMFERENCE.toFixed(2)}"
            transform="rotate(135 64 64)"
          />
          <circle
            cx="64" cy="64" r="${SPEEDO_RADIUS}"
            class="hud-speedo-arc"
            data-field="speedoArc"
            stroke="url(#neonSpeedGrad)"
            stroke-dasharray="0 ${SPEEDO_CIRCUMFERENCE.toFixed(2)}"
            transform="rotate(135 64 64)"
          />
        </svg>
        <div class="hud-speedo-center">
          <div class="hud-speedo-num" data-field="speedoVal">0</div>
          <div class="hud-speedo-unit">KM/H</div>
        </div>
      </div>`
      : '';

    this.root.innerHTML = `
      <div class="hud-top-row">
        <div class="hud-panel">
          <div class="hud-header-row">
            <div class="hud-title">MOTOPHYSICS</div>
            <div class="hud-header-actions">
              <button type="button" class="hud-toggle-btn" data-field="qualityBtn" tabindex="-1">
                Quality: ${callbacks.initialQuality === 'high' ? 'High' : 'Low'}
              </button>
              <button type="button" class="hud-toggle-btn hud-audio-btn" data-field="audioBtn" tabindex="-1">
                Audio: ${callbacks.initialAudioEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>
          <div class="hud-row">
            <span class="hud-label">Score</span>
            <span class="hud-value hud-value-accent" data-field="score">0</span>
          </div>
          <div class="hud-row">
            <span class="hud-label">Combo / Best</span>
            <span class="hud-value" data-field="comboBest">&times;0 &middot; 0</span>
          </div>
          <div class="hud-row">
            <span class="hud-label">Flips</span>
            <span class="hud-value" data-field="flips">0</span>
          </div>
          <div class="hud-divider"></div>
          <div class="hud-row">
            <span class="hud-label">Speed</span>
            <span class="hud-value" data-field="speed">0 km/h</span>
          </div>
          <div class="hud-row">
            <span class="hud-label">Pitch</span>
            <span class="hud-value" data-field="pitch">0.0&deg;</span>
          </div>
          <div class="hud-row">
            <span class="hud-label">Airtime</span>
            <span class="hud-value" data-field="airtime">0.00 s</span>
          </div>
          <div class="hud-row">
            <span class="hud-label">Checkpoint</span>
            <span class="hud-value" data-field="checkpoint">0/3 &middot; Start</span>
          </div>
          <div class="hud-bar-group">
            <div class="hud-bar-header">
              <span class="hud-label">Front Comp</span>
              <span class="hud-value" data-field="frontVal">0%</span>
            </div>
            <div class="hud-bar-track">
              <div class="hud-bar-fill" data-field="frontFill"></div>
            </div>
          </div>
          <div class="hud-bar-group">
            <div class="hud-bar-header">
              <span class="hud-label">Rear Comp</span>
              <span class="hud-value" data-field="rearVal">0%</span>
            </div>
            <div class="hud-bar-track">
              <div class="hud-bar-fill" data-field="rearFill"></div>
            </div>
          </div>
          <div class="hud-row hud-row-subtle">
            <span class="hud-label">FPS</span>
            <span class="hud-value" data-field="fps">0</span>
          </div>
        </div>

        <div class="hud-center-top" data-field="timerPill" data-visible="false">
          <div class="hud-level-chip" data-field="timerLevel">City Warmup</div>
          <div class="hud-timer-pill">
            <div class="hud-timer-value" data-field="timerValue">00:00.00</div>
            <div class="hud-timer-cp" data-field="timerCp">CP 0/3</div>
          </div>
          <div class="hud-progress-wrap" data-field="progressWrap" aria-label="Course progress">
            <div class="hud-progress-track">
              <div class="hud-progress-fill" data-field="progressFill"></div>
              <div class="hud-progress-ticks" data-field="progressTicks"></div>
              <div class="hud-progress-dot hud-progress-dot-ghost" data-field="progressGhostDot" data-visible="false" title="PB Ghost"></div>
              <div class="hud-progress-dot hud-progress-dot-player" data-field="progressPlayerDot" title="Player"></div>
            </div>
          </div>
        </div>

        <div class="hud-split-toast" data-field="splitToast" data-visible="false"></div>
        <div class="hud-toast" data-field="toast" data-visible="false"></div>
        ${radialSpeedoHtml}
      </div>

      <div class="hud-countdown" data-field="countdown" data-visible="false"></div>

      <!-- Title & Level Select Overlay -->
      <div class="hud-overlay hud-title-overlay" data-field="titleOverlay" data-visible="true">
        <div class="hud-modal hud-modal-title-screen">
          <div class="hud-modal-eyebrow">TIME TRIAL</div>
          <div class="hud-modal-title">MOTOPHYSICS</div>
          <div class="hud-touch-banner" data-field="touchBanner" role="note">
            Keyboard required &mdash; desktop controls only
          </div>
          <div class="hud-level-grid" data-field="levelGrid"></div>
          <div class="hud-modal-legend">
            <span><kbd>W</kbd>/<kbd>&uarr;</kbd> Throttle</span>
            <span><kbd>S</kbd>/<kbd>&darr;</kbd> Brake</span>
            <span><kbd>A</kbd><kbd>D</kbd> Steer</span>
            <span><kbd>Space</kbd> Rear Brake</span>
            <span>Air: <kbd>W</kbd>/<kbd>S</kbd> Pitch &middot; <kbd>A</kbd>/<kbd>D</kbd> Roll</span>
            <span><kbd>R</kbd> Checkpoint</span>
            <span><kbd>Shift</kbd>+<kbd>R</kbd> Restart</span>
            <span><kbd>Esc</kbd>/<kbd>P</kbd> Pause</span>
          </div>
          <button type="button" class="hud-primary-btn" data-field="playBtn" tabindex="-1">PLAY</button>
          <div class="hud-settings-bar">
            <div class="hud-theme-switch" role="group" aria-label="Theme">
              <button type="button" class="hud-chip-btn" data-field="themeNeonBtn" data-active="${isNeon}" tabindex="-1">Theme: Neon</button>
              <button type="button" class="hud-chip-btn" data-field="themeDayBtn" data-active="${!isNeon}" tabindex="-1">Theme: Day</button>
            </div>
            <button type="button" class="hud-chip-btn" data-field="titleQualityBtn" data-enabled="${callbacks.initialQuality === 'high'}" tabindex="-1">
              Quality: ${callbacks.initialQuality === 'high' ? 'High' : 'Low'}
            </button>
            <button type="button" class="hud-chip-btn" data-field="titleAudioBtn" data-enabled="${callbacks.initialAudioEnabled}" tabindex="-1">
              Audio: ${callbacks.initialAudioEnabled ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>
      </div>

      <!-- Pause Overlay -->
      <div class="hud-overlay hud-pause-overlay" data-field="pauseOverlay" data-visible="false">
        <div class="hud-modal hud-modal-compact">
          <div class="hud-modal-eyebrow">TIME TRIAL</div>
          <div class="hud-modal-title">PAUSED</div>
          <div class="hud-modal-actions-col">
            <button type="button" class="hud-primary-btn hud-btn-block" data-field="resumeBtn" tabindex="-1">RESUME</button>
            <button type="button" class="hud-secondary-btn hud-btn-block" data-field="pauseRestartBtn" tabindex="-1">RESTART</button>
            <button type="button" class="hud-secondary-btn hud-btn-block" data-field="pauseLevelsBtn" tabindex="-1">LEVEL SELECT</button>
          </div>
        </div>
      </div>

      <!-- Finish Overlay -->
      <div class="hud-overlay hud-finish-overlay" data-field="finishOverlay" data-visible="false">
        <div class="hud-modal hud-modal-finish">
          <div class="hud-modal-eyebrow" data-field="finishLevelName">COURSE COMPLETE</div>
          <div class="hud-modal-title">FINISH!</div>
          <div class="hud-finish-badges">
            <span class="hud-medal-badge" data-field="finishMedalBadge" data-medal="none">NO MEDAL</span>
            <span class="hud-pb-badge" data-field="finishPbBadge" data-visible="false">NEW PB!</span>
          </div>
          <div class="hud-next-medal" data-field="finishNextMedal" data-visible="false"></div>
          <div class="hud-finish-stats">
            <div class="hud-finish-stat">
              <span class="hud-label">Final Time</span>
              <span class="hud-finish-val" data-field="finishTime">00:00.00</span>
            </div>
            <div class="hud-finish-stat">
              <span class="hud-label">Best Time</span>
              <span class="hud-finish-val" data-field="finishBest">00:00.00</span>
            </div>
            <div class="hud-finish-stat">
              <span class="hud-label">Trick Score</span>
              <span class="hud-finish-val hud-value-accent" data-field="finishTrick">0</span>
            </div>
          </div>
          <div class="hud-finish-splits" data-field="finishSplits"></div>
          <div class="hud-finish-actions">
            <button type="button" class="hud-primary-btn" data-field="nextLevelBtn" tabindex="-1">NEXT LEVEL</button>
            <button type="button" class="hud-secondary-btn" data-field="raceAgainBtn" tabindex="-1">RACE AGAIN</button>
            <button type="button" class="hud-secondary-btn" data-field="finishLevelsBtn" tabindex="-1">LEVELS</button>
          </div>
        </div>
      </div>

      <div class="hud-controls">
        <span><kbd>W</kbd>/<kbd>&uarr;</kbd> Throttle</span>
        <span><kbd>S</kbd>/<kbd>&darr;</kbd> Brake</span>
        <span><kbd>A</kbd><kbd>D</kbd>/<kbd>&larr;</kbd><kbd>&rarr;</kbd> Steer</span>
        <span><kbd>Space</kbd> Rear Brake</span>
        <span><kbd>R</kbd> Checkpoint</span>
        <span><kbd>Shift</kbd>+<kbd>R</kbd> Restart</span>
        <span><kbd>Esc</kbd> Pause</span>
      </div>
    `;

    container.appendChild(this.root);

    this.speedEl = this.query('speed');
    this.pitchEl = this.query('pitch');
    this.airtimeEl = this.query('airtime');
    this.checkpointEl = this.query('checkpoint');
    this.scoreEl = this.query('score');
    this.comboBestEl = this.query('comboBest');
    this.flipsEl = this.query('flips');
    this.fpsEl = this.query('fps');
    this.frontFill = this.query('frontFill');
    this.rearFill = this.query('rearFill');
    this.frontVal = this.query('frontVal');
    this.rearVal = this.query('rearVal');

    this.audioBtn = this.query('audioBtn') as HTMLButtonElement;
    this.qualityBtn = this.query('qualityBtn') as HTMLButtonElement;
    this.titleAudioBtn = this.query('titleAudioBtn') as HTMLButtonElement;
    this.titleQualityBtn = this.query('titleQualityBtn') as HTMLButtonElement;
    this.themeNeonBtn = this.query('themeNeonBtn') as HTMLButtonElement;
    this.themeDayBtn = this.query('themeDayBtn') as HTMLButtonElement;
    this.playBtn = this.query('playBtn') as HTMLButtonElement;
    this.resumeBtn = this.query('resumeBtn') as HTMLButtonElement;
    this.pauseRestartBtn = this.query('pauseRestartBtn') as HTMLButtonElement;
    this.pauseLevelsBtn = this.query('pauseLevelsBtn') as HTMLButtonElement;
    this.nextLevelBtn = this.query('nextLevelBtn') as HTMLButtonElement;
    this.raceAgainBtn = this.query('raceAgainBtn') as HTMLButtonElement;
    this.finishLevelsBtn = this.query('finishLevelsBtn') as HTMLButtonElement;

    this.levelGridEl = this.query('levelGrid');
    this.toastEl = this.query('toast');
    this.speedoValueEl = this.root.querySelector<HTMLElement>('[data-field="speedoVal"]');
    this.speedoArcEl = this.root.querySelector<SVGElement>('[data-field="speedoArc"]');

    this.timerPillEl = this.query('timerPill');
    this.timerLevelEl = this.query('timerLevel');
    this.timerValueEl = this.query('timerValue');
    this.timerCpEl = this.query('timerCp');
    this.progressWrapEl = this.query('progressWrap');
    this.progressTicksEl = this.query('progressTicks');
    this.progressFillEl = this.query('progressFill');
    this.progressGhostDotEl = this.query('progressGhostDot');
    this.progressPlayerDotEl = this.query('progressPlayerDot');
    this.splitToastEl = this.query('splitToast');
    this.countdownEl = this.query('countdown');

    this.titleOverlayEl = this.query('titleOverlay');
    this.pauseOverlayEl = this.query('pauseOverlay');
    this.finishOverlayEl = this.query('finishOverlay');
    this.finishLevelNameEl = this.query('finishLevelName');
    this.finishTimeEl = this.query('finishTime');
    this.finishBestEl = this.query('finishBest');
    this.finishTrickEl = this.query('finishTrick');
    this.finishMedalBadgeEl = this.query('finishMedalBadge');
    this.finishNextMedalEl = this.query('finishNextMedal');
    this.finishPbBadgeEl = this.query('finishPbBadge');
    this.finishSplitsEl = this.query('finishSplits');

    const handleToggleAudio = (): void => {
      const enabled = callbacks.onToggleAudio();
      this.syncAudioButtons(enabled);
    };
    const handleToggleQuality = (): void => {
      const q = callbacks.onToggleQuality();
      this.syncQualityButtons(q);
    };

    this.bindNonFocusButton(this.audioBtn, handleToggleAudio);
    this.bindNonFocusButton(this.titleAudioBtn, handleToggleAudio);
    this.syncAudioButtons(callbacks.initialAudioEnabled);

    this.bindNonFocusButton(this.qualityBtn, handleToggleQuality);
    this.bindNonFocusButton(this.titleQualityBtn, handleToggleQuality);
    this.syncQualityButtons(callbacks.initialQuality);

    this.bindNonFocusButton(this.themeNeonBtn, () => {
      if (this.theme !== 'neon') callbacks.onSwitchTheme('neon');
    });
    this.bindNonFocusButton(this.themeDayBtn, () => {
      if (this.theme !== 'day') callbacks.onSwitchTheme('day');
    });

    this.bindNonFocusButton(this.playBtn, () => callbacks.onPlay());
    this.bindNonFocusButton(this.resumeBtn, () => callbacks.onResume());
    this.bindNonFocusButton(this.pauseRestartBtn, () => callbacks.onRestartFromPause());
    this.bindNonFocusButton(this.pauseLevelsBtn, () => callbacks.onOpenLevelSelect());
    this.bindNonFocusButton(this.nextLevelBtn, () => callbacks.onNextLevel());
    this.bindNonFocusButton(this.raceAgainBtn, () => callbacks.onRaceAgain());
    this.bindNonFocusButton(this.finishLevelsBtn, () => callbacks.onOpenLevelSelect());

    if (initialLevels.length > 0) {
      this.setLevelMeta(initialLevels, initialLevelId, initialLevels[0].name, initialLevels.length > 1);
    }
  }

  private bindNonFocusButton(btn: HTMLButtonElement, onClick: () => void): void {
    btn.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    btn.addEventListener('keydown', (event) => {
      if (event.code === 'Space' || event.code === 'Enter') {
        event.preventDefault();
      }
      btn.blur();
    });
    btn.addEventListener('click', () => {
      onClick();
      btn.blur();
    });
  }

  private syncAudioButtons(enabled: boolean): void {
    const label = `Audio: ${enabled ? 'ON' : 'OFF'}`;
    for (const btn of [this.audioBtn, this.titleAudioBtn]) {
      btn.textContent = label;
      btn.dataset.enabled = String(enabled);
    }
  }

  private syncQualityButtons(quality: RenderQuality): void {
    const label = `Quality: ${quality === 'high' ? 'High' : 'Low'}`;
    for (const btn of [this.qualityBtn, this.titleQualityBtn]) {
      btn.textContent = label;
      btn.dataset.enabled = String(quality === 'high');
    }
  }

  setLevelMeta(
    levels: LevelCardSummary[],
    selectedLevelId: string,
    selectedLevelName: string,
    hasNextLevel: boolean,
  ): void {
    this.currentLevelName = selectedLevelName;
    this.hasNextLevel = hasNextLevel;
    this.timerLevelEl.textContent = selectedLevelName;
    this.finishLevelNameEl.textContent = `${selectedLevelName.toUpperCase()} · COMPLETE`;
    this.nextLevelBtn.hidden = !hasNextLevel;

    this.levelGridEl.innerHTML = levels
      .map((lvl, idx) => {
        const selected = lvl.id === selectedLevelId;
        const bestText = lvl.bestTime !== null ? formatRaceTime(lvl.bestTime) : '—';
        const medalLabel =
          lvl.medal === 'none' ? '—' : MEDAL_LABELS[lvl.medal];
        return `
          <button
            type="button"
            class="hud-level-card"
            data-level-id="${escapeHtml(lvl.id)}"
            data-selected="${selected}"
            tabindex="-1"
          >
            <div class="hud-level-card-top">
              <span class="hud-level-num">0${idx + 1}</span>
              <span class="hud-medal-badge hud-medal-sm" data-medal="${lvl.medal}">${medalLabel}</span>
            </div>
            <div class="hud-level-card-name">${escapeHtml(lvl.name)}</div>
            <div class="hud-level-card-meta">
              <span>${lvl.checkpointCount} CP</span>
              <span class="hud-level-best">PB ${bestText}</span>
            </div>
          </button>
        `;
      })
      .join('');

    const cards = this.levelGridEl.querySelectorAll<HTMLButtonElement>('.hud-level-card');
    for (const card of cards) {
      this.bindNonFocusButton(card, () => {
        const id = card.dataset.levelId;
        if (id) this.callbacks.onSelectLevel(id);
      });
    }
  }

  private query(field: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(`[data-field="${field}"]`);
    if (!el) {
      throw new Error(`Missing HUD element: ${field}`);
    }
    return el;
  }

  update(
    state: BikeState,
    checkpoint: CheckpointState,
    tricks: TrickSnapshot,
    race: RaceSnapshot,
    fps: number,
    progress?: RaceProgressData,
  ): void {
    this.root.dataset.raceState = race.state;
    const showPausedOverlay = race.paused && race.state === 'RACING';
    this.root.dataset.paused = String(showPausedOverlay);

    // Telemetry panel
    this.scoreEl.textContent = tricks.score.toLocaleString();
    const comboDisplay = tricks.combo > 0 ? `×${tricks.combo}` : '×0';
    this.comboBestEl.textContent = `${comboDisplay} · ${tricks.highScore.toLocaleString()}`;
    this.flipsEl.textContent = `${tricks.totalFlips}`;

    const realKmh = Math.round(state.speedKmh);
    this.speedEl.textContent = `${realKmh} km/h`;
    if (this.speedoValueEl && this.speedoArcEl) {
      this.speedoValueEl.textContent = `${realKmh}`;
      const ratio = Math.min(Math.max(state.speedKmh / SPEEDO_MAX_KMH, 0), 1);
      const dash = (ratio * SPEEDO_ARC_LENGTH).toFixed(2);
      this.speedoArcEl.setAttribute(
        'stroke-dasharray',
        `${dash} ${SPEEDO_CIRCUMFERENCE.toFixed(2)}`,
      );
    }

    this.pitchEl.textContent = `${state.pitchDeg.toFixed(1)}°`;
    this.airtimeEl.textContent = `${state.airtime.toFixed(2)} s`;
    this.checkpointEl.textContent = `${checkpoint.index}/${checkpoint.total} · ${checkpoint.label}`;
    this.fpsEl.textContent = `${Math.round(fps)}`;

    const frontPct = Math.round(state.front.compressionRatio * 100);
    const rearPct = Math.round(state.rear.compressionRatio * 100);
    this.frontVal.textContent = state.front.grounded ? `${frontPct}%` : 'AIR';
    this.rearVal.textContent = state.rear.grounded ? `${rearPct}%` : 'AIR';
    this.frontFill.style.width = `${frontPct}%`;
    this.rearFill.style.width = `${rearPct}%`;
    this.frontFill.dataset.grounded = String(state.front.grounded);
    this.rearFill.dataset.grounded = String(state.rear.grounded);

    // Live race timer pill + level chip + track progress bar
    const showTimer = race.state === 'COUNTDOWN' || race.state === 'RACING';
    this.timerPillEl.dataset.visible = String(showTimer);
    if (showTimer) {
      this.timerValueEl.textContent = formatRaceTime(race.raceTime);
      this.timerCpEl.textContent = race.paused
        ? 'PAUSED'
        : `CP ${checkpoint.index}/${checkpoint.total}`;

      if (progress) {
        const ticksKey = progress.checkpoints.map((p) => p.toFixed(3)).join(',');
        if (ticksKey !== this.lastTicksKey) {
          this.lastTicksKey = ticksKey;
          this.progressTicksEl.innerHTML = progress.checkpoints
            .map((p) => `<span class="hud-progress-tick" style="left:${(p * 100).toFixed(2)}%"></span>`)
            .join('');
        }
        const playerPct = `${(Math.min(Math.max(progress.player, 0), 1) * 100).toFixed(2)}%`;
        this.progressFillEl.style.width = playerPct;
        this.progressPlayerDotEl.style.left = playerPct;
        if (progress.ghost !== null) {
          const ghostPct = `${(Math.min(Math.max(progress.ghost, 0), 1) * 100).toFixed(2)}%`;
          this.progressGhostDotEl.style.left = ghostPct;
          this.progressGhostDotEl.dataset.visible = 'true';
        } else {
          this.progressGhostDotEl.dataset.visible = 'false';
        }
        this.progressWrapEl.dataset.visible = 'true';
      }
    }

    // Countdown overlay
    if (race.countdownDisplay && !showPausedOverlay) {
      this.countdownEl.textContent = race.countdownDisplay;
      this.countdownEl.dataset.visible = 'true';
      this.countdownEl.dataset.go = String(race.countdownDisplay === 'GO!');
    } else {
      this.countdownEl.dataset.visible = 'false';
    }

    // Split delta toast (no delta shown on first run with no saved PB)
    if (race.splitToast && race.state === 'RACING' && !showPausedOverlay) {
      const st = race.splitToast;
      if (st.delta === null) {
        this.splitToastEl.textContent = `CP ${st.checkpointId} · ${formatRaceTime(st.time)}`;
        this.splitToastEl.dataset.delta = 'none';
      } else {
        this.splitToastEl.textContent = `CP ${st.checkpointId} · ${formatDelta(st.delta)}`;
        this.splitToastEl.dataset.delta = st.delta <= 0 ? 'ahead' : 'behind';
      }
      this.splitToastEl.dataset.visible = 'true';
    } else {
      this.splitToastEl.dataset.visible = 'false';
    }

    // Trick toast
    if (tricks.toast && race.state === 'RACING' && !showPausedOverlay) {
      this.toastEl.textContent = tricks.toast.text;
      this.toastEl.dataset.kind = tricks.toast.kind;
      this.toastEl.dataset.visible = 'true';
    } else {
      this.toastEl.dataset.visible = 'false';
    }

    // Overlays
    this.titleOverlayEl.dataset.visible = String(race.state === 'TITLE');
    this.pauseOverlayEl.dataset.visible = String(showPausedOverlay);

    // Finish overlay
    const isFinished = race.state === 'FINISHED' && race.finishSummary !== null;
    this.finishOverlayEl.dataset.visible = String(isFinished);
    if (isFinished && race.finishSummary) {
      const sum = race.finishSummary;
      const finishKey = `${this.currentLevelName}-${this.hasNextLevel}-${sum.finalTime.toFixed(4)}-${sum.trickScore}-${sum.isNewPb}-${sum.medal}`;
      if (finishKey !== this.lastFinishKey) {
        this.lastFinishKey = finishKey;
        this.finishTimeEl.textContent = formatRaceTime(sum.finalTime);
        this.finishBestEl.textContent = formatRaceTime(sum.bestTime);
        this.finishTrickEl.textContent = sum.trickScore.toLocaleString();
        this.finishPbBadgeEl.dataset.visible = String(sum.isNewPb);
        this.finishMedalBadgeEl.dataset.medal = sum.medal;
        this.finishMedalBadgeEl.textContent = MEDAL_LABELS[sum.medal];

        if (sum.nextMedal) {
          this.finishNextMedalEl.textContent = `Next: ${MEDAL_LABELS[sum.nextMedal.tier]} ${formatRaceTime(sum.nextMedal.time)}`;
          this.finishNextMedalEl.dataset.visible = 'true';
        } else {
          this.finishNextMedalEl.dataset.visible = 'false';
        }

        this.finishSplitsEl.innerHTML = sum.splits
          .map((row) => {
            const deltaHtml =
              row.delta === null
                ? '<span class="hud-split-delta hud-split-none">&mdash;</span>'
                : `<span class="hud-split-delta ${row.delta <= 0 ? 'hud-split-ahead' : 'hud-split-behind'}">${formatDelta(row.delta)}</span>`;
            return `
              <div class="hud-split-row">
                <span class="hud-label">CP ${row.id} &middot; ${escapeHtml(row.label)}</span>
                <span class="hud-split-right">
                  <span class="hud-value">${formatRaceTime(row.time)}</span>
                  ${deltaHtml}
                </span>
              </div>
            `;
          })
          .join('');
      }
    } else {
      this.lastFinishKey = '';
    }
  }

  dispose(): void {
    this.root.remove();
  }
}
