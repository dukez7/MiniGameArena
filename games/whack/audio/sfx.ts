/** Rat Smash sounds: CC0 files for the hits, a tiny WebAudio synth for the rest (and as the fallback). */
import { clip, preload } from '../../shared/clip.ts';

/** File prefix per weapon, indexed like BROOM / NEWSPAPER / SLIPPER in render/art.ts; BAT and HAMMER are synthesized. */
const WEAPONS = ['broom', 'paper', 'slipper'];
const BAT = 3;

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted = localStorage.getItem('whack.muted') === '1';
  /** The weapon this round (see WEAPONS): hits and misses sound like it. */
  weapon = 0;

  private ensure(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.35;
      this.master.connect(this.ctx.destination);
      this.noiseBuf = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.6, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      preload(this.ctx, ['boom', 'boom-big', 'boom-chain1', 'boom-chain2', 'boom-chain3', 'boom-chain4', ...WEAPONS.flatMap((w) => [`${w}-hit`, `${w}-miss`])]);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  toggle(): boolean {
    this.muted = !this.muted;
    localStorage.setItem('whack.muted', this.muted ? '1' : '0');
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
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Filtered noise burst: thuds, dust and explosions. */
  private noise(dur: number, vol: number, freq: number, delay = 0): void {
    const ctx = this.ensure();
    if (!ctx || !this.master || !this.noiseBuf) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(60, freq / 6), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  /** A rat pops up. */
  pop(): void {
    this.tone(520, 0.07, 'sine', 0.12, 0, 880);
  }

  /** A rat is smashed: thwack plus a squeak. */
  hit(): void {
    if (this.weapon >= WEAPONS.length) {
      if (!this.ensure()) return;
      if (this.weapon === BAT) {
        // Hollow wooden crack.
        this.noise(0.05, 0.8, 3200);
        this.tone(620, 0.09, 'triangle', 0.45, 0, 380);
        this.tone(260, 0.14, 'sine', 0.3, 0.01, 180);
      } else {
        // Fat rubbery bonk.
        this.tone(220, 0.16, 'sine', 0.55, 0, 90);
        this.tone(440, 0.08, 'triangle', 0.2, 0, 300);
        this.noise(0.06, 0.4, 900);
      }
      this.tone(1400, 0.1, 'square', 0.08, 0.05, 2100);
      return;
    }
    if (this.ensure() && clip(this.ctx!, this.master!, `${WEAPONS[this.weapon]}-hit`, 2.5)) {
      this.tone(1400, 0.1, 'square', 0.08, 0.05, 2100);
      return;
    }
    this.noise(0.12, 0.7, 2400);
    this.tone(140, 0.12, 'triangle', 0.4, 0, 70);
    this.tone(1400, 0.1, 'square', 0.08, 0.05, 2100);
  }

  /** The weapon hits the ground. */
  miss(): void {
    if (this.weapon >= WEAPONS.length) {
      if (!this.ensure()) return;
      if (this.weapon === BAT) {
        this.noise(0.08, 0.5, 1600);
        this.tone(180, 0.1, 'triangle', 0.25, 0, 120);
      } else {
        this.tone(150, 0.14, 'sine', 0.4, 0, 70);
        this.noise(0.1, 0.35, 500);
      }
      return;
    }
    if (this.ensure() && clip(this.ctx!, this.master!, `${WEAPONS[this.weapon]}-miss`, 2.5)) return;
    this.noise(0.16, 0.45, 700);
    this.tone(110, 0.14, 'sine', 0.25, 0, 60);
  }

  /** A bomb goes off. */
  boom(): void {
    if (this.ensure() && clip(this.ctx!, this.master!, 'boom', 2.8)) return;
    this.noise(0.55, 1, 1800);
    this.tone(90, 0.5, 'sawtooth', 0.3, 0, 35);
  }

  /** The first bomb of a chain (hard): deeper and longer than a lone one. */
  bigBoom(): void {
    if (this.ensure() && clip(this.ctx!, this.master!, 'boom-big', 3)) return;
    this.noise(0.8, 1, 1500);
    this.tone(60, 0.7, 'sawtooth', 0.35, 0, 25);
  }

  /** The `k`-th bomb set off by another one (hard): a different crackle each, so a chain rolls. */
  chainBoom(k: number): void {
    if (this.ensure() && clip(this.ctx!, this.master!, `boom-chain${((k - 1) % 4) + 1}`, 2.5)) return;
    this.noise(0.4, 0.9, 1400);
    this.tone(70, 0.4, 'sawtooth', 0.25, 0, 30);
  }

  /** Juejue pops up: a sparkly chime. */
  chime(): void {
    [1319, 1760, 2093, 2637].forEach((f, i) => this.tone(f, 0.18, 'sine', 0.14, i * 0.05));
  }

  /** Juejue is smashed: the hit plus a bright arpeggio. */
  gold(): void {
    this.hit();
    [784, 1047, 1319, 1568].forEach((f, i) => this.tone(f, 0.2, 'triangle', 0.16, 0.06 + i * 0.06));
  }

  win(): void {
    [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.24, 'triangle', 0.18, i * 0.08));
  }
}

export const sfx = new Sfx();
