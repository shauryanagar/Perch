"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { User } from "@/lib/auth/types";
import { stayAwake } from "@/lib/awake";
import { blobUrl } from "@/lib/store/blobs";
import { MAX_TEXT, markRead, sendText, useChat } from "@/lib/store/chat";
import type { PresenceMap } from "@/lib/store/spaces";
import type { ChatMsg, Sitting, Space } from "@/lib/store/types";
import { chatAsides } from "@/lib/store/views";
import { mmss, type Voice } from "@/lib/voice/useVoice";
import { Wobble } from "@/components/Wobble";
import { Mic, voiceLine } from "./Talk";

/**
 * The chat for one space (mockup 7): what people typed, the voice notes left
 * for whoever lands next, and hand-lettered lines about who sat down and got up.
 *
 * `peek` is the read-only glance on the before-you-sit page (mockup 5):
 * the last few things said, and any voice note waiting for you.
 */

type Row = { key: string; at: number; msg?: ChatMsg; aside?: string };

export function Chat({
  space,
  me,
  people,
  presence,
  sessions,
  now,
  voice,
  onClose,
  peek = false,
  isFinished = false,
}: {
  space: Space;
  me: string;
  people: Record<string, User>;
  presence: PresenceMap;
  sessions: Sitting[];
  now: number;
  /** Absent on the peek: you talk once you've sat down. */
  voice?: Voice;
  onClose?: () => void;
  peek?: boolean;
  isFinished?: boolean;
}) {
  const messages = useChat(space.id);
  const [text, setText] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const readOnly = peek || isFinished;

  const rows = useMemo(() => {
    const asides = chatAsides(space, presence, sessions, people, me, messages, now);
    const all: Row[] = [
      ...messages.map((m) => ({ key: m.id, at: m.at, msg: m })),
      ...asides.map((a) => ({ key: a.id, at: a.at, aside: a.text })),
    ].sort((a, b) => a.at - b.at);
    return peek ? all.slice(-4) : all;
  }, [space, presence, sessions, people, me, messages, now, peek]);

  // Stay at the newest line, unless you've scrolled up to read something.
  const pinned = useRef(true);
  const last = rows.at(-1)?.key;
  useEffect(() => {
    const el = list.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [last, rows.length]);

  // Having it open is having read it.
  const newest = messages.at(-1)?.at ?? 0;
  useEffect(() => {
    if (!readOnly && newest) markRead(space.id, me);
  }, [readOnly, newest, space.id, me]);

  useEffect(() => {
    if (!readOnly && window.matchMedia("(hover: hover)").matches) input.current?.focus();
  }, [readOnly]);

  const recording = voice?.mode === "note";
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    if (recording) return voice.stop();
    if (!text.trim()) return;
    sendText(space.id, me, text);
    setText("");
    pinned.current = true;
  };

  const status = !readOnly && voice && (voice.mode !== "idle" || voice.error || voice.talkers.length) ? voiceLine(voice, people).text : null;

  return (
    <section className={`chat ${peek ? "chat-peek" : isFinished ? "chat-finished" : "chat-panel"}`} aria-label="Chat">
      <div className="chat-head">
        <h2 className="hand sec-title">chat</h2>
        {onClose && (
          <button type="button" className="chat-x" onClick={onClose} aria-label="Close chat">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
              <path d="M5.5 5.2 L18.6 18.5 M18.4 5.4 L5.4 18.7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </div>

      <ol
        className="chat-list"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {rows.length === 0 && (
          <li className="hand chat-event chat-quiet">
            {isFinished ? "Quiet branch. Nobody said anything." : peek ? "Nobody's said anything yet." : "Quiet so far. Say something."}
          </li>
        )}
        {rows.map((r) => {
          if (!r.msg) {
            return (
              <li key={r.key} className="hand chat-event">
                {r.aside}
              </li>
            );
          }
          const m = r.msg;
          const mine = m.by === me;
          const who = people[m.by];
          return (
            <li key={r.key} className={`chat-row ${mine ? "is-mine" : ""}`}>
              {!mine && <span className="chat-dot" style={{ "--dot": who?.color ?? "#7f889b" } as React.CSSProperties} aria-hidden />}
              {m.voice ? (
                <VoiceNote spaceId={space.id} msg={m} label={`${readOnly ? "Play " : ""}${mine ? "Your" : `${who?.name ?? "Someone"}'s`} voice note`} />
              ) : (
                <div className="chat-bubble">
                  {!mine && <span className="chat-name">{who?.name ?? "Someone"}</span>}
                  <span className="chat-text">{m.text}</span>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {!readOnly && voice && (
        <>
          {status && (
            <p className="hand chat-status" aria-live="polite">
              {voice.blocked && voice.talkers.length ? (
                <button type="button" className="talk-link" onClick={voice.unblock}>
                  {status} Tap here to listen.
                </button>
              ) : (
                status
              )}{" "}
              {voice.mode === "live" && (
                <button type="button" className="talk-link" onClick={voice.stop}>
                  done talking
                </button>
              )}
              {recording && (
                <button type="button" className="talk-link" onClick={voice.scrap}>
                  scrap it
                </button>
              )}
            </p>
          )}
          <form className="chat-compose" onSubmit={send}>
            <div className="chat-field">
              <Wobble seedKey="chat:field" fill="#fff" stroke="var(--ink)" strokeWidth={2} estWidth={320} />
              <input
                ref={input}
                value={recording ? "" : text}
                onChange={(e) => setText(e.target.value)}
                placeholder={recording ? `recording, ${mmss(voice.secs)}` : "say something"}
                aria-label="Say something"
                maxLength={MAX_TEXT}
                disabled={recording}
                autoComplete="off"
                enterKeyHint="send"
              />
            </div>
            {text.trim() || recording ? (
              <button type="submit" className={`chat-round ${recording ? "is-recording" : ""}`} aria-label={recording ? "Send voice note" : "Send"}>
                <Wobble seedKey="chat:send" fill="var(--ink)" estWidth={52} />
                <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden>
                  <path d="M12.1 19.4 L12 5.2 M6.2 10.8 L12 4.9 L17.9 10.6" fill="none" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            ) : (
              <button
                type="button"
                className="chat-round"
                onClick={voice.startNote}
                disabled={voice.mode !== "idle"}
                aria-label="Record a voice note"
                style={{ color: "#fff" }}
              >
                <Wobble seedKey="chat:mic" fill="var(--ink)" estWidth={52} />
                <Mic size={24} />
              </button>
            )}
          </form>
        </>
      )}
    </section>
  );
}

// One voice at a time: starting a note stops whichever was playing.
let playing: { audio: HTMLAudioElement; stop: () => void } | null = null;

function VoiceNote({ spaceId, msg, label }: { spaceId: string; msg: ChatMsg; label: string }) {
  const [state, setState] = useState<"idle" | "loading" | "playing" | "missing">("idle");
  const mine = useRef<HTMLAudioElement | null>(null);
  const secs = msg.voice?.secs ?? 0;

  useEffect(
    () => () => {
      if (mine.current && playing?.audio === mine.current) {
        mine.current.pause();
        playing = null;
      }
    },
    [],
  );

  const toggle = async () => {
    if (state === "playing") return playing?.stop();
    if (state === "loading" || !msg.voice) return;
    setState("loading");
    const url = await blobUrl(spaceId, msg.voice.blob);
    if (!url) return setState("missing");
    playing?.stop();
    const audio = new Audio(url);
    mine.current = audio;
    const stop = () => {
      audio.pause();
      if (playing?.audio === audio) playing = null;
      setState("idle");
    };
    audio.onended = stop;
    playing = { audio, stop };
    try {
      await audio.play();
      setState("playing");
    } catch {
      stop();
    }
  };

  const on = state === "playing";
  const noteId = useId();
  useEffect(() => {
    stayAwake(`note:${noteId}`, on);
    return () => stayAwake(`note:${noteId}`, false);
  }, [on, noteId]);
  return (
    <button type="button" className={`voice-note ${on ? "is-playing" : ""}`} onClick={toggle} aria-pressed={on}>
      <Wobble seedKey={`note:${msg.id}`} fill={on ? "var(--ink)" : "#fff"} stroke="var(--ink)" strokeWidth={2} estWidth={230} />
      <span className="voice-note-label">
        {state === "missing" ? "This note's gone" : state === "loading" ? "Fetching it…" : on ? `Playing, tap to stop` : `${label}, ${mmss(secs)}`}
      </span>
    </button>
  );
}
