"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { hasProfile } from "@/lib/auth/types";
import { dueLabel, duration } from "@/lib/dates";
import type { BirdHandle } from "@/lib/bird3d/stage";
import { joinSpace, isFinishedSpace, sit, spaceTitle, useNow, usePeople, usePresence, useSpaceByCode } from "@/lib/store/spaces";
import { MAX_BIRDS } from "@/lib/store/types";
import { joinNames, sittersOf } from "@/lib/store/views";
import { Bird } from "@/components/Bird";
import { PillButton } from "@/components/PillButton";
import { Perchers } from "./Perchers";

/**
 * What a friend sees when they tap the link (mockup 9): who's there, how long
 * they've been at it, an empty seat marked "you?", and their own bird
 * hovering, waiting to land.
 */
export function FriendLink({ code }: { code: string }) {
  const { ready, user } = useAuth();
  const router = useRouter();
  const { space, loaded } = useSpaceByCode(code);
  const presence = usePresence(space?.id);
  const people = usePeople();
  const now = useNow(20_000);
  const [full, setFull] = useState(false);
  const signedIn = hasProfile(user);

  // Already on this branch? Straight in.
  useEffect(() => {
    if (space && user && space.members.includes(user.uid)) router.replace(`/space/${space.id}`);
  }, [space, user, router]);

  const onHandle = useCallback((h: BirdHandle | null) => h?.flap(Infinity), []);

  if (!ready) return null;
  if (!space) {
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

  const sitters = sittersOf(space, presence, now);
  const host = people[space.createdBy]?.name ?? "Someone";
  const doing = sitters.length
    ? `${joinNames(sitters.map((u) => people[u]?.name ?? "someone"))} ${sitters.length > 1 ? "are" : "is"} doing`
    : `${host}'s doing`;
  const isFull = space.members.length >= MAX_BIRDS;
  const finished = isFinishedSpace(space, now);

  const go = () => {
    if (finished) return;
    if (!signedIn) return router.push(`/?next=${encodeURIComponent(`/s/${code}`)}`);
    const r = joinSpace(space.id, user.uid);
    if (r === "full") return setFull(true);
    // Sit down right here, not via ?sit=1: joining makes the "already a member" redirect above fire first.
    sit(space.id, user.uid);
    router.push(`/space/${space.id}`);
  };

  if (finished) {
    return (
      <main className="flow friend">
        <span className="hand friend-logo">perch</span>
        <div className="friend-head">
          <h1 className="hand flow-title">{spaceTitle(space)} wrapped up</h1>
          <p className="flow-sub">This branch is finished, {dueLabel(space.due)}.</p>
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
          {doing} <strong>{spaceTitle(space)}</strong>
          {sitters.length ? " right now" : ""}. It&apos;s {dueLabel(space.due)}.
        </p>
      </header>

      <div className="friend-scene">
        <Perchers
          seedKey={`friend:${space.id}`}
          className="friend-branch"
          birds={sitters.map((uid) => ({
            uid,
            name: people[uid]?.name ?? "someone",
            color: people[uid]?.color,
            asleep: presence[uid].asleep,
            label: people[uid]?.name ?? "someone",
            sub: duration(now - (presence[uid].since ?? now)),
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
          <PillButton seedKey="friend:go" estWidth={560} size="lg" className="onb-cta friend-cta" onClick={go}>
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
