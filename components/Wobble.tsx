"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSeed } from "@/lib/seed";
import { jitteredDashes, wobble, wobbleRotation } from "@/lib/wobble";

type Props = {
  seedKey: string;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  dashed?: [number, number];
  roughness?: number;
  radius?: number;
  tilt?: number;
  /** Fixed width estimate so SSR and client tilt match. */
  estWidth?: number;
  className?: string;
};

export function Wobble({
  seedKey,
  fill = "none",
  stroke,
  strokeWidth = 1.5,
  dashed,
  roughness,
  radius,
  tilt = 1,
  estWidth = 120,
  className,
}: Props) {
  const seed = useSeed(seedKey);
  const ref = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rotate = wobbleRotation(seed, estWidth, tilt);
  const shape = useMemo(
    () => (size && size.w > 0 && size.h > 0 ? wobble(seed, size.w, size.h, { roughness, radius }) : null),
    [seed, size, roughness, radius],
  );

  return (
    <span
      ref={ref}
      aria-hidden
      className={className}
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        transform: `rotate(${rotate.toFixed(3)}deg)`,
      }}
    >
      {shape && size ? (
        <svg width={size.w} height={size.h} style={{ overflow: "visible", display: "block" }}>
          <path
            d={shape.d}
            fill={fill}
            stroke={stroke}
            strokeWidth={stroke ? strokeWidth : undefined}
            strokeLinecap="round"
            strokeDasharray={dashed ? jitteredDashes(seed, shape.perimeter, dashed[0], dashed[1]) : undefined}
          />
        </svg>
      ) : (
        <span
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: radius ?? 9999,
            background: fill === "none" ? undefined : fill,
            border: stroke ? `${strokeWidth}px ${dashed ? "dashed" : "solid"} ${stroke}` : undefined,
          }}
        />
      )}
    </span>
  );
}
