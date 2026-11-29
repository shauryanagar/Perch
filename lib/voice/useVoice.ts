"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth/context";
import { MAX_NOTE_MS, sendVoice } from "@/lib/store/chat";
import { joinVoice, type VoiceRoom, type VoiceState } from "./call";
import { stayAwake } from "@/lib/awake";
import { canUseMic, record, type Recording } from "./recorder";

export type VoiceMode = "idle" | "starting" | "live" | "note" | "sending";
export type VoiceError = "mic" | "send" | null;

const QUIET: VoiceState = { hearers: [], talkers: [], talking: false, blocked: false, unreachable: [], selfElsewhere: false, lineDown: false };

export function useVoice(spaceId: string, me: string, on: boolean, asleep: boolean) {
  const [state, setState] = useState<VoiceState>(QUIET);
  const [mode, setMode] = useState<VoiceMode>("idle");
  const [secs, setSecs] = useState(0);
  const [error, setError] = useState<VoiceError>(null);
  const room = useRef<VoiceRoom | null>(null);
  const rec = useRef<Recording | null>(null);
  const asleepRef = useRef(asleep);
  asleepRef.current = asleep;
  const busy = useRef(false);

  // Unverified emails can't get on the call line (the server says no), so when someone starts
  // talking, say why they can't hear them. Once per visit, so it doesn't nag.
  const { user, requireVerifiedForUpload } = useAuth();
  const needsVerify = !!user && (user.needsVerification || !user.emailVerified);
  const askedToHear = useRef(false);
  const someoneTalking = state.talkers.length > 0;
  useEffect(() => {
    if (!needsVerify) {
      askedToHear.current = false;
      return;
    }
    if (!on || !someoneTalking || askedToHear.current) return;
    askedToHear.current = true;
    requireVerifiedForUpload("listen");
  }, [needsVerify, on, someoneTalking, requireVerifiedForUpload]);

  useEffect(() => {
    if (!on || !spaceId || !me) return;
    const r = joinVoice(spaceId, me, asleepRef.current, setState);
    room.current = r;
    return () => {
      r.leave();
      room.current = null;
      rec.current?.cancel();
      rec.current = null;
      setMode("idle");
      setState(QUIET);
    };
  }, [spaceId, me, on]);

  useEffect(() => {
    room.current?.setDeaf(asleep);
  }, [asleep]);

  const lively = mode !== "idle" || state.talking || state.talkers.length > 0;
  useEffect(() => {
    stayAwake(`voice:${spaceId}`, lively);
    return () => stayAwake(`voice:${spaceId}`, false);
  }, [spaceId, lively]);

  const finish = useCallback(async () => {
    const r = rec.current;
    rec.current = null;
    if (!r) return setMode("idle");
    const note = await r.stop();
    // A slip of the finger isn't a voice note.
    if (!note || note.secs < 0.7) return setMode("idle");
    setMode("sending");
    try {
      await sendVoice(spaceId, me, note.blob, note.secs);
    } catch {
      setError("send");
    }
    setMode("idle");
  }, [spaceId, me]);

  // The note's clock, and its limit.
  useEffect(() => {
    if (mode !== "note") return;
    const began = Date.now();
    setSecs(0);
    const t = setInterval(() => {
      const ms = Date.now() - began;
      setSecs(Math.floor(ms / 1000));
      if (ms >= MAX_NOTE_MS) finish();
    }, 250);
    return () => clearInterval(t);
  }, [mode, finish]);

  const begin = useCallback(async (live: boolean) => {
    if (busy.current || rec.current) return;
    busy.current = true;
    setError(null);
    if (!canUseMic()) {
      busy.current = false;
      return setError("mic");
    }
    setMode("starting");
    try {
      if (live && room.current) {
        await room.current.talk();
        setMode("live");
      } else {
        rec.current = await record();
        setMode("note");
      }
    } catch {
      setError("mic");
      setMode("idle");
    } finally {
      busy.current = false;
    }
  }, []);

  /** Record a note whether or not anyone's here (the mic in the chat box). */
  const startNote = useCallback(() => {
    if (mode === "idle") begin(false);
  }, [mode, begin]);

  /** Talk: live if anyone can hear, a voice note if nobody can. */
  const start = useCallback(() => {
    if (mode === "idle") begin(state.hearers.length > 0 && !!room.current);
  }, [mode, begin, state.hearers.length]);

  const stop = useCallback(() => {
    if (mode === "live") {
      room.current?.hush();
      setMode("idle");
    } else if (mode === "note") finish();
  }, [mode, finish]);

  const scrap = useCallback(() => {
    rec.current?.cancel();
    rec.current = null;
    setMode("idle");
  }, []);

  const unblock = useCallback(() => room.current?.unblock(), []);

  return { ...state, needsVerify, mode, secs, error, start, startNote, stop, scrap, unblock };
}

export type Voice = ReturnType<typeof useVoice>;

/** 74 → "1:14" */
export const mmss = (secs: number) => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, "0")}`;
