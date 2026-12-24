const MUTE_STORAGE_KEY = 'lakbay3d_muted';

export class SoundFX {
  private ctx: AudioContext | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private suspended = false;
  private lastHornTime = 0;
  public enabled = true;

  constructor() {
    try {
      if (localStorage.getItem(MUTE_STORAGE_KEY) === '1') {
        this.enabled = false;
      }
    } catch {
      // Ignore storage errors
    }
  }

  public setEnabled(next: boolean): boolean {
    this.enabled = next;
    try {
      localStorage.setItem(MUTE_STORAGE_KEY, next ? '0' : '1');
    } catch {
      // Ignore storage errors
    }
    if (!next && this.engineGain && this.ctx) {
      this.engineGain.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.04);
    }
    if (next && !this.suspended && this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.enabled;
  }

  public setSuspended(paused: boolean): void {
    this.suspended = paused;
    if (!this.ctx) return;
    if (paused) {
      if (this.engineGain) {
        this.engineGain.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.02);
      }
      if (this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    } else if (this.enabled && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private ensureCtx(): AudioContext | null {
    if (!this.enabled || this.suspended) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /** Classic dual-tone jeepney / car horn (throttled to prevent overlapping oscillator stacks) */
  public playHorn(isJeepney = true): void {
    const nowMs = performance.now();
    if (nowMs - this.lastHornTime < 260) return;
    this.lastHornTime = nowMs;

    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime;
    const freqs = isJeepney ? [370, 466, 554] : [410, 515];

    for (const freq of freqs) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isJeepney ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, now);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.055, now + 0.03);
      gain.gain.setValueAtTime(0.055, now + 0.22);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.34);
    }
  }

  /** Pleasant chime when discovering a real landmark */
  public playDiscovery(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.08;
      osc.frequency.setValueAtTime(freq, t);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.08, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }

  /** Subtle pitch-modulated motor hum while driving (activates after first user interaction) */
  public updateEngine(speedKmh: number, isDriving: boolean): void {
    if (!this.enabled || this.suspended || !isDriving || !this.ctx || this.ctx.state !== 'running') {
      if (this.engineGain && this.ctx) {
        this.engineGain.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.06);
      }
      return;
    }

    if (!this.engineOsc || !this.engineGain) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = 55;
      filter.type = 'lowpass';
      filter.frequency.value = 210;
      gain.gain.value = 0;

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      this.engineOsc = osc;
      this.engineGain = gain;
    }

    const now = this.ctx.currentTime;
    const clamped = Math.min(140, Math.max(0, speedKmh));
    const targetFreq = 48 + clamped * 1.15;
    const targetVol = clamped > 1 ? 0.016 + (clamped / 140) * 0.022 : 0.006;
    this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.06);
    this.engineGain.gain.setTargetAtTime(targetVol, now, 0.08);
  }

  public unlock(): void {
    this.ensureCtx();
  }
}
