import { cap, ell, mz, noise3, rcone, smax, smin, sst, type Paint, type Sdf, type Vec3 } from './sdf.ts';

export type Species = 'bear' | 'bunny' | 'frog' | 'pig' | 'penguin' | 'cat' | 'panda' | 'fox';
export const SPECIES: Species[] = ['bear', 'bunny', 'frog', 'pig', 'penguin', 'cat', 'panda', 'fox'];

/** Hands on the wheel, relative to the hips. */
export const WHEEL_AT: Vec3 = [0.43, 0.38, 0.12];

export interface DriverDef {
  skin: boolean; furLen: number; fur: number; light: number; brow?: number; sheen?: number;
  iris: number; ring: number; slit: boolean; eyes: { at: Vec3; r: number };
  mouth: [x: number, y: number, half: number, tilt?: number, wrap?: number] | null;
  nose?: { at: Vec3; r: Vec3; color?: number; soft?: boolean };
  head: Sdf; paint: Paint; body: Sdf; bodyPaint: Paint;
}

const ch = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** sRGB hex to linear RGB, like THREE.Color(hex). */
export const lin = (h: number): Vec3 => [ch((h >> 16) & 255), ch((h >> 8) & 255), ch(h & 255)];
const mix = (c: Vec3, h: number, t: number): Vec3 => {
  const o = lin(h);
  for (let i = 0; i < 3; i++) c[i] += (o[i] - c[i]) * t;
  return c;
};
const grain = (c: Vec3, p: Vec3, f: number, lo: number, amp: number): Vec3 => {
  const k = lo + amp * noise3(p[0] * f, p[1] * f, p[2] * f);
  for (let i = 0; i < 3; i++) c[i] = Math.min(1, c[i] * k);
  return c;
};

function body(): Sdf {
  const w = WHEEL_AT;
  return (p) => {
    const q = mz(p);
    let d = ell(p, [0, 0.3, 0], [0.29, 0.36, 0.32]);
    d = smin(d, ell(p, [0.1, 0.26, 0], [0.2, 0.26, 0.25]), 0.1);
    d = smin(d, ell(q, [0, 0.52, 0.2], [0.13, 0.12, 0.13]), 0.1);
    d = smin(d, cap(q, [0.02, 0.5, 0.24], [w[0] - 0.06, w[1], w[2] + 0.04], 0.07), 0.08);
    d = smin(d, ell(q, [w[0], w[1], w[2] + 0.02], [0.08, 0.07, 0.075]), 0.04);
    return d;
  };
}

function bodyPaint(fur: number, light: number, skin: boolean): Paint {
  const w = WHEEL_AT;
  return (p) => {
    const c = lin(fur);
    mix(c, light, 1 - sst(-0.02, 0.03, ell(p, [0.16, 0.26, 0], [0.16, 0.24, 0.22])));
    if (!skin) mix(c, light, 1 - sst(-0.01, 0.02, ell(mz(p), [w[0], w[1], w[2] + 0.02], [0.085, 0.075, 0.08])));
    return grain(c, p, 25, 0.93, 0.14);
  };
}

type Base = Omit<DriverDef, 'body' | 'bodyPaint' | 'skin' | 'furLen' | 'slit'> & Partial<Pick<DriverDef, 'skin' | 'furLen' | 'slit' | 'bodyPaint'>>;
const def = (b: Base): DriverDef => {
  const skin = b.skin ?? false;
  return { ...b, skin, furLen: b.furLen ?? 0, slit: b.slit ?? false, body: body(), bodyPaint: b.bodyPaint ?? bodyPaint(b.fur, b.light, skin) };
};

