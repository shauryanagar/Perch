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
    const mobile =
      /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
      window.matchMedia("(pointer: coarse)").matches;
    let w = 0;
    let h = 0;
    let flakes: Flake[] = [];
    let raf = 0;
    let resizeTimer = 0;
    let last = performance.now();
    let accum = 0;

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

    const resize = (force = false) => {
      const nw = window.innerWidth;
      const nh = window.innerHeight;
      // Ignore small height bounces from iOS Safari's collapsing URL bar while scrolling.
      if (!force && nw === w && Math.abs(nh - h) < 96) return;
      const dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2);
      w = nw;
      h = nh;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const target = Math.round(w * h * DENSITY * (reduce ? 0.4 : 1));
      while (flakes.length < target) flakes.push(spawn());
      flakes.length = target;
    };

    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => resize(false), 140);
    };

    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#fff";
      const s = t / 2500;
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        const x = f.x + Math.sin(s + f.phase) * f.sway;
        ctx.globalAlpha = f.alpha;
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const minStep = mobile ? 1 / 32 : 0;

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      accum += dt;
      if (accum < minStep) return;
      const step = accum;
      accum = 0;
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.vy * step;
        if (f.y - f.r > h) flakes[i] = spawn(-4);
      }
      draw(now);
    };

    const onVisibility = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      if (!document.hidden && !reduce) {
        last = performance.now();
        accum = 0;
        raf = requestAnimationFrame(tick);
      }
    };

    resize(true);
    window.addEventListener("resize", onResize, { passive: true });
    if (reduce) draw(0);
    else {
      document.addEventListener("visibilitychange", onVisibility);
      raf = requestAnimationFrame(tick);
    }

    return () => {
      clearTimeout(resizeTimer);
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return <canvas ref={ref} className="snow" aria-hidden />;
}
