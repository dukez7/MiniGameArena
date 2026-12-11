// Procedural neon art for Rat Smash, drawn for a hole 100 units wide (containers scale it to the cell).
// Origins: a rat or bomb stands on (0, 0) at the hole's centre line; a weapon's origin is its striking face.
import { Container, Graphics } from 'pixi.js';

export const NEON = { cyan: 0x3ef0ff, magenta: 0xff4fd8, yellow: 0xffe23d, red: 0xff2d55, green: 0x8affc1 };

export function drawHole(back: Graphics, rim: Graphics): void {
  back.clear();
  back.ellipse(0, 0, 50, 17).fill(0x05030f);
  back.ellipse(0, -2, 44, 12).fill(0x0b0720);
  // The rim is drawn in front of the rat: a lower half-ring so the rat seems to come out of the ground.
  rim.clear();
  // Front lip: a crescent between the outer ellipse and a flatter inner one, lower half only.
  const lip: number[] = [];
  for (let k = 0; k <= 24; k++) {
    const a = (Math.PI * k) / 24;
    lip.push(Math.cos(a) * 52, Math.sin(a) * 19);
  }
  for (let k = 24; k >= 0; k--) {
    const a = (Math.PI * k) / 24;
    lip.push(Math.cos(a) * 48, Math.sin(a) * 9);
  }
  rim.poly(lip).fill(0x1a1442);
  // The full neon ring stays behind the rat; only its front half is drawn over it, or the back half cuts across the body.
  back.ellipse(0, 0, 53, 19).stroke({ width: 6, color: NEON.cyan, alpha: 0.16 });
  back.ellipse(0, 0, 50, 17).stroke({ width: 2.5, color: NEON.cyan, alpha: 0.85 });
  halfRing(rim, 53, 19).stroke({ width: 6, color: NEON.cyan, alpha: 0.16 });
  halfRing(rim, 50, 17).stroke({ width: 2.5, color: NEON.cyan, alpha: 0.85 });
}

/** The lower (front) half of an ellipse centred on the origin, as an open path. */
function halfRing(g: Graphics, rx: number, ry: number): Graphics {
  g.moveTo(rx, 0);
  for (let k = 1; k <= 32; k++) g.lineTo(Math.cos((Math.PI * k) / 32) * rx, Math.sin((Math.PI * k) / 32) * ry);
  return g;
}

/** The rat's body: about 70 wide and 80 tall above its origin. */
export function drawRat(g: Graphics): void {
  g.clear();
  // Ears.
  for (const s of [-1, 1]) {
    g.circle(s * 22, -66, 13).fill(0x9a8ad6);
    g.circle(s * 22, -66, 7.5).fill(NEON.magenta);
  }
  // Head and body.
  g.roundRect(-33, -72, 66, 82, 32).fill(0x9a8ad6);
  g.ellipse(0, -18, 22, 20).fill(0xc9bff2);
  // Eyes.
  for (const s of [-1, 1]) {
    g.circle(s * 13, -48, 7.5).fill(0xffffff);
    g.circle(s * 12, -47, 4).fill(0x120d33);
    g.circle(s * 11, -49, 1.6).fill(0xffffff);
  }
  // Nose, teeth, whiskers.
  g.ellipse(0, -34, 6, 4.5).fill(NEON.magenta);
  g.rect(-5, -27, 4.5, 7).fill(0xffffff);
  g.rect(0.5, -27, 4.5, 7).fill(0xffffff);
  for (const s of [-1, 1]) {
    g.moveTo(s * 9, -33).lineTo(s * 32, -38).stroke({ width: 1.6, color: 0xe9e6ff, alpha: 0.8 });
    g.moveTo(s * 9, -31).lineTo(s * 32, -29).stroke({ width: 1.6, color: 0xe9e6ff, alpha: 0.8 });
  }
}

export const GOLD_SKIN = 0xffd34d;

