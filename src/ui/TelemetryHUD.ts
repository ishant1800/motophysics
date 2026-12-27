import type { BikeState } from '../physics/BikeController.ts';
import type { CheckpointState } from '../physics/PhysicsWorld.ts';

export class TelemetryHUD {
  private readonly root: HTMLDivElement;
  private readonly speedEl: HTMLElement;
  private readonly pitchEl: HTMLElement;
  private readonly airtimeEl: HTMLElement;
  private readonly checkpointEl: HTMLElement;
  private readonly fpsEl: HTMLElement;
  private readonly frontFill: HTMLElement;
  private readonly rearFill: HTMLElement;
  private readonly frontVal: HTMLElement;
  private readonly rearVal: HTMLElement;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.innerHTML = `
      <div class="hud-panel">
        <div class="hud-title">MOTOPHYSICS</div>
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
    this.fpsEl = this.query('fps');
    this.frontFill = this.query('frontFill');
    this.rearFill = this.query('rearFill');
    this.frontVal = this.query('frontVal');
    this.rearVal = this.query('rearVal');
  }

  private query(field: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(`[data-field="${field}"]`);
    if (!el) {
      throw new Error(`Missing HUD element: ${field}`);
    }
    return el;
  }

  update(state: BikeState, checkpoint: CheckpointState, fps: number): void {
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
  }

  dispose(): void {
    this.root.remove();
  }
}
