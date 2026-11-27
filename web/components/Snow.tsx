"use client";

import { useEffect, useRef } from "react";

/**
 * Snow that you notice once and then forget about.
 * Few flakes, slow, small, low contrast, and it stops when the tab is hidden.
 * Reduced-motion users get a handful of still flakes instead.
 */

type Flake = { x: number; y: number; r: number; vy: number; sway: number; phase: number; alpha: number };

const DENSITY = 1 / 28000; // flakes per px² — a 1440×900 screen gets ~46

export function Snow() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0;
    let h = 0;
    let flakes: Flake[] = [];
    let raf = 0;
    let last = performance.now();

    const spawn = (y?: number): Flake => {
      const r = Math.random() < 0.85 ? 0.8 + Math.random() * 1.2 : 2 + Math.random() * 1.2;
      return {
        x: Math.random() * w,
        y: y ?? Math.random() * h,
        r,
        vy: 8 + r * 6 + Math.random() * 6, // bigger falls a bit faster, all of them slow
        sway: 6 + Math.random() * 14,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.35 + Math.random() * 0.45,
      };
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const target = Math.round(w * h * DENSITY * (reduce ? 0.4 : 1));
      while (flakes.length < target) flakes.push(spawn());
      flakes.length = target;
    };

    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        const x = f.x + Math.sin(t / 1000 / 2.5 + f.phase) * f.sway;
        ctx.globalAlpha = f.alpha;
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = "#fff";
        ctx.fill();
      }
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.vy * dt;
        if (f.y - f.r > h) flakes[i] = spawn(-4);
      }
      draw(now);
      raf = requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden && !reduce) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    };

    resize();
    window.addEventListener("resize", resize);
    if (reduce) draw(0);
    else {
      document.addEventListener("visibilitychange", onVisibility);
      raf = requestAnimationFrame(tick);
    }

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return <canvas ref={ref} className="snow" aria-hidden />;
}