/** Juejue, the golden rat (a girl): same size and eye positions as `drawRat`, hooded, long hair, bow, face mask. */
export function drawGolden(g: Graphics): void {
  const hair = 0x2b2233;
  g.clear();
  // Hood, glowing gold at the edge.
  g.roundRect(-38, -82, 76, 94, 36).fill(0xe4d9bb).stroke({ width: 3, color: NEON.yellow, alpha: 0.75 });
  // Rat ears poking through the hood.
  for (const s of [-1, 1]) {
    g.circle(s * 25, -76, 10).fill(GOLD_SKIN);
    g.circle(s * 25, -76, 5.5).fill(0xff9fc8);
  }
  // Long hair framing the face, then the face, then soft rounded bangs.
  g.roundRect(-31, -73, 62, 80, 26).fill(hair);
  g.roundRect(-23, -68, 46, 74, 21).fill(GOLD_SKIN);
  g.roundRect(-25, -73, 50, 12, 6).fill(hair);
  for (const x of [-17, -6, 6, 17]) g.ellipse(x, -61, 8, 6.5).fill(hair);
  // Bow clip.
  g.poly([16, -68, 6, -75, 6, -61]).fill(NEON.magenta);
  g.poly([16, -68, 26, -75, 26, -61]).fill(NEON.magenta);
  g.circle(16, -68, 3.2).fill(0xffd0ee);
  // Big eyes with lashes.
  for (const s of [-1, 1]) {
    g.circle(s * 13, -47, 7.5).fill(0xffffff);
    g.circle(s * 12.5, -46, 4.8).fill(0x3a2140);
    g.circle(s * 11, -48, 1.8).fill(0xffffff);
    g.moveTo(s * 13 - 8, -48).quadraticCurveTo(s * 13, -57, s * 13 + 8, -48).stroke({ width: 2.4, color: 0x120d33 });
    const ox = s * 13 + s * 7;
    g.moveTo(ox, -50).lineTo(ox + s * 5, -53).stroke({ width: 1.8, color: 0x120d33 });
    g.moveTo(ox - s * 1.5, -53).lineTo(ox + s * 2.5, -57).stroke({ width: 1.8, color: 0x120d33 });
    // Blush.
    g.ellipse(s * 15, -37.5, 5.5, 2.6).fill({ color: 0xff6fa8, alpha: 0.6 });
  }
  // Face mask, pleated, with ear loops.
  g.roundRect(-23, -35, 46, 31, 10).fill(0x8cc4ef);
  for (const y of [-27, -20, -13]) g.moveTo(-19, y).lineTo(19, y).stroke({ width: 1.5, color: 0x5d9ad0, alpha: 0.85 });
  for (const s of [-1, 1]) g.moveTo(s * 23, -31).lineTo(s * 26, -44).stroke({ width: 1.5, color: 0xe9f3fb });
}

/** The column of light Juejue rises in: from the hole up 220 units, fading out at the top and sides (additive). */
export function drawBeam(g: Graphics): void {
  g.clear();
  for (let k = 0; k < 44; k++) {
    const fade = (1 - k / 44) ** 1.5;
    for (const [w, a] of [[92, 0.12], [60, 0.14], [30, 0.2]]) g.rect(-w / 2, -5 * (k + 1), w, 5).fill({ color: NEON.yellow, alpha: a * fade });
  }
  g.blendMode = 'add';
}

/** Crossed-out eyes for a smashed rat, drawn over `drawRat`. */
export function drawDizzyEyes(g: Graphics): void {
  g.clear();
  for (const s of [-1, 1]) {
    g.circle(s * 13, -48, 8).fill(0xffffff);
    g.moveTo(s * 13 - 5, -53).lineTo(s * 13 + 5, -43).stroke({ width: 3, color: 0x120d33 });
    g.moveTo(s * 13 + 5, -53).lineTo(s * 13 - 5, -43).stroke({ width: 3, color: 0x120d33 });
  }
}

/** Closed eyes for a blink, drawn over `drawRat` (or `drawGolden`, with its skin colour). */
export function drawClosedEyes(g: Graphics, skin = 0x9a8ad6): void {
  g.clear();
  for (const s of [-1, 1]) {
    g.circle(s * 13, -48, 8.5).fill(skin);
    g.moveTo(s * 13 - 7, -47).quadraticCurveTo(s * 13, -43, s * 13 + 7, -47).stroke({ width: 2.5, color: 0x120d33 });
  }
}

/** Three stars circling a dazed rat's head: an outer container flattens the orbit, the inner one spins. */
export function dizzyStars(): Container {
  const outer = new Container();
  const spin = new Container();
  outer.scale.y = 0.4;
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    const star = new Graphics();
    const pts: number[] = [];
    for (let j = 0; j < 10; j++) {
      const r = j % 2 ? 4 : 10;
      const b = (j / 10) * Math.PI * 2 - Math.PI / 2;
      pts.push(Math.cos(b) * r, Math.sin(b) * r);
    }
    star.poly(pts).fill(NEON.yellow);
    star.position.set(Math.cos(a) * 34, Math.sin(a) * 34);
    // Undo the orbit's squash so each star keeps its shape.
    star.scale.y = 2.5;
    spin.addChild(star);
  }
  outer.addChild(spin);
  return outer;
}