const bear = (() => {
  const fur = 0x9b5f33, light = 0xeacfa8, dark = 0x5d3820;
  return def({
    fur, light, iris: 0x6b3d14, ring: 0xc98a2e, furLen: 0.012,
    eyes: { at: [0.262, 0.05, 0.11], r: 0.048 }, mouth: [0.378, -0.142, 0.072],
    nose: { at: [0.39, -0.03, 0], r: [0.05, 0.04, 0.07] },
    head(p) {
      const q = mz(p);
      let d = ell(p, [-0.02, 0.06, 0], [0.3, 0.28, 0.31]);
      d = smin(d, ell(q, [0.1, -0.1, 0.15], [0.19, 0.16, 0.16]), 0.12);
      d = smin(d, ell(p, [0.25, -0.08, 0], [0.16, 0.12, 0.15]), 0.08);
      d = smin(d, cap(q, [0.245, 0.075, 0.035], [0.19, 0.13, 0.17], 0.04), 0.07);
      d = smax(d, -ell(q, [0.265, 0.045, 0.11], [0.05, 0.06, 0.06]), 0.03);
      d = smin(d, ell(q, [-0.07, 0.29, 0.2], [0.07, 0.11, 0.11]), 0.06);
      d = smax(d, -ell(q, [-0.01, 0.31, 0.205], [0.035, 0.07, 0.07]), 0.02);
      d = smax(d, -cap(q, [0.385, -0.06, 0], [0.38, -0.135, 0], 0.007), 0.012);
      d = smin(d, ell(p, [-0.06, -0.26, 0], [0.18, 0.15, 0.18]), 0.08);
      return d;
    },
    paint(p) {
      const q = mz(p), c = lin(fur);
      mix(c, light, 1 - sst(-0.01, 0.03, ell(p, [0.27, -0.1, 0], [0.17, 0.11, 0.17])));
      mix(c, 0xc98f6a, 1 - sst(0, 0.02, ell(q, [-0.01, 0.31, 0.205], [0.05, 0.08, 0.08])));
      mix(c, dark, (1 - sst(-0.01, 0.03, cap(q, [0.245, 0.075, 0.035], [0.19, 0.13, 0.17], 0.04))) * 0.5);
      return grain(c, p, 25, 0.92, 0.16);
    },
  });
})();

const frog = (() => {
  const fur = 0x5fae3e, light = 0xd9e98c, dark = 0x2f6e27;
  return def({
    skin: true, fur, light, iris: 0xc9a019, ring: 0x6a4d0c,
    eyes: { at: [0.175, 0.17, 0.16], r: 0.066 }, mouth: [0.31, -0.085, 0.14, -0.1],
    head(p) {
      const q = mz(p);
      let d = ell(p, [0, -0.02, 0], [0.31, 0.21, 0.36]);
      d = smin(d, ell(q, [0.1, 0.15, 0.16], [0.13, 0.12, 0.12]), 0.09);
      d = smax(d, -ell(q, [0.17, 0.17, 0.16], [0.06, 0.075, 0.075]), 0.025);
      d = smin(d, ell(q, [0.05, -0.12, 0.2], [0.18, 0.13, 0.15]), 0.1);
      d = smin(d, ell(p, [-0.06, -0.25, 0], [0.22, 0.17, 0.22]), 0.1);
      for (const z of [-1, 1]) d = smax(d, -ell(p, [0.31, 0.01, z * 0.04], [0.012, 0.01, 0.01]), 0.01);
      return d;
    },
    paint(p) {
      const c = lin(fur);
      mix(c, light, sst(-0.04, -0.12, p[1]) * sst(-0.1, 0.15, p[0] + 0.05));
      mix(c, dark, sst(0.62, 0.7, noise3(p[0] * 9 + 3, p[1] * 9, p[2] * 9)) * sst(-0.05, 0.05, p[1]));
      return grain(c, p, 40, 0.94, 0.12);
    },
  });
})();

const pig = (() => {
  const fur = 0xf0a3b2, light = 0xf8c6cf, dark = 0xd77a90;
  return def({
    skin: true, sheen: 0xffd6de, fur, light, iris: 0x2f5d8c, ring: 0x132a40,
    eyes: { at: [0.252, 0.05, 0.12], r: 0.04 }, mouth: [0.214, -0.18, 0.075, -0.8],
    head(p) {
      const q = mz(p);
      let d = ell(p, [-0.02, 0.04, 0], [0.3, 0.28, 0.32]);
      // Two cheeks blended, not one mirrored: a mirrored blob that crosses z = 0 leaves a crease down the chin.
      const cheek = (z: number) => ell(p, [0.1, -0.1, z], [0.19, 0.15, 0.17]);
      d = smin(d, smin(cheek(0.15), cheek(-0.15), 0.08), 0.12);
      const sn = smax(ell(p, [0.29, -0.05, 0], [0.11, 0.095, 0.115]), p[0] - 0.375, 0.025);
      d = smin(d, sn, 0.05);
      d = smax(d, -ell(q, [0.378, -0.05, 0.036], [0.018, 0.026, 0.016]), 0.008);
      d = smin(d, cap(q, [0.245, 0.075, 0.035], [0.19, 0.13, 0.17], 0.035), 0.07);
      d = smax(d, -ell(q, [0.255, 0.05, 0.12], [0.045, 0.05, 0.05]), 0.025);
      d = smin(d, ell(q, [0.07, 0.25, 0.21], [0.13, 0.045, 0.1]), 0.05);
      d = smin(d, ell(p, [-0.06, -0.25, 0], [0.2, 0.15, 0.2]), 0.08);
      return d;
    },
    paint(p) {
      const q = mz(p), c = lin(fur);
      mix(c, 0xe98ba0, 1 - sst(-0.005, 0.02, ell(p, [0.29, -0.05, 0], [0.115, 0.1, 0.12])));
      mix(c, 0x5a2433, 1 - sst(0, 0.012, ell(q, [0.378, -0.05, 0.036], [0.022, 0.03, 0.02])));
      mix(c, dark, (1 - sst(0, 0.03, ell(q, [0.09, 0.24, 0.2], [0.12, 0.04, 0.09]))) * 0.6);
      mix(c, 0xff8fa6, (1 - sst(0, 0.05, ell(q, [0.2, -0.09, 0.2], [0.06, 0.05, 0.05]))) * 0.5);
      return grain(c, p, 30, 0.95, 0.1);
    },
  });
})();

