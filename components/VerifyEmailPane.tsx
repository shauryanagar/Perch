"use client";

import { useEffect, useState } from "react";
import { PillButton } from "./PillButton";
import { Wobble } from "./Wobble";

export type VerifyReason = "upload" | "voice" | "listen" | "second-signup";

export function VerifyEmailPane({
  email,
  reason,
  cooldownSec,
  onCheck,
  onResend,
  onDismiss,
  onSignOut,
}: {
  email: string;
  reason: VerifyReason;
  cooldownSec: number;
  onCheck: () => Promise<boolean>;
  onResend: () => Promise<{ ok: boolean; error?: string; cooldownSec?: number }>;
  onDismiss?: () => void;
  onSignOut: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const canDismiss = reason !== "second-signup" && !!onDismiss;

  useEffect(() => {
    if (!canDismiss) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDismiss?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canDismiss, onDismiss]);

  const handleCheck = async () => {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const ok = await onCheck();
      if (!ok) {
        setStatus("Not verified yet. Give the link a click, then try again.");
      }
    } catch {
      setStatus("Couldn't check right now. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async () => {
    if (sending || cooldownSec > 0) return;
    setSending(true);
    setStatus(null);
    try {
      const res = await onResend();
      if (res.ok) {
        setStatus("Sent a fresh link.");
      } else if (res.cooldownSec) {
        setStatus(`Give it ${res.cooldownSec}s before asking again.`);
      } else {
        setStatus(res.error ?? "Couldn't send that right now.");
      }
    } finally {
      setSending(false);
    }
  };

  const copy =
    reason === "upload"
      ? `To hang up files, click the link we sent to ${email}.`
      : reason === "voice"
        ? `To talk, click the link we sent to ${email}.`
        : reason === "listen"
          ? `To hear them, click the link we sent to ${email}.`
          : `Before you settle in again, click the link we sent to ${email}.`;

  return (
    <div
      className="unlock-scrim verify-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="verify-pane-title"
      onClick={canDismiss ? (e) => e.target === e.currentTarget && onDismiss?.() : undefined}
    >
      <div className="unlock-card verify-card">
        <Wobble
          seedKey={`verify-card:${reason}`}
          fill="var(--paper)"
          stroke="var(--ink)"
          strokeWidth={2}
          roughness={1.6}
          radius={26}
          estWidth={380}
        />
        <div className="unlock-card-in verify-card-in">
          <h2 id="verify-pane-title" className="hand verify-title">
            check your inbox
          </h2>
          <p className="verify-copy">{copy}</p>
          <p className="verify-note" aria-live="polite">
            {status ?? "Check spam if it takes a minute."}
          </p>

          <div className="verify-actions">
            <PillButton
              type="button"
              seedKey="verify:check"
              estWidth={260}
              size="lg"
              disabled={busy}
              onClick={handleCheck}
            >
              {busy ? "Checking…" : "I've verified"}
            </PillButton>

            <div className="verify-links">
              <button
                type="button"
                className="onb-link"
                disabled={sending || cooldownSec > 0}
                onClick={handleResend}
              >
                {sending
                  ? "Sending…"
                  : cooldownSec > 0
                    ? `Send it again (${cooldownSec}s)`
                    : "Send it again"}
              </button>

              {canDismiss ? (
                <button type="button" className="onb-link" onClick={onDismiss}>
                  Not now
                </button>
              ) : (
                <button type="button" className="onb-link" onClick={() => void onSignOut()}>
                  Sign out
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
