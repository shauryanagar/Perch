"use client";

import { useEffect, useMemo, useRef } from "react";
import type { BirdHandle } from "@/lib/bird3d/stage";
import type { EmoteId, HatId, LowerId } from "@/lib/bird3d/params";
import { rng } from "@/lib/random";
import { useSeed } from "@/lib/seed";
import { Bird } from "@/components/Bird";
import { SkyBranch } from "@/components/SkyBranch";

export type PodiumEntry = {
  uid: string;
  name: string;
  label: string;
  color?: string;
  hat?: HatId;
  lower?: LowerId;
  emote?: EmoteId;
  points: number;
};

type Slot = PodiumEntry & { rank: 1 | 2 | 3; planks: number; plankH: number; delayMs: number };

const TIER: Record<1 | 2 | 3, { planks: number; plankH: number; delayMs: number }> = {
  1: { planks: 3, plankH: 19, delayMs: 440 },
  2: { planks: 2, plankH: 19, delayMs: 280 },
  3: { planks: 2, plankH: 13, delayMs: 140 },
};

const VB_W = 104;

/** Seeded rough-cut wooden plank with jagged split ends (flat on tucked inner seams so no sky shows through). */
function plankPaths(seed: string, h: number, opts: { leftFlat?: boolean; rightFlat?: boolean } = {}) {
  const r = rng(seed);
  const f = (n: number) => n.toFixed(1);
  const xL = opts.leftFlat ? 0 : 4.5;
  const xR = opts.rightFlat ? VB_W : VB_W - 4.5;
  const yT = 0.4;
  const yB = h - 0.4;
  const pts: [number, number][] = [];

  // Top edge: slight organic grain wave.
  const topN = 6;
  for (let i = 0; i <= topN; i++) {
    const t = i / topN;
    pts.push([xL + (xR - xL) * t, yT + r.range(-0.4, 0.5)]);
  }

  // Right edge: jagged split-wood teeth unless tucked behind the center tier.
  if (!opts.rightFlat) {
    const teethR = h > 15 ? 4 : 3;
    for (let i = 1; i < teethR; i++) {
      const y = yT + ((yB - yT) * (i + r.range(-0.18, 0.18))) / teethR;
      const dx = i % 2 === 1 ? r.range(1.6, 4.2) : -r.range(1.5, 3.6);
      pts.push([xR + dx, y]);
    }
  }

  // Bottom edge.
  for (let i = topN; i >= 0; i--) {
    const t = i / topN;
    pts.push([xL + (xR - xL) * t, yB + r.range(-0.5, 0.4)]);
  }

  // Left edge: jagged split-wood teeth unless tucked behind the center tier.
  if (!opts.leftFlat) {
    const teethL = h > 15 ? 4 : 3;
    for (let i = teethL - 1; i >= 1; i--) {
      const y = yT + ((yB - yT) * (i + r.range(-0.18, 0.18))) / teethL;
      const dx = i % 2 === 1 ? -r.range(1.6, 4.2) : r.range(1.5, 3.6);
      pts.push([xL + dx, y]);
    }
  }

  const d = `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join("L")}Z`;
  // A subtle inner bark grain line.
  const gy = yT + (yB - yT) * r.range(0.35, 0.65);
  const gx0 = r.range(14, 28);
  const gx1 = r.range(64, 86);
  const grain = `M${f(gx0)} ${f(gy)} Q${f((gx0 + gx1) / 2)} ${f(gy + r.range(-1.2, 1.2))} ${f(gx1)} ${f(gy + r.range(-0.6, 0.6))}`;
  return { d, grain };
}

