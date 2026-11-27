import { rng } from "./random";

/**
 * A branch is drawn in a 1000-wide viewBox stretched to the row width
 * (preserveAspectRatio="none"). Only horizontal lengths stretch, so the
 * thickness and the snow stay the right height at any screen size.
 */

export const BRANCH_VB_W = 1000;
export const BRANCH_H = 40; // px, the strip the branch lives in

export type BranchGeometry = {
  /** Filled bark shape. */
  bark: string;
  /** Snow sitting on top, as one path of separate lumps. */
  snow: string;
  /** Top of the bark at x ∈ [0,1], in px from the top of the strip. */
  topAt: (x: number) => number;
};

export function branchGeometry(seed: string): BranchGeometry {
  const r = rng(`${seed}:branch`);

  // Centerline: gentle tilt + two slow waves. No branch is perfectly level.
  const tilt = r.range(-5, 5);
  const waves = [
    { f: r.range(0.6, 1.3), a: r.range(2, 4.5), p: r.range(0, Math.PI * 2) },
    { f: r.range(1.6, 2.8), a: r.range(0.8, 2), p: r.range(0, Math.PI * 2) },
  ];
  const mid = BRANCH_H / 2 + 2;
  const centerAt = (x: number) =>
    mid + tilt * (x - 0.5) + waves.reduce((y, w) => y + w.a * Math.sin(Math.PI * 2 * w.f * x + w.p), 0);

  // Thickness breathes between ~9 and ~12px.
  const thickBase = r.range(9.5, 11);
  const thickPhase = r.range(0, Math.PI * 2);
  const thickAt = (x: number) => thickBase + 1.2 * Math.sin(Math.PI * 2 * 1.7 * x + thickPhase);

  const topAt = (x: number) => centerAt(x) - thickAt(x) / 2;
  const botAt = (x: number) => centerAt(x) + thickAt(x) / 2;

  // Bark extends a little past both edges so it never visibly ends.
  const N = 80;
  const xs = Array.from({ length: N + 1 }, (_, i) => -0.02 + (1.04 * i) / N);
  const f = (v: number) => v.toFixed(2);
  const top = xs.map((x) => `${f(x * BRANCH_VB_W)} ${f(topAt(x))}`);
  const bot = xs
    .slice()
    .reverse()
    .map((x) => `${f(x * BRANCH_VB_W)} ${f(botAt(x))}`);
  const bark = `M${top.join("L")}L${bot.join("L")}Z`;

  // Snow: uneven lumps along the top edge. Some long, some short, some gaps wide.
  let snow = "";
  let x = r.range(0, 0.03);
  while (x < 1) {
    const len = r.range(0.025, 0.07);
    const end = Math.min(1.02, x + len);
    const peak = r.range(3, 4.4);
    const steps = 10;
    const upper: string[] = [];
    const lower: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const xx = x + (end - x) * t;
      // Rounded lump profile: thick in the middle, thin at the ends.
      const h = peak * Math.pow(Math.sin(Math.PI * t), 0.35);
      const base = topAt(xx) + 1.2;
      upper.push(`${f(xx * BRANCH_VB_W)} ${f(base - h)}`);
      lower.unshift(`${f(xx * BRANCH_VB_W)} ${f(base)}`);
    }
    snow += `M${upper.join("L")}L${lower.join("L")}Z`;
    x = end + r.range(0.012, 0.05);
  }

  return { bark, snow, topAt };
}
