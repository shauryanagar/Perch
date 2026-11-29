"use client";

import { useSeed } from "@/lib/seed";
import { rng } from "@/lib/random";

export function Card({ seedKey, className = "", children }: { seedKey: string; className?: string; children: React.ReactNode }) {
  const r = rng(useSeed(`card:${seedKey}`));
  const tilt = (r.next() < 0.5 ? -1 : 1) * r.range(0.35, 0.9);
  return (
    <div className={`card ${className}`}>
      <span className="card-paper" aria-hidden style={{ transform: `rotate(${tilt.toFixed(3)}deg)` }} />
      <div className="card-body">{children}</div>
    </div>
  );
}
