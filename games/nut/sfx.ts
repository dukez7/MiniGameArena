/** Nut Sort sounds: a tiny WebAudio synth (metal clicks and clinks); follows the arena's mute toggle (same origin). */
const ctx = new AudioContext();
const out = ctx.createGain();
out.gain.value = 0.35;
out.connect(ctx.destination);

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
  g.gain.exponentialRampToValueAtTime(vol, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

/** Metal on metal: two inharmonic partials that ring briefly. */
const clink = (pitch: number, vol: number, delay: number) => {
  tone(pitch, 0.16, 'sine', vol, delay);
  tone(pitch * 2.76, 0.09, 'sine', vol * 0.5, delay);
};

/** Thread ratchet: quick clicks rising (unscrewing) or falling (screwing in). */
const ratchet = (n: number, from: number, step: number, delay = 0) => {
  for (let i = 0; i < n; i++) tone(from + i * step, 0.025, 'square', 0.05, delay + i * 0.035);
};

/** Nuts land at FLY + SCREW_IN after a transfer starts (render/animate.ts). */
const LAND = 0.46;

export const sfx = {
  lift: () => on() && ratchet(4, 900, 120),
  drop: () => on() && (ratchet(3, 1100, -120), clink(1700, 0.1, 0.18)),
  deny: () => on() && (tone(160, 0.16, 'square', 0.08, 0, 110), tone(170, 0.16, 'square', 0.06, 0.02, 115)),
  move: (count: number) => {
    if (!on()) return;
    tone(500, 0.2, 'triangle', 0.05, 0, 1000);
    ratchet(3, 1200, -100, LAND - 0.12);
    for (let i = 0; i < count; i++) clink(1900 - i * 120, 0.14, LAND + i * 0.05);
  },
  complete: () => on() && [1047, 1319, 1568, 2093].forEach((f, i) => clink(f, 0.12, LAND + 0.05 + i * 0.07)),
  win: () => on() && [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, 0.3, 'triangle', 0.14, LAND + 0.3 + i * 0.09)),
  undo: () => on() && ratchet(3, 700, 80),
};
