"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import type { User } from "@/lib/auth/types";
import { dueLabel } from "@/lib/dates";
import { rng } from "@/lib/random";
import { useSeed } from "@/lib/seed";
import {
  buildLibraryBranches,
  isFinishedSpace,
  isSitting,
  shortTask,
  spaceTitle,
  useAllSpaces,
  useArchivedSpaces,
  useBoardsAcross,
  useFilesAcross,
  useNow,
  usePeople,
  usePresenceOf,
  useSessions,
  useSpaces,
} from "@/lib/store/spaces";
import { FILE_KIND_LABEL, hangUpFile } from "@/lib/store/upload";
import type { Board, HungFile, Space } from "@/lib/store/types";
import { firstName, joinNames, myWeek, weekCopy } from "@/lib/store/views";
import { AppShell, FootNav, WeekDots } from "./AppShell";
import { PillButton } from "./PillButton";
import { SkyBranch } from "./SkyBranch";
import { Wobble } from "./Wobble";
import { Reader } from "./space/Reader";
import { Whiteboard } from "./space/Whiteboard";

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

function boardHasContent(b: Board | undefined): boolean {
  if (!b) return false;
  return b.strokes.length > 0 || b.items.length > 0;
}

function boardAuthors(b: Board, me: string, people: Record<string, User>): string {
  const seen = new Set<string>();
  for (const s of b.strokes) if (s.by) seen.add(s.by);
  for (const it of b.items) if (it.by) seen.add(it.by);
  if (!seen.size) return "on the board";
  const ordered = [...seen].sort((a, b) => (a === me ? -1 : b === me ? 1 : 0));
  const names = ordered.slice(0, 3).map((uid) => (uid === me ? "you" : firstName(people[uid])));
  if (ordered.length === 1 && ordered[0] === me) return "from you";
  if (ordered.length === 1) return `from ${names[0]}`;
  return `${joinNames(names)}${ordered.length > 3 ? " and co." : ""}`;
}

