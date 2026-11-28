"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { hasProfile } from "@/lib/auth/types";
import { clock, dueLabel, dueLong, duration, expiryLabel } from "@/lib/dates";
import {
  expiresAtOf,
  finishedAtOf,
  flyOff,
  isFinishedSpace,
  isSitting,
  reapStale,
  sit,
  spaceTitle,
  shortTask,
  stampFinishedSpace,
  useAllSpaces,
  useFiles,
  useNow,
  usePeople,
  usePresence,
  useSessions,
  useSpace,
  useSpaceLoaded,
  useSpaces,
  useTotals,
} from "@/lib/store/spaces";
import type { EmoteId } from "@/lib/bird3d/params";
import { channelFor, type Channel } from "@/lib/store/live";
import { useChat, useChatRead, useChatReady } from "@/lib/store/chat";
import { useVoice } from "@/lib/voice/useVoice";
import { markUnlockSeenNow, UNLOCK_BEATS } from "@/lib/store/stats";
import { MAX_BIRDS, type HungFile, type Sitting } from "@/lib/store/types";
import { sittersOf } from "@/lib/store/views";
import { useWide } from "@/lib/useWide";
import { AppShell } from "@/components/AppShell";
import { UnlockPopup } from "@/components/UnlockModal";
import { Wobble } from "@/components/Wobble";
import { Chat } from "./Chat";
import { Confetti } from "./Confetti";
import { Talk } from "./Talk";
import { BackButton } from "@/components/BackButton";
import { PillButton } from "@/components/PillButton";
import { HungUp } from "./HungUp";
import { Perchers, type Percher } from "./Perchers";
import { Podium, type PodiumEntry } from "./Podium";
import { Points } from "./Points";
import { EdgeSheet } from "@/components/EdgeSheet";
import { Reader } from "./Reader";
import { SessionOver } from "./SessionOver";
import { SpaceList } from "./SpaceList";
import { Whiteboard } from "./Whiteboard";

const FIRST_PERCH_BEAT = UNLOCK_BEATS.find((b) => b.id === "first_perch")!;

/**
 * One space (one deadline). Two moods:
 *  - before you sit (mockup 5): who's here, the board and files at a glance, a big "Perch".
 *  - sitting (mockup 6): your time ticking, the whiteboard front and centre,
 *    Talk and Chat, hung-up files and points beside it, "Fly off" when you're done.
 *    Chat open is mockup 7.
 * Flying off shows the "that's a night" card (mockup 8).
 */
