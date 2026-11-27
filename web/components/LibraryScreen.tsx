"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { User } from "@/lib/auth/types";
import { rng } from "@/lib/random";
import { useSeed } from "@/lib/seed";
import {
  isFinishedSpace,
  isSitting,
  spaceTitle,
  useAllSpaces,
  useArchivedSpaces,
  useFilesAcross,
  useNow,
  usePeople,
  usePresenceOf,
  useSessions,
  useSpaces,
} from "@/lib/store/spaces";
import type { HungFile, Space } from "@/lib/store/types";
import { myWeek, weekCopy } from "@/lib/store/views";
import { AppShell, FootNav, WeekDots } from "./AppShell";
import { PillButton } from "./PillButton";
import { SkyBranch } from "./SkyBranch";
import { Wobble } from "./Wobble";
import { Reader } from "./space/Reader";

const KIND: Record<HungFile["kind"], string> = {
  pdf: "PDF",
  image: "Photo",
  text: "Notes",
  deck: "Flashcards",
};

/** Mildly uneven hand-drawn underline for the search field. */
function SearchLine({ seedKey }: { seedKey: string }) {
  const seed = useSeed(seedKey);
  const d = useMemo(() => {
    const r = rng(seed);
    const f = (n: number) => n.toFixed(1);
    const pts: string[] = [];
    const steps = 10;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = t * 180;
      const y = 4.2 + Math.sin(t * Math.PI * 1.4 + r.range(-0.4, 0.4)) * 1.4 + r.range(-0.9, 0.9);
      pts.push(`${i === 0 ? "M" : "L"}${f(x)} ${f(y)}`);
    }
    return pts.join(" ");
  }, [seed]);

  return (
    <svg className="lib-search-line" viewBox="0 0 180 9" preserveAspectRatio="none" aria-hidden>
      <path d={d} fill="none" stroke="var(--bark)" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** The library tab: every hung-up file across all your branches, searchable. */
export function LibraryScreen({ user, onSignOut }: { user: User & { name: string }; onSignOut: () => void }) {
  const router = useRouter();
  const me = user.uid;
  const activeSpaces = useSpaces(me);
  const archived = useArchivedSpaces(me);
  const allSpaces = useAllSpaces(me);
  const allIds = useMemo(() => allSpaces.map((s) => s.id), [allSpaces]);
  const activeIds = useMemo(() => activeSpaces.map((s) => s.id), [activeSpaces]);

  const files = useFilesAcross(allIds);
  const people = usePeople();
  const sessions = useSessions(allIds);
  const presenceOf = usePresenceOf(activeIds);
  const now = useNow(20_000);

  const [query, setQuery] = useState("");
  const [reading, setReading] = useState<{ spaceId: string; file: HungFile } | null>(null);

  const spaceById = useMemo(() => {
    const m = new Map<string, Space>();
    for (const s of allSpaces) m.set(s.id, s);
    return m;
  }, [allSpaces]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!q) return files;
    return files.filter(({ spaceId, file }) => {
      const sp = spaceById.get(spaceId);
      const who = file.by === me ? `you ${user.name}` : (people[file.by]?.name ?? "");
      const hay = [
        file.name,
        KIND[file.kind],
        who,
        sp ? `${sp.course} ${sp.task} ${spaceTitle(sp)}` : "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [files, q, spaceById, people, me, user.name]);

  const sittingSince = activeSpaces.map((s) => presenceOf[s.id]?.[me]).find((p) => isSitting(p, now))?.since ?? null;
  const week = myWeek(me, sessions, sittingSince, now);

  const branchCount = new Set(files.map((f) => f.spaceId)).size;
  const statusText = !files.length
    ? "Fresh snow. Hang something up inside any branch."
    : q
      ? !filtered.length
        ? `Nothing matching "${query.trim()}".`
        : `${filtered.length} ${filtered.length === 1 ? "match" : "matches"} for "${query.trim()}".`
      : `${files.length} ${files.length === 1 ? "file" : "files"} across ${branchCount} ${branchCount === 1 ? "branch" : "branches"}.`;

  const lede = files.length
    ? "Files your branches have hung up."
    : `Nothing hung up anywhere yet, ${user.name}.`;

  const addSpace = () => router.push("/new");
  const foot = <FootNav userName={user.name} archivedCount={archived.length} onSignOut={onSignOut} />;

  const openSpace = reading ? spaceById.get(reading.spaceId) : undefined;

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
            <h1 className="hand">library</h1>
            <p className="lede">{lede}</p>
          </div>
          <PillButton seedKey="new-space:top" estWidth={160} className="top-new" onClick={addSpace}>
            New space
          </PillButton>
        </header>

        <SkyBranch seedKey="library:branch" className="lib-branch" />

        <div className="lib-bar">
          <p className="status">{statusText}</p>
          <div className="lib-search">
            {!query && (
              <span className="hand lib-search-ph" aria-hidden>
                search
              </span>
            )}
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search library files"
              className="lib-search-input"
              autoComplete="off"
            />
            {query && (
              <button type="button" className="lib-search-clear" onClick={() => setQuery("")} aria-label="Clear search">
                ×
              </button>
            )}
            <SearchLine seedKey="library:search" />
          </div>
        </div>

        {filtered.length > 0 && (
          <ul className="lib-grid">
            {filtered.map(({ spaceId, file }) => {
              const sp = spaceById.get(spaceId);
              const who = file.by === me ? "you" : (people[file.by]?.name ?? "someone");
              return (
                <li key={`${spaceId}:${file.id}`}>
                  <button
                    type="button"
                    className="lib-card"
                    onClick={() => setReading({ spaceId, file })}
                  >
                    <Wobble seedKey={`lib:${spaceId}:${file.id}`} fill="#ffffff" radius={18} estWidth={240} />
                    <span className="lib-card-in">
                      <span className="lib-card-top">
                        <span className="lib-card-name">{file.name}</span>
                        {sp && <span className="lib-card-space">{spaceTitle(sp)}</span>}
                      </span>
                      <span className="hand lib-card-meta">
                        {KIND[file.kind]}, from {who}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <PillButton seedKey="new-space:bottom" estWidth={320} size="lg" className="bottom-new" onClick={addSpace}>
          New space
        </PillButton>

        <div className="main-foot">{foot}</div>
      </main>

      {reading && (
        <Reader
          spaceId={reading.spaceId}
          file={reading.file}
          me={me}
          people={people}
          isFinished={openSpace ? isFinishedSpace(openSpace, now) : false}
          onClose={() => setReading(null)}
        />
      )}
    </AppShell>
  );
}
