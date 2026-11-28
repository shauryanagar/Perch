"use client";

import { useEffect } from "react";
import { useAuth } from "@/lib/auth/context";
import { keptAwake } from "@/lib/awake";
import { hold } from "@/lib/store/live";
import { HEARTBEAT_MS, heartbeat, isSitting, presencePath, readPresence, reapStale, useSpaces } from "@/lib/store/spaces";

/**
 * Away this long (tab hidden, or no mouse, touch, scroll or keys) and your
 * bird nods off. Short on purpose: the timer is what's generous, and a bird
 * that's awake should mean someone's actually there. Talking, or listening
 * to someone, counts as being there (lib/awake.ts).
 */
const NAP_MS = 60_000;

/**
 * Keeps you on the branch while you're sitting, wherever you are in the app
 * (it lives in the root layout, so opening the study tab doesn't stand you up).
 * Banks your time every beat. Also stands up anyone whose laptop lid closed.
 */
export function Heartbeat() {
  const { user } = useAuth();
  const spaces = useSpaces(user?.uid);
  const me = user?.uid;
  const ids = spaces.map((s) => s.id).join(",");

  useEffect(() => {
    if (!me) return;
    const list = ids ? ids.split(",") : [];
    // Keep every branch's presence live, whichever page you're on.
    const release = list.map((id) => hold(presencePath(id)));
    reapStale(list);

    let lastInput = Date.now();
    let hiddenAt = document.hidden ? Date.now() : 0;
    let asleep = false;

    const beat = () => {
      const now = Date.now();
      reapStale(list);
      if (keptAwake() && !document.hidden) lastInput = now;
      asleep = (!!hiddenAt && now - hiddenAt >= NAP_MS) || now - lastInput >= NAP_MS;
      for (const id of list) {
        if (isSitting(readPresence(id)[me])) heartbeat(id, me, asleep);
      }
    };
    // Nod off right on the minute, not up to a heartbeat late.
    let nap: ReturnType<typeof setTimeout> | null = null;
    const planNap = () => {
      if (nap) clearTimeout(nap);
      nap = setTimeout(() => {
        nap = null;
        beat();
        if (!asleep) planNap();
      }, NAP_MS + 200);
    };
    const onInput = () => {
      lastInput = Date.now();
      planNap();
      if (asleep) beat(); // wake straight away, not on the next tick
    };
    const onVis = () => {
      hiddenAt = document.hidden ? Date.now() : 0;
      if (!document.hidden) lastInput = Date.now();
      planNap();
      beat();
    };

    const t = setInterval(beat, HEARTBEAT_MS);
    planNap();
    const inputs = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"] as const;
    for (const e of inputs) window.addEventListener(e, onInput, { passive: true, capture: true });
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      if (nap) clearTimeout(nap);
      release.forEach((off) => off());
      for (const e of inputs) window.removeEventListener(e, onInput, { capture: true });
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [me, ids]);

  return null;
}
