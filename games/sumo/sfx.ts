/** Neon Bumpers sounds: a tiny WebAudio synth, plus a CC0 file for the bomb blast; follows the arena's mute toggle (same origin). */
import { clip, preload } from '../shared/clip.ts';

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  muted = localStorage.getItem('sumo.muted') === '1';

  private ensure(): AudioContext | null {
    if (this.muted || localStorage.getItem('arena.muted') === '1') return null;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.3;
      this.master.connect(this.ctx.destination);
      this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.5, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      preload(this.ctx, ['boom-big']);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  /** Browsers start audio only after a gesture. */
  unlock(): void {
    this.ensure();
  }

  toggle(): boolean {
    this.muted = !this.muted;
    localStorage.setItem('sumo.muted', this.muted ? '1' : '0');
    return this.muted;
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, delay = 0, slideTo?: number): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur);
  }

  private hiss(dur: number, vol: number, freq: number, q = 1): void {
    const ctx = this.ensure();
    if (!ctx || !this.master || !this.noise) return;
    const t = ctx.currentTime;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(freq * 2.5, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(t);
    s.stop(t + dur);
  }

  dash(): void {
    this.hiss(0.22, 0.5, 600, 0.8);
    this.tone(220, 0.18, 'triangle', 0.15, 0, 440);
  }

  hit(strong: boolean): void {
    this.tone(strong ? 120 : 180, strong ? 0.22 : 0.12, 'sine', strong ? 0.6 : 0.35, 0, 60);
    this.hiss(0.08, strong ? 0.4 : 0.2, 1800, 2);
  }

  fall(): void {
    this.tone(520, 0.6, 'sawtooth', 0.12, 0, 60);
    this.hiss(0.35, 0.25, 300, 0.7);
  }

  land(): void {
    this.tone(160, 0.14, 'sine', 0.35, 0, 70);
  }

  /** A vacuum bomb starting to pull: a long falling whoosh. */
  suck(): void {
    this.tone(700, 1.6, 'sawtooth', 0.06, 0, 90);
    this.hiss(1.2, 0.3, 2200, 0.6);
  }

  /** A resting bomb's fuse: a soft blip, higher and sharper in its last moments. */
  tick(hot: boolean): void {
    this.tone(hot ? 1320 : 880, hot ? 0.05 : 0.07, 'square', hot ? 0.1 : 0.06);
  }

  kick(): void {
    this.tone(240, 0.1, 'triangle', 0.4, 0, 110);
    this.hiss(0.06, 0.25, 2400, 3);
  }

  /** This player knocked someone off. */
  ko(): void {
    this.tone(988, 0.12, 'square', 0.12);
    this.tone(1319, 0.28, 'square', 0.12, 0.09);
  }

  /** This player fell. */
  out(): void {
    [392, 330, 262].forEach((f, i) => this.tone(f, 0.3, 'triangle', 0.2, i * 0.16));
    this.tone(131, 0.7, 'sine', 0.3, 0.45);
  }

  boom(): void {
    const ctx = this.ensure();
    if (ctx && this.master && clip(ctx, this.master, 'boom-big', 0.9)) {
      this.tone(70, 0.6, 'sine', 0.6, 0, 30);
      return;
    }
    this.tone(90, 0.7, 'sine', 0.8, 0, 30);
    this.tone(300, 0.4, 'square', 0.12, 0, 40);
    this.hiss(0.6, 0.7, 200, 0.6);
  }

  win(): void {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.35, 'triangle', 0.22, i * 0.11));
    this.tone(1568, 0.6, 'sine', 0.12, 0.45);
  }
}

export const sfx = new Sfx();
