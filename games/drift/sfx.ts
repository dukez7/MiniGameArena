/** Sunset Drift sounds and music: WebAudio synth; follows the arena's mute toggle and music volume (same origin). */
const ctx = new AudioContext();
const master = ctx.createGain();
master.connect(ctx.destination);
const musicBus = ctx.createGain();
musicBus.connect(master);

const isMuted = () => localStorage.getItem('arena.muted') === '1';
const musicVol = () => {
  const v = Number(localStorage.getItem('arena.musicVol') ?? 1);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
};
function levels(): void {
  master.gain.setTargetAtTime(isMuted() ? 0 : 1, ctx.currentTime, 0.05);
  musicBus.gain.setTargetAtTime(musicVol() * 0.07, ctx.currentTime, 0.1);
}
levels();
// The arena's mute button and music slider live in the parent page.
window.addEventListener('storage', (e) => (e.key === 'arena.muted' || e.key === 'arena.musicVol') && levels());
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
export type MapName = 'coast' | 'space';
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
/** A synth race loop per map: four-on-the-floor kick, offbeat hats, a driving bass and a lead pattern over 4 chords. */
const SONGS: Record<MapName, { bpm: number; chords: number[][]; lead: number[]; wave: OscillatorType; cut: number }> = {
  // Bright summer race in A major: A E F#m D.
  coast: { bpm: 148, chords: [[57, 61, 64], [52, 56, 59], [54, 57, 61], [50, 54, 57]], lead: [0, 2, 1, 2, 0, 2, 1, 2, 3, 2, 1, 2, 0, 1, 2, 1], wave: 'square', cut: 2600 },
  // Space run in A minor: Am F C G, a filtered saw arpeggio.
  space: { bpm: 138, chords: [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]], lead: [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1, 2, 3], wave: 'sawtooth', cut: 1800 },
};
let song = SONGS.coast;
let musicTimer = 0;
let nextAt = 0;
let step = 0;
/** A track file per map (public/music/drift-{map}.mp3) wins over the synth loop. CC0 from OpenGameArt: "Sky Blue Street" by MintoDog (coast), "Hyperflight Racing" by cynicmusic (space). */
const tracks = new Map<MapName, AudioBuffer | null>();
let playing: AudioBufferSourceNode | null = null;
function kick(at: number): void {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.setValueAtTime(130, at);
  o.frequency.exponentialRampToValueAtTime(42, at + 0.16);
  g.gain.setValueAtTime(0.55, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.28);
  o.connect(g).connect(musicBus);
  o.start(at);
  o.stop(at + 0.3);
}
function hiss(at: number, vol: number, dur: number, from: number): void {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = from;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  s.connect(f).connect(g).connect(musicBus);
  s.start(at, Math.random() * 0.5);
  s.stop(at + dur + 0.01);
}
function note(m: number, at: number, dur: number, vol: number, type: OscillatorType, cut: number): void {
  const o = ctx.createOscillator();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = hz(m);
  f.type = 'lowpass';
  f.frequency.setValueAtTime(cut, at);
  f.frequency.exponentialRampToValueAtTime(cut * 0.4, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(f).connect(g).connect(musicBus);
  o.start(at);
  o.stop(at + dur + 0.02);
}
function schedule(): void {
  nextAt = Math.max(nextAt, ctx.currentTime);
  const e = 60 / song.bpm / 4;
  while (nextAt < ctx.currentTime + 0.3) {
    const chord = song.chords[Math.floor(step / 16) % 4];
    const s = step % 16;
    if (s % 4 === 0) kick(nextAt);
    if (s % 4 === 2) hiss(nextAt, 0.06, 0.05, 7000);
    if (s === 4 || s === 12) hiss(nextAt, 0.1, 0.14, 1800);
    if (s % 2 === 0) note(chord[0] - 24, nextAt, e * 1.6, 0.16, 'triangle', 900);
    const k = song.lead[s];
    note(chord[k % 3] + (k >= 3 ? 12 : 0) + 12, nextAt, e * 0.9, 0.035, song.wave, song.cut);
    if (s === 0) for (const m of chord) note(m, nextAt, e * 14, 0.025, 'triangle', 2400);
    nextAt += e;
    step++;
  }
}
function loadTrack(map: MapName): void {
  if (tracks.has(map)) return;
  tracks.set(map, null);
  fetch(`/music/drift-${map}.mp3`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
    .then((b) => ctx.decodeAudioData(b))
    .then((b) => {
      tracks.set(map, b);
      // Swap the synth for the file once it has arrived.
      if (musicTimer && song === SONGS[map]) startMusic(map);
    })
    .catch(() => {});
}
function stopMusic(): void {
  clearInterval(musicTimer);
  musicTimer = 0;
  playing?.stop();
  playing = null;
}
function startMusic(map: MapName): void {
  stopMusic();
  wake();
  song = SONGS[map];
  const buf = tracks.get(map);
  if (buf) {
    playing = ctx.createBufferSource();
    playing.buffer = buf;
    playing.loop = true;
    playing.connect(musicBus);
    playing.start();
    musicTimer = -1;
    return;
  }
  nextAt = ctx.currentTime + 0.1;
  step = 0;
  musicTimer = window.setInterval(schedule, 100);
  loadTrack(map);
}

export const sfx = {
  /** The map's race music on, or off (the arena pauses its own loop during a race). */
  music(map: MapName | null): void {
    if (!map) stopMusic();
    else if (!musicTimer || song !== SONGS[map]) startMusic(map);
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
  /** Hitting the barrier: `v` 0..1 of top speed into it; steel guardrail on the coast, an energy rail in space. */
  wall: (v: number, space: boolean) => {
    const k = 0.35 + 0.65 * Math.min(1, v);
    if (space) {
      tone(880, 0.35, 'sine', 0.09 * k, 0, 220);
      tone(1760, 0.18, 'triangle', 0.04 * k, 0.01, 660);
      tone(70, 0.25, 'sine', 0.16 * k, 0, 40);
      burst(0.22, 5000, 0.12 * k);
      return;
    }
    // Inharmonic partials of a struck steel rail, a dull body thud and grit.
    for (const [f, d, a] of [[520, 0.5, 0.07], [1310, 0.32, 0.045], [2390, 0.18, 0.025]] as const) tone(f, d, 'sine', a * k, 0, f * 0.97);
    tone(95, 0.22, 'sine', 0.2 * k, 0, 45);
    burst(0.28, 2200, 0.22 * k);
  },
  /** Grinding along the barrier, at most a few times a second. */
  scrape: (v: number, space: boolean) => burst(0.12, space ? 4200 : 1500, 0.06 * Math.min(1, 0.3 + v)),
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
  /** Into a swap portal: a 2 s rising hum with a shimmer on top. */
  portIn: () => {
    tone(160, 2, 'sine', 0.08, 0, 900);
    [880, 1175, 1568, 2093].forEach((f, i) => tone(f, 0.3, 'triangle', 0.035, 1.2 + i * 0.12));
  },
  portOut: () => {
    tone(2000, 0.4, 'sine', 0.07, 0, 300);
    [1047, 784, 523].forEach((f, i) => tone(f, 0.16, 'triangle', 0.06, 0.05 + i * 0.06));
  },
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
