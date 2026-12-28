import type { BikeState } from '../physics/BikeController.ts';
import type { CheckpointState } from '../physics/PhysicsWorld.ts';
import type { TrickSnapshot } from '../core/TrickTracker.ts';
import {
  formatDelta,
  formatRaceTime,
  type RaceSnapshot,
} from '../core/RaceManager.ts';
import type { RenderQuality } from '../render/SceneManager.ts';
import type { SceneTheme } from '../render/Theme.ts';

const SPEEDO_MAX_KMH = 110;
const SPEEDO_RADIUS = 50;
const SPEEDO_ARC_FRACTION = 0.75;
const SPEEDO_CIRCUMFERENCE = 2 * Math.PI * SPEEDO_RADIUS;
const SPEEDO_ARC_LENGTH = SPEEDO_CIRCUMFERENCE * SPEEDO_ARC_FRACTION;

export interface TelemetryHUDCallbacks {
  onToggleAudio: () => boolean;
  initialAudioEnabled: boolean;
  onToggleQuality: () => RenderQuality;
  initialQuality: RenderQuality;
  onPlay: () => void;
  onRaceAgain: () => void;
}

export class TelemetryHUD {
  private readonly root: HTMLDivElement;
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
  private readonly playBtn: HTMLButtonElement;
  private readonly raceAgainBtn: HTMLButtonElement;
  private readonly toastEl: HTMLElement;
  private readonly speedoValueEl: HTMLElement | null;
  private readonly speedoArcEl: SVGElement | null;

  private readonly timerPillEl: HTMLElement;
  private readonly timerValueEl: HTMLElement;
  private readonly timerCpEl: HTMLElement;
  private readonly splitToastEl: HTMLElement;
  private readonly countdownEl: HTMLElement;
  private readonly titleOverlayEl: HTMLElement;
  private readonly finishOverlayEl: HTMLElement;
  private readonly finishTimeEl: HTMLElement;
  private readonly finishBestEl: HTMLElement;
  private readonly finishTrickEl: HTMLElement;
  private readonly finishPbBadgeEl: HTMLElement;
  private readonly finishSplitsEl: HTMLElement;

  private lastFinishKey = '';

