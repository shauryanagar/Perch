"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { User } from "@/lib/auth/types";
import type { BranchView } from "@/lib/data";
import { dueLabel } from "@/lib/dates";
import { isSitting, spaceTitle, useAllSpaces, useArchivedSpaces, useNow, usePeople, usePresenceOf, useSessions, useSpaces } from "@/lib/store/spaces";
import { MAX_BIRDS } from "@/lib/store/types";
import { joinNames, myWeek, sittersOf, statusLine, weekCopy } from "@/lib/store/views";
import { AppShell, WeekDots } from "./AppShell";
import { Branch } from "./Branch";
import { PillButton } from "./PillButton";
import { SkyBranch } from "./SkyBranch";

/** The study tab: every active space you're in, as a branch, soonest deadline first. */
export function StudyScreen({ user, onSignOut }: { user: User & { name: string }; onSignOut: () => void }) {
  const router = useRouter();
  const spaces = useSpaces(user.uid);
  const allSpaces = useAllSpaces(user.uid);
  const archived = useArchivedSpaces(user.uid);
  const spaceIds = useMemo(() => spaces.map((s) => s.id), [spaces]);
  const allSpaceIds = useMemo(() => allSpaces.map((s) => s.id), [allSpaces]);
  const sessions = useSessions(allSpaceIds);
  const presenceOf = usePresenceOf(spaceIds);
  const readPresence = (id: string) => presenceOf[id] ?? {};
  const people = usePeople();
  const now = useNow(20_000);
  const me = user.uid;

  const views: BranchView[] = useMemo(
    () =>
      spaces.map((s) => {
        const presence = readPresence(s.id);
        const sitters = sittersOf(s, presence, now);
        const st = statusLine(s, presence, people, sessions, me, now);
        // Spread out along the branch; on phones they need more room each.
        return {
          id: s.id,
          href: `/space/${s.id}`,
          title: spaceTitle(s),
          due: dueLabel(s.due),
          sitters: sitters.map((uid, i) => ({
            id: uid,
            name: people[uid]?.name ?? "someone",
            x: 0.12 + i * 0.16,
            xNarrow: 0.14 + i * 0.34,
            state: presence[uid].asleep ? ("sleeping" as const) : ("awake" as const),
            color: people[uid]?.color ?? "#7f889b",
          })),
          openSeatX: sitters.length && sitters.length < MAX_BIRDS ? 0.12 + sitters.length * 0.16 + 0.01 : undefined,
          status: st.text,
          live: st.live,
          canPerch: st.live && !sitters.includes(me),
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [spaces, people, sessions, me, now, presenceOf],
  );

  const sittingSince = spaces.map((s) => readPresence(s.id)[me]).find((p) => isSitting(p, now))?.since ?? null;
  const week = myWeek(me, sessions, sittingSince, now);

  const othersSitting = [...new Set(spaces.flatMap((s) => sittersOf(s, readPresence(s.id), now)))].filter((u) => u !== me);
  const lede = !spaces.length
    ? `Nothing on the go yet, ${user.name}.`
    : othersSitting.length
      ? `${joinNames(othersSitting.slice(0, 3).map((u) => people[u]?.name ?? "someone"))} ${othersSitting.length > 1 ? "are" : "is"} sitting right now.`
      : "Nobody's sitting right now.";

  const addSpace = () => router.push("/new");
  const foot = (
    <div className="foot-nav">
      <Link href="/archive" className="archive-nav">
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
        <header className="page-head">
          <div>
            <h1 className="hand">study</h1>
            <p className="lede">{lede}</p>
          </div>
          <PillButton seedKey="new-space:top" estWidth={160} className="top-new" onClick={addSpace}>
            New space
          </PillButton>
        </header>

        {views.length === 0 ? (
          <section className="space space-empty">
            <SkyBranch seedKey="empty" className="branch-bare" />
            <footer className="space-foot">
              <p className="status">Fresh snow. Open a space for whatever&apos;s due next.</p>
            </footer>
          </section>
        ) : (
          views.map((v) => <Branch key={v.id} space={v} />)
        )}

        <PillButton seedKey="new-space:bottom" estWidth={320} size="lg" className="bottom-new" onClick={addSpace}>
          New space
        </PillButton>

        <div className="main-foot">{foot}</div>
      </main>
    </AppShell>
  );
}
