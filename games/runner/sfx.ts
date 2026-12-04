/** Neon Runner sounds: CC0 files with a WebAudio synth fallback; follows the arena's mute toggle (same origin). */
import { clip, preload } from '../shared/clip.ts';

const ctx = new AudioContext();
preload(ctx, ['jump', 'orb', 'crash', 'goal']);

const on = (): boolean => {
  if (localStorage.getItem('arena.muted') === '1') return false;
  if (ctx.state === 'suspended') void ctx.resume();
  return true;
};

function tone(freq: number, dur: number, type: OscillatorType, vol: number, delay = 0, slideTo?: number): void {
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

/** Plays the file `name`, else the synth `fallback`. */
const play = (name: string, vol: number, fallback: () => void) => () => {
  if (on() && !clip(ctx, ctx.destination, name, vol)) fallback();
};

export const sfx = {
  jump: play('jump', 0.5, () => tone(330, 0.16, 'square', 0.06, 0, 660)),
  orb: play('orb', 0.6, () => [988, 1319].forEach((f, i) => tone(f, 0.12, 'triangle', 0.12, i * 0.06))),
  crash: play('crash', 0.8, () => {
    tone(220, 0.45, 'sawtooth', 0.12, 0, 40);
    tone(90, 0.3, 'square', 0.08, 0.05, 30);
  }),
  goal: play('goal', 0.8, () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.24, 'triangle', 0.14, i * 0.08))),
};
