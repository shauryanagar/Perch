"use client";

/**
 * Things that count as being here even when your hands are still: talking,
 * listening to someone talk, playing a voice note. Heartbeat asks before it
 * lets your bird nod off.
 */
const holds = new Set<string>();

export function stayAwake(key: string, on: boolean) {
  if (on) holds.add(key);
  else holds.delete(key);
}

export const keptAwake = () => holds.size > 0;