export function SpacePage({ id }: { id: string }) {
  const { ready, user } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const me = user?.uid ?? "";

  const space = useSpace(id);
  const spaceLoaded = useSpaceLoaded(id);
  const spaces = useSpaces(user?.uid);
  const allSpaces = useAllSpaces(user?.uid);
  const spaceIds = useMemo(() => allSpaces.map((s) => s.id), [allSpaces]);
  const presence = usePresence(id);
  const totals = useTotals(id);
  const files = useFiles(id);
  const sessions = useSessions(spaceIds);
  const people = usePeople();
  const now = useNow(15_000);
  const wide = useWide();
  const finished = !!space && isFinishedSpace(space, now);

  const [ended, setEnded] = useState<Sitting | null>(null);
  const [overSessions, setOverSessions] = useState<Sitting[]>([]);
  const [big, setBig] = useState(false);
  const [bigDoc, setBigDoc] = useState(false);
  const [reading, setReading] = useState<HungFile | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [justPlanted, setJustPlanted] = useState(false);
  const [showInvitePrompt, setShowInvitePrompt] = useState(false);
  const [squeePopupOpen, setSqueePopupOpen] = useState(false);
  const [remoteEmotes, setRemoteEmotes] = useState<Record<string, { emote: EmoteId; key: number }>>({});
  const emoteChanRef = useRef<Channel | null>(null);

  useEffect(() => {
    if (ready && !hasProfile(user)) router.replace(`/?next=${encodeURIComponent(`/space/${id}`)}`);
  }, [ready, user, router, id]);

  useEffect(() => {
    if (!space) return;
    if (finished) {
      stampFinishedSpace(space, now);
      if (me && isSitting(presence[me], now)) flyOff(space.id, me, finishedAtOf(space));
      return;
    }
    reapStale([space.id]);
  }, [space, finished, me, presence, now]);

  // Persist Beat 4 share prompt for this first branch across /stats visits until Bring someone is clicked.
  useEffect(() => {
    if (!me || typeof window === "undefined") return;
    try {
      const savedId = window.localStorage.getItem(`perch:welcomeInviteSpace:${me}`);
      if (savedId === id) setShowInvitePrompt(true);
    } catch {
      /* ignore */
    }
  }, [me, id]);

  // Arrived from "Perch with them" or first-branch welcome: sit straight down.
  const sat = useRef(false);
  useEffect(() => {
    const isWelcome = params.get("welcome") === "1";
    const isSit = params.get("sit") === "1";
    if (!sat.current && space && !finished && me && (isSit || isWelcome) && space.members.includes(me)) {
      sat.current = true;
      sit(space.id, me);
      if (isWelcome) {
        markUnlockSeenNow(me, ["first_perch"]);
        try {
          window.localStorage.setItem(`perch:welcomeInviteSpace:${me}`, space.id);
        } catch {
          /* ignore */
        }
        setJustPlanted(true);
        setShowInvitePrompt(true);
        setSqueePopupOpen(true);
      }
      router.replace(`/space/${space.id}`);
    }
  }, [space, finished, me, params, router]);

  useEffect(() => {
    if (!justPlanted || squeePopupOpen || !me) return;
    const tEmote = setTimeout(() => {
      setRemoteEmotes((prev) => ({
        ...prev,
        [me]: { emote: "squee", key: performance.now() },
      }));
    }, 240);
    return () => clearTimeout(tEmote);
  }, [justPlanted, squeePopupOpen, me]);

  // Not a member? The friend's-link page is where you join.
  useEffect(() => {
    if (space && me && !space.members.includes(me)) router.replace(`/s/${space.code}`);
  }, [space, me, router]);

  const sitting = !finished && isSitting(presence[me], now);
  const amMember = !!space && !!me && space.members.includes(me);

  // Sitting here with the page open is what lets you hear the branch (lib/voice/call.ts).
  const voice = useVoice(id, me, sitting && amMember && !finished, !!presence[me]?.asleep);

  const messages = useChat(amMember ? id : undefined);
  const readAt = useChatRead(amMember ? id : undefined, me);
  const chatReady = useChatReady(amMember ? id : undefined, me);
  const unread = chatReady && !chatOpen && messages.some((m) => m.by !== me && m.at > readAt);

  // A voice note left while you were away opens up as you land. It doesn't play itself: your call.
  const landed = useRef(false);
  useEffect(() => {
    if (!sitting) {
      landed.current = false;
      setChatOpen(false);
      return;
    }
    if (landed.current || !chatReady) return;
    landed.current = true;
    if (messages.some((m) => m.voice && m.by !== me && m.at > readAt)) setChatOpen(true);
  }, [sitting, chatReady, messages, readAt, me]);

  const fireBranchEmote = useCallback(
    (targetUid: string, em?: EmoteId) => {
      const emoteToPlay: EmoteId = em ?? (targetUid === me ? user?.emote : people[targetUid]?.emote) ?? "chirp";
      setRemoteEmotes((prev) => ({
        ...prev,
        [targetUid]: { emote: emoteToPlay, key: performance.now() },
      }));
      emoteChanRef.current?.postMessage({ targetUid, emote: emoteToPlay });
    },
    [me, user?.emote, people],
  );

  const perch = useCallback(() => {
    if (!space) return;
    sit(space.id, me);
    fireBranchEmote(me, user?.emote ?? "chirp");
  }, [space, me, fireBranchEmote, user?.emote]);
  const leave = useCallback(() => {
    if (!space) return;
    const s = flyOff(space.id, me);
    if (!s) return;
    // People still sitting count as overlapping right up to now.
    const live: Sitting[] = sittersOf(space, presence, Date.now())
      .filter((uid) => uid !== me)
      .map((uid) => ({ id: `live-${uid}`, uid, spaceId: space.id, start: presence[uid].since ?? s.start, end: s.end }));
    setOverSessions(live);
    setEnded(s);
    setBig(false);
    setChatOpen(false);
  }, [space, me, presence]);

  const invite = useCallback(() => {
    if (!space) return;
    if (showInvitePrompt && me) {
      setShowInvitePrompt(false);
      try {
        if (window.localStorage.getItem(`perch:welcomeInviteSpace:${me}`) === space.id) {
          window.localStorage.removeItem(`perch:welcomeInviteSpace:${me}`);
        }
      } catch {
        /* ignore */
      }
    }
    router.push(`/space/${space.id}/invite`);
  }, [space, router, showInvitePrompt, me]);

  // Escape closes the big board; no page scroll behind it.
  useEffect(() => {
    if (!big) return;
    document.body.classList.add("no-scroll");
    // (Escape inside a text box only finishes the box.)
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && setBig(false);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.classList.remove("no-scroll");
      window.removeEventListener("keydown", onKey);
    };
  }, [big]);

  const sitters = useMemo(() => (space ? sittersOf(space, presence, now) : []), [space, presence, now]);

  // Real-time branch-wide emote sync: patting a bird or landing fires their equipped emote for everyone on the branch.
  useEffect(() => {
    if (!amMember || finished) return;
    const chan = channelFor(`emote:${id}`);
    emoteChanRef.current = chan;
    if (chan) {
      chan.onmessage = (e) => {
        const msg = e.data as { targetUid?: string; emote?: EmoteId } | null;
        if (!msg?.targetUid || !msg.emote) return;
        setRemoteEmotes((prev) => ({
          ...prev,
          [msg.targetUid!]: { emote: msg.emote!, key: performance.now() },
        }));
      };
    }
    return () => {
      emoteChanRef.current = null;
      chan?.close();
    };
  }, [amMember, finished, id]);

  if (!ready || !hasProfile(user)) return null;

  if (!space) {
    // Still asking. Don't say "not here" about a branch that's on its way.
    if (!spaceLoaded) return null;
    return (
      <main className="sp-missing">
        <h1 className="hand">this branch isn&apos;t here</h1>
        <p>The link might be off by a letter. Ask whoever sent it.</p>
        <Link href="/study" className="onb-link">
          Back to your spaces
        </Link>
      </main>
    );
  }
  if (!space.members.includes(me)) return null;

  if (ended) {
    return (
      <SessionOver
        space={space}
        ended={ended}
        sessions={[...sessions, ...overSessions]}
        people={people}
        me={me}
        onDone={() => setEnded(null)}
      />
    );
  }

  const nameOf = (uid: string) => (uid === me ? "you" : (people[uid]?.name ?? "someone"));
  const birds: Percher[] = sitters.map((uid) => {
    const p = presence[uid];
    return {
      uid,
      name: people[uid]?.name ?? "someone",
      color: people[uid]?.color,
      hat: people[uid]?.hat,
      lower: people[uid]?.lower,
      emote: uid === me ? user?.emote : people[uid]?.emote,
      asleep: p.asleep,
      ...(sitting
        ? // Just who it is. Points live in the points list; repeating them under every bird is noise.
          { label: p.asleep ? `${nameOf(uid)}, out cold` : nameOf(uid) }
        : { label: nameOf(uid), sub: p.asleep ? `${duration(now - (p.since ?? now))}, asleep` : duration(now - (p.since ?? now)) }),
    };
  });
  const room = MAX_BIRDS - sitters.length;

  const side = (
    <>
      <SpaceList spaces={spaces} current={space.id} me={me} />
      {finished && (
        <div className="sp-side-archive">
          <Link href="/archive" className="archive-nav">
            <span className="hand archive-nav-label">archive</span>
          </Link>
        </div>
      )}
    </>
  );
  const reader = reading && (
    <Reader spaceId={space.id} file={reading} me={me} people={people} onClose={() => setReading(null)} isFinished={finished} />
  );

  // ─────────── finished (podium + read-only archive) ───────────
  if (finished) {
    const podiumEntries: PodiumEntry[] = [...space.members]
      .sort((a, b) => (totals[b] ?? 0) - (totals[a] ?? 0) || (a === me ? -1 : b === me ? 1 : 0))
      .slice(0, 3)
      .map((uid) => ({
        uid,
        name: people[uid]?.name ?? "someone",
        label: nameOf(uid),
        color: people[uid]?.color,
        hat: people[uid]?.hat,
        lower: people[uid]?.lower,
        emote: uid === me ? user?.emote : people[uid]?.emote,
        points: Math.floor((totals[uid] ?? 0) / 60_000),
      }));

    return (
      <AppShell
        bottomBar={false}
        side={side}
        sideFoot={
          <PillButton seedKey="new-space:side" tone="outline" estWidth={190} size="lg" className="side-new" onClick={() => router.push("/new")}>
            New space
          </PillButton>
        }
      >
        <Confetti seedKey={space.id} />
        <main className="main sp-main sp-finished">
          <div className="sp-top">
            <BackButton onClick={() => router.push("/archive")} label="Back to archive" className="sp-back sp-back-finished" />
            <PillButton
              seedKey={`spinoff:${space.id}`}
              estWidth={140}
              className="sp-bring"
              onClick={() => router.push(`/new?from=${encodeURIComponent(space.id)}`)}
            >
              Spin off
            </PillButton>
          </div>
          <header className="sp-head">
            <h1 className="sp-title">{spaceTitle(space)}</h1>
            <p className="hand sp-due">{dueLabel(space.due)}</p>
            <p className="hand sp-expiry">{expiryLabel(expiresAtOf(space), now)}</p>
          </header>

          <Podium spaceId={space.id} entries={podiumEntries} />

          <div className="sheet sp-sheet is-finished">
            <Chat space={space} me={me} people={people} presence={presence} sessions={sessions} now={now} isFinished />
            <section className="sp-board-peek">
              <div className="sp-board-head">
                <h2 className="hand sec-title">on the whiteboard</h2>
                <button
                  type="button"
                  className="onb-link sp-inspect"
                  onClick={() => {
                    setBigDoc(false);
                    setBig(true);
                  }}
                >
                  Inspect
                </button>
              </div>
              <Whiteboard
                spaceId={space.id}
                me={me}
                people={people}
                variant="preview"
                isFinished
                onOpenBig={(d) => {
                  setBigDoc(d);
                  setBig(true);
                }}
              />
            </section>
            <div className="sp-col">
              <HungUp spaceId={space.id} me={me} people={people} files={files} onOpen={setReading} isFinished />
              <Points space={space} spaces={allSpaces} presence={presence} totals={totals} people={people} me={me} now={now} isFinished />
            </div>
          </div>
        </main>

        {big && (
          <div className="big-board" role="dialog" aria-modal="true" aria-label="Whiteboard, read only">
            <Whiteboard
              spaceId={space.id}
              me={me}
              people={people}
              variant="big"
              docTitle={spaceTitle(space)}
              startInDoc={bigDoc}
              isFinished
              onClose={() => setBig(false)}
            />
          </div>
        )}
        {reader}
      </AppShell>
    );
  }

  // ─────────── sitting ───────────
  if (sitting) {
    const lower = (
      <>
        <HungUp spaceId={space.id} me={me} people={people} files={files} onOpen={setReading} />
        <Points space={space} spaces={spaces} presence={presence} totals={totals} people={people} me={me} now={now} />
      </>
    );
    const talk = <Talk voice={voice} people={people} unread={unread} onChat={() => setChatOpen(true)} />;
    // Reading a hung-up file while sitting: the branch and Talk come along, along the bottom.
    const dockedReader = reading && (
      <Reader
        spaceId={space.id}
        file={reading}
        me={me}
        people={people}
        onClose={() => setReading(null)}
        dock={
          <>
            <Perchers
              seedKey={`space:${space.id}:reader`}
              className="reader-perch"
              birds={birds.map((b) => ({ ...b, sub: undefined }))}
              wide={{ start: 0.08, step: 0.085 }}
              narrow={{ start: 0.14, step: 0.24 }}
              narrowMax={4}
            />
            <div className="reader-talk">
              {/* Tucked into the corner (phone: along the bottom), not floating: the branch runs in under it. */}
              <span className="reader-talk-sheet is-wide">
                <EdgeSheet seedKey={`reader-talk:${space.id}`} open={{ right: true, bottom: true }} />
              </span>
              <span className="reader-talk-sheet is-narrow">
                <EdgeSheet seedKey={`reader-talk-n:${space.id}`} open={{ left: true, right: true, bottom: true }} />
              </span>
              {talk}
            </div>
          </>
        }
      />
    );
    const chat = (
      <Chat space={space} me={me} people={people} presence={presence} sessions={sessions} now={now} voice={voice} onClose={() => setChatOpen(false)} />
    );
    return (
      <AppShell
        bottomBar={false}
        suppressUnlocks={squeePopupOpen}
        className="shell-sitting"
        side={side}
        sideFoot={
          <PillButton seedKey="fly-off:side" tone="outline" estWidth={190} size="lg" className="side-new" onClick={leave}>
            Fly off
          </PillButton>
        }
        after={
          wide && (
            <aside className={`sp-right ${chatOpen ? "has-chat" : ""}`}>
              {chatOpen ? (
                chat
              ) : (
                <>
                  {talk}
                  {lower}
                </>
              )}
            </aside>
          )
        }
      >
        <main className="main sp-main is-sitting">
          <header className="sit-head">
            <div className="sit-clock">
              <p className="sit-meta">
                {space.course ? `${space.course} ${shortTask(space.task)}` : shortTask(space.task)}, {dueLabel(space.due)}
              </p>
              <p className="sit-timer" aria-label={`You've been here ${duration(now - (presence[me].since ?? now))}`}>
                {clock(now - (presence[me].since ?? now))}
              </p>
            </div>
            {!wide && talk}
          </header>
          <div className="sit-branch-wrap">
            <Perchers
              seedKey={`space:${space.id}`}
              className="sit-branch"
              birds={birds}
              remoteEmotes={remoteEmotes}
              onPatBird={(uid) => fireBranchEmote(uid)}
              seats={Math.min(room, 1)}
              onSeat={invite}
              wide={{ start: 0.42, step: 0.11 }}
              narrow={{ start: 0.16, step: 0.3 }}
            />
            {showInvitePrompt && space.members.length === 1 && (
              <div className="sit-welcome-status">
                <Wobble
                  seedKey={`welcome-note:${space.id}`}
                  fill="rgba(255, 255, 255, 0.72)"
                  stroke="var(--ink-soft)"
                  strokeWidth={1.5}
                  radius={18}
                  tilt={0}
                  estWidth={560}
                />
                <div className="sit-welcome-status-in">
                  <div className="sit-welcome-copy">
                    <p className="hand" style={{ margin: "0 0 2px", fontSize: 18, color: "var(--ink)" }}>
                      it&apos;s nicer with someone else on the branch
                    </p>
                    <p style={{ margin: 0 }}>
                      Perch gets way more fun with the right people around. Invite a friend you enjoy studying with, or just use it as an elaborate excuse to get their notes.
                    </p>
                  </div>
                  <PillButton seedKey={`welcome-bring:${space.id}`} tone="outline" estWidth={148} className="sit-welcome-bring" onClick={invite}>
                    Bring someone
                  </PillButton>
                </div>
              </div>
            )}
          </div>
          <div className="sheet sit-sheet">
            <Whiteboard
              spaceId={space.id}
              me={me}
              people={people}
              variant="panel"
              docTitle={spaceTitle(space)}
              onOpenBig={(doc) => {
                setBigDoc(doc);
                setBig(true);
              }}
            />
            {!wide && (
              <div className="sit-lower">
                {lower}
                <PillButton seedKey="fly-off:bottom" tone="outline" estWidth={420} size="lg" className="sit-flyoff" onClick={leave}>
                  Fly off
                </PillButton>
              </div>
            )}
          </div>
        </main>

        {big && (
          <div className="big-board" role="dialog" aria-modal="true" aria-label="Whiteboard, full screen">
            <Whiteboard
              spaceId={space.id}
              me={me}
              people={people}
              variant="big"
              docTitle={spaceTitle(space)}
              startInDoc={bigDoc}
              onClose={() => setBig(false)}
            />
            {/* The branch along the bottom of the board: everyone's still right there. */}
            <Perchers
              seedKey={`space:${space.id}:big`}
              className="big-perch"
              birds={birds.map((b) => ({ ...b, sub: undefined, label: b.label }))}
              wide={{ start: 0.1, step: 0.09 }}
              narrow={{ start: 0.14, step: 0.24 }}
              narrowMax={4}
            />
          </div>
        )}
        {/* Tablet: a panel down the right, the board still usable beside it. Phone: the whole screen, branch on top. */}
        {dockedReader}
        {chatOpen && (!wide || reading) && (
          <div className={`chat-sheet ${reading ? "over-reader" : ""}`} role="dialog" aria-label="Chat">
            <div className="chat-sheet-top">
              <button type="button" className="chat-sheet-down" onClick={() => setChatOpen(false)} aria-label="Close chat">
                <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden>
                  <path d="M4.8 8.6 L11.9 15.6 L19.3 8.3" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <span className="chat-sheet-timer">{clock(now - (presence[me].since ?? now))}</span>
            </div>
            <Perchers
              seedKey={`space:${space.id}:chat`}
              className="chat-sheet-branch"
              birds={birds.map((b) => ({ ...b, label: undefined, sub: undefined }))}
              narrow={{ start: 0.16, step: 0.24 }}
              narrowMax={4}
            />
            <div className="chat-sheet-body">{chat}</div>
          </div>
        )}
        {squeePopupOpen && (
          <UnlockPopup
            user={{
              uid: me,
              name: user.name,
              color: user.color,
              hat: user.hat,
              lower: user.lower,
              emote: user.emote,
            }}
            beats={[FIRST_PERCH_BEAT]}
            ctaLabel="View it in stats"
            laterLabel="next"
            welcomeFirst
            onClose={() => setSqueePopupOpen(false)}
          />
        )}
      </AppShell>
    );
  }

  // ─────────── before you sit ───────────
  return (
    <AppShell
      bottomBar={false}
      side={side}
      sideFoot={
        <PillButton seedKey="new-space:side" tone="outline" estWidth={190} size="lg" className="side-new" onClick={() => router.push("/new")}>
          New space
        </PillButton>
      }
    >
      <main className="main sp-main">
        <div className="sp-top">
          <BackButton onClick={() => router.push("/study")} label="Back to your spaces" className="sp-back" />
          <PillButton seedKey={`bring:${space.id}`} tone="outline" estWidth={180} className="sp-bring" onClick={invite}>
            Bring someone
          </PillButton>
        </div>
        <header className="sp-head">
          <h1 className="sp-title">{spaceTitle(space)}</h1>
          <p className="hand sp-due">{dueLong(space.due)}</p>
        </header>

        <Perchers
          seedKey={`space:${space.id}`}
          className="sp-branch"
          birds={birds}
          remoteEmotes={remoteEmotes}
          onPatBird={(uid) => fireBranchEmote(uid)}
          seats={Math.min(room, sitters.length ? 2 : 3)}
          onSeat={invite}
          wide={{ start: 0.14, step: 0.13 }}
          narrow={{ start: 0.16, step: 0.32 }}
        >
          <PillButton seedKey={`perch:${space.id}`} size="lg" estWidth={360} className="sp-perch-wide" onClick={perch}>
            Perch
          </PillButton>
        </Perchers>
        {!sitters.length && <p className="hand sp-nobody">Nobody&apos;s on the branch. You&apos;d be first.</p>}

        <div className="sheet sp-sheet">
          <Chat space={space} me={me} people={people} presence={presence} sessions={sessions} now={now} peek />
          <section className="sp-board-peek">
            <h2 className="hand sec-title">on the whiteboard</h2>
            <Whiteboard spaceId={space.id} me={me} people={people} variant="preview" />
          </section>
          <div className="sp-col">
            <HungUp spaceId={space.id} me={me} people={people} files={files} onOpen={setReading} />
            <Points space={space} spaces={allSpaces} presence={presence} totals={totals} people={people} me={me} now={now} />
          </div>
        </div>

        <div className="sp-perch-bar">
          <PillButton seedKey={`perch-bar:${space.id}`} size="lg" estWidth={420} className="sp-perch-narrow" onClick={perch}>
            Perch
          </PillButton>
        </div>
      </main>
      {reader}
    </AppShell>
  );
}