const bunny = (() => {
  const fur = 0xeee5d8, light = 0xffffff;
  return def({
    brow: 0x9c7a5a, fur, light, iris: 0x7a2f22, ring: 0x2a0e08, furLen: 0.014,
    eyes: { at: [0.237, 0.05, 0.11], r: 0.046 }, mouth: [0.318, -0.122, 0.06],
    nose: { at: [0.335, -0.005, 0], r: [0.026, 0.022, 0.034], color: 0xe27b96, soft: true },
    head(p) {
      const q = mz(p);
      let d = ell(p, [-0.03, 0.04, 0], [0.28, 0.27, 0.29]);
      d = smin(d, ell(q, [0.12, -0.08, 0.13], [0.17, 0.14, 0.15]), 0.1);
      d = smin(d, ell(p, [0.23, -0.06, 0], [0.11, 0.09, 0.12]), 0.07);
      d = smin(d, cap(q, [0.225, 0.065, 0.035], [0.17, 0.12, 0.16], 0.03), 0.06);
      d = smax(d, -ell(q, [0.24, 0.05, 0.11], [0.045, 0.055, 0.055]), 0.025);
      let ear = smin(cap(q, [-0.06, 0.2, 0.1], [-0.12, 0.6, 0.15], 0.07), cap(q, [-0.12, 0.6, 0.15], [-0.22, 0.7, 0.22], 0.055), 0.05);
      ear = smax(ear, -cap(q, [0.0, 0.3, 0.115], [-0.06, 0.58, 0.155], 0.04), 0.02);
      d = smin(d, ear, 0.07);
      d = smax(d, -cap(q, [0.33, -0.05, 0], [0.32, -0.11, 0], 0.006), 0.01);
      d = smin(d, ell(p, [-0.06, -0.25, 0], [0.18, 0.15, 0.18]), 0.08);
      return d;
    },
    paint(p) {
      const q = mz(p), c = lin(fur);
      mix(c, light, 1 - sst(-0.01, 0.03, ell(p, [0.22, -0.08, 0], [0.14, 0.11, 0.2])));
      mix(c, 0xc59a72, 1 - sst(-0.02, 0.04, ell(p, [0.16, 0.12, -0.14], [0.17, 0.13, 0.13])));
      mix(c, 0xf0a2b6, 1 - sst(0, 0.02, cap(q, [0.0, 0.3, 0.115], [-0.06, 0.58, 0.155], 0.045)));
      return grain(c, p, 25, 0.93, 0.14);
    },
  });
})();

const penguin = (() => {
  const fur = 0x1f273a, light = 0xf4f2ec;
  return def({
    brow: 0x0c0f18, skin: true, sheen: 0x8fa2c8, fur, light, iris: 0x4a2e1a, ring: 0x120a05,
    eyes: { at: [0.25, 0.055, 0.11], r: 0.045 }, mouth: null,
    head(p) {
      const q = mz(p);
      let d = ell(p, [0, 0.02, 0], [0.29, 0.3, 0.3]);
      d = smin(d, ell(q, [0.1, -0.1, 0.14], [0.17, 0.14, 0.15]), 0.12);
      d = smin(d, cap(q, [0.235, 0.085, 0.035], [0.18, 0.13, 0.17], 0.045), 0.06);
      d = smax(d, -ell(q, [0.255, 0.055, 0.11], [0.045, 0.055, 0.055]), 0.025);
      d = smin(d, ell(p, [-0.03, -0.27, 0], [0.25, 0.2, 0.25]), 0.12);
      return d;
    },
    paint(p) {
      const c = lin(fur);
      mix(c, light, (1 - sst(-0.02, 0.01, ell(p, [0.14, -0.06, 0], [0.24, 0.2, 0.26]))) * sst(0.08, 0.04, p[1]));
      return grain(c, p, 30, 0.95, 0.1);
    },
  });
})();

