/** Up to n random points in box [minX, minY, maxX, maxY] where ok(x, y) holds, as x, y pairs; gives up after 20·n tries. */
export function scatter(n: number, rnd: () => number, ok: (x: number, y: number) => boolean, box: [number, number, number, number]): Float32Array {
  const out: number[] = [];
  for (let tries = 0; tries < n * 20 && out.length < n * 2; tries++) {
    const x = box[0] + rnd() * (box[2] - box[0]), y = box[1] + rnd() * (box[3] - box[1]);
    if (ok(x, y)) out.push(x, y);
  }
  return Float32Array.from(out);
}
