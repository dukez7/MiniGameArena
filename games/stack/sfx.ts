/** Block Drop sounds: small WebAudio synth blips; follows the arena's mute toggle (same origin). */
const ctx = new AudioContext();

const on = (): boolean => {
  if (localStorage.getItem('arena.muted') === '1') return false;
  if (ctx.state === 'suspended') void ctx.resume();
  return true;
};

function tone(freq: number, dur: number, type: OscillatorType, vol: number, delay = 0, slideTo?: number): void {
  if (!on()) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  move: () => tone(520, 0.04, 'square', 0.025),
  rotate: () => tone(700, 0.06, 'triangle', 0.06, 0, 900),
  land: () => tone(160, 0.09, 'square', 0.06, 0, 90),
  slam: () => tone(240, 0.14, 'sawtooth', 0.08, 0, 60),
  clear: (n: number) => [523, 659, 784, 1047].slice(0, n + 1).forEach((f, i) => tone(f, 0.16, 'triangle', 0.12, i * 0.05)),
  over: () => {
    tone(330, 0.5, 'sawtooth', 0.1, 0, 50);
    tone(110, 0.4, 'square', 0.07, 0.08, 40);
  },
};
