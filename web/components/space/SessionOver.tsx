"use client";

import { useMemo, useState } from "react";
import type { User } from "@/lib/auth/types";
import { partOfDay } from "@/lib/dates";
import type { Sitting, Space } from "@/lib/store/types";
import { joinNames, myWeek } from "@/lib/store/views";
import { shortTask } from "@/lib/store/spaces";
import { Bird } from "@/components/Bird";
import { PillButton } from "@/components/PillButton";
import { SkyBranch } from "@/components/SkyBranch";
import { rng } from "@/lib/random";
import { useSeed } from "@/lib/seed";

/**
 * "that's a night": the card you get when you fly off (Mac mockup 8).
 * Who you overlapped with, how long, and the day's berry. Made to be sent.
 */

const COUNT = ["None", "One", "Two", "Three", "Four", "Five", "Six", "Seven"];

export function SessionOver({
  space,
  ended,
  sessions,
  people,
  me,
  onDone,
}: {
  space: Space;
  ended: Sitting;
  sessions: Sitting[];
  people: Record<string, User>;
  me: string;
  onDone: () => void;
}) {
  const [aside, setAside] = useState<string | null>(null);
  const { day, part } = partOfDay(ended.start);
  const mins = Math.max(1, Math.round((ended.end - ended.start) / 60_000));
  const h = Math.floor(mins / 60);
  const together = h ? `${h} h ${mins % 60} min` : `${mins} min`;

  // Everyone whose time on this branch overlapped yours, and by how much.
  const overlaps = useMemo(() => {
    const by = new Map<string, number>();
    for (const s of sessions) {
      if (s.spaceId !== space.id || s.uid === me) continue;
      const o = Math.min(s.end, ended.end) - Math.max(s.start, ended.start);
      if (o > 60_000) by.set(s.uid, (by.get(s.uid) ?? 0) + o);
    }
    return [...by.entries()].sort((a, b) => b[1] - a[1]);
  }, [sessions, space.id, me, ended]);

  const names = overlaps.map(([uid]) => people[uid]?.name ?? "someone");
  const headline = names.length ? `You and ${joinNames(names.slice(0, 2))}${names.length > 2 ? " and co." : ","}` : "Just you,";
  const tail = names.length ? `${together} together.` : `${together} on the branch.`;
  const asides = overlaps.slice(0, 2).map(([uid, ms]) => `${people[uid]?.name ?? "Someone"} lasted ${Math.round(ms / 60_000)}.`);

  const week = myWeek(me, sessions, null, ended.end);
  const berries = week.filter(Boolean).length;
  const title = part === "evening" || part === "afternoon" ? `that's an ${part}` : `that's a ${part}`;

  const r = rng(useSeed(`over:${ended.id}`));
  const tilt = (r.next() < 0.5 ? -1 : 1) * r.range(1.2, 2.4);

  const share = async () => {
    const text = `${names.length ? `me + ${joinNames(names)}` : "me"}: ${together} on ${space.course} ${shortTask(space.task)}. perch with us ${location.origin}/s/${space.code}`;
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        setAside("copied. paste it anywhere");
        setTimeout(() => setAside(null), 2000);
      }
    } catch {
      /* they closed the share sheet */
    }
  };

  const birds = [me, ...overlaps.map(([uid]) => uid)].slice(0, 3);

  return (
    <div className="over">
      <button type="button" className="over-x" onClick={onDone} aria-label="Close">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
          <path d="M5.5 5.2 L18.6 18.5 M18.4 5.4 L5.4 18.7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      </button>

      <div className="over-card" style={{ transform: `rotate(${tilt.toFixed(2)}deg)` }}>
        <div className="over-card-in">
          <p className="hand over-when">
            {space.course}, {day} {part}
          </p>
          <SkyBranch seedKey={`over:${ended.id}`} className="over-branch">
            {(seat) =>
              birds.map((uid, i) => (
                <div key={uid} style={seat(0.3 + i * 0.24)}>
                  <Bird id={uid} name={people[uid]?.name ?? "someone"} color={people[uid]?.color} hat={people[uid]?.hat} lower={people[uid]?.lower} />
                </div>
              ))
            }
          </SkyBranch>
          <p className="over-headline">
            {headline}
            <br />
            {tail}
          </p>
          <p className="hand over-asides">
            {mins} point{mins === 1 ? "" : "s"} for the time. {asides.join(" ")}
          </p>
          <span className="hand over-sig">perch</span>
        </div>
      </div>

      <div className="over-side">
        <h1 className="hand over-title">{title}</h1>
        <p className="over-berry">
          <svg className="berry" viewBox="0 0 20 24" width="18" height="22" aria-hidden>
            <path d="M10.4 8.5 C 10.2 5.6, 10.9 3.2, 12.4 1.6" fill="none" stroke="var(--bark)" strokeWidth="1.6" strokeLinecap="round" />
            <circle cx="10" cy="15" r="7.4" fill="var(--live)" />
            <circle cx="7.4" cy="12.6" r="1.6" fill="#fff" opacity="0.7" />
          </svg>
          {ended.end - ended.start >= 60_000
            ? `${day}'s berry is yours. ${COUNT[berries]} this week.`
            : "Not quite long enough for a berry. Stay a minute next time."}
        </p>
        <p className="over-note">The whiteboard stays up on the branch.</p>
        <PillButton seedKey="over:send" estWidth={460} size="lg" className="over-cta" onClick={share}>
          {names.length === 1 ? `Send this to ${names[0]}` : names.length ? "Send this to them" : "Send this to someone"}
        </PillButton>
        <button type="button" className="over-done" onClick={onDone}>
          Done
        </button>
        {aside && (
          <span className="hand over-aside" aria-live="polite">
            {aside}
          </span>
        )}
      </div>
    </div>
  );
}
