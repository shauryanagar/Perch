import { BOARD_H, BOARD_W, WORLD } from "@/lib/store/types";

/**
 * Your own view onto the board: where you're looking (cx, cy, in board
 * units) and how close (z). z = 1 is "the middle of the board fills the
 * window", which is also what everyone sees first. Nobody else's camera
 * moves when you zoom.
 */
export type Cam = { cx: number; cy: number; z: number };

export const HOME: Cam = { cx: BOARD_W / 2, cy: BOARD_H / 2, z: 1 };
export const Z_MAX = 4;

const WW = WORLD.x1 - WORLD.x0;
const WH = WORLD.y1 - WORLD.y0;

export const baseScale = (w: number, h: number) => Math.min(w / BOARD_W, h / BOARD_H);

/** Zoomed all the way out, the whole board fits with a little wall around it. */
export const zMin = (w: number, h: number) => (Math.min(w / WW, h / WH) / baseScale(w, h)) * 0.92;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function clampCam(c: Cam, w: number, h: number): Cam {
  if (!w || !h) return c;
  const z = clamp(c.z, zMin(w, h), Z_MAX);
  const k = baseScale(w, h) * z;
  const vw = w / k;
  const vh = h / k;
  // Smaller than the view? Keep it centred. Otherwise don't let the board slide off.
  const cx = vw >= WW ? WORLD.x0 + WW / 2 : clamp(c.cx, WORLD.x0 + vw / 2, WORLD.x1 - vw / 2);
  const cy = vh >= WH ? WORLD.y0 + WH / 2 : clamp(c.cy, WORLD.y0 + vh / 2, WORLD.y1 - vh / 2);
  return cx === c.cx && cy === c.cy && z === c.z ? c : { cx, cy, z };
}

/** Screen-space transform for a camera: screen = board × k + (ox, oy). */
export function view(c: Cam, w: number, h: number) {
  const k = baseScale(w, h) * c.z;
  return { k, ox: w / 2 - c.cx * k, oy: h / 2 - c.cy * k };
}

/** Zoom so the board point under (sx, sy) stays under it. */
export function zoomAt(c: Cam, z: number, sx: number, sy: number, w: number, h: number): Cam {
  const { k, ox, oy } = view(c, w, h);
  const bx = (sx - ox) / k;
  const by = (sy - oy) / k;
  const nz = clamp(z, zMin(w, h), Z_MAX);
  const nk = baseScale(w, h) * nz;
  return clampCam({ cx: bx - (sx - w / 2) / nk, cy: by - (sy - h / 2) / nk, z: nz }, w, h);
}

/** Put board point (bx, by) under screen point (sx, sy) at zoom z. */
export function pin(bx: number, by: number, sx: number, sy: number, z: number, w: number, h: number): Cam {
  const nz = clamp(z, zMin(w, h), Z_MAX);
  const nk = baseScale(w, h) * nz;
  return clampCam({ cx: bx - (sx - w / 2) / nk, cy: by - (sy - h / 2) / nk, z: nz }, w, h);
}
