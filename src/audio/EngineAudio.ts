/**
 * Procedural Web Audio synthesizer for dirt-bike exhaust note and hard landing impacts.
 * Lazily unlocks on first user gesture and mutes cleanly when the tab is hidden.
 */
export class EngineAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private oscPrimary: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private enabled = true;
  private unlocked = false;
  private hidden = document.hidden;

  private readonly onFirstGesture = (): void => {
    this.unlock();
  };

  private readonly onVisibilityChange = (): void => {
    this.hidden = document.hidden;
    this.applyMasterGain();
  };

  constructor() {
    window.addEventListener('pointerdown', this.onFirstGesture, { passive: true });
    window.addEventListener('keydown', this.onFirstGesture, { passive: true });
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  private ensureContext(): boolean {
    if (this.ctx) return true;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    const ctx = new AudioCtx();
    const masterGain = ctx.createGain();
    masterGain.gain.value = 0;
    masterGain.connect(ctx.destination);

    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 260;
    engineFilter.Q.value = 3.2;

    const engineGain = ctx.createGain();
    engineGain.gain.value = 0.08;
    engineFilter.connect(engineGain);
    engineGain.connect(masterGain);

    // Dual-oscillator single-cylinder dirt-bike thump + raspy overtone
    const oscPrimary = ctx.createOscillator();
    oscPrimary.type = 'sawtooth';
    oscPrimary.frequency.value = 55;
    oscPrimary.connect(engineFilter);
    oscPrimary.start();

    const oscSub = ctx.createOscillator();
    oscSub.type = 'triangle';
    oscSub.frequency.value = 27.5;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.55;
    oscSub.connect(subGain);
    subGain.connect(engineFilter);
    oscSub.start();

    // Pre-generate 0.3s white noise buffer for filtered landing impacts
    const sampleCount = Math.floor(ctx.sampleRate * 0.3);
    const noiseBuffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    this.ctx = ctx;
    this.masterGain = masterGain;
    this.engineGain = engineGain;
    this.engineFilter = engineFilter;
    this.oscPrimary = oscPrimary;
    this.oscSub = oscSub;
    this.noiseBuffer = noiseBuffer;
    return true;
  }

  unlock(): void {
    if (!this.ensureContext() || !this.ctx) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.unlocked = true;
    this.applyMasterGain();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    if (this.enabled && !this.unlocked) {
      this.unlock();
    }
    this.applyMasterGain();
    return this.enabled;
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.enabled && this.unlocked && !this.hidden ? 0.32 : 0;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
  }

  update(speedMs: number, throttle: number, grounded: boolean): void {
    if (!this.ctx || !this.oscPrimary || !this.oscSub || !this.engineFilter || !this.engineGain) {
      return;
    }

    const now = this.ctx.currentTime;
    const speedNorm = Math.min(Math.max(speedMs / 28, 0), 1);
    const load = grounded ? throttle : throttle * 0.85;

    // RPM curve: crisp idle ~54 Hz climbing to ~175 Hz at top speed + throttle flare
    const baseFreq = 54 + speedNorm * 105 + load * 26;
    const flutter = Math.sin(now * 28) * (1.2 + load * 2.5);

    this.oscPrimary.frequency.setTargetAtTime(baseFreq + flutter, now, 0.045);
    this.oscSub.frequency.setTargetAtTime((baseFreq + flutter) * 0.5, now, 0.045);

    const cutoff = 220 + speedNorm * 580 + load * 420;
    this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.05);

    const vol = this.hidden ? 0 : 0.14 + speedNorm * 0.16 + load * 0.18;
    this.engineGain.gain.setTargetAtTime(vol, now, 0.05);
  }

  playHardLanding(impactSpeed: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    if (!this.enabled || !this.unlocked || this.hidden) return;

    const now = this.ctx.currentTime;
    const intensity = Math.min(Math.max((impactSpeed - 4) / 10, 0.25), 1.0);

    // Low suspension thud
    const thudOsc = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thudOsc.type = 'sine';
    thudOsc.frequency.setValueAtTime(115, now);
    thudOsc.frequency.exponentialRampToValueAtTime(36, now + 0.14);

    thudGain.gain.setValueAtTime(0.45 * intensity, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    thudOsc.connect(thudGain);
    thudGain.connect(this.masterGain);
    thudOsc.start(now);
    thudOsc.stop(now + 0.17);

    // Short filtered dirt/chassis noise crunch
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420 + intensity * 300, now);
    filter.Q.value = 1.6;

    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(0.28 * intensity, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.2);
  }

  dispose(): void {
    window.removeEventListener('pointerdown', this.onFirstGesture);
    window.removeEventListener('keydown', this.onFirstGesture);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