/** A round bomb about 60 wide; the fuse tip is at (18, -76). */
export function drawBomb(g: Graphics): void {
  g.clear();
  g.circle(0, -32, 31).fill(0x1d1846);
  g.circle(0, -32, 31).stroke({ width: 2.5, color: NEON.red, alpha: 0.9 });
  g.circle(-10, -43, 8).fill({ color: 0xffffff, alpha: 0.25 });
  g.roundRect(-9, -70, 18, 10, 3).fill(0x3a3470);
  g.moveTo(0, -68).quadraticCurveTo(4, -84, 18, -76).stroke({ width: 3.5, color: 0xc9a46b });
  // A skull mark so it never reads as a rat.
  g.circle(0, -34, 10).fill(0xe9e6ff);
  g.rect(-6, -27, 12, 6).fill(0xe9e6ff);
  g.circle(-4, -35, 3).fill(0x1d1846);
  g.circle(4, -35, 3).fill(0x1d1846);
}

export const BROOM = 0;
export const NEWSPAPER = 1;
export const SLIPPER = 2;
export const BAT = 3;
export const HAMMER = 4;
export const WEAPON_KINDS = 5;

/** Weapons lie along -y from the striking face at the origin, about 150 long. */
export function drawWeapon(g: Graphics, kind: number): void {
  g.clear();
  if (kind === BROOM) {
    g.roundRect(-5, -150, 10, 110, 4).fill(0xc9a46b);
    g.roundRect(-24, -46, 48, 14, 5).fill(NEON.magenta);
    g.poly([-26, -34, 26, -34, 34, 0, -34, 0]).fill(0xffd27a);
    for (let x = -26; x <= 26; x += 8) g.moveTo(x * 0.8, -32).lineTo(x * 1.2, -2).stroke({ width: 1.5, color: 0xb38a3e });
  } else if (kind === NEWSPAPER) {
    g.roundRect(-16, -150, 32, 150, 12).fill(0xe9e6ff);
    for (let y = -138; y < -10; y += 14) g.moveTo(-12, y).lineTo(12, y + 4).stroke({ width: 2, color: 0x8d86c4, alpha: 0.7 });
    g.roundRect(-18, -92, 36, 12, 3).fill(NEON.cyan);
  } else if (kind === SLIPPER) {
    g.roundRect(-26, -150, 52, 150, 26).fill(NEON.yellow);
    g.roundRect(-20, -144, 40, 138, 20).fill(0xffb03d);
    g.roundRect(-28, -112, 56, 22, 10).fill(NEON.magenta);
  } else if (kind === BAT) {
    // Knob, taped grip, then a long taper to the barrel; the barrel's end is the striking face.
    g.roundRect(-9, -152, 18, 8, 4).fill(0x8a5a2b);
    g.poly([-5, -146, 5, -146, 7, -96, -7, -96]).fill(0xd9a35b);
    for (let y = -144; y < -100; y += 7) g.moveTo(-6, y).lineTo(6, y + 4).stroke({ width: 3, color: NEON.magenta });
    g.poly([-7, -96, 7, -96, 17, -10, 15, -2, -15, -2, -17, -10]).fill(0xe8b56a);
    g.poly([-4, -90, 1, -90, 7, -12, 0, -6]).fill({ color: 0xfff1c9, alpha: 0.55 });
    g.roundRect(-17, -40, 34, 6, 3).fill(NEON.cyan);
    g.ellipse(0, -3, 15, 5).fill(0xb9853f);
  } else {
    // Toy mallet: wooden handle, a fat neon head lying across the end.
    g.roundRect(-5, -150, 10, 112, 5).fill(0xc9a46b);
    g.roundRect(-7, -150, 14, 20, 6).fill(NEON.cyan);
    g.roundRect(-40, -44, 80, 44, 14).fill(NEON.magenta);
    g.roundRect(-40, -44, 80, 16, 10).fill({ color: 0xffffff, alpha: 0.18 });
    g.roundRect(-46, -46, 12, 48, 6).fill(NEON.yellow);
    g.roundRect(34, -46, 12, 48, 6).fill(NEON.yellow);
    g.circle(0, -22, 7).fill(0xffd6f4);
  }
}
