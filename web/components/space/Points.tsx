"use client";

import { useMemo, useState } from "react";
import type { User } from "@/lib/auth/types";
import { duration } from "@/lib/dates";
import { isSitting, useTotalsAcross } from "@/lib/store/spaces";
import type { Presence, Space } from "@/lib/store/types";
import { Bird } from "@/components/Bird";
import { Wobble } from "@/components/Wobble";

/**
 * points: one a minute for sitting on the branch. "This branch" is this
 * deadline; "Everyone" is everyone across all your branches.
 */

const pts = (ms: number) => Math.floor(ms / 60_000);

export function Points({
  space,
  spaces,
  presence,
  totals,
  people,
  me,
  now,
  isFinished = false,
}: {
  space: Space;
  spaces: Space[];
  presence: Record<string, Presence>;
  totals: Record<string, number>;
  people: Record<string, User>;
  me: string;
  now: number;
  isFinished?: boolean;
}) {
  const [scope, setScope] = useState<"branch" | "everyone">("branch");
  // Only fetched once you ask for "Everyone".
  const all = useTotalsAcross(scope === "everyone" ? spaces.map((s) => s.id) : []);

  const rows = useMemo(() => {
    if (scope === "branch") {
      return space.members.map((uid) => {
        const p = presence[uid];
        const here = !isFinished && isSitting(p, now);
        // Banked time, plus whatever's happened since their last heartbeat.
        // (`now` ticks every few seconds, so it can trail the latest heartbeat; never count backwards.)
        const ms = (totals[uid] ?? 0) + (here ? Math.max(0, now - p.lastSeen) : 0);
        const sub = here
          ? p.asleep
            ? `here, but asleep`
            : `here now, ${duration(now - p.since)}`
          : ms >= 60_000
            ? `${duration(ms)} on this branch`
            : isFinished
              ? "never perched here"
              : "hasn't sat here yet";
        return { uid, ms, sub, asleep: here && p.asleep };
      });
    }
    const uids = new Set(spaces.flatMap((s) => s.members));
    return [...uids].map((uid) => ({
      uid,
      ms: all[uid] ?? 0,
      sub: (all[uid] ?? 0) >= 60_000 ? `${duration(all[uid])} across your branches` : "not much yet",
      asleep: false,
    }));
  }, [scope, space, spaces, presence, totals, now, all]);

  rows.sort((a, b) => b.ms - a.ms || (a.uid === me ? -1 : 1));

  return (
    <section className="points">
      <div className="points-head">
        <h2 className="hand sec-title">points</h2>
        <div className="points-scope" role="radiogroup" aria-label="Whose points">
          {(["branch", "everyone"] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={scope === k} className={`chip chip-sm ${scope === k ? "is-on" : ""}`} onClick={() => setScope(k)}>
              <Wobble seedKey={`pts:${k}`} fill={scope === k ? "var(--ink)" : "#fff"} stroke="var(--ink)" strokeWidth={1.8} estWidth={110} />
              <span className="chip-label">{k === "branch" ? "This branch" : "Everyone"}</span>
            </button>
          ))}
        </div>
      </div>
      <ol className="points-rows">
        {rows.map((r) => {
          const u = people[r.uid];
          return (
            <li key={r.uid} className="points-row">
              <span className="mini-bird" aria-hidden>
                <Bird id={r.uid} name={u?.name ?? "someone"} color={u?.color} hat={u?.hat} lower={u?.lower} state={r.asleep ? "sleeping" : "awake"} />
              </span>
              <span className="points-who">
                <span className="points-name">{r.uid === me ? "you" : (u?.name ?? "someone")}</span>
                <span className="points-sub">{r.sub}</span>
              </span>
              <span className="points-n">{pts(r.ms)}</span>
            </li>
          );
        })}
      </ol>
      <p className="hand points-foot">One point a minute for sitting here. Naps count. Barely.</p>
    </section>
  );
}
