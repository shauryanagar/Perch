"use client";

import { Bird } from "@/components/Bird";
import { SkyBranch } from "@/components/SkyBranch";
import { Wobble } from "@/components/Wobble";
import type { EmoteId, HatId, LowerId } from "@/lib/bird3d/params";

export type Percher = {
  uid: string;
  name: string;
  color?: string;
  hat?: HatId;
  lower?: LowerId;
  emote?: EmoteId;
  asleep?: boolean;
  /** Hand-lettered under the bird: name, then a line like "52 min". */
  label?: string;
  sub?: string;
};

type Layout = { start: number; step: number };

/**
 * A full-bleed branch with birds and open seats sitting on it, and their
 * names hand-lettered underneath. Wide and narrow screens get their own
 * spacing (CSS picks), and on narrow screens anything past `narrowMax` hides.
 */
export function Perchers({
  seedKey,
  birds,
  seats = 0,
  onSeat,
  seatLabel,
  wide = { start: 0.12, step: 0.13 },
  narrow = { start: 0.14, step: 0.3 },
  narrowMax = 3,
  remoteEmotes,
  onPatBird,
  className = "",
  children,
}: {
  seedKey: string;
  birds: Percher[];
  seats?: number;
  /** Tapping an open seat (usually: go invite someone). */
  onSeat?: () => void;
  /** Hand-lettered under the first open seat, e.g. "you?". */
  seatLabel?: string;
  wide?: Layout;
  narrow?: Layout;
  narrowMax?: number;
  remoteEmotes?: Record<string, { emote: EmoteId; key: number }>;
  onPatBird?: (uid: string) => void;
  className?: string;
  /** Extra things on the branch (the big Perch pill on desktop). */
  children?: React.ReactNode;
}) {
  const n = birds.length + seats;
  return (
    <SkyBranch seedKey={seedKey} className={`perchers-branch ${className}`}>
      {(seat) => (
        <>
          {Array.from({ length: n }, (_, i) => {
            const isBird = i < birds.length;
            const b = birds[i];
            const xw = wide.start + i * wide.step;
            const xn = narrow.start + i * narrow.step;
            const pos = {
              "--pw-x": seat(xw).left,
              "--pw-b": seat(xw).bottom,
              "--pn-x": seat(xn).left,
              "--pn-b": seat(xn).bottom,
            } as React.CSSProperties;
            const hideNarrow = i >= narrowMax || xn > 0.92;
            const key = isBird ? b.uid : `seat-${i}`;
            return (
              <div key={key} className={`pchr ${hideNarrow ? "pchr-wide-only" : ""}`} style={pos}>
                {isBird ? (
                  <Bird
                    id={b.uid}
                    name={b.name}
                    color={b.color}
                    hat={b.hat}
                    lower={b.lower}
                    emote={b.emote}
                    remoteEmote={remoteEmotes?.[b.uid] ?? null}
                    onPat={onPatBird && !b.asleep ? () => onPatBird(b.uid) : undefined}
                    state={b.asleep ? "sleeping" : "awake"}
                  />
                ) : (
                  <button type="button" className="seat" onClick={onSeat} aria-label="Open seat. Bring someone" tabIndex={onSeat ? 0 : -1}>
                    <Wobble seedKey={`${seedKey}:seat:${i}`} fill="rgba(255,255,255,0.35)" stroke="#fff" strokeWidth={2.5} dashed={[9, 6]} estWidth={60} />
                    <span className="seat-plus" aria-hidden>
                      +
                    </span>
                  </button>
                )}
                {(isBird ? b.label || b.sub : i === birds.length && seatLabel) && (
                  <div className="pchr-label">
                    <span className="hand pchr-name">{isBird ? b.label : seatLabel}</span>
                    {isBird && b.sub && <span className="hand pchr-sub">{b.sub}</span>}
                  </div>
                )}
              </div>
            );
          })}
          {children}
        </>
      )}
    </SkyBranch>
  );
}
