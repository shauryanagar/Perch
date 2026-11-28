"use client";

import { useSeed } from "@/lib/seed";
import { rng } from "@/lib/random";

/**
 * White card that sits on the branch (desktop only; on tablet and phone the
 * same content sits straight on the sky). The paper is tilted a hair by the
 * seed; the content inside stays perfectly straight.
 */
export function Card({ seedKey, className = "", children }: { seedKey: string; className?: string; children: React.ReactNode }) {
  const r = rng(useSeed(`card:${seedKey}`));
  // Under a degree: enough to look set down by hand, not enough to look broken.
  const tilt = (r.next() < 0.5 ? -1 : 1) * r.range(0.35, 0.9);
  return (
    <div className={`card ${className}`}>
      <span className="card-paper" aria-hidden style={{ transform: `rotate(${tilt.toFixed(3)}deg)` }} />
      <div className="card-body">{children}</div>
    </div>
  );
}
