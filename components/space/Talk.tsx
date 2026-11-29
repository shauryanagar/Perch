"use client";

import { useAuth } from "@/lib/auth/context";
import type { User } from "@/lib/auth/types";
import { joinNames } from "@/lib/store/views";
import { mmss, type Voice } from "@/lib/voice/useVoice";
import { PillButton } from "@/components/PillButton";

export function Mic({ size = 22 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <path
        d="M12.1 3.3 C10.3 3.2 9.2 4.5 9.2 6.2 L9.1 11.2 C9.2 13 10.4 14.2 12 14.2 C13.7 14.1 14.8 12.9 14.8 11.1 L14.9 6.3 C14.8 4.5 13.8 3.4 12.1 3.3 Z M6.3 10.9 C6.4 14.4 8.7 16.9 12 17 C15.4 16.9 17.6 14.5 17.8 11 M12.1 17.1 L12 20.6 M9.2 20.8 L14.9 20.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const names = (uids: string[], people: Record<string, User>) => joinNames(uids.map((u) => people[u]?.name ?? "Someone"));

export function voiceLine(v: Voice, people: Record<string, User>): { text: string; long?: string } {
  if (v.error === "mic") return { text: "Perch can't get at your mic. The browser has to allow it." };
  if (v.error === "send") return { text: "That note didn't make it. Try again?" };
  if (v.mode === "starting") return { text: "Waiting on your mic." };
  if (v.mode === "live") {
    if (v.lineDown && v.needsVerify) return { text: "Verify your email to talk to the branch." };
    if (v.lineDown) return { text: "Can't get through right now. Your network might be blocking calls." };
    const reach = v.hearers.filter((u) => !v.unreachable.includes(u));
    if (v.unreachable.length) {
      const lost = `Can't reach ${names(v.unreachable, people)}. Their network might be blocking calls.`;
      return { text: reach.length ? `${names(reach, people)} can hear you. ${lost}` : lost };
    }
    return { text: v.hearers.length ? `${names(v.hearers, people)} can hear you.` : "Everyone's gone. You're talking to the snow." };
  }
  if (v.mode === "note") return { text: "Nobody's here, so it's a voice note. They'll get it when they land." };
  if (v.mode === "sending") return { text: "Leaving it on the branch." };
  if (v.talkers.length && v.needsVerify) return { text: `${names(v.talkers, people)} ${v.talkers.length > 1 ? "are" : "is"} talking. Verify your email to hear.` };
  if (v.talkers.length) return { text: `${names(v.talkers, people)} ${v.talkers.length > 1 ? "are" : "is"} talking.` };
  if (v.hearers.length) {
    const can = `${names(v.hearers, people)} can hear you.`;
    return { text: `${can} Nobody here? It saves as a voice note.`, long: `${can} If nobody's here, it saves as a voice note for when they land.` };
  }
  if (v.selfElsewhere) return { text: "That other bird is you, in another tab. Talk now and it saves as a voice note." };
  return { text: "Nobody's here to hear you. Talk anyway and it saves as a voice note for when they land." };
}

export function Talk({ voice, people, unread, onChat }: { voice: Voice; people: Record<string, User>; unread: boolean; onChat: () => void }) {
  const { requireVerifiedForUpload } = useAuth();
  const busy = voice.mode === "live" || voice.mode === "note" || voice.mode === "starting";
  const line = voiceLine(voice, people);
  const onTalk = () => {
    if (!requireVerifiedForUpload("voice")) return;
    voice.start();
  };
  const label =
    voice.mode === "live"
      ? "Done talking"
      : voice.mode === "note"
        ? `Send it, ${mmss(voice.secs)}`
        : voice.mode === "sending"
          ? "Sending"
          : voice.mode === "starting"
            ? "One sec"
            : "Talk";

  return (
    <div className="sit-talk">
      <div className="talk-row">
        <PillButton
          seedKey="talk"
          size="lg"
          estWidth={180}
          className={`talk-btn ${busy ? "is-recording" : ""}`}
          aria-pressed={busy}
          disabled={voice.mode === "sending" || voice.mode === "starting"}
          onClick={busy ? voice.stop : onTalk}
        >
          <span className="talk-label">
            {voice.mode === "idle" && <Mic />}
            {label}
          </span>
        </PillButton>
        <PillButton seedKey="chat" tone="outline" size="lg" estWidth={180} className="talk-chat" onClick={onChat} aria-label={unread ? "Chat, something new" : "Chat"}>
          Chat
          {unread && <span className="talk-unread" aria-hidden />}
        </PillButton>
      </div>
      <p className="hand talk-caption" aria-live="polite">
        {voice.blocked && voice.talkers.length ? (
          // Browsers won't play sound on a page you haven't touched yet.
          <button type="button" className="talk-link" onClick={voice.unblock}>
            {names(voice.talkers, people)} {voice.talkers.length > 1 ? "are" : "is"} talking. Tap here to listen.
          </button>
        ) : line.long ? (
          <>
            <span className="talk-short">{line.text}</span>
            <span className="talk-long">{line.long}</span>
          </>
        ) : (
          line.text
        )}
        {voice.mode === "note" && (
          <>
            {" "}
            <button type="button" className="talk-link" onClick={voice.scrap}>
              scrap it
            </button>
          </>
        )}
      </p>
    </div>
  );
}
