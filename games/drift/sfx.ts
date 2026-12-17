/** Sunset Drift sounds and music: WebAudio synth; follows the arena's mute toggle and music volume (same origin). */
const ctx = new AudioContext();
const master = ctx.createGain();
master.connect(ctx.destination);
const musicBus = ctx.createGain();
musicBus.connect(master);

const isMuted = () => localStorage.getItem('arena.muted') === '1';
const musicVol = () => {
  const v = Number(localStorage.getItem('arena.bgmVol') ?? 0.1);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.1;
};
function levels(): void {
  master.gain.setTargetAtTime(isMuted() ? 0 : 1, ctx.currentTime, 0.05);
  musicBus.gain.setTargetAtTime(musicVol() * 1.4, ctx.currentTime, 0.1);
}
levels();
// The arena's mute button and music slider live in the parent page.
window.addEventListener('storage', (e) => (e.key === 'arena.muted' || e.key === 'arena.bgmVol') && levels());
const wake = () => ctx.state === 'suspended' && void ctx.resume();
addEventListener('pointerdown', wake);
addEventListener('keydown', wake);

function tone(freq: number, dur: number, type: OscillatorType, vol: number, delay = 0, slideTo?: number, dest: AudioNode = master): void {
  if (isMuted()) return;
  wake();
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(t + dur + 0.02);
}

const noiseBuf = (() => {
  const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
})();
/** A looping noise source through a band-pass: tyre squeal and gravel. */
function noiseLoop(freq: number, q: number) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  s.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.value = 0;
  s.connect(f).connect(g).connect(master);
  s.start();
  return { f, g };
}
function burst(dur: number, freq: number, vol: number): void {
  if (isMuted()) return;
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = freq;
  const g = ctx.createGain();
  const t = ctx.currentTime;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(master);
  s.start(t, Math.random() * 0.5);
  s.stop(t + dur);
}

let loops: { squeal: ReturnType<typeof noiseLoop>; gravel: ReturnType<typeof noiseLoop> } | null = null;

// ---------------------------------------------------------------- music
/** Sunset groove: Fmaj7 Em7 Dm7 Cmaj7 at 92 bpm, soft kick and hats, electric-piano chords, round bass. */
const BEAT = 60 / 92;
const CHORDS = [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]];
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
let musicTimer = 0;
let nextAt = 0;
let step = 0;
function kick(at: number): void {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.setValueAtTime(120, at);
  o.frequency.exponentialRampToValueAtTime(45, at + 0.18);
  g.gain.setValueAtTime(0.5, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
  o.connect(g).connect(musicBus);
  o.start(at);
  o.stop(at + 0.32);
}
function hat(at: number, vol: number): void {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 7000;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
  s.connect(f).connect(g).connect(musicBus);
  s.start(at, Math.random() * 0.5);
  s.stop(at + 0.06);
}
function keyNote(m: number, at: number, dur: number, vol: number, type: OscillatorType = 'sine'): void {
  const o = ctx.createOscillator();
  const o2 = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o2.type = 'sine';
  o.frequency.value = hz(m);
  o2.frequency.value = hz(m) * 2.005;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.015);
  g.gain.exponentialRampToValueAtTime(vol * 0.3, at + 0.4);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  const g2 = ctx.createGain();
  g2.gain.value = 0.25;
  o.connect(g);
  o2.connect(g2).connect(g);
  g.connect(musicBus);
  o.start(at);
  o2.start(at);
  o.stop(at + dur + 0.05);
  o2.stop(at + dur + 0.05);
}
function schedule(): void {
  nextAt = Math.max(nextAt, ctx.currentTime);
  while (nextAt < ctx.currentTime + 0.3) {
    const bar = Math.floor(step / 8);
    const chord = CHORDS[bar % 4];
    const s = step % 8;
    const e = BEAT / 2;
    if (s === 0 || s === 5) kick(nextAt);
    hat(nextAt, s % 2 ? 0.05 : 0.025);
    if (s === 0 || s === 3 || s === 6) keyNote(chord[0] - 24, nextAt, e * (s === 6 ? 2 : 3), 0.16, 'triangle');
    if (s === 0) for (const m of chord) keyNote(m, nextAt, e * 7, 0.035);
    if (s === 4) for (const m of chord.slice(1)) keyNote(m + 12, nextAt, e * 3, 0.018);
    nextAt += e;
    step++;
  }
}

