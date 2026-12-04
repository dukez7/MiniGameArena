/** CC0 sound files in public/sfx (Kenney.nl), decoded once. Until one is ready, or if it can't be decoded, the game's synth plays. */
const cache = new Map<string, AudioBuffer | null>();

export function preload(ctx: AudioContext, names: string[]): void {
  for (const name of names) {
    if (cache.has(name)) continue;
    cache.set(name, null);
    fetch(`/sfx/${name}.ogg`)
      .then((r) => r.arrayBuffer())
      .then((b) => ctx.decodeAudioData(b))
      .then((b) => cache.set(name, b))
      .catch(() => {});
  }
}

/** Plays a preloaded file into `out`; false when it isn't available, so the caller can synth instead. */
export function clip(ctx: AudioContext, out: AudioNode, name: string, vol = 1): boolean {
  const buf = cache.get(name);
  if (!buf) return false;
  const src = ctx.createBufferSource();
  const g = ctx.createGain();
  src.buffer = buf;
  g.gain.value = vol;
  src.connect(g).connect(out);
  src.start();
  return true;
}
