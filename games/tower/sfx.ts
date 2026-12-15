/** Sky Tower sounds: small WebAudio synth blips; follows the arena's mute toggle (same origin). */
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

/** C major pentatonic, climbing with the combo. */
const SCALE = [523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760];

export const sfx = {
  place: () => tone(200, 0.1, 'triangle', 0.12, 0, 120),
  cut: () => {
    tone(180, 0.12, 'triangle', 0.12, 0, 100);
    tone(900, 0.08, 'sawtooth', 0.03, 0, 300);
  },
  perfect: (combo: number) => {
    const f = SCALE[Math.min(combo - 1, SCALE.length - 1)];
    tone(f, 0.22, 'sine', 0.14);
    tone(f * 1.5, 0.3, 'triangle', 0.05, 0.04);
  },
  miss: () => {
    tone(330, 0.5, 'sawtooth', 0.08, 0, 60);
    tone(110, 0.4, 'square', 0.05, 0.08, 40);
  },
  rebuild: () => tone(392, 0.12, 'triangle', 0.08, 0, 523),
  goal: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'triangle', 0.12, i * 0.07)),
};
