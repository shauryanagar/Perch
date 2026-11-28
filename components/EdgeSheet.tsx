"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSeed } from "@/lib/seed";
import { edgeSheet } from "@/lib/wobble";

/**
 * A hand-drawn sheet that belongs to the edge of the screen rather than
 * floating: white, an ink line along the sides you can see, and the rest
 * running off-screen. Fills its positioned parent, like Wobble.
 */
export function EdgeSheet({
  seedKey,
  open,
  fill = "var(--paper)",
  stroke = "var(--ink)",
  strokeWidth = 2,
}: {
  seedKey: string;
  open: { left?: boolean; right?: boolean; bottom?: boolean };
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
}) {
  const seed = useSeed(seedKey);
  const ref = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize((s) => (s && s.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const d = useMemo(() => (size && size.w > 0 && size.h > 0 ? edgeSheet(seed, size.w, size.h, open) : null), [seed, size, open.left, open.right, open.bottom]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <span ref={ref} aria-hidden className="edge-sheet">
      {d && size && (
        <svg width={size.w} height={size.h}>
          <path d={d} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}
