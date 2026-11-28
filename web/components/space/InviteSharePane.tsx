"use client";

import { useEffect, useState } from "react";
import { rng } from "@/lib/random";
import { useSeed } from "@/lib/seed";
import { PillButton } from "@/components/PillButton";
import { Wobble } from "@/components/Wobble";
import { InviteQr } from "./InviteQr";

/**
 * Shared invite card + QR + copy/send actions (mockup 4), used by both
 * /space/[id]/invite and Beat 4 of onboarding.
 */
export function InviteSharePane({
  spaceId,
  code,
  label,
  copyText,
  doneLabel,
  onDone,
  onShared,
  busy = false,
  className = "",
}: {
  spaceId: string;
  code: string;
  label: string;
  copyText: string;
  doneLabel: string;
  onDone: () => void;
  onShared?: () => void;
  busy?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");
  const bubbleTilt = rng(useSeed(`invite:${spaceId}`)).range(-1.2, 1.2);

  useEffect(() => setOrigin(window.location.origin), []);

  const link = `${origin}/s/${code}`;
  const message = `doing ${label}, perch with me\n${link}`;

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
    onShared?.();
    setTimeout(() => setCopied(false), 1800);
  };

  const send = async () => {
    onShared?.();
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
    <div className={`invite-body ${className}`}>
      <div className="invite-msg">
        <p className="invite-copy">{copyText}</p>
        {/* The message bubble became a card with the QR on it: same words, plus something a friend next to you can scan.
            Its edge is drawn by hand like the outline pills, so it doesn't read as a stock white panel. */}
        <div className="invite-bubble invite-card" style={{ transform: `rotate(${bubbleTilt.toFixed(2)}deg)` }}>
          <Wobble seedKey="inv:card" fill="#fff" stroke="var(--ink)" strokeWidth={2} radius={22} tilt={0} />
          {origin ? <InviteQr value={link} /> : <span className="invite-qr" />}
          <div className="invite-card-text">
            <p>doing {label}, perch with me</p>
            <p className="invite-link">{link.replace(/^https?:\/\//, "")}</p>
            <p className="hand invite-scan">or hold it up for them to scan</p>
          </div>
        </div>
      </div>
      <div className="invite-actions">
        {/* Desktop: copy first (you're probably pasting into Discord). Phone: share sheet first. */}
        <PillButton seedKey="inv:copy" estWidth={500} size="lg" className="invite-copy-btn" onClick={copy} disabled={busy}>
          {copied ? "Copied" : "Copy the link"}
        </PillButton>
        <PillButton seedKey="inv:sms" tone="outline" estWidth={500} size="lg" className="invite-sms" onClick={send} disabled={busy}>
          Send it in Messages
        </PillButton>
        <PillButton seedKey="inv:send" estWidth={500} size="lg" className="invite-send" onClick={send} disabled={busy}>
          Send the link
        </PillButton>
        <button type="button" className="invite-copy-text" onClick={copy} disabled={busy}>
          {copied ? "Copied" : "Copy it"}
        </button>
        <button type="button" className="onb-link invite-alone" onClick={onDone} disabled={busy}>
          {doneLabel}
        </button>
      </div>
    </div>
  );
}
