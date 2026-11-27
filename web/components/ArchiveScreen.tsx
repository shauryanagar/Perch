"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { User } from "@/lib/auth/types";
import type { BranchView } from "@/lib/data";
import { dueLabel, expiryLabel } from "@/lib/dates";
import {
  expiresAtOf,
  isSitting,
  spaceTitle,
  useAllSpaces,
  useArchivedSpaces,
  useNow,
  usePresenceOf,
  useSessions,
} from "@/lib/store/spaces";
import { myWeek, weekCopy } from "@/lib/store/views";
import { AppShell, WeekDots } from "./AppShell";
import { BackButton } from "./BackButton";
import { Branch } from "./Branch";
import { PillButton } from "./PillButton";
import { SkyBranch } from "./SkyBranch";

/** Finished branches within their 30-day retention window, most recent first. */
export function ArchiveScreen({ user, onSignOut }: { user: User & { name: string }; onSignOut: () => void }) {
  const router = useRouter();
  const archived = useArchivedSpaces(user.uid);
  const allSpaces = useAllSpaces(user.uid);
  const activeSpaces = useMemo(() => allSpaces.filter((s) => !archived.some((a) => a.id === s.id)), [allSpaces, archived]);
  const allIds = useMemo(() => allSpaces.map((s) => s.id), [allSpaces]);
  const activeIds = useMemo(() => activeSpaces.map((s) => s.id), [activeSpaces]);
  const sessions = useSessions(allIds);
  const presenceOf = usePresenceOf(activeIds);
  const now = useNow(20_000);
  const me = user.uid;

  const sittingSince = activeSpaces.map((s) => presenceOf[s.id]?.[me]).find((p) => isSitting(p, now))?.since ?? null;
  const week = myWeek(me, sessions, sittingSince, now);

  const views: BranchView[] = useMemo(
    () =>
      archived.map((s) => ({
        id: s.id,
        href: `/space/${s.id}`,
        title: spaceTitle(s),
        due: dueLabel(s.due, new Date(now)),
        sitters: [],
        status: expiryLabel(expiresAtOf(s), now),
        live: false,
        canPerch: false,
      })),
    [archived, now],
  );

  const addSpace = () => router.push("/new");
  const foot = (
    <div className="foot-nav">
      <Link href="/archive" className="archive-nav is-on" aria-current="page">
        <span className="hand archive-nav-label">archive</span>
        {archived.length > 0 && <span className="archive-nav-n">{archived.length}</span>}
      </Link>
      <p className="signout">
        not {user.name}?{" "}
        <button type="button" onClick={onSignOut}>
          sign out
        </button>
      </p>
    </div>
  );

  return (
    <AppShell
      side={
        <>
          <WeekDots week={week} copy={weekCopy(week)} />
          <div className="side-foot">{foot}</div>
        </>
      }
      sideFoot={
        <PillButton seedKey="new-space:side" estWidth={190} size="lg" className="side-new" onClick={addSpace}>
          New space
        </PillButton>
      }
    >
      <main className="main">
        <div className="archive-top">
          <BackButton onClick={() => router.push("/study")} label="Back to study" />
        </div>
        <header className="page-head">
          <div>
            <h1 className="hand">archive</h1>
            <p className="lede">
              {views.length
                ? "Finished branches stick around for 30 days, then clear out on their own."
                : "Nothing wrapped up yet. Branches move here once their due date passes."}
            </p>
          </div>
          <PillButton seedKey="new-space:top" estWidth={160} className="top-new" onClick={addSpace}>
            New space
          </PillButton>
        </header>

        {views.length === 0 ? (
          <section className="space space-empty">
            <SkyBranch seedKey="archive-empty" className="branch-bare" />
            <footer className="space-foot">
              <p className="status">Nothing on the old branches yet.</p>
            </footer>
          </section>
        ) : (
          <div className="archive-list">
            {views.map((v) => (
              <Branch key={v.id} space={v} />
            ))}
          </div>
        )}

        <div className="main-foot">{foot}</div>
      </main>
    </AppShell>
  );
}
