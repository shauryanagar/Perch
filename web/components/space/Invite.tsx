"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { hasProfile } from "@/lib/auth/types";
import { dueLabel } from "@/lib/dates";
import { isFinishedSpace, shortTask, usePeople, useSpace } from "@/lib/store/spaces";
import { MAX_BIRDS } from "@/lib/store/types";
import { BackButton } from "@/components/BackButton";
import { PillButton } from "@/components/PillButton";
import { Wobble } from "@/components/Wobble";
import { Perchers } from "./Perchers";
import { InviteQr } from "./InviteQr";
import { rng } from "@/lib/random";
import { useSeed } from "@/lib/seed";

/** "it's a bit lonely up here" (mockup 4): send the link to someone. */
export function Invite({ id }: { id: string }) {
  const { ready, user } = useAuth();
  const router = useRouter();
  const isNew = useSearchParams().get("new") === "1";
  const space = useSpace(id);
  const people = usePeople();
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");
  const bubbleTilt = rng(useSeed(`invite:${id}`)).range(-1.2, 1.2);

  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => {
    if (ready && !hasProfile(user)) router.replace("/");
  }, [ready, user, router]);
  useEffect(() => {
    if (space && isFinishedSpace(space)) router.replace(`/space/${space.id}`);
  }, [space, router]);
  if (!ready || !hasProfile(user) || !space || isFinishedSpace(space)) return null;

  const link = `${origin}/s/${space.code}`;
  const message = `doing ${space.course}, perch with me\n${link}`;
  const others = space.members.filter((m) => m !== user.uid);
  const toSpace = () => router.replace(`/space/${space.id}`);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
    } catch {
      // Plain-http LAN (testing on a phone) has no clipboard API; fall back to a hidden textarea.
      const t = document.createElement("textarea");
      t.value = message;
      document.body.append(t);
      t.select();
      document.execCommand("copy");
      t.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const send = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ text: message });
        return;
      } catch {
        return; // closed the share sheet
      }
    }
    window.location.href = `sms:?&body=${encodeURIComponent(message)}`;
  };

  return (
    <main className="flow invite">
      <BackButton onClick={toSpace} label="Back to the space" className="flow-back" />
      <header className="invite-head">
        <h1 className="hand flow-title">{others.length ? "room for more up here" : "it's a bit lonely up here"}</h1>
        <p className="flow-sub">
          {space.course} {shortTask(space.task)}, {dueLabel(space.due)}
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

      <div className="invite-body">
        <div className="invite-msg">
          <p className="invite-copy">Send this to someone you want to study with (or just someone with the notes). One tap and they&apos;re added too.</p>
          {/* The message bubble became a card with the QR on it: same words, plus something a friend next to you can scan.
              Its edge is drawn by hand like the outline pills, so it doesn't read as a stock white panel. */}
          <div className="invite-bubble invite-card" style={{ transform: `rotate(${bubbleTilt.toFixed(2)}deg)` }}>
            <Wobble seedKey="inv:card" fill="#fff" stroke="var(--ink)" strokeWidth={2} radius={22} tilt={0} />
            {origin ? <InviteQr value={link} /> : <span className="invite-qr" />}
            <div className="invite-card-text">
              <p>doing {space.course}, perch with me</p>
              <p className="invite-link">{link.replace(/^https?:\/\//, "")}</p>
              <p className="hand invite-scan">or hold it up for them to scan</p>
            </div>
          </div>
        </div>
        <div className="invite-actions">
          {/* Desktop: copy first (you're probably pasting into Discord). Phone: share sheet first. */}
          <PillButton seedKey="inv:copy" estWidth={500} size="lg" className="invite-copy-btn" onClick={copy}>
            {copied ? "Copied" : "Copy the link"}
          </PillButton>
          <PillButton seedKey="inv:sms" tone="outline" estWidth={500} size="lg" className="invite-sms" onClick={send}>
            Send it in Messages
          </PillButton>
          <PillButton seedKey="inv:send" estWidth={500} size="lg" className="invite-send" onClick={send}>
            Send the link
          </PillButton>
          <button type="button" className="invite-copy-text" onClick={copy}>
            {copied ? "Copied" : "Copy it"}
          </button>
          <button type="button" className="onb-link invite-alone" onClick={toSpace}>
            {isNew && !others.length ? "I'll perch alone for now" : "Back to the branch"}
          </button>
        </div>
      </div>
    </main>
  );
}
