import type { Stroke } from "@/lib/store/types";

/**
 * Whiteboard ink. A dry-erase marker, not a vector pen:
 *  - width breathes with speed (fast strokes run a bit thin, like a marker
 *    skipping) or with real pressure from a stylus,
 *  - ink is a hair translucent, so where strokes cross it reads darker,
 *  - rubbing out leaves the faintest ghost behind, the way real boards do.
 *
 * Points are stored flat as [x, y, widthFactor×100, …] in board units.
 */

export const MARKERS = [
  { name: "blue", hex: "#2c5fbf" },
  { name: "red", hex: "#c63c31" },
  { name: "green", hex: "#2e8a57" },
  { name: "black", hex: "#2b2523" },
] as const;

export const MARKER_W = 4.2;
export const ERASER_R = 22;

/** Draw one stroke. `s` = board→canvas scale. */
export function drawStroke(ctx: CanvasRenderingContext2D, st: { color: string; w: number; pts: number[] }, s: number, alpha = 0.93) {
  const p = st.pts;
  const n = p.length / 3;
  if (n === 0) return;
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = st.color;
  ctx.fillStyle = st.color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (n === 1) {
    ctx.beginPath();
    ctx.arc(p[0] * s, p[1] * s, ((st.w * p[2]) / 100 / 2) * s, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  // Midpoint quadratic smoothing; each piece gets its own width so it can breathe.
  let mx = p[0];
  let my = p[1];
  for (let i = 1; i < n; i++) {
    const x = p[i * 3];
    const y = p[i * 3 + 1];
    const w = (st.w * (p[(i - 1) * 3 + 2] + p[i * 3 + 2])) / 200;
    const nx = i < n - 1 ? (x + p[(i + 1) * 3]) / 2 : x;
    const ny = i < n - 1 ? (y + p[(i + 1) * 3 + 1]) / 2 : y;
    ctx.lineWidth = Math.max(0.6, w * s);
    ctx.beginPath();
    ctx.moveTo(mx * s, my * s);
    ctx.quadraticCurveTo(x * s, y * s, nx * s, ny * s);
    ctx.stroke();
    mx = nx;
    my = ny;
  }
}

/** Width factor ×100 for a new point: stylus pressure if there is any, otherwise speed. */
export function widthFactor(pointerType: string, pressure: number, speed: number, prev: number) {
  const target =
    pointerType === "pen" && pressure > 0 ? 55 + pressure * 90 : Math.max(72, Math.min(118, 118 - speed * 22));
  // Smooth it so the line swells and thins gradually.
  return Math.round(prev + (target - prev) * 0.35);
}

/**
 * Rub out everything within `r` of (x, y). Strokes get split where the eraser
 * passed; what was wiped comes back as `wiped` (to keep as faint ghosts).
 */
export function eraseAt(strokes: Stroke[], x: number, y: number, r: number) {
  const r2 = r * r;
  let changed = false;
  const kept: Stroke[] = [];
  const wiped: Stroke[] = [];
  for (const st of strokes) {
    const p = st.pts;
    const n = p.length / 3;
    // Quick reject by bounding box.
    let hit = false;
    for (let i = 0; i < n; i++) {
      const dx = p[i * 3] - x;
      const dy = p[i * 3 + 1] - y;
      if (dx * dx + dy * dy <= r2) {
        hit = true;
        break;
      }
    }
    if (!hit) {
      kept.push(st);
      continue;
    }
    changed = true;
    let run: number[] = [];
    let gone: number[] = [];
    let part = 0;
    const flush = () => {
      if (run.length >= 6) kept.push({ ...st, id: `${st.id}.${part++}`, pts: run });
      run = [];
    };
    const flushGone = () => {
      if (gone.length >= 3) wiped.push({ ...st, id: `${st.id}.g${part++}`, pts: gone });
      gone = [];
    };
    for (let i = 0; i < n; i++) {
      const px = p[i * 3];
      const py = p[i * 3 + 1];
      const dx = px - x;
      const dy = py - y;
      if (dx * dx + dy * dy <= r2) {
        flush();
        gone.push(px, py, p[i * 3 + 2]);
      } else {
        flushGone();
        run.push(px, py, p[i * 3 + 2]);
      }
    }
    flush();
    flushGone();
  }
  return { strokes: changed ? kept : strokes, wiped, changed };
}

/** Ghosts are capped: a board that's been wiped a hundred times is grey, not black. */
export const MAX_GHOSTS = 160;
