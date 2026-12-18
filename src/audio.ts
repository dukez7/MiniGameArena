/** Arena sounds: countdown beeps and a background loop. WebAudio synth, so no files are needed. */
const KEY = 'arena.muted';
let ctx: AudioContext | null = null;
let out: GainNode | null = null;
/** Music only, under `out` (which the mute toggle silences along with the beeps). */
let musicOut: GainNode | null = null;
export let muted = localStorage.getItem(KEY) === '1';
// New key: the slider's scale changed (100% is now the quiet default), so old saved values must not carry over.
const VOL_KEY = 'arena.musicVol';
const savedVol = Number(localStorage.getItem(VOL_KEY) ?? 1);
/** Music slider, 0..1 (default 100%). */
export let musicVol = Number.isFinite(savedVol) ? Math.min(1, Math.max(0, savedVol)) : 1;
/** Real music level at 100% on the slider. */
const MUSIC_MAX = 0.05;

function audio(): AudioContext | null {
  if (!ctx) {
    ctx = new AudioContext();
    out = ctx.createGain();
    out.gain.value = muted ? 0 : 1;
    out.connect(ctx.destination);
    musicOut = ctx.createGain();
    musicOut.gain.value = musicVol * MUSIC_MAX;
    musicOut.connect(out);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}
// Browsers only start audio after a user gesture: retry on each tap or key until it plays.
const unlock = () => {
  audio();
  if (wanted && !muted && file?.paused) void file.play().catch(() => {});
};
addEventListener('pointerdown', unlock);
addEventListener('keydown', unlock);

function note(freq: number, at: number, dur: number, type: OscillatorType, vol: number, cutoff = 0, dest = out): void {
  if (!ctx || !dest) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  let node: AudioNode = o;
  if (cutoff) {
    const f = ctx.createBiquadFilter();
    f.frequency.value = cutoff;
    node = o.connect(f);
  }
  node.connect(g).connect(dest);
  o.start(at);
  o.stop(at + dur + 0.05);
}

/** Countdown beep: `go` is the higher, longer "start" tone; `urgent` for the last seconds of a round. */
export function beep(kind: 'count' | 'go' | 'urgent'): void {
  const c = audio();
  if (!c || muted) return;
  const t = c.currentTime;
  if (kind === 'go') {
    note(880, t, 0.5, 'square', 0.12, 3000);
    note(1320, t, 0.5, 'triangle', 0.12);
  } else if (kind === 'urgent') {
    note(1046, t, 0.12, 'square', 0.1, 2500);
    note(1046, t + 0.15, 0.12, 'square', 0.1, 2500);
  } else note(587, t, 0.18, 'square', 0.12, 2500);
}

// ---------------------------------------------------------------- music
/** Synthwave loop: Am F C G, 104 bpm, bass eighths + arpeggio + pad. */
const BEAT = 60 / 104;
const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // MIDI notes
const hz = (m: number): number => 440 * 2 ** ((m - 69) / 12);
let file: HTMLAudioElement | null = null;
let noFile = false;
let wanted = false;
let timer = 0;
let nextAt = 0;
let step = 0;

function schedule(): void {
  if (!ctx) return;
  nextAt = Math.max(nextAt, ctx.currentTime); // a throttled background tab must not replay missed notes in a burst
  // Queue 0.3 s ahead so timer jitter never makes a gap.
  while (nextAt < ctx.currentTime + 0.3) {
    const chord = CHORDS[Math.floor(step / 16) % 4];
    const s = step % 16;
    const eighth = BEAT / 2;
    note(hz(chord[0] - 24), nextAt, eighth * 0.9, 'sawtooth', 0.05, 500, musicOut);
    if (s % 2 === 0) note(hz(chord[(s / 2) % 3] + 12), nextAt, eighth * 1.6, 'triangle', 0.025, 0, musicOut);
    if (s === 0) for (const m of chord) note(hz(m), nextAt, eighth * 15, 'sawtooth', 0.012, 1200, musicOut);
    nextAt += eighth;
    step++;
  }
}

function play(): void {
  // A real track at public/bgm.mp3 wins over the synth loop.
  if (!file && !noFile) {
    file = new Audio('/bgm.mp3');
    file.loop = true;
    file.volume = musicVol * MUSIC_MAX;
    file.onerror = () => { file = null; noFile = true; synth(); };
  }
  if (file) void file.play().catch(() => {});
  else synth();
}

function synth(): void {
  const c = audio();
  if (!c || timer || !wanted || muted) return;
  nextAt = c.currentTime + 0.05;
  timer = window.setInterval(schedule, 100);
}

function pause(): void {
  file?.pause();
  clearInterval(timer);
  timer = 0;
}

/** Keep the background music on while `on`. */
export function music(on: boolean): void {
  if (on === wanted) return;
  wanted = on;
  if (on && !muted) play();
  else pause();
}

export function setMusicVolume(v: number): void {
  musicVol = v;
  localStorage.setItem(VOL_KEY, String(v));
  if (musicOut) musicOut.gain.value = v * MUSIC_MAX;
  if (file) file.volume = v * MUSIC_MAX;
}

export function toggleMute(): boolean {
  muted = !muted;
  localStorage.setItem(KEY, muted ? '1' : '0');
  if (out) out.gain.value = muted ? 0 : 1;
  if (muted) pause();
  else if (wanted) play();
  return muted;
}
