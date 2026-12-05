/** Xếp hình sounds: a tiny WebAudio synth; follows the arena's mute toggle (same origin). */
const ctx = new AudioContext();
const out = ctx.createGain();
out.gain.value = 0.35;
out.connect(ctx.destination);

const on = (): boolean => {
  if (localStorage.getItem('arena.muted') === '1') return false;
  if (ctx.state === 'suspended') void ctx.resume();
  return true;
};

function tone(freq: number, dur: number, type: OscillatorType, vol: number, delay = 0): void {
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  /** Cardboard tick when a piece is picked up. */
  pick: () => on() && tone(320, 0.05, 'triangle', 0.08),
  /** Two pieces lock together. */
  snap: () => on() && (tone(180, 0.06, 'square', 0.06), tone(880, 0.12, 'sine', 0.12, 0.03), tone(1320, 0.14, 'sine', 0.08, 0.07)),
  win: () => on() && [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, 0.3, 'triangle', 0.14, i * 0.09)),
};
