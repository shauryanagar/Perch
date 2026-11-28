"use client";

import { joinLiveKit } from "./livekit";
import { joinP2P } from "./p2p";
import type { VoiceRoom, VoiceState } from "./types";

export type { VoiceRoom, VoiceState } from "./types";

/**
 * Talk goes through LiveKit when it's set up (LIVEKIT_* in the server's
 * environment, see app/api/voice/route.ts), and straight between browsers
 * otherwise. Both behave the same from the outside.
 */

let line: Promise<"livekit" | "p2p"> | null = null;
function which() {
  return (line ??= fetch("/api/voice")
    .then((r) => r.json() as Promise<{ livekit?: boolean }>)
    .then((j) => (j.livekit ? "livekit" : "p2p") as "livekit" | "p2p")
    .catch(() => {
      line = null; // ask again next time
      return "p2p" as const;
    }));
}

export function joinVoice(spaceId: string, me: string, deaf: boolean, onState: (s: VoiceState) => void): VoiceRoom {
  let real: VoiceRoom | null = null;
  let left = false;
  const ready = which().then((kind) => {
    if (left) return null;
    real = (kind === "livekit" ? joinLiveKit : joinP2P)(spaceId, me, deaf, onState);
    return real;
  });
  return {
    async talk() {
      await (real ?? (await ready))?.talk();
    },
    hush: () => real?.hush(),
    setDeaf(d) {
      deaf = d;
      real?.setDeaf(d);
    },
    unblock: () => real?.unblock(),
    leave() {
      left = true;
      real?.leave();
    },
  };
}
