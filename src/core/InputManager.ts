export interface InputState {
  throttle: number;
  brake: number;
  steer: number;
  rearBrake: boolean;
  resetPressed: boolean;
  restartPressed: boolean;
}

const PREVENT_DEFAULT_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

export class InputManager {
  private readonly held = new Set<string>();
  private resetQueued = false;
  private restartQueued = false;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (PREVENT_DEFAULT_KEYS.has(event.code)) {
      event.preventDefault();
    }

    if (event.code === 'KeyR' && !event.repeat) {
      if (event.shiftKey) {
        this.restartQueued = true;
      } else {
        this.resetQueued = true;
      }
    }

    this.held.add(event.code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.held.delete(event.code);
  };

  private readonly onBlur = (): void => {
    this.held.clear();
  };

  constructor() {
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  sample(): InputState {
    const throttle =
      this.held.has('KeyW') || this.held.has('ArrowUp') ? 1 : 0;
    const brake =
      this.held.has('KeyS') || this.held.has('ArrowDown') ? 1 : 0;

    let steer = 0;
    if (this.held.has('KeyA') || this.held.has('ArrowLeft')) steer += 1;
    if (this.held.has('KeyD') || this.held.has('ArrowRight')) steer -= 1;

    const rearBrake = this.held.has('Space');
    const resetPressed = this.resetQueued;
    const restartPressed = this.restartQueued;
    this.resetQueued = false;
    this.restartQueued = false;

    return { throttle, brake, steer, rearBrake, resetPressed, restartPressed };
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }
}
