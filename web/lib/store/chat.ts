"use client";

import { useMemo } from "react";
import { ref, set } from "firebase/database";
import { fbDb } from "@/lib/firebase/app";
import { putBlob } from "./blobs";
import { serverNow, useLoaded, usePath } from "./live";
import { newId } from "./spaces";
import type { ChatMsg } from "./types";

/**
 * A space's chat: things typed, and voice notes left for whoever lands next.
 * The lines about people sitting down and getting up aren't stored; they're
 * read off the branch itself (lib/store/views.ts).
 */

/** Enough scrollback for a night's studying; older than this isn't fetched. */
const KEEP = 200;
export const MAX_TEXT = 1000;
/** A voice note is a quick word, not a lecture. */
export const MAX_NOTE_MS = 120_000;

const NONE: Record<string, ChatMsg> = {};

export function useChat(spaceId: string | undefined): ChatMsg[] {
  const raw = usePath<Record<string, ChatMsg>>(spaceId ? `chat/${spaceId}?by=at&last=${KEEP}` : null, NONE);
  return useMemo(() => Object.values(raw).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)), [raw]);
}

function post(spaceId: string, msg: ChatMsg) {
  return set(ref(fbDb(), `chat/${spaceId}/${msg.id}`), msg);
}

export function sendText(spaceId: string, by: string, text: string) {
  const t = text.trim().slice(0, MAX_TEXT);
  if (!t) return;
  post(spaceId, { id: newId("m"), by, at: serverNow(), text: t }).catch(() => console.warn("perch: that message didn't send"));
}

/** Upload first, then say it: nobody sees a note they can't play yet. */
export async function sendVoice(spaceId: string, by: string, blob: Blob, secs: number) {
  const id = newId("v");
  await putBlob(spaceId, id, blob);
  await post(spaceId, { id: newId("m"), by, at: serverNow(), voice: { blob: id, secs: Math.max(1, Math.round(secs)) } });
}

/** When you last had the chat open. Anything from someone else after this is new to you. */
export const useChatRead = (spaceId: string | undefined, uid: string) =>
  usePath<number>(spaceId && uid ? `chatRead/${spaceId}/${uid}` : null, 0);

export function markRead(spaceId: string, uid: string) {
  set(ref(fbDb(), `chatRead/${spaceId}/${uid}`), serverNow()).catch(() => {});
}

/** True once both the chat and your "last read" mark have arrived (so "new to you" can be trusted). */
export function useChatReady(spaceId: string | undefined, uid: string) {
  const a = useLoaded(spaceId ? `chat/${spaceId}?by=at&last=${KEEP}` : null);
  const b = useLoaded(spaceId && uid ? `chatRead/${spaceId}/${uid}` : null);
  return a && b;
}
