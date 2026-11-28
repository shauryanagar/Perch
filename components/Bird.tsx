"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSeed } from "@/lib/seed";
import { birdParams, type EmoteId, type HatId, type LowerId } from "@/lib/bird3d/params";
import type { BirdHandle } from "@/lib/bird3d/stage";

/**
 * A shima enaga sitting on a branch. The 3D bird itself lives in
 * lib/bird3d; this is the DOM shell: the canvas it's drawn into, the patting
 * hit-area, and the little hand-lettered "chirp chirp" / "z z z".
 *
 * The box is anchored by the bird's feet, so a parent can place it with
 * left/bottom on the branch line.
 */

export type BirdState = "awake" | "sleeping";

export type BirdProps = {
  /** Stable id; combined with the viewer's seed so every bird has its own pose. */
  id: string;
  name: string;
  state?: BirdState;
  /** Identity colour, shown as a stripe down the tail. Changing it repaints in place. */
  color?: string;
  /** Equipped head accessory. */
  hat?: HatId;
  /** Equipped neck/body accessory. */
  lower?: LowerId;
  /** Equipped/previewed emote (fired on pat / social moments, never loops idly). */
  emote?: EmoteId;
  /** Remote branch-wide emote trigger. */
  remoteEmote?: { emote: EmoteId; key: number } | null;
  /** Transient hand-lettered aside above the bird (e.g. from emote preview). */
  aside?: { text: string; key: number } | null;
  /** Optional pat callback (e.g. to trigger an equipped emote in stats preview or broadcast on a branch). */
  onPat?: () => void;
  /** For scenes that need to poke the bird directly (e.g. the landing plop in onboarding). */
  onHandle?: (h: BirdHandle | null) => void;
};

const EMOTE_ASIDE: Partial<Record<EmoteId, string>> = {
  squee: "squee!",
  flutter: "flit flit",
  dance: "♪ ♪",
  griddy: "right foot creep",
  "six seven": "6  7",
  determined: "...",
  sleepy: "z z z",
  tilt: "?",
};

export function Bird({
  id,
  name,
  state = "awake",
  color,
  hat = "none",
  lower = "none",
  emote,
  remoteEmote,
  aside,
  onPat,
  onHandle,
}: BirdProps) {
  const seed = useSeed(`bird:${id}`);
  const params = useMemo(() => birdParams(seed), [seed]);
  const colorRef = useRef(color);
  colorRef.current = color;
  const hatRef = useRef(hat);
  hatRef.current = hat;
  const lowerRef = useRef(lower);
  lowerRef.current = lower;
  const onHandleRef = useRef(onHandle);
  onHandleRef.current = onHandle;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handle = useRef<BirdHandle | null>(null);
  const [ready, setReady] = useState(false);
  const [chirps, setChirps] = useState<number[]>([]);
  const [selfAside, setSelfAside] = useState<{ text: string; key: number } | null>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const triggerEmoteFeedback = (em: EmoteId) => {
    handle.current?.playEmote(em);
    const txt = EMOTE_ASIDE[em];
    if (txt) {
      const key = performance.now();
      setSelfAside({ text: txt, key });
      setTimeout(() => setSelfAside((cur) => (cur?.key === key ? null : cur)), em === "sleepy" ? 2400 : 1800);
    }
  };

  useEffect(() => {
    let cancelled = false;
    // three.js only loads in the browser, and only once there's a bird to draw.
    import("@/lib/bird3d/stage").then(({ getStage }) => {
      const stage = getStage();
      if (cancelled || !stage || !canvasRef.current) return;
      handle.current = stage.add(
        canvasRef.current,
        { ...params, accent: colorRef.current, hat: hatRef.current, lower: lowerRef.current },
        stateRef.current,
        {
          onChirp: () => {
            const key = performance.now();
            setChirps((c) => [...c.slice(-2), key]);
            setTimeout(() => setChirps((c) => c.filter((k) => k !== key)), 1800);
          },
        },
      );
      onHandleRef.current?.(handle.current);
      setReady(true);
    });
    return () => {
      cancelled = true;
      handle.current?.dispose();
      handle.current = null;
      onHandleRef.current?.(null);
    };
  }, [params]);

  useEffect(() => {
    handle.current?.setAccent(color);
  }, [color]);

  useEffect(() => {
    handle.current?.setHat(hat);
  }, [hat]);

  useEffect(() => {
    handle.current?.setLower(lower);
  }, [lower]);

  useEffect(() => {
    handle.current?.setState(state);
  }, [state]);

  const lastRemoteKey = useRef<number>(0);
  useEffect(() => {
    if (!remoteEmote || remoteEmote.key === lastRemoteKey.current) return;
    lastRemoteKey.current = remoteEmote.key;
    triggerEmoteFeedback(remoteEmote.emote);
  }, [remoteEmote]);

  const onDown = (e: React.PointerEvent) => {
    last.current = { x: e.clientX, y: e.clientY };
    if (onPat) {
      onPat();
    } else if (emote && state !== "sleeping") {
      triggerEmoteFeedback(emote);
    } else {
      handle.current?.pat(e.movementX, e.movementY);
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = last.current;
    last.current = { x: e.clientX, y: e.clientY };
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    // Pressed = stroking; just passing over = the faintest ruffle.
    const k = e.buttons ? 1 : 0.25;
    handle.current?.stroke(dx * k, dy * k);
  };
  const onLeave = () => {
    last.current = null;
  };

  const facing = params.yaw > 0 ? 1 : -1;

  return (
    <div className={`bird bird-${state} ${ready ? "is-ready" : ""}`}>
      <canvas ref={canvasRef} className="bird-canvas" aria-hidden />
      <button
        type="button"
        className="bird-hit"
        aria-label={state === "sleeping" ? `${name} is asleep` : `Pat ${name}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
      />
      {(aside ?? selfAside) && (
        <span key={(aside ?? selfAside)!.key} className="bird-say hand" style={{ left: "50%" }} aria-hidden>
          {(aside ?? selfAside)!.text}
        </span>
      )}
      {chirps.map((k) => (
        <span key={k} className={`bird-chirp ${facing < 0 ? "is-left" : ""}`} style={{ left: `${50 + facing * 16}%`, ["--chirp-rot" as string]: `${facing < 0 ? 4 : -4}deg` }} aria-hidden>
          {/* Two little sound marks by the beak, one per chirp. Drawn by hand, like the rest. */}
          <svg className="chirp-marks" viewBox="0 0 30 30" width="26" height="26">
            <path d="M6 9.5 C9.8 7.2 13.1 6.4 16.6 6.9" />
            <path d="M7.2 16.1 C11.6 15.4 15.4 15.9 19.8 17.6" />
            <path d="M6.4 22.6 C9.9 23.9 12.6 25.6 15.1 27.9" />
          </svg>
          <span className="hand chirp-words">
            <span>chirp</span> <span>chirp</span>
          </span>
        </span>
      ))}
      {state === "sleeping" && (
        <span className="bird-zz hand" style={{ left: `${50 + params.sleepDir * 20}%` }} aria-hidden>
          <span>z</span>
          <span>z</span>
          <span>z</span>
        </span>
      )}
    </div>
  );
}
