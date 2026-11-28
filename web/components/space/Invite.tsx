"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { hasProfile } from "@/lib/auth/types";
import { dueLabel } from "@/lib/dates";
import { isFinishedSpace, shortTask, usePeople, useSpace } from "@/lib/store/spaces";
import { MAX_BIRDS } from "@/lib/store/types";
import { BackButton } from "@/components/BackButton";
import { InviteSharePane } from "./InviteSharePane";
import { Perchers } from "./Perchers";

/** "it's a bit lonely up here" (mockup 4): send the link to someone. */
export function Invite({ id }: { id: string }) {
  const { ready, user } = useAuth();
  const router = useRouter();
  const isNew = useSearchParams().get("new") === "1";
  const space = useSpace(id);
  const people = usePeople();

  useEffect(() => {
    if (ready && !hasProfile(user)) router.replace("/");
  }, [ready, user, router]);
  useEffect(() => {
    if (space && isFinishedSpace(space)) router.replace(`/space/${space.id}`);
  }, [space, router]);
  if (!ready || !hasProfile(user) || !space || isFinishedSpace(space)) return null;

  const label = space.course || shortTask(space.task);
  const others = space.members.filter((m) => m !== user.uid);
  const toSpace = () => router.replace(`/space/${space.id}`);

  return (
    <main className="flow invite">
      <BackButton onClick={toSpace} label="Back to the space" className="flow-back" />
      <header className="invite-head">
        <h1 className="hand flow-title">{others.length ? "room for more up here" : "it's a bit lonely up here"}</h1>
        <p className="flow-sub">
          {space.course ? `${space.course} ${shortTask(space.task)}` : shortTask(space.task)}, {dueLabel(space.due)}
        </p>
      </header>

      <Perchers
        seedKey={`invite:${space.id}`}
        className="invite-branch"
        birds={space.members.map((uid) => ({
          uid,
          name: people[uid]?.name ?? (uid === user.uid ? user.name : "someone"),
          color: people[uid]?.color ?? (uid === user.uid ? user.color : undefined),
          label: uid === user.uid ? "you" : (people[uid]?.name ?? undefined),
        }))}
        seats={MAX_BIRDS - space.members.length}
        wide={{ start: 0.24, step: 0.095 }}
        narrow={{ start: 0.15, step: 0.235 }}
        narrowMax={4}
      />

      <InviteSharePane
        spaceId={space.id}
        code={space.code}
        label={label}
        copyText="Send this to someone you want to study with (or just someone with the notes). One tap and they're added too."
        doneLabel={isNew && !others.length ? "I'll perch alone for now" : "Back to the branch"}
        onDone={toSpace}
      />
    </main>
  );
}