/** The library tab: files and whiteboards hanging off each branch (spun-off chains merge & rename). */
export function LibraryScreen({ user, onSignOut }: { user: User & { name: string }; onSignOut: () => void }) {
  const router = useRouter();
  const me = user.uid;
  const activeSpaces = useSpaces(me);
  const archived = useArchivedSpaces(me);
  const allSpaces = useAllSpaces(me);
  const allIds = useMemo(() => allSpaces.map((s) => s.id), [allSpaces]);
  const activeIds = useMemo(() => activeSpaces.map((s) => s.id), [activeSpaces]);

  const files = useFilesAcross(allIds);
  const boards = useBoardsAcross(allIds);
  const people = usePeople();
  const sessions = useSessions(allIds);
  const presenceOf = usePresenceOf(activeIds);
  const now = useNow(20_000);

  const [query, setQuery] = useState("");
  const [reading, setReading] = useState<{ space: Space; file: HungFile } | null>(null);
  const [bigBoard, setBigBoard] = useState<Space | null>(null);

  const branches = useMemo(() => buildLibraryBranches(allSpaces, now), [allSpaces, now]);

  const filesBySpace = useMemo(() => {
    const m = new Map<string, HungFile[]>();
    for (const { spaceId, file } of files) {
      let arr = m.get(spaceId);
      if (!arr) m.set(spaceId, (arr = []));
      arr.push(file);
    }
    return m;
  }, [files]);

  const sittingSince = activeSpaces.map((s) => presenceOf[s.id]?.[me]).find((p) => isSitting(p, now))?.since ?? null;
  const week = myWeek(me, sessions, sittingSince, now);

  const q = query.trim().toLowerCase();
  const visibleBranches = useMemo(() => {
    return branches
      .map(({ head, lineage }) => {
        const branchTitle = `${head.course} ${head.task} ${spaceTitle(head)} ${lineage.map((s) => `${s.course} ${s.task}`).join(" ")}`.toLowerCase();
        const branchMatch = !!q && branchTitle.includes(q);

        // Gather whiteboards across lineage (newest first).
        const boardItems = lineage
          .filter((sp) => boardHasContent(boards[sp.id]))
          .map((sp) => {
            const label = sp.id === head.id ? "Whiteboard" : `${shortTask(sp.task)} whiteboard`;
            const authors = boardAuthors(boards[sp.id], me, people);
            return { space: sp, label, authors };
          })
          .filter((b) => !q || branchMatch || `${b.label} ${b.authors}`.toLowerCase().includes(q));

        // Gather files across lineage, newest first, deduplicating any migrated blobs.
        const seenBlobs = new Set<string>();
        const rawFiles: { space: Space; file: HungFile }[] = [];
        for (const sp of lineage) {
          for (const f of filesBySpace.get(sp.id) ?? []) {
            if (seenBlobs.has(f.blob)) continue;
            seenBlobs.add(f.blob);
            rawFiles.push({ space: sp, file: f });
          }
        }
        rawFiles.sort((a, b) => b.file.addedAt - a.file.addedAt);
        const fileItems = rawFiles.filter(({ file }) => {
          if (!q || branchMatch) return true;
          const who = file.by === me ? `you ${user.name}` : (people[file.by]?.name ?? "");
          return `${file.name} ${FILE_KIND_LABEL[file.kind]} ${who}`.toLowerCase().includes(q);
        });

        return { head, lineage, boardItems, fileItems, branchMatch };
      })
      .filter(({ boardItems, fileItems, branchMatch }) => !q || branchMatch || boardItems.length > 0 || fileItems.length > 0);
  }, [branches, boards, filesBySpace, q, me, people, user.name]);

  const addSpace = () => router.push("/new");
  const foot = <FootNav userName={user.name} archivedCount={archived.length} onSignOut={onSignOut} />;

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
        <header className="page-head lib-head">
          <div>
            <h1 className="hand">library</h1>
            <p className="lede">
              {branches.length
                ? "Files and whiteboards your branches have hung up. Drop a file anywhere on an active branch to hang it."
                : `Nothing hung up across your branches yet, ${user.name}.`}
            </p>
          </div>
          <div className="lib-head-side">
            <PillButton seedKey="new-space:top" estWidth={160} className="top-new" onClick={addSpace}>
              New space
            </PillButton>
            {branches.length > 0 && (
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
                  aria-label="Search library"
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
            )}
          </div>
        </header>

        {branches.length === 0 ? (
          <section className="space space-empty">
            <SkyBranch seedKey="library:empty" className="branch-bare" />
            <footer className="space-foot">
              <p className="status">Fresh snow. Open a space to hang something up.</p>
            </footer>
          </section>
        ) : visibleBranches.length === 0 ? (
          <section className="space space-empty">
            <SkyBranch seedKey="library:no-match" className="lib-sky-branch" />
            <footer className="space-foot">
              <p className="status">Nothing matching &ldquo;{query.trim()}&rdquo;.</p>
            </footer>
          </section>
        ) : (
          visibleBranches.map(({ head, boardItems, fileItems }) => (
            <LibraryBranch
              key={head.id}
              head={head}
              me={me}
              people={people}
              now={now}
              searching={!!q}
              boardItems={boardItems}
              fileItems={fileItems}
              onOpenBoard={(sp) => setBigBoard(sp)}
              onOpenFile={(space, file) => setReading({ space, file })}
            />
          ))
        )}

        <PillButton seedKey="new-space:bottom" estWidth={320} size="lg" className="bottom-new" onClick={addSpace}>
          New space
        </PillButton>

        <div className="main-foot">{foot}</div>
      </main>

      {reading && (
        <Reader
          spaceId={reading.space.id}
          file={reading.file}
          me={me}
          people={people}
          isFinished={isFinishedSpace(reading.space, now)}
          onClose={() => setReading(null)}
        />
      )}

      {bigBoard && (
        <div className="big-board" role="dialog" aria-modal="true" aria-label="Whiteboard">
          <Whiteboard
            spaceId={bigBoard.id}
            me={me}
            people={people}
            variant="big"
            docTitle={spaceTitle(bigBoard)}
            isFinished={isFinishedSpace(bigBoard, now)}
            onClose={() => setBigBoard(null)}
          />
        </div>
      )}
    </AppShell>
  );
}