  constructor(
    container: HTMLElement,
    callbacks: TelemetryHUDCallbacks,
    theme: SceneTheme = 'day',
  ) {
    const isNeon = theme === 'neon';
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.dataset.theme = theme;
    this.root.dataset.raceState = 'TITLE';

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

        <div class="hud-timer-pill" data-field="timerPill" data-visible="false">
          <div class="hud-timer-value" data-field="timerValue">00:00.00</div>
          <div class="hud-timer-cp" data-field="timerCp">CP 0/3</div>
        </div>

        <div class="hud-split-toast" data-field="splitToast" data-visible="false"></div>
        <div class="hud-toast" data-field="toast" data-visible="false"></div>
        ${radialSpeedoHtml}
      </div>

      <div class="hud-countdown" data-field="countdown" data-visible="false"></div>

      <div class="hud-overlay hud-title-overlay" data-field="titleOverlay" data-visible="true">
        <div class="hud-modal">
          <div class="hud-modal-eyebrow">TIME TRIAL</div>
          <div class="hud-modal-title">MOTOPHYSICS</div>
          <div class="hud-modal-legend">
            <span><kbd>W</kbd>/<kbd>&uarr;</kbd> Throttle</span>
            <span><kbd>S</kbd>/<kbd>&darr;</kbd> Brake</span>
            <span><kbd>A</kbd><kbd>D</kbd> Steer</span>
            <span><kbd>Space</kbd> Rear Brake</span>
            <span>Air: <kbd>W</kbd>/<kbd>S</kbd> Pitch &middot; <kbd>A</kbd>/<kbd>D</kbd> Roll</span>
            <span><kbd>R</kbd> Checkpoint &middot; <kbd>Shift</kbd>+<kbd>R</kbd> Restart</span>
          </div>
          <button type="button" class="hud-primary-btn" data-field="playBtn" tabindex="-1">PLAY</button>
        </div>
      </div>

      <div class="hud-overlay hud-finish-overlay" data-field="finishOverlay" data-visible="false">
        <div class="hud-modal">
          <div class="hud-modal-eyebrow">COURSE COMPLETE</div>
          <div class="hud-modal-title">FINISH!</div>
          <div class="hud-pb-badge" data-field="finishPbBadge" data-visible="false">NEW PB!</div>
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
          <button type="button" class="hud-primary-btn" data-field="raceAgainBtn" tabindex="-1">RACE AGAIN</button>
        </div>
      </div>

      <div class="hud-controls">
        <span><kbd>W</kbd>/<kbd>&uarr;</kbd> Throttle</span>
        <span><kbd>S</kbd>/<kbd>&darr;</kbd> Brake</span>
        <span><kbd>A</kbd><kbd>D</kbd>/<kbd>&larr;</kbd><kbd>&rarr;</kbd> Steer</span>
        <span><kbd>Space</kbd> Rear Brake</span>
        <span>Air: <kbd>W</kbd>/<kbd>S</kbd> Pitch &middot; <kbd>A</kbd>/<kbd>D</kbd> Roll</span>
        <span><kbd>R</kbd> Checkpoint</span>
        <span><kbd>Shift</kbd>+<kbd>R</kbd> Restart</span>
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
    this.playBtn = this.query('playBtn') as HTMLButtonElement;
    this.raceAgainBtn = this.query('raceAgainBtn') as HTMLButtonElement;
    this.toastEl = this.query('toast');
    this.speedoValueEl = this.root.querySelector<HTMLElement>('[data-field="speedoVal"]');
    this.speedoArcEl = this.root.querySelector<SVGElement>('[data-field="speedoArc"]');

    this.timerPillEl = this.query('timerPill');
    this.timerValueEl = this.query('timerValue');
    this.timerCpEl = this.query('timerCp');
    this.splitToastEl = this.query('splitToast');
    this.countdownEl = this.query('countdown');
    this.titleOverlayEl = this.query('titleOverlay');
    this.finishOverlayEl = this.query('finishOverlay');
    this.finishTimeEl = this.query('finishTime');
    this.finishBestEl = this.query('finishBest');
    this.finishTrickEl = this.query('finishTrick');
    this.finishPbBadgeEl = this.query('finishPbBadge');
    this.finishSplitsEl = this.query('finishSplits');

    const bindNonFocusButton = (btn: HTMLButtonElement, onClick: () => void): void => {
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
    };

    bindNonFocusButton(this.audioBtn, () => {
      const enabled = callbacks.onToggleAudio();
      this.audioBtn.textContent = `Audio: ${enabled ? 'ON' : 'OFF'}`;
      this.audioBtn.dataset.enabled = String(enabled);
    });
    this.audioBtn.dataset.enabled = String(callbacks.initialAudioEnabled);

    bindNonFocusButton(this.qualityBtn, () => {
      const q = callbacks.onToggleQuality();
      this.qualityBtn.textContent = `Quality: ${q === 'high' ? 'High' : 'Low'}`;
      this.qualityBtn.dataset.enabled = String(q === 'high');
    });
    this.qualityBtn.dataset.enabled = String(callbacks.initialQuality === 'high');

    bindNonFocusButton(this.playBtn, () => callbacks.onPlay());
    bindNonFocusButton(this.raceAgainBtn, () => callbacks.onRaceAgain());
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
  ): void {
    this.root.dataset.raceState = race.state;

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

    // Live race timer pill
    const showTimer = race.state === 'COUNTDOWN' || race.state === 'RACING';
    this.timerPillEl.dataset.visible = String(showTimer);
    if (showTimer) {
      this.timerValueEl.textContent = formatRaceTime(race.raceTime);
      this.timerCpEl.textContent = race.paused
        ? 'PAUSED'
        : `CP ${checkpoint.index}/${checkpoint.total}`;
    }

    // Countdown overlay
    if (race.countdownDisplay) {
      this.countdownEl.textContent = race.countdownDisplay;
      this.countdownEl.dataset.visible = 'true';
      this.countdownEl.dataset.go = String(race.countdownDisplay === 'GO!');
    } else {
      this.countdownEl.dataset.visible = 'false';
    }

    // Split delta toast (no delta shown on first run with no saved PB)
    if (race.splitToast && race.state === 'RACING') {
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
    if (tricks.toast && race.state === 'RACING') {
      this.toastEl.textContent = tricks.toast.text;
      this.toastEl.dataset.kind = tricks.toast.kind;
      this.toastEl.dataset.visible = 'true';
    } else {
      this.toastEl.dataset.visible = 'false';
    }

    // Title overlay
    this.titleOverlayEl.dataset.visible = String(race.state === 'TITLE');

    // Finish overlay
    const isFinished = race.state === 'FINISHED' && race.finishSummary !== null;
    this.finishOverlayEl.dataset.visible = String(isFinished);
    if (isFinished && race.finishSummary) {
      const sum = race.finishSummary;
      const finishKey = `${sum.finalTime.toFixed(4)}-${sum.trickScore}-${sum.isNewPb}`;
      if (finishKey !== this.lastFinishKey) {
        this.lastFinishKey = finishKey;
        this.finishTimeEl.textContent = formatRaceTime(sum.finalTime);
        this.finishBestEl.textContent = formatRaceTime(sum.bestTime);
        this.finishTrickEl.textContent = sum.trickScore.toLocaleString();
        this.finishPbBadgeEl.dataset.visible = String(sum.isNewPb);

        this.finishSplitsEl.innerHTML = sum.splits
          .map((row) => {
            const deltaHtml =
              row.delta === null
                ? '<span class="hud-split-delta hud-split-none">&mdash;</span>'
                : `<span class="hud-split-delta ${row.delta <= 0 ? 'hud-split-ahead' : 'hud-split-behind'}">${formatDelta(row.delta)}</span>`;
            return `
              <div class="hud-split-row">
                <span class="hud-label">CP ${row.id} &middot; ${row.label}</span>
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
