"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { User } from "@/lib/auth/types";
import type { BranchView } from "@/lib/data";
import { dueLabel, isoDay } from "@/lib/dates";
import { createSpace, isSitting, parseCourseAndTask, spaceTitle, useAllSpaces, useArchivedSpaces, useNow, usePeople, usePresenceOf, useSessions, useSpaces } from "@/lib/store/spaces";
import { markUnlockSeenNow } from "@/lib/store/stats";
import { MAX_BIRDS, type Space } from "@/lib/store/types";
import { joinNames, myWeek, sittersOf, statusLine, weekCopy } from "@/lib/store/views";
import { AppShell, FootNav, WeekDots } from "./AppShell";
import { Branch } from "./Branch";
import { PillButton } from "./PillButton";
import { SkyBranch } from "./SkyBranch";
import { TextField } from "./TextField";
import { DuePicker } from "./space/DuePicker";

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
            hat: people[uid]?.hat,
            lower: people[uid]?.lower,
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
  const foot = <FootNav userName={user.name} archivedCount={archived.length} onSignOut={onSignOut} />;

  // Empty-state Beat 2: inline branch creation right on the study tab
  const [branchInput, setBranchInput] = useState("");
  const [due, setDue] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [branchError, setBranchError] = useState<string | null>(null);

  const openFirstBranch = (s: Space) => {
    markUnlockSeenNow(me, ["first_perch"]);
    router.push(`/space/${s.id}?welcome=1`);
  };

  const submitFirstBranch = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseCourseAndTask(branchInput);
    if (!parsed.course && !parsed.task) return setBranchError("Which course or thing coming up?");
    if (!due) return setBranchError("When's it due? Even roughly.");
    openFirstBranch(createSpace({ course: parsed.course, task: parsed.task, due }, me));
  };

  const pickOneLater = () => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    openFirstBranch(createSpace({ course: "", task: "just sitting", due: isoDay(d) }, me));
  };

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
          <section className="space space-empty study-first">
            <div className="study-first-head">
              <h2 className="hand study-first-title">make a branch for something coming up</h2>
              <p className="study-first-body">Every quiz, assignment, or final gets its own branch to sit on.</p>
              <p className="hand study-first-aside">p.s. making your first one unlocks something cute for your bird</p>
            </div>
            <SkyBranch seedKey="empty" className="branch-bare" />
            <form className="study-first-form" onSubmit={submitFirstBranch} noValidate>
              <label htmlFor="study-first-input" className="hand onb-label">
                what&apos;s coming up?
              </label>
              <TextField
                id="study-first-input"
                seedKey="study:first:branch"
                value={branchInput}
                onChange={(e) => {
                  setBranchInput(e.target.value);
                  setBranchError(null);
                }}
                placeholder="MATH 137: Quiz 10"
                maxLength={48}
                autoComplete="off"
              />
              <p id="study-first-due" className="hand onb-label study-first-due">
                when&apos;s it due?
              </p>
              <DuePicker
                due={due}
                picked={picked}
                labelId="study-first-due"
                seedPrefix="study:due"
                onSelect={(dueIso, pickedIso) => {
                  setDue(dueIso);
                  setPicked(pickedIso);
                  setBranchError(null);
                }}
              />
              <p className={`onb-hint is-error ${branchError ? "" : "is-empty"}`} aria-live="polite">
                {branchError ?? ""}
              </p>
              <PillButton seedKey="study:first:make" estWidth={420} size="lg" className="study-first-cta">
                Make branch
              </PillButton>
              <div className="study-first-later">
                <button type="button" className="onb-link" onClick={pickOneLater}>
                  pick one later
                </button>
              </div>
            </form>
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