function WoodPlank({
  seedKey,
  h,
  alt,
  leftFlat,
  rightFlat,
}: {
  seedKey: string;
  h: number;
  alt: boolean;
  leftFlat?: boolean;
  rightFlat?: boolean;
}) {
  const seed = useSeed(seedKey);
  const { d, grain } = useMemo(() => plankPaths(seed, h, { leftFlat, rightFlat }), [seed, h, leftFlat, rightFlat]);
  return (
    <svg className="podium-plank-svg" viewBox={`0 0 ${VB_W} ${h}`} preserveAspectRatio="none" aria-hidden>
      <path d={d} fill="var(--bark)" stroke="var(--ink)" strokeOpacity={0.55} strokeWidth={1.6} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {alt && <path d={d} fill="var(--ink)" fillOpacity={0.08} />}
      <path d={grain} fill="none" stroke="var(--ink)" strokeOpacity={0.22} strokeWidth={1.1} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/**
 * Contiguous wooden-block podium seated directly on the finished branch.
 * Blocks touch side-by-side as stacked bark-brown planks with jagged wood ends.
 */
export function Podium({ spaceId, entries }: { spaceId: string; entries: PodiumEntry[] }) {
  const top = entries.slice(0, 3);
  const slots: Slot[] = (() => {
    if (top.length === 1) return [{ ...top[0], rank: 1, ...TIER[1] }];
    if (top.length === 2) {
      return [
        { ...top[1], rank: 2, ...TIER[2] },
        { ...top[0], rank: 1, ...TIER[1] },
      ];
    }
    if (top.length === 3) {
      return [
        { ...top[1], rank: 2, ...TIER[2] },
        { ...top[0], rank: 1, ...TIER[1] },
        { ...top[2], rank: 3, ...TIER[3] },
      ];
    }
    return [];
  })();

  if (!slots.length) return <SkyBranch seedKey={`space:${spaceId}`} className="podium-branch" />;

  return (
    <SkyBranch seedKey={`space:${spaceId}`} className="podium-branch">
      {(seat) => (
        <div className="podium-anchor" style={seat(0.5)}>
          <div className="podium-group">
            {slots.map((s) => (
              <PodiumSlot key={s.uid} spaceId={spaceId} slot={s} />
            ))}
          </div>
        </div>
      )}
    </SkyBranch>
  );
}

function PodiumSlot({ spaceId, slot }: { spaceId: string; slot: Slot }) {
  const birdRef = useRef<BirdHandle | null>(null);
  const landed = useRef(false);

  useEffect(() => {
    landed.current = false;
    let emoteTimer: ReturnType<typeof setTimeout> | null = null;
    const t = setTimeout(() => {
      landed.current = true;
      // Only 1st place runs the full landing shake + chirp so three birds don't all chirp at once.
      if (slot.rank === 1) {
        birdRef.current?.land();
        if (slot.emote && slot.emote !== "chirp") {
          emoteTimer = setTimeout(() => birdRef.current?.playEmote(slot.emote!), 1600);
        }
      } else {
        birdRef.current?.pat(0, 10);
      }
    }, slot.delayMs + 180);
    return () => {
      clearTimeout(t);
      if (emoteTimer) clearTimeout(emoteTimer);
    };
  }, [slot.delayMs, slot.uid, slot.rank, slot.emote]);

  return (
    <div className={`podium-slot podium-rank-${slot.rank}`} style={{ "--delay": `${slot.delayMs}ms` } as React.CSSProperties}>
      <div className="podium-bird">
        <Bird
          id={slot.uid}
          name={slot.name}
          color={slot.color}
          hat={slot.hat}
          lower={slot.lower}
          emote={slot.emote}
          onHandle={(h) => {
            birdRef.current = h;
            if (h && landed.current) {
              if (slot.rank === 1) h.land();
              else h.pat(0, 10);
            }
          }}
        />
      </div>
      <div className="podium-stack" aria-hidden>
        {Array.from({ length: slot.planks }, (_, i) => (
          <div key={i} className="podium-plank" style={{ height: slot.plankH }}>
            <WoodPlank
              seedKey={`podium:${spaceId}:${slot.rank}:${i}`}
              h={slot.plankH}
              alt={i % 2 === 1}
              leftFlat={slot.rank === 3}
              rightFlat={slot.rank === 2}
            />
          </div>
        ))}
        <span className="hand podium-num">{slot.rank}</span>
      </div>
      <div className="pchr-label podium-label">
        <span className="hand pchr-name">{slot.label}</span>
        <span className="hand pchr-sub">{slot.points === 1 ? "1 pt" : `${slot.points} pts`}</span>
      </div>
    </div>
  );
}
