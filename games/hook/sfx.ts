/** Gold Claw sounds: small WebAudio synth blips; follows the arena's mute toggle (same origin). */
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

/** Filtered noise burst; `sweepTo` slides the filter (a whoosh). */
function noise(dur: number, vol: number, type: BiquadFilterType = 'lowpass', freq = 900, sweepTo?: number, delay = 0): void {
  if (!on()) return;
  const t = ctx.currentTime + delay;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
  const src = ctx.createBufferSource();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  src.buffer = buf;
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
  g.gain.value = vol;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(t);
}

export const sfx = {
  fire: () => {
    noise(0.22, 0.18, 'bandpass', 600, 2400);
    tone(420, 0.1, 'triangle', 0.04, 0, 220);
  },
  /** One click of the winch; heavier loads click lower. */
  reel: (heavy: boolean) => tone(heavy ? 150 : 260, 0.025, 'square', 0.025),
  /** The claw comes back empty. */
  clank: () => {
    tone(880, 0.08, 'square', 0.04, 0, 600);
    tone(1320, 0.12, 'triangle', 0.03, 0.03);
  },
  grabGold: () => {
    tone(1568, 0.07, 'square', 0.04);
    tone(2093, 0.12, 'triangle', 0.05, 0.05);
  },
  grabGem: () => [2093, 2637, 3136].forEach((f, i) => tone(f, 0.18, 'sine', 0.06, i * 0.045)),
  grabRock: () => {
    noise(0.18, 0.35, 'lowpass', 400);
    tone(110, 0.15, 'square', 0.06, 0, 70);
  },
  squeak: () => {
    tone(1200, 0.07, 'sine', 0.07, 0, 1900);
    tone(1300, 0.08, 'sine', 0.06, 0.09, 2100);
  },
  /** Shears snap, then the freed line twangs as it whips back. */
  cut: () => {
    noise(0.06, 0.3, 'highpass', 4000);
    tone(2600, 0.03, 'square', 0.05, 0.01);
    tone(520, 0.35, 'sawtooth', 0.05, 0.05, 140);
  },
  /** Coins dropping into the score: more points, more coins. */
  score: (pts: number) => {
    const n = Math.min(5, 1 + Math.floor(pts / 2));
    for (let i = 0; i < n; i++) tone([1319, 1568, 1760, 2093, 2349][i], 0.1, 'triangle', 0.08, i * 0.06);
  },
  rock: () => tone(140, 0.12, 'square', 0.06, 0, 90),
  /** One blast; chained TNT calls it again with a delay, each a little deeper. */
  boom: (delay = 0, link = 0) => {
    noise(0.9, 0.7 - link * 0.08, 'lowpass', 1400 - link * 150, 120, delay);
    tone(70 - link * 6, 0.6, 'sawtooth', 0.14, delay, 28);
    noise(0.4, 0.25, 'highpass', 3000, 800, delay + 0.05);
  },
  /** The winch labours under the slow: a low groan of the motor. */
  strain: () => {
    tone(70, 0.45, 'sawtooth', 0.05, 0, 55);
    tone(105, 0.3, 'square', 0.02, 0.1, 90);
  },
  /** The swing speeds up for the last seconds: a two-tone alarm. */
  alarm: () => [880, 660, 880, 660].forEach((f, i) => tone(f, 0.12, 'square', 0.06, i * 0.14)),
  /** A chest on the hook: something rattles inside. */
  rattle: () => [0, 0.05, 0.11].forEach((d, i) => tone(900 + i * 140, 0.04, 'square', 0.04, d)),
  /** The chest opens on jewels. */
  treasure: () => {
    noise(0.15, 0.2, 'bandpass', 900);
    [1047, 1319, 1568, 2093, 2637].forEach((f, i) => tone(f, 0.25, 'triangle', 0.09, 0.08 + i * 0.07));
    tone(3136, 0.6, 'sine', 0.05, 0.5);
  },
  /** The chest opens on a skull: a creak and a falling, wobbling moan. */
  spooky: () => {
    tone(180, 0.25, 'sawtooth', 0.04, 0, 120);
    tone(420, 0.9, 'sine', 0.08, 0.2, 140);
    tone(415, 0.9, 'triangle', 0.05, 0.25, 130);
  },
  /** The winch gets its speed back. */
  recover: () => tone(220, 0.35, 'sawtooth', 0.05, 0, 880),
  goal: () => {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'triangle', 0.12, i * 0.09));
    tone(1568, 0.5, 'sine', 0.08, 0.4);
  },
};
