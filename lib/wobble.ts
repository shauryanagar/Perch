import { rng, type Rng } from "./random";

/**
 * Hand-drawn stadium ("pill") generator (and, with a radius, a card). A circle is just a stadium whose
 * width equals its height, so one function covers buttons, nav highlights,
 * week dots and empty seats.
 *
 * The idea: a skilled person drawing a pill gets the overall shape right but
 * the line breathes a little. We model that as
 *   1. a teeny rotation of the whole shape (never the label),
 *   2. a smooth radial offset along the outline built from a few low-frequency
 *      sine harmonics (the "breathing"),
 *   3. a pen seam: one spot where the stroke started and ended and didn't
 *      quite meet,
 * all scaled so it's invisible at a glance and obvious under a loupe.
 */

export type WobbleOptions = {
  /** Multiplies the outline wobble. 1 = default "skilled hand". */
  roughness?: number;
  /** Corner radius in px. Leave out for a pill (radius = half the height). */
  radius?: number;
};

export type WobbleShape = {
  /** SVG path, in the element's own pixel box (0,0 → w,h). */
  d: string;
  /** Approximate outline length, for dash patterns. */
  perimeter: number;
};

type Pt = { x: number; y: number; nx: number; ny: number };

/**
 * Point + outward normal at arc-length s along a rounded rectangle of w×h
 * with corner radius r. r = h/2 is a stadium (pill); smaller r is a card.
 */
function roundedRectAt(s: number, w: number, h: number, r: number): Pt {
  const Lx = Math.max(0, w - 2 * r);
  const Ly = Math.max(0, h - 2 * r);
  const q = (Math.PI / 2) * r;
  const P = 2 * Lx + 2 * Ly + 4 * q;
  s = ((s % P) + P) % P;
  const corner = (cx: number, cy: number, a0: number, t: number): Pt => {
    const a = a0 + t / Math.max(r, 1e-6);
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a) };
  };

  if (s < Lx) return { x: r + s, y: 0, nx: 0, ny: -1 };
  s -= Lx;
  if (s < q) return corner(w - r, r, -Math.PI / 2, s);
  s -= q;
  if (s < Ly) return { x: w, y: r + s, nx: 1, ny: 0 };
  s -= Ly;
  if (s < q) return corner(w - r, h - r, 0, s);
  s -= q;
  if (s < Lx) return { x: w - r - s, y: h, nx: 0, ny: 1 };
  s -= Lx;
  if (s < q) return corner(r, h - r, Math.PI / 2, s);
  s -= q;
  if (s < Ly) return { x: 0, y: h - r - s, nx: -1, ny: 0 };
  s -= Ly;
  return corner(r, r, Math.PI, s);
}

/**
 * Rotation depends only on the seed and an *estimated* width, never the
 * measured one, so the server render and the hydrated render tilt the same.
 */
export function wobbleRotation(seed: string, approxWidth: number, tilt = 1): number {
  const r = rng(`${seed}:tilt`);
  // Wide things tilt less; a 2° tilt on a 300px button looks like a mistake.
  const maxDeg = Math.min(2.5, Math.max(0.6, 150 / Math.max(approxWidth, 1)));
  const sign = r.next() < 0.5 ? -1 : 1;
  return sign * r.range(0.45, 1) * maxDeg * tilt;
}

export function wobble(seed: string, w: number, h: number, opts: WobbleOptions = {}): WobbleShape {
  const { roughness = 1, radius } = opts;
  const r = rng(`${seed}:outline`);

  // A pill can't be taller than it is wide (it'd stop being a pill); a card can.
  if (radius === undefined) h = Math.max(1, Math.min(h, w));
  const cr = Math.min(radius ?? h / 2, w / 2, h / 2);
  const P = 2 * Math.max(0, w - 2 * cr) + 2 * Math.max(0, h - 2 * cr) + 2 * Math.PI * cr;

  // Sub-pixel on small things, ~0.8px on big ones.
  const amp = Math.min(0.9, Math.max(0.28, h * 0.013)) * roughness;

  // Harmonics: k=1 makes one end a touch fuller, higher k is the line breathing.
  const harmonics = Array.from({ length: 6 }, (_, i) => {
    const k = i + 1;
    return { k, a: r.range(0.4, 1) / Math.pow(k, 0.75), phase: r.range(0, Math.PI * 2) };
  });
  const norm = harmonics.reduce((sum, hh) => sum + hh.a, 0);

  // Pen seam: a little overshoot where the stroke closed.
  const seamAt = r.next();
  const seamWidth = Math.min(0.06, 10 / P);
  const seamSize = amp * r.range(0.7, 1.3);

  const N = Math.max(40, Math.round(P / 3));
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < N; i++) {
    const t = i / N;
    const p = roundedRectAt(t * P, w, h, cr);

    let d = 0;
    for (const hh of harmonics) d += hh.a * Math.sin(2 * Math.PI * hh.k * t + hh.phase);
    d = (d / norm) * amp * 1.6;

    // Seam: overshoot on the leading side, slight tuck after it.
    let dt = t - seamAt;
    if (dt > 0.5) dt -= 1;
    if (dt < -0.5) dt += 1;
    const g = dt / seamWidth;
    d += seamSize * Math.exp(-g * g) * (g < 0 ? 1 : -0.4);

    pts.push({ x: p.x + p.nx * d, y: p.y + p.ny * d });
  }

  return { d: closedCatmullRom(pts), perimeter: P };
}