const cat = (() => {
  const fur = 0x8a93a3, light = 0xeef0f4, dark = 0x464c58;
  return def({
    brow: 0x3e4450, fur, light, iris: 0x8bc34a, ring: 0x2c4a12, furLen: 0.011, slit: true,
    eyes: { at: [0.237, 0.045, 0.115], r: 0.05 }, mouth: [0.302, -0.138, 0.055],
    nose: { at: [0.335, -0.035, 0], r: [0.022, 0.018, 0.03], color: 0xe08096, soft: true },
    head(p) {
      const q = mz(p);
      let d = ell(p, [-0.02, 0.04, 0], [0.28, 0.25, 0.31]);
      d = smin(d, ell(q, [0.08, -0.08, 0.17], [0.17, 0.13, 0.17]), 0.1);
      d = smin(d, ell(q, [0.26, -0.07, 0.045], [0.07, 0.06, 0.06]), 0.05);
      d = smin(d, ell(p, [0.23, -0.14, 0], [0.06, 0.04, 0.06]), 0.04);
      d = smin(d, cap(q, [0.225, 0.065, 0.035], [0.17, 0.12, 0.17], 0.035), 0.06);
      d = smax(d, -ell(q, [0.24, 0.045, 0.115], [0.045, 0.055, 0.058]), 0.025);
      let ear = rcone(q, [-0.04, 0.17, 0.16], [-0.05, 0.43, 0.23], 0.1, 0.015);
      ear = smax(ear, -rcone(q, [0.01, 0.2, 0.165], [-0.03, 0.4, 0.225], 0.07, 0.008), 0.015);
      d = smin(d, ear, 0.05);
      d = smin(d, ell(p, [-0.06, -0.25, 0], [0.18, 0.15, 0.18]), 0.08);
      return d;
    },
    paint(p) {
      const q = mz(p), c = lin(fur);
      mix(c, light, 1 - sst(-0.01, 0.03, smin(ell(q, [0.26, -0.08, 0.045], [0.08, 0.07, 0.07]), ell(p, [0.23, -0.14, 0], [0.07, 0.05, 0.07]), 0.03)));
      const stripe = Math.sin(p[2] * 52) ** 2;
      mix(c, dark, sst(0.75, 0.9, stripe) * sst(0.08, 0.16, p[1]) * sst(0.0, 0.12, p[0] + 0.05) * 0.8);
      mix(c, dark, sst(0.8, 0.95, Math.sin(p[1] * 40 + p[0] * 6) ** 2) * sst(0.12, 0.2, q[2]) * sst(0.05, -0.05, p[1]) * 0.6);
      mix(c, 0xf2a8b6, 1 - sst(0, 0.02, rcone(q, [0.01, 0.2, 0.165], [-0.03, 0.4, 0.225], 0.075, 0.01)));
      return grain(c, p, 25, 0.93, 0.14);
    },
  });
})();

const panda = (() => {
  const fur = 0xf2efe8, light = 0xffffff, dark = 0x18181c;
  return def({
    brow: dark, fur, light, iris: 0x3a2412, ring: 0x0c0604, furLen: 0.013,
    eyes: { at: [0.252, 0.045, 0.115], r: 0.04 }, mouth: [0.364, -0.14, 0.072],
    nose: { at: [0.385, -0.03, 0], r: [0.045, 0.035, 0.06] },
    head(p) {
      const q = mz(p);
      let d = ell(p, [-0.02, 0.04, 0], [0.3, 0.28, 0.33]);
      d = smin(d, ell(q, [0.08, -0.1, 0.17], [0.2, 0.15, 0.18]), 0.12);
      d = smin(d, ell(p, [0.24, -0.08, 0], [0.14, 0.1, 0.14]), 0.08);
      d = smin(d, cap(q, [0.235, 0.075, 0.035], [0.18, 0.13, 0.17], 0.04), 0.07);
      d = smax(d, -ell(q, [0.255, 0.045, 0.115], [0.045, 0.055, 0.055]), 0.025);
      d = smin(d, ell(q, [-0.07, 0.28, 0.21], [0.07, 0.1, 0.1]), 0.06);
      d = smax(d, -cap(q, [0.37, -0.06, 0], [0.365, -0.13, 0], 0.007), 0.012);
      d = smin(d, ell(p, [-0.06, -0.26, 0], [0.19, 0.15, 0.19]), 0.08);
      return d;
    },
    paint(p) {
      const q = mz(p), c = lin(fur);
      mix(c, dark, 1 - sst(-0.01, 0.015, ell(q, [0.21, 0.035, 0.125], [0.075, 0.1, 0.085])));
      mix(c, dark, 1 - sst(-0.01, 0.015, ell(q, [-0.07, 0.28, 0.21], [0.08, 0.11, 0.11])));
      return grain(c, p, 25, 0.94, 0.12);
    },
    bodyPaint(p) {
      const z = mz(p)[2], c = p[1] > 0.42 || z > 0.24 ? lin(dark) : lin(fur);
      mix(c, dark, sst(0.5, 0.42, p[1]) * sst(0.18, 0.25, z));
      return grain(c, p, 25, 0.94, 0.12);
    },
  });
})();

