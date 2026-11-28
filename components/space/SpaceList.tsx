"use client";

import Link from "next/link";
import { dueLabel } from "@/lib/dates";
import { spaceTitle, useNow, usePeople, usePresenceOf } from "@/lib/store/spaces";
import type { Space } from "@/lib/store/types";
import { shortStatus } from "@/lib/store/views";

/** Your spaces in the desktop sidebar, the open one highlighted (Mac mockups 5/6). */
export function SpaceList({ spaces, current, me }: { spaces: Space[]; current?: string; me: string }) {
  const people = usePeople();
  const now = useNow(30_000);
  const presenceOf = usePresenceOf(spaces.map((s) => s.id));
  return (
    <nav className="space-list" aria-label="Your spaces">
      {spaces.map((s) => {
        const st = shortStatus(s, presenceOf[s.id] ?? {}, people, me, now);
        return (
          <Link key={s.id} href={`/space/${s.id}`} className={`space-link ${s.id === current ? "is-on" : ""}`} aria-current={s.id === current ? "page" : undefined}>
            <span className="space-link-title">{spaceTitle(s)}</span>
            <span className="hand space-link-due">{dueLabel(s.due)}</span>
            <span className="space-link-status">
              {st.live && <span className="live-dot" aria-hidden />}
              {st.text}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