/** Dash/gap lengths with human jitter (nobody draws even dashes). */
export function jitteredDashes(seed: string, perimeter: number, dash: number, gap: number): string {
  const r: Rng = rng(`${seed}:dash`);
  const out: number[] = [];
  let total = 0;
  while (total < perimeter) {
    const d = dash * r.range(0.7, 1.3);
    const g = gap * r.range(0.6, 1.4);
    out.push(d, g);
    total += d + g;
  }
  return out.map((n) => n.toFixed(2)).join(" ");
}

function closedCatmullRom(pts: { x: number; y: number }[]): string {
  const n = pts.length;
  const f = (v: number) => v.toFixed(2);
  let d = `M${f(pts[0].x)} ${f(pts[0].y)}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += `C${f(c1x)} ${f(c1y)} ${f(c2x)} ${f(c2y)} ${f(p2.x)} ${f(p2.y)}`;
  }
  return d + "Z";
}

/**
 * A sheet that runs off one or more edges of the screen: only the edges you
 * can see are drawn, and they get the same "skilled hand" breathing as a pill,
 * plus a slight lean (nobody rules a line dead level). Off-screen sides are
 * pushed out of view so the outline never shows there.
 */
export function edgeSheet(
  seed: string,
  w: number,
  h: number,
  open: { left?: boolean; right?: boolean; bottom?: boolean },
  radius = 26,
): string {
  const r = rng(`${seed}:sheet`);
  const O = 24;
  const x0 = open.left ? -O : 0;
  const x1 = open.right ? w + O : w;
  const y1 = open.bottom ? h + O : h;
  const rad = Math.min(radius, h / 2, w / 2);

  // The visible outline, bottom-left round to bottom-right, as points with outward normals.
  const outline: Pt[] = [];
  const line = (ax: number, ay: number, bx: number, by: number, nx: number, ny: number) => {
    const n = Math.max(2, Math.round(Math.hypot(bx - ax, by - ay) / 6));
    for (let i = 0; i < n; i++) outline.push({ x: ax + ((bx - ax) * i) / n, y: ay + ((by - ay) * i) / n, nx, ny });
  };
  const arc = (cx: number, cy: number, from: number, to: number) => {
    const n = 8;
    for (let i = 0; i < n; i++) {
      const a = from + ((to - from) * i) / n;
      outline.push({ x: cx + rad * Math.cos(a), y: cy + rad * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a) });
    }
  };
  const tl = !open.left;
  const tr = !open.right;
  line(x0, y1, x0, tl ? rad : 0, -1, 0);
  if (tl) arc(rad, rad, Math.PI, Math.PI * 1.5);
  line(tl ? rad : x0, 0, tr ? w - rad : x1, 0, 0, -1);
  if (tr) arc(w - rad, rad, -Math.PI / 2, 0);
  line(x1, tr ? rad : 0, x1, y1, 1, 0);
  outline.push({ x: x1, y: y1, nx: 0, ny: 1 });

  const amp = Math.min(1.4, Math.max(0.6, Math.min(w, h) * 0.008));
  const harmonics = Array.from({ length: 5 }, (_, i) => ({ k: i + 1, a: r.range(0.4, 1) / Math.pow(i + 1, 0.75), phase: r.range(0, Math.PI * 2) }));
  const norm = harmonics.reduce((s, hh) => s + hh.a, 0);
  // The top edge leans a little: a couple of px over its length.
  const lean = r.signed() * Math.min(3, w * 0.006);

  const pts = outline.map((p, i) => {
    const t = i / outline.length;
    let d = 0;
    for (const hh of harmonics) d += hh.a * Math.sin(2 * Math.PI * hh.k * t * 2 + hh.phase);
    d = (d / norm) * amp * 1.6;
    const y = p.y + (p.ny < 0 || p.y < rad ? lean * (p.x / Math.max(1, w) - 0.5) : 0);
    return { x: p.x + p.nx * d, y: y + p.ny * d };
  });
  return closedCatmullRom(pts);
}
