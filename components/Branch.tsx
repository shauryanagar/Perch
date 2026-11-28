"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSeed } from "@/lib/seed";
import { BRANCH_H, BRANCH_VB_W, branchGeometry } from "@/lib/branch";
import type { BranchView } from "@/lib/data";
import { Bird } from "./Bird";
import { Wobble } from "./Wobble";
import { PillButton } from "./PillButton";

const PERCH_ZONE = 120; // px of air above the bark for birds to sit in

export function Branch({ space }: { space: BranchView }) {
  const router = useRouter();
  const seed = useSeed(space.id);
  const geo = useMemo(() => branchGeometry(seed), [seed]);

  // Anything sitting on the branch is placed by its feet on the bark's top edge.
  // CSS picks the narrow position on phones (see .percher in globals.css).
  const sitAt = (x: number, xNarrow = x) =>
    ({
      "--x": `${x * 100}%`,
      "--b": `${BRANCH_H - geo.topAt(x) - 1.5}px`,
      "--xn": `${xNarrow * 100}%`,
      "--bn": `${BRANCH_H - geo.topAt(xNarrow) - 1.5}px`,
    }) as React.CSSProperties;

  return (
    <section className="space">
      <header className="space-head">
        <h2>
          <Link href={space.href} className="space-title-link">
            {space.title}
          </Link>
        </h2>
        <span className="hand due">{space.due}</span>
      </header>

      <div className="branch" style={{ height: PERCH_ZONE + BRANCH_H }}>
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

        <div className="perchers">
          {space.sitters.map((s) => (
            <div key={s.id} className="percher" style={sitAt(s.x, s.xNarrow)}>
              <Bird id={s.id} name={s.name} state={s.state} color={s.color} hat={s.hat} lower={s.lower} />
            </div>
          ))}
          {space.openSeatX !== undefined && (
            <div className="percher open-seat wide-only-flex" style={sitAt(space.openSeatX)} aria-label="Open seat">
              <Wobble
                seedKey={`${space.id}:seat`}
                fill="rgba(255,255,255,0.35)"
                stroke="#fff"
                strokeWidth={2.5}
                dashed={[9, 6]}
                estWidth={62}
              />
            </div>
          )}
        </div>
      </div>

      <footer className="space-foot">
        <p className="status">
          {space.live && <span className="live-dot" aria-hidden />}
          {space.status}
          {space.statusWide && <span className="wide-only">{space.statusWide}</span>}
        </p>
        {space.canPerch && (
          <PillButton seedKey={`${space.id}:perch`} estWidth={120} className="wide-only-flex" onClick={() => router.push(`${space.href}?sit=1`)}>
            Perch here
          </PillButton>
        )}
      </footer>
    </section>
  );
}
