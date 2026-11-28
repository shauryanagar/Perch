"use client";

import { useEffect, useRef } from "react";
import { TAIL_COLORS } from "@/lib/colors";

type Flecks = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  rot: number;
  vr: number;
  sway: number;
  phase: number;
  color: string;
  alpha: number;
};

const PALETTE = [
  ...TAIL_COLORS.map((c) => c.hex),
  "#b7c2d6",
  "#6d5545",
  "#fbf9f5",
];

/**
 * Brief, muted confetti burst once when opening a finished branch.
 * Stops and unmounts its loop after ~2.2s so idle tabs cost nothing.
 */
export function Confetti({ seedKey }: { seedKey: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const mobile =
      /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
      window.matchMedia("(pointer: coarse)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.scale(dpr, dpr);

    // Originate softly near the upper-middle branch area.
    const cx = w * 0.5;
    const cy = Math.min(h * 0.34, 300);
    const flecks: Flecks[] = Array.from({ length: 34 }, (_, i) => {
      const a = -Math.PI * 0.88 + (Math.PI * 0.76 * i) / 33 + (Math.random() - 0.5) * 0.25;
      const spd = 140 + Math.random() * 210;
      return {
        x: cx + (Math.random() - 0.5) * Math.min(240, w * 0.35),
        y: cy + (Math.random() - 0.5) * 24,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 40,
        w: 5 + Math.random() * 4,
        h: 3 + Math.random() * 3,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 5,
        sway: 14 + Math.random() * 18,
        phase: Math.random() * Math.PI * 2,
        color: PALETTE[i % PALETTE.length],
        alpha: 0.78,
      };
    });

    const DURATION = 2200;
    const t0 = performance.now();
    let last = t0;
    let raf = 0;

    const tick = (now: number) => {
      const elapsed = now - t0;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, w, h);

      const fade = elapsed > 1400 ? Math.max(0, 1 - (elapsed - 1400) / (DURATION - 1400)) : 1;
      for (const f of flecks) {
        f.vx *= 1 - 1.6 * dt;
        f.vy += 240 * dt;
        f.vy *= 1 - 0.9 * dt;
        f.x += f.vx * dt + Math.sin(elapsed * 0.004 + f.phase) * f.sway * dt;
        f.y += f.vy * dt;
        f.rot += f.vr * dt;

        ctx.save();
        ctx.translate(f.x, f.y);
        ctx.rotate(f.rot);
        ctx.globalAlpha = f.alpha * fade;
        ctx.fillStyle = f.color;
        ctx.fillRect(-f.w / 2, -f.h / 2, f.w, f.h);
        ctx.restore();
      }

      if (elapsed < DURATION) raf = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, w, h);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [seedKey]);

  return <canvas ref={ref} className="confetti" aria-hidden />;
}
