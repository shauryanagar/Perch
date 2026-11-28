"use client";

import { useMemo } from "react";
import { useSeed } from "@/lib/seed";
import { BRANCH_H, BRANCH_VB_W, branchGeometry } from "@/lib/branch";

/**
 * A lone full-bleed branch (no course header or status line), for scenes like
 * onboarding. Children are seated on it with `seat(x)`: feet on the bark.
 */
export function SkyBranch({
  seedKey,
  className = "",
  children,
}: {
  seedKey: string;
  className?: string;
  children?: (seat: (x: number) => React.CSSProperties) => React.ReactNode;
}) {
  const seed = useSeed(seedKey);
  const geo = useMemo(() => branchGeometry(seed), [seed]);
  const seat = (x: number) =>
    ({
      position: "absolute",
      left: `${x * 100}%`,
      bottom: `${BRANCH_H - geo.topAt(x) - 1.5}px`,
    }) as React.CSSProperties;

  return (
    <div className={`sky-branch ${className}`} style={{ height: BRANCH_H }}>
      <svg
        className="branch-svg"
        viewBox={`0 0 ${BRANCH_VB_W} ${BRANCH_H}`}
        preserveAspectRatio="none"
        height={BRANCH_H}
        aria-hidden
      >
        <path d={geo.bark} fill="var(--bark)" />
        <path d={geo.snow} fill="var(--snow)" />
      </svg>
      {children?.(seat)}
    </div>
  );
}