const fox = (() => {
  const fur = 0xdc6a26, light = 0xf8efe2, dark = 0x231915;
  return def({
    fur, light, iris: 0xe09a1c, ring: 0x5a2c08, furLen: 0.013,
    eyes: { at: [0.222, 0.05, 0.11], r: 0.045 }, mouth: [0.425, -0.124, 0.06, -0.45, 0.035],
    nose: { at: [0.465, -0.07, 0], r: [0.035, 0.03, 0.042] },
    head(p) {
      const q = mz(p);
      let d = ell(p, [-0.03, 0.05, 0], [0.27, 0.25, 0.28]);
      d = smin(d, ell(q, [0.05, -0.08, 0.18], [0.15, 0.12, 0.18]), 0.1);
      d = smin(d, rcone(p, [0.14, -0.06, 0], [0.43, -0.075, 0], 0.11, 0.035), 0.07);
      // Lower jaw, shorter than the snout: the small blend leaves a groove where the mouth goes.
      d = smin(d, rcone(p, [0.2, -0.165, 0], [0.4, -0.13, 0], 0.06, 0.022), 0.02);
      d = smin(d, cap(q, [0.215, 0.075, 0.035], [0.16, 0.13, 0.16], 0.035), 0.06);
      d = smax(d, -ell(q, [0.225, 0.05, 0.11], [0.045, 0.05, 0.055]), 0.025);
      let ear = rcone(q, [-0.05, 0.2, 0.15], [-0.08, 0.5, 0.24], 0.11, 0.02);
      ear = smax(ear, -rcone(q, [0.005, 0.23, 0.155], [-0.05, 0.46, 0.235], 0.075, 0.01), 0.015);
      d = smin(d, ear, 0.05);
      d = smin(d, ell(p, [-0.06, -0.25, 0], [0.18, 0.15, 0.18]), 0.08);
      return d;
    },
    paint(p) {
      const q = mz(p), c = lin(fur);
      mix(c, light, sst(-0.03, -0.09, p[1] - (p[0] - 0.1) * 0.15) * sst(-0.05, 0.08, p[0]));
      mix(c, light, 1 - sst(-0.01, 0.03, ell(q, [0.05, -0.09, 0.2], [0.13, 0.08, 0.12])));
      mix(c, dark, sst(0.4, 0.47, p[1]) * sst(0.1, 0.16, q[2]));
      mix(c, 0xf3dcc2, 1 - sst(0, 0.02, rcone(q, [0.005, 0.23, 0.155], [-0.05, 0.42, 0.235], 0.08, 0.012)));
      return grain(c, p, 25, 0.92, 0.16);
    },
  });
})();

export const DRIVERS: Record<Species, DriverDef> = { bear, bunny, frog, pig, penguin, cat, panda, fox };

export const beakSdf: Sdf = (p) => {
  let d = rcone(p, [0.26, -0.035, 0], [0.43, -0.06, 0], 0.055, 0.012);
  d = smax(d, -cap(p, [0.3, -0.055, -0.08], [0.44, -0.066, 0], 0.004), 0.006);
  return smax(d, -cap(p, [0.3, -0.055, 0.08], [0.44, -0.066, 0], 0.004), 0.006);
};
export const BEAK_COLOR = 0xf0a020;

/** Nose in its own space (centred on `nose.at`); hard noses get two nostrils. */
export function noseSdf(d: DriverDef): Sdf {
  const n = d.nose!;
  return (p) => {
    const e = ell(p, [0, 0, 0], n.r);
    return n.soft ? e : smax(e, -ell(mz(p), [0.045, -0.005, 0.03], [0.012, 0.01, 0.014]), 0.012);
  };
}
