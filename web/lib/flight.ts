/**
 * The path your bird takes when it first lands: in from off the top-right,
 * a shallow glide that drops steeply onto the branch, the way small birds
 * brake and drop onto a perch rather than skid along it.
 *
 * Pure maths, so it's testable and costs nothing per frame: the whole flight
 * is precomputed into Web Animations keyframes and CSS delays.
 */

export type Pt = { x: number; y: number };

export function flightPath(start: Pt, end: Pt) {
  const dx = start.x - end.x;
  const dy = end.y - start.y;
  // Leave almost level (a touch of lift), then curve down hard near the end.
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

/** Quick in, braking out. Bird-ish: fast glide, settle at the end. */
const K = 2.2;
export const flightEase = (t: number) => 1 - Math.pow(1 - t, K);
/** When (0–1 of the flight's duration) the bird reaches path position e. */
export const flightTimeAt = (e: number) => 1 - Math.pow(1 - e, 1 / K);

/** Evenly spaced dots along the path (by distance, not by t, so the trail doesn't bunch up). */
export function dotsAlong(path: (t: number) => Pt, spacing: number, skipEnd = 0) {
  const N = 400;
  const out: (Pt & { t: number })[] = [];
  let prev = path(0);
  let since = spacing; // start with a dot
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
