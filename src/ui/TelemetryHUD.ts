import type { BikeState } from '../physics/BikeController.ts';
import type { CheckpointState } from '../physics/PhysicsWorld.ts';
import type { TrickSnapshot } from '../core/TrickTracker.ts';
import type { RenderQuality } from '../render/SceneManager.ts';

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
  private readonly toastEl: HTMLElement;

  constructor(
    container: HTMLElement,
    onToggleAudio: () => boolean,
    initialAudioEnabled: boolean,
    onToggleQuality: () => RenderQuality,
    initialQuality: RenderQuality,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.innerHTML = `
      <div class="hud-top-row">
        <div class="hud-panel">
          <div class="hud-header-row">
            <div class="hud-title">MOTOPHYSICS</div>
            <div class="hud-header-actions">
              <button type="button" class="hud-toggle-btn" data-field="qualityBtn" tabindex="-1">
                Quality: ${initialQuality === 'high' ? 'High' : 'Low'}
              </button>
              <button type="button" class="hud-toggle-btn hud-audio-btn" data-field="audioBtn" tabindex="-1">
                Audio: ${initialAudioEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>
          <div class="hud-row">
            <span class="hud-label">Score</span>
            <span class="hud-value hud-value-accent" data-field="score">0</span>
          </div>
          <div class="hud-row">
            <span class="hud-label">Combo / Best</span>
            <span class="hud-value" data-field="comboBest">&times;1 &middot; 0</span>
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
        <div class="hud-toast" data-field="toast" data-visible="false"></div>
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
    this.toastEl = this.query('toast');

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
      const enabled = onToggleAudio();
      this.audioBtn.textContent = `Audio: ${enabled ? 'ON' : 'OFF'}`;
      this.audioBtn.dataset.enabled = String(enabled);
    });
    this.audioBtn.dataset.enabled = String(initialAudioEnabled);

    bindNonFocusButton(this.qualityBtn, () => {
      const q = onToggleQuality();
      this.qualityBtn.textContent = `Quality: ${q === 'high' ? 'High' : 'Low'}`;
      this.qualityBtn.dataset.enabled = String(q === 'high');
    });
    this.qualityBtn.dataset.enabled = String(initialQuality === 'high');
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
    fps: number,
  ): void {
    this.scoreEl.textContent = tricks.score.toLocaleString();
    const comboDisplay = tricks.combo > 0 ? `×${tricks.combo}` : '×0';
    this.comboBestEl.textContent = `${comboDisplay} · ${tricks.highScore.toLocaleString()}`;
    this.flipsEl.textContent = `${tricks.totalFlips}`;

    this.speedEl.textContent = `${state.speedKmh.toFixed(0)} km/h`;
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

    if (tricks.toast) {
      this.toastEl.textContent = tricks.toast.text;
      this.toastEl.dataset.kind = tricks.toast.kind;
      this.toastEl.dataset.visible = 'true';
    } else {
      this.toastEl.dataset.visible = 'false';
    }
  }

  dispose(): void {
    this.root.remove();
  }
}
