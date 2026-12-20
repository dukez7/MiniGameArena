// Procedural coast textures (from the approved coast mockup), as RGBA pixel arrays.

export interface Pix { w: number; h: number; data: Uint8Array }

const hash = (x: number, y: number) => {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
function vnoise(x: number, y: number, p: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const w = (a: number) => (p ? ((a % p) + p) % p : a);
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(w(xi), w(yi)), b = hash(w(xi + 1), w(yi)), c = hash(w(xi), w(yi + 1)), d = hash(w(xi + 1), w(yi + 1));
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Fractal noise; with a period p (in cells) it tiles. */
function fbm(x: number, y: number, oct: number, p = 0): number {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x * f, y * f, p * f); n += a; a *= 0.5; f *= 2; }
  return s / n;
}
const sst = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

function fill(w: number, h: number, fn: (x: number, y: number) => [number, number, number, number?]): Pix {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b, a = 1] = fn(x, y), i = (y * w + x) * 4;
    data[i] = clamp(r); data[i + 1] = clamp(g); data[i + 2] = clamp(b); data[i + 3] = clamp(a);
  }
  return { w, h, data };
}
function normals(w: number, h: number, height: (x: number, y: number) => number, strength: number): Pix {
  const H = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) H[y * w + x] = height(x, y);
  const at = (x: number, y: number) => H[((y + h) % h) * w + ((x + w) % w)];
  return fill(w, h, (x, y) => {
    const dx = (at(x + 1, y) - at(x - 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength, l = Math.hypot(dx, dy, 1);
    return [(-dx / l) * 0.5 + 0.5, (dy / l) * 0.5 + 0.5, (1 / l) * 0.5 + 0.5];
  });
}

const wear = (u: number) => Math.exp(-(((u - 0.3) / 0.07) ** 2)) + Math.exp(-(((u - 0.7) / 0.07) ** 2));
const paint = (u: number, v: number) => {
  const edge = (u > 0.035 && u < 0.05) || (u > 0.95 && u < 0.965);
  const dash = u > 0.494 && u < 0.506 && v < 0.45;
  return edge || dash ? 0.55 + 0.45 * sst(0.25, 0.55, fbm(u * 60, v * 60, 3, 60)) : 0;
};

/** Asphalt tile, 2·hw across × 12 m along: edge lines, a dashed centre line, worn tyre tracks, patches. */
export function asphalt(size: number): { map: Pix; rough: Pix; normal: Pix } {
  const k = 1024 / size;
  const map = fill(size, size, (x, y) => {
    const u = x / size, v = y / size, X = x * k, Y = y * k, h = hash(x, y);
    let c = 0.2 + 0.07 * fbm(X / 32, Y / 32, 5, 32) + (h > 0.965 ? 0.12 : h < 0.04 ? -0.06 : 0) + (hash(x + 7, y) - 0.5) * 0.04;
    c *= 1 - 0.22 * wear(u) * (0.6 + 0.4 * fbm(X / 16, Y / 64, 3, 16));
    c *= 1 - 0.25 * sst(0.62, 0.66, fbm(X / 128 + 3, Y / 128, 4, 8));
    c += (0.86 - c) * paint(u, v);
    return [c, c * 0.99, c * 1.03];
  });
  const rough = fill(size, size, (x, y) => [1, 0.92 - 0.2 * wear(x / size) - 0.3 * paint(x / size, y / size) + (hash(x, y) - 0.5) * 0.08, 0]);
  const normal = normals(size, size, (x, y) => (hash(x, y) > 0.94 ? 0.6 : 0) + fbm((x * k) / 6, (y * k) / 6, 3, Math.round(1024 / 6)) * 0.6 + paint(x / size, y / size) * 0.5, 2.2);
  return { map, rough, normal };
}

/** Space deck tile, deck width across × 16 m along: 4×4 brushed steel plates, dark seams, rivets, worn lanes, a dashed centre line. */
export function deck(size: number): { map: Pix; rough: Pix; normal: Pix } {
  const k = 1024 / size;
  const seam = (u: number) => Math.abs(u * 4 - Math.round(u * 4)) / 4;
  const rivet = (u: number, v: number) => {
    const [du, dv] = [seam(u) - 0.03, seam(v) - 0.03];
    return Math.hypot(du, dv) < 0.0045 ? 1 : 0;
  };
  const dash = (u: number, v: number) => (Math.abs(u - 0.5) < 0.008 && v % 0.5 < 0.22 ? 1 : 0);
  const plate = (u: number, v: number) => hash(Math.floor(u * 4) & 3, Math.floor(v * 4) & 3);
  const map = fill(size, size, (x, y) => {
    const u = x / size, v = y / size, X = x * k, Y = y * k;
    const gap = Math.min(seam(u), seam(v));
    let c = 0.3 + (plate(u, v) - 0.5) * 0.08 + (fbm(X / 3, Y / 64, 3, Math.round(1024 / 3)) - 0.5) * 0.08 + (hash(x, y) - 0.5) * 0.03;
    c *= 1 - 0.3 * sst(0.035, 0, gap) * (0.5 + fbm(X / 24, Y / 24, 3, Math.round(1024 / 24)));
    c *= 1 - 0.18 * wear(u) * (0.6 + 0.4 * fbm(X / 16, Y / 64, 3, 64));
    if (gap < 0.005) c *= 0.35;
    c += (0.42 - c) * rivet(u, v);
    const d = dash(u, v);
    return [c * 0.92 + d * (0.5 - c * 0.92), c * 0.96 + d * (0.85 - c * 0.96), c * 1.08 + d * (0.95 - c * 1.08)];
  });
  const rough = fill(size, size, (x, y) => {
    const u = x / size, v = y / size;
    return [1, Math.min(seam(u), seam(v)) < 0.005 ? 0.9 : 0.34 + 0.12 * wear(u) + 0.1 * fbm((x * k) / 8, (y * k) / 96, 3, 128) - 0.1 * rivet(u, v) + 0.15 * dash(u, v), 0];
  });
  const normal = normals(size, size, (x, y) => {
    const u = x / size, v = y / size;
    return (Math.min(seam(u), seam(v)) < 0.005 ? -1 : 0) + rivet(u, v) * 0.7 + fbm((x * k) / 2, (y * k) / 80, 2, 512) * 0.15;
  }, 2.5 / k);
  return { map, rough, normal };
}

export const grain = (size: number): Pix => {
  const k = 512 / size;
  return fill(size, size, (x, y) => { const g = 0.86 + 0.22 * fbm((x * k) / 24, (y * k) / 24, 5, Math.round(512 / 24)) + (hash(x, y) - 0.5) * 0.08; return [g, g, g]; });
};

export const terrainNormal = (size: number): Pix => {
  const k = 512 / size;
  return normals(size, size, (x, y) => fbm((x * k) / 16, (y * k) / 16, 5, 32) + hash(x, y) * 0.15, 3);
};

export const kerb = (): Pix => fill(64, 256, (x, y) => {
  const n = 0.92 + 0.08 * hash(x, y);
  return y < 128 ? [0.78 * n, 0.12 * n, 0.1 * n] : [0.93 * n, 0.92 * n, 0.9 * n];
});

/** Palm frond card: pairs of curved leaflets off a midrib down the middle, transparent between them. */
export function leaf(): Pix {
  const w = 256, h = 512, data = new Uint8Array(w * h * 4);
  const dot = (cx: number, cy: number, r: number, c: [number, number, number]) => {
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++)
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        const i = (y * w + x) * 4;
        data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
      }
  };
  const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t) as [number, number, number];
  const dark = [0x3f, 0x6b, 0x22], mid = [0x5f, 0x8f, 0x2c], tip = [0x8a, 0xa6, 0x3c];
  // Dense, broad leaflets: thin ones lose their alpha in the far mip levels and the frond turns to a bare rib.
  for (let i = 0; i < 68; i++) {
    const v = 16 + i * 7.2, len = 118 * Math.sin(Math.PI * Math.min(1, (v / h) ** 0.75)) * (0.85 + 0.15 * Math.sin(i * 2.1));
    for (const s of [-1, 1]) for (let t = 0; t <= 1; t += 1 / 160) {
      // Quadratic from the midrib (128, v) through (128 + s·len/2, v + len·0.12) to (128 + s·len, v + len·0.55).
      const a = (1 - t) ** 2, b = 2 * (1 - t) * t, c = t * t;
      dot(128 + b * s * len * 0.5 + c * s * len, a * v + b * (v + len * 0.12) + c * (v + len * 0.55), (9 - i * 0.06) / 2,
        t < 0.6 ? mix(dark, mid, t / 0.6) : mix(mid, tip, (t - 0.6) / 0.4));
    }
  }
  for (let y = 0; y < h; y++) dot(128, y, 3, [0xa2, 0xa0, 0x5a]);
  return { w, h, data };
}