function LibraryBranch({
  head,
  me,
  people,
  now,
  searching,
  boardItems,
  fileItems,
  onOpenBoard,
  onOpenFile,
}: {
  head: Space;
  me: string;
  people: Record<string, User>;
  now: number;
  searching: boolean;
  boardItems: { space: Space; label: string; authors: string }[];
  fileItems: { space: Space; file: HungFile }[];
  onOpenBoard: (s: Space) => void;
  onOpenFile: (s: Space, f: HungFile) => void;
}) {
  const { requireVerifiedForUpload } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const cardsRef = useRef<HTMLUListElement>(null);
  const inView = useRef(true);
  const lastScrollLeft = useRef(0);
  const pend = useRef({ angle: 0, vel: 0, raf: 0, lastT: 0 });
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const seed = useSeed(`lib-branch:${head.id}`);
  const finished = isFinishedSpace(head, now);
  const canHang = !finished && !searching;

  const kickPendulum = (impulse: number) => {
    if (!inView.current || typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const p = pend.current;
    p.vel = Math.max(-14.6, Math.min(14.6, p.vel + impulse));
    if (p.raf) return;
    p.lastT = performance.now();
    const list = cardsRef.current;
    const items = list
      ? Array.from(list.children).map((node) => {
          const el = node as HTMLElement;
          return {
            el,
            drop: Number.parseFloat(el.style.getPropertyValue("--drop")) || 0,
            tilt: Number.parseFloat(el.style.getPropertyValue("--tilt")) || 0,
            dir: Number.parseFloat(el.style.getPropertyValue("--dir")) || 1,
          };
        })
      : [];
    for (const it of items) it.el.style.willChange = "transform";

    const step = (nowT: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (nowT - p.lastT) / 1000));
      p.lastT = nowT;
      // Damped pendulum: short string frequency with gentle decay so it swings 2-3 times and rests.
      const accel = -140 * p.angle - 9.5 * p.vel;
      p.vel += accel * dt;
      p.angle = Math.max(-1.46, Math.min(1.46, p.angle + p.vel * dt));
      const settled = Math.abs(p.angle) < 0.02 && Math.abs(p.vel) < 0.08;
      if (settled) {
        p.angle = 0;
        p.vel = 0;
        p.raf = 0;
        for (const it of items) {
          it.el.style.transform = "";
          it.el.style.willChange = "";
        }
        return;
      }
      for (const it of items) {
        const rot = it.tilt + p.angle * it.dir;
        it.el.style.transform = `translate3d(0, ${it.drop}px, 0) rotate(${rot.toFixed(2)}deg)`;
      }
      p.raf = requestAnimationFrame(step);
    };
    p.raf = requestAnimationFrame(step);
  };

  useEffect(() => {
    const list = cardsRef.current;
    let io: IntersectionObserver | null = null;
    if (list && typeof IntersectionObserver !== "undefined") {
      io = new IntersectionObserver(
        (entries) => {
          inView.current = entries.some((e) => e.isIntersecting);
          if (!inView.current && pend.current.raf) {
            cancelAnimationFrame(pend.current.raf);
            pend.current.raf = 0;
            pend.current.angle = 0;
            pend.current.vel = 0;
            for (const node of Array.from(list.children)) {
              const el = node as HTMLElement;
              el.style.transform = "";
              el.style.willChange = "";
            }
          }
        },
        { rootMargin: "120px" },
      );
      io.observe(list);
    }

    let lastY = window.scrollY;
    const onWinScroll = () => {
      const dy = window.scrollY - lastY;
      lastY = window.scrollY;
      if (!inView.current) return;
      if (Math.abs(dy) >= 0.5) kickPendulum(Math.max(-3.6, Math.min(3.6, dy * 0.04)));
    };
    window.addEventListener("scroll", onWinScroll, { passive: true });
    return () => {
      io?.disconnect();
      window.removeEventListener("scroll", onWinScroll);
      if (pend.current.raf) cancelAnimationFrame(pend.current.raf);
    };
  }, []);

  const onCardsScroll = () => {
    const el = cardsRef.current;
    if (!el) return;
    const dx = el.scrollLeft - lastScrollLeft.current;
    lastScrollLeft.current = el.scrollLeft;
    if (Math.abs(dx) < 0.2) return;
    kickPendulum(Math.max(-10.4, Math.min(10.4, dx * 0.29)));
  };

  const flash = (t: string) => {
    setNote(t);
    setTimeout(() => setNote(null), 2600);
  };

  const add = async (f: File | undefined) => {
    if (!f || finished) return;
    if (!requireVerifiedForUpload()) return;
    if (/\.apkg$/i.test(f.name)) setBusy(true);
    const res = await hangUpFile(head.id, f, me);
    setBusy(false);
    if (!res.ok) flash(res.error);
  };

  const bare = boardItems.length === 0 && fileItems.length === 0;
  let idx = 0;

  return (
    <section
      className={`space lib-sec ${drag ? "is-drag" : ""}`}
      onDragOver={(e) => {
        if (finished || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false);
      }}
      onDrop={(e) => {
        if (finished) return;
        const f = e.dataTransfer.files?.[0];
        setDrag(false);
        if (!f) return;
        e.preventDefault();
        add(f);
      }}
    >
      <header className="space-head">
        <h2>
          <Link href={`/space/${head.id}`} className="space-title-link">
            {spaceTitle(head)}
          </Link>
        </h2>
        <span className="hand due">{dueLabel(head.due, new Date(now))}</span>
      </header>

      <SkyBranch seedKey={head.id} className="lib-sky-branch" />

      {(!bare || canHang) && (
        <ul ref={cardsRef} className="lib-cards" onScroll={onCardsScroll}>
          {boardItems.map(({ space, label, authors }) => {
            const i = idx++;
            const tilt = rng(`${seed}:wb:${space.id}`).range(-2.1, 2.1);
            const dir = rng(`${seed}:wb:${space.id}:dir`).range(0, 1) < 0.5 ? -1 : 1;
            return (
              <li
                key={`wb:${space.id}`}
                style={{ "--tilt": `${tilt.toFixed(2)}deg`, "--drop": `${(i % 2) * 6}px`, "--dir": dir } as React.CSSProperties}
              >
                <button type="button" className="lib-hang-card is-board" onClick={() => onOpenBoard(space)}>
                  <Wobble seedKey={`lib-wb:${space.id}`} fill="#ffffff" radius={18} tilt={0} estWidth={195} />
                  <span className="lib-hang-in">
                    <span className="lib-wb-mini" aria-hidden>
                      <Whiteboard spaceId={space.id} me={me} people={people} variant="preview" isFinished />
                    </span>
                    <span className="lib-hang-foot">
                      <span className="lib-card-name">{label}</span>
                      <span className="hand lib-card-meta">{authors}</span>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}

          {fileItems.map(({ space, file }) => {
            const i = idx++;
            const tilt = rng(`${seed}:f:${file.id}`).range(-2.2, 2.2);
            const dir = rng(`${seed}:f:${file.id}:dir`).range(0, 1) < 0.5 ? -1 : 1;
            const who = file.by === me ? "you" : (people[file.by]?.name ?? "someone");
            return (
              <li
                key={`f:${space.id}:${file.id}`}
                style={{ "--tilt": `${tilt.toFixed(2)}deg`, "--drop": `${(i % 2) * 6}px`, "--dir": dir } as React.CSSProperties}
              >
                <button type="button" className="lib-hang-card" onClick={() => onOpenFile(space, file)}>
                  <Wobble seedKey={`lib-f:${space.id}:${file.id}`} fill="#ffffff" radius={18} tilt={0} estWidth={195} />
                  <span className="lib-hang-in">
                    <span className="lib-card-name">{file.name}</span>
                    <span className="hand lib-card-meta">
                      {FILE_KIND_LABEL[file.kind]}, from {who}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}

          {canHang && (
            <li style={{ "--tilt": "0deg", "--drop": "0px" } as React.CSSProperties}>
              <button
                type="button"
                className="lib-hang-card is-add"
                disabled={busy}
                onClick={() => {
                  if (!requireVerifiedForUpload()) return;
                  input.current?.click();
                }}
              >
                <Wobble
                  seedKey={`lib-add:${head.id}`}
                  fill={drag ? "rgba(255,255,255,0.68)" : "rgba(255,255,255,0.36)"}
                  stroke="var(--ink-soft)"
                  strokeWidth={2}
                  dashed={[8, 6]}
                  radius={18}
                  tilt={0}
                  estWidth={195}
                />
                <span className="lib-add-label">{busy ? "Unpacking the deck…" : "Hang up a file"}</span>
              </button>
              <input
                ref={input}
                type="file"
                accept=".pdf,application/pdf,image/*,.txt,.md,text/plain,.apkg"
                hidden
                onChange={(e) => {
                  add(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </li>
          )}
        </ul>
      )}

      {bare && <p className="status lib-bare">A bare branch. Nothing hung up yet.</p>}
      {note && (
        <p className="hung-note" aria-live="polite">
          {note}
        </p>
      )}
    </section>
  );
}
