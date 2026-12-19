import { ell, mz, rbox, smax, smin, sst, type Paint, type Sdf, type Vec3 } from './sdf.ts';

export const FRONT = 0.56, REAR = -0.56, TRACK = 0.6;
export const HULL_BOUNDS: [min: Vec3, max: Vec3, step: number] = [[-1.02, 0.08, -0.78], [1.06, 0.92, 0.78], 0.011];

export const hullSdf: Sdf = (p) => {
  const q = mz(p);
  let d = rbox(p, [0, 0.42, 0], [0.8, 0.24, 0.42], 0.15);
  d = smax(d, (p[0] - 0.5) * 0.45 + (p[1] - 0.55) * 0.89, 0.1);
  d = smin(d, rbox(p, [0.74, 0.3, 0], [0.24, 0.12, 0.38], 0.11), 0.1);
  d = smin(d, ell(p, [-0.6, 0.6, 0], [0.28, 0.15, 0.3]), 0.12);
  // Fenders: shells over each wheel, cut open underneath.
  for (const [x, r] of [[FRONT, 0.2], [REAR, 0.21]]) {
    let f = ell(q, [x, 0.3, TRACK], [0.29, 0.22, 0.14]);
    f = smax(f, -(Math.hypot(p[0] - x, p[1] - 0.19) - (r + 0.035)), 0.02);
    f = smax(f, 0.2 - p[1], 0.02);
    d = smin(d, f, 0.07);
  }
  d = smax(d, -ell(p, [-0.12, 0.74, 0], [0.46, 0.3, 0.33]), 0.05);
  d = smax(d, -ell(q, [-0.36, 0.42, 0.45], [0.2, 0.065, 0.07]), 0.02);
  d = smax(d, -ell(q, [0.82, 0.36, 0.25], [0.1, 0.055, 0.1]), 0.015);
  d = smax(d, 0.11 - p[1], 0.03);
  return d;
};

/** Paint masks, mixed into real colours per kart: r = slot colour, g = white stripe, b = dark trim. */
export const hullMask: Paint = (p) => {
  const q = mz(p);
  const c: Vec3 = q[2] > 0.06 && q[2] < 0.12 && p[1] > 0.5 && (p[0] > 0.3 || p[0] < -0.55) ? [0, 1, 0] : [1, 0, 0];
  const dark = (t: number) => { c[0] -= c[0] * t; c[1] -= c[1] * t; c[2] += (1 - c[2]) * t; };
  dark(sst(0.25, 0.21, p[1]));
  dark(1 - sst(0, 0.025, ell(q, [-0.36, 0.42, 0.45], [0.2, 0.065, 0.07])));
  dark((1 - sst(0, 0.02, ell(p, [-0.12, 0.74, 0], [0.47, 0.31, 0.34]))) * sst(0.68, 0.6, p[1]));
  return c;
};
