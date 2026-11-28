"use client";

import { useMemo } from "react";
import { ref, set } from "firebase/database";
import { fbDb } from "@/lib/firebase/app";
import { usePath } from "./live";
import { newId } from "./spaces";

/**
 * Pen and highlighter on a hung-up PDF, shared with the branch.
 *
 * marks/{space}/{file}/{id} = { by, p (page, from 1), c (colour), w (width),
 * hl (highlighter), j (points as JSON), at }.
 *
 * Points are [x, y, widthFactor×100, …] in page units: the page is always
 * PAGE_W wide, whatever size it's shown at, so a mark lands on the same word
 * on a phone and on a laptop.
 */

export const PAGE_W = 1000;

export type Mark = { id: string; by: string; p: number; c: string; w: number; hl?: boolean; pts: number[]; at?: number };
type Raw = { by: string; p: number; c: string; w: number; hl?: boolean; j: string; at: number };

const NONE: Record<string, Raw> = {};
const path = (spaceId: string, fileId: string) => `marks/${spaceId}/${fileId}`;

export function useMarks(spaceId: string, fileId: string): Mark[] {
  const raw = usePath<Record<string, Raw>>(path(spaceId, fileId), NONE);
  return useMemo(() => {
    const out: Mark[] = [];
    for (const [id, r] of Object.entries(raw ?? NONE)) {
      try {
        const pts = JSON.parse(r.j) as unknown;
        if (!Array.isArray(pts)) continue;
        out.push({ id, by: r.by, p: r.p, c: r.c, w: r.w, hl: r.hl, pts, at: r.at });
      } catch {}
    }
    // Highlighter under pen; otherwise in the order they were made.
    return out.sort((a, b) => Number(!!b.hl) - Number(!!a.hl) || (a.at ?? 0) - (b.at ?? 0));
  }, [raw]);
}

export function addMark(spaceId: string, fileId: string, m: Omit<Mark, "id" | "at">) {
  const id = newId("mk");
  const pts = m.pts.map((v) => Math.round(v * 10) / 10);
  const rec: Raw = { by: m.by, p: m.p, c: m.c, w: m.w, j: JSON.stringify(pts), at: Date.now() };
  if (m.hl) rec.hl = true;
  set(ref(fbDb(), `${path(spaceId, fileId)}/${id}`), rec).catch(() => console.warn("perch: that mark didn't save. Are you online?"));
  return id;
}

export function removeMark(spaceId: string, fileId: string, id: string) {
  set(ref(fbDb(), `${path(spaceId, fileId)}/${id}`), null).catch(() => {});
}

export function clearMarks(spaceId: string, fileId: string) {
  set(ref(fbDb(), path(spaceId, fileId)), null).catch(() => {});
}

/** Draw one page's marks. `s` = page units → canvas pixels. */
export function drawMarks(ctx: CanvasRenderingContext2D, marks: Mark[], s: number, drawPen: (ctx: CanvasRenderingContext2D, m: Mark, s: number) => void) {
  for (const m of marks) {
    if (m.hl) drawHighlight(ctx, m, s);
    else drawPen(ctx, m, s);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
}

/** A highlighter is one flat, see-through swipe: drawn as a single path so it doesn't darken where it overlaps itself. */
function drawHighlight(ctx: CanvasRenderingContext2D, m: Mark, s: number) {
  const p = m.pts;
  const n = p.length / 3;
  if (!n) return;
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = 0.42;
  ctx.strokeStyle = m.c;
  ctx.lineWidth = m.w * s;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(p[0] * s, p[1] * s);
  if (n === 1) ctx.lineTo(p[0] * s + 0.1, p[1] * s);
  for (let i = 1; i < n; i++) ctx.lineTo(p[i * 3] * s, p[i * 3 + 1] * s);
  ctx.stroke();
  ctx.restore();
}

/** Does the eraser at (x, y) touch this mark? */
export function touches(m: Mark, x: number, y: number, r: number) {
  const reach = r + m.w / 2;
  const r2 = reach * reach;
  const p = m.pts;
  for (let i = 0; i < p.length; i += 3) {
    const dx = p[i] - x;
    const dy = p[i + 1] - y;
    if (dx * dx + dy * dy <= r2) return true;
  }
  return false;
}