export const sfx = {
  /** The page's music on or off (the arena pauses its own loop during a race). */
  music(on: boolean): void {
    if (on && !musicTimer) {
      wake();
      nextAt = ctx.currentTime + 0.1;
      musicTimer = window.setInterval(schedule, 100);
    } else if (!on && musicTimer) {
      clearInterval(musicTimer);
      musicTimer = 0;
    }
  },
  /** Tyre squeal and gravel, every frame: `v` 0..1+ of top speed; `off` silences both (stopped, finished). */
  drive(v: number, drifting: boolean, offroad: boolean, off: boolean): void {
    if (!loops) {
      if (off) return;
      loops = { squeal: noiseLoop(2400, 6), gravel: noiseLoop(500, 0.8) };
    }
    const t = ctx.currentTime;
    const L = loops;
    L.squeal.g.gain.setTargetAtTime(off || !drifting ? 0 : 0.03 * Math.min(1, v), t, 0.06);
    L.squeal.f.frequency.setTargetAtTime(2000 + v * 800, t, 0.1);
    L.gravel.g.gain.setTargetAtTime(off || !offroad ? 0 : 0.06 * Math.min(1, v * 1.5), t, 0.06);
  },
  boost: () => {
    tone(220, 0.45, 'sawtooth', 0.06, 0, 880);
    tone(440, 0.35, 'triangle', 0.05, 0.05, 1320);
    burst(0.5, 1800, 0.12);
  },
  charge: (lv: number) => tone([0, 660, 880, 1175][lv], 0.12, 'triangle', 0.07),
  wall: () => {
    tone(120, 0.15, 'square', 0.08, 0, 60);
    burst(0.15, 900, 0.2);
  },
  jump: () => tone(300, 0.3, 'triangle', 0.07, 0, 700),
  land: () => {
    tone(90, 0.18, 'sine', 0.12, 0, 45);
    burst(0.2, 600, 0.16);
  },
  roll: () => tone(900 + Math.random() * 300, 0.04, 'square', 0.025),
  item: () => [784, 1047, 1319].forEach((f, i) => tone(f, 0.12, 'triangle', 0.08, i * 0.05)),
  use: () => tone(520, 0.18, 'triangle', 0.08, 0, 260),
  missile: () => {
    tone(300, 0.9, 'sawtooth', 0.04, 0, 1200);
    burst(0.6, 2500, 0.1);
  },
  warn: () => {
    tone(1200, 0.09, 'square', 0.05);
    tone(1200, 0.09, 'square', 0.05, 0.14);
  },
  hit: () => {
    burst(0.5, 1200, 0.35);
    tone(160, 0.5, 'sawtooth', 0.1, 0, 50);
    tone(600, 0.3, 'triangle', 0.05, 0.05, 150);
  },
  block: () => tone(1500, 0.25, 'sine', 0.09, 0, 700),
  crate: () => {
    burst(0.25, 1500, 0.3);
    tone(240, 0.12, 'square', 0.07, 0, 90);
  },
  lap: () => [659, 988].forEach((f, i) => tone(f, 0.16, 'triangle', 0.1, i * 0.09)),
  goal: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.24, 'triangle', 0.12, i * 0.08)),
  warp: () => {
    tone(1600, 0.35, 'sine', 0.07, 0, 200);
    tone(200, 0.4, 'sine', 0.06, 0.12, 1800);
  },
  freeze: () => {
    tone(2400, 0.5, 'sine', 0.05, 0, 3200);
    [1760, 2093, 2637].forEach((f, i) => tone(f, 0.3, 'triangle', 0.04, 0.05 + i * 0.06));
  },
  hole: () => tone(180, 1.2, 'sine', 0.1, 0, 40),
  wave: () => {
    burst(0.7, 700, 0.25);
    tone(140, 0.6, 'sine', 0.12, 0, 50);
  },
  lost: () => tone(700, 1.6, 'sine', 0.07, 0, 90),
  respawn: () => [523, 784, 1047].forEach((f, i) => tone(f, 0.18, 'sine', 0.07, i * 0.07)),
  meteor: () => {
    burst(0.9, 500, 0.35);
    tone(90, 0.8, 'sine', 0.14, 0, 35);
  },
};
