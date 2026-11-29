"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { hasProfile } from "@/lib/auth/types";
import { dueLabel, duration } from "@/lib/dates";
import type { BirdHandle } from "@/lib/bird3d/stage";
import {
  joinSpace,
  isFinishedSpace,
  sit,
  spaceTitle,
  STALE_MS,
  useInviteByCode,
  useIsMember,
  useIsMemberKnown,
  useNow,
} from "@/lib/store/spaces";
import { MAX_BIRDS } from "@/lib/store/types";
import { joinNames } from "@/lib/store/views";
import { Bird } from "@/components/Bird";
import { PillButton } from "@/components/PillButton";
import { Perchers } from "./Perchers";

export function FriendLink({ code }: { code: string }) {
  const { ready, user } = useAuth();
  const router = useRouter();
  const { invite, loaded } = useInviteByCode(code);
  const isMember = useIsMember(invite?.id, user?.uid);
  const now = useNow(20_000);
  const [full, setFull] = useState(false);
  const [joining, setJoining] = useState(false);
  const signedIn = hasProfile(user);

  useEffect(() => {
    if (invite && user && isMember) router.replace(`/space/${invite.id}`);
  }, [invite, user, isMember, router]);

  const memberKnown = useIsMemberKnown(invite?.id, user?.uid);
  const autoJoined = useRef(false);

  const join = useCallback(async () => {
    if (!invite || !user || joining) return;
    setJoining(true);
    try {
      const r = await joinSpace(invite.id, user.uid, code, invite.slots);
      if (r === "full") return setFull(true);
      if (r === "missing") return;
      // Sit right here so the membership redirect doesn't need ?sit=1.
      sit(invite.id, user.uid);
      router.push(`/space/${invite.id}`);
    } finally {
      setJoining(false);
    }
  }, [invite, user, joining, code, router]);

  // One tap: opening the link while signed in sits you down on their branch.
  useEffect(() => {
    if (autoJoined.current || !invite || !signedIn || !memberKnown || isMember) return;
    if (isFinishedSpace(invite, Date.now()) || Object.keys(invite.slots ?? {}).length >= MAX_BIRDS) return;
    autoJoined.current = true;
    join();
  }, [invite, signedIn, memberKnown, isMember, join]);

  const onHandle = useCallback((h: BirdHandle | null) => h?.flap(Infinity), []);

  if (!ready) return null;
  if (!invite) {
    if (!loaded) return null;
    return (
      <main className="flow friend">
        <span className="hand friend-logo">perch</span>
        <div className="friend-head">
          <h1 className="hand flow-title">this link doesn&apos;t lead anywhere</h1>
          <p className="flow-sub">It might be off by a letter. Ask whoever sent it to send it again.</p>
        </div>
      </main>
    );
  }

  const sitters = Object.entries(invite.sitters ?? {})
    .filter(([, s]) => now - s.lastSeen < STALE_MS)
    .sort((a, b) => a[1].since - b[1].since);
  const host = invite.host ?? "Someone";
  const doing = sitters.length
    ? `${joinNames(sitters.map(([, s]) => s.name || "someone"))} ${sitters.length > 1 ? "are" : "is"} doing`
    : `${host}'s doing`;
  const isFull = Object.keys(invite.slots ?? {}).length >= MAX_BIRDS;
  const finished = isFinishedSpace(invite, now);

  const go = () => {
    if (finished || joining) return;
    if (!signedIn) return router.push(`/?next=${encodeURIComponent(`/s/${code}`)}`);
    join();
  };

  if (finished) {
    return (
      <main className="flow friend">
        <span className="hand friend-logo">perch</span>
        <div className="friend-head">
          <h1 className="hand flow-title">{spaceTitle(invite)} wrapped up</h1>
          <p className="flow-sub">This branch is finished, {dueLabel(invite.due)}.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="flow friend">
      <span className="hand friend-logo">perch</span>
      <header className="friend-head">
        <h1 className="hand flow-title">{host} saved you a spot</h1>
        <p className="flow-sub">
          {doing} <strong>{spaceTitle(invite)}</strong>
          {sitters.length ? " right now" : ""}. It&apos;s {dueLabel(invite.due)}.
        </p>
      </header>

      <div className="friend-scene">
        <Perchers
          seedKey={`friend:${invite.id}`}
          className="friend-branch"
          birds={sitters.map(([key, s]) => ({
            uid: key,
            name: s.name || "someone",
            color: s.color,
            asleep: s.asleep,
            label: s.name || "someone",
            sub: duration(now - s.since),
          }))}
          seats={isFull ? 0 : 1}
          seatLabel="you?"
          wide={{ start: 0.32, step: 0.12 }}
          narrow={{ start: 0.18, step: 0.32 }}
        />
        {!isFull && (
          <div className="friend-hover" aria-hidden>
            <Bird id={user?.uid ?? `guest:${code}`} name={user?.name ?? "you"} color={user?.color} hat={user?.hat} lower={user?.lower} onHandle={onHandle} />
          </div>
        )}
      </div>

      <div className="friend-go">
        {isFull || full ? (
          <p className="flow-sub">This branch is full. Six is plenty.</p>
        ) : (
          <PillButton seedKey="friend:go" estWidth={560} size="lg" className="onb-cta friend-cta" disabled={joining} onClick={go}>
            Perch with them
          </PillButton>
        )}
        <p className="friend-foot">
          {signedIn
            ? `You'll land as ${user.name}.`
            : "Nothing to install. An email and a name for your bird, then you're on the branch."}
        </p>
      </div>
    </main>
  );
}
