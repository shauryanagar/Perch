export type Pt = { x: number; y: number };

export function flightPath(start: Pt, end: Pt) {
  const dx = start.x - end.x;
  const dy = end.y - start.y;
  const c1 = { x: start.x - dx * 0.45, y: start.y - Math.min(60, dy * 0.15) };
  const c2 = { x: end.x + dx * 0.06, y: end.y - dy * 0.7 };
  return (t: number): Pt => {
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const c = 3 * u * t * t;
    const d = t * t * t;
    return {
      x: a * start.x + b * c1.x + c * c2.x + d * end.x,
      y: a * start.y + b * c1.y + c * c2.y + d * end.y,
    };
  };
}

const K = 2.2;
export const flightEase = (t: number) => 1 - Math.pow(1 - t, K);
export const flightTimeAt = (e: number) => 1 - Math.pow(1 - e, 1 / K);

export function dotsAlong(path: (t: number) => Pt, spacing: number, skipEnd = 0) {
  const N = 400;
  const out: (Pt & { t: number })[] = [];
  let prev = path(0);
  let since = spacing;
  for (let i = 1; i <= N; i++) {
    const t = i / N;
    const p = path(t);
    since += Math.hypot(p.x - prev.x, p.y - prev.y);
    if (since >= spacing && t <= 1 - skipEnd) {
      out.push({ ...p, t });
      since = 0;
    }
    prev = p;
  }
  return out;
}
