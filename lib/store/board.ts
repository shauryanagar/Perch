"use client";

import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { onChildAdded, onChildChanged, onChildRemoved, ref, set, update } from "firebase/database";
import { fbDb } from "@/lib/firebase/app";
import { serverNow } from "./live";
import { EMPTY_BOARD, type Board } from "./types";

/**
 * The whiteboard, shared.
 *
 * Every stroke, ghost and item (photo, text box) is its own small record at
 * boards/{space}/{kind}/{id}: { o: where it sits in the pile, j: itself as JSON }.
 * Two people drawing at once each add their own record, so nobody's ink is
 * ever overwritten by somebody else's.
 *
 * The rest of the app still thinks of a board as three arrays and changes it
 * with updateBoard(fn). This file turns that into the handful of records that
 * actually changed.
 */

type Kind = "strokes" | "items" | "ghosts";
const KINDS: Kind[] = ["strokes", "items", "ghosts"];
type Rec = { o: number; j: string; v: { id: string } };
type State = {
  maps: Record<Kind, Map<string, Rec>>;
  board: Board;
  stale: boolean;
  queued: boolean;
  subs: Set<() => void>;
  offs: (() => void)[];
  idle: ReturnType<typeof setTimeout> | null;
};

const states = new Map<string, State>();

function stateFor(spaceId: string) {
  let s = states.get(spaceId);
  if (!s) {
    s = { maps: { strokes: new Map(), items: new Map(), ghosts: new Map() }, board: EMPTY_BOARD, stale: false, queued: false, subs: new Set(), offs: [], idle: null };
    states.set(spaceId, s);
  }
  return s;
}

function rebuild(s: State) {
  if (!s.stale) return;
  s.stale = false;
  const list = (k: Kind) =>
    [...s.maps[k].values()].sort((a, b) => a.o - b.o || (a.v.id < b.v.id ? -1 : 1)).map((r) => r.v);
  s.board = { strokes: list("strokes"), items: list("items"), ghosts: list("ghosts") } as unknown as Board;
}

/** A whole board arriving is thousands of events; tell React once. */
function changed(s: State) {
  s.stale = true;
  if (s.queued) return;
  s.queued = true;
  queueMicrotask(() => {
    s.queued = false;
    s.subs.forEach((l) => l());
  });
}

function attach(spaceId: string, s: State) {
  if (s.offs.length || typeof window === "undefined") return;
  for (const k of KINDS) {
    const base = ref(fbDb(), `boards/${spaceId}/${k}`);
    const put = (snap: { key: string | null; val: () => unknown }) => {
      const v = snap.val() as { o: number; j: string } | null;
      if (!snap.key || !v || typeof v.j !== "string") return;
      const had = s.maps[k].get(snap.key);
      // Our own change coming back, or nothing new: keep the object we already have.
      if (had && had.j === v.j && had.o === v.o) return;
      try {
        const parsed = had && had.j === v.j ? had.v : (JSON.parse(v.j) as { id?: unknown });
        if (!parsed || typeof parsed !== "object" || typeof parsed.id !== "string") return;
        s.maps[k].set(snap.key, { o: Number(v.o) || 0, j: v.j, v: parsed as { id: string } });
      } catch {
        return;
      }
      changed(s);
    };
    const denied = () => {
      s.offs.forEach((off) => off());
      s.offs = [];
    };
    s.offs.push(
      onChildAdded(base, put, denied),
      onChildChanged(base, put),
      onChildRemoved(base, (snap) => {
        if (snap.key && s.maps[k].delete(snap.key)) changed(s);
      }),
    );
  }
}

function subscribe(spaceId: string, l: () => void) {
  const s = stateFor(spaceId);
  if (s.idle) {
    clearTimeout(s.idle);
    s.idle = null;
  }
  s.subs.add(l);
  attach(spaceId, s);
  return () => {
    s.subs.delete(l);
    if (s.subs.size || s.idle) return;
    s.idle = setTimeout(() => {
      s.idle = null;
      if (s.subs.size) return;
      s.offs.forEach((off) => off());
      states.delete(spaceId);
    }, 30_000);
  };
}

export function readBoard(spaceId: string): Board {
  const s = stateFor(spaceId);
  rebuild(s);
  return s.board;
}

const EMPTY_BOARDS: Record<string, Board> = {};

export function useBoard(spaceId: string | undefined): Board {
  const sub = useCallback((l: () => void) => (spaceId ? subscribe(spaceId, l) : () => {}), [spaceId]);
  const get = useCallback(() => (spaceId ? readBoard(spaceId) : EMPTY_BOARD), [spaceId]);
  return useSyncExternalStore(sub, get, () => EMPTY_BOARD);
}

export function useBoardsAcross(spaceIds: string[]): Record<string, Board> {
  const key = spaceIds.join(",");
  const ids = useMemo(() => (key ? key.split(",").filter(Boolean) : []), [key]);
  const cache = useRef<Record<string, Board>>(EMPTY_BOARDS);

  const sub = useCallback(
    (l: () => void) => {
      const offs = ids.map((id) => subscribe(id, l));
      return () => offs.forEach((off) => off());
    },
    [ids],
  );

  const get = useCallback(() => {
    const prev = cache.current;
    const prevKeys = Object.keys(prev);
    if (prevKeys.length === ids.length && ids.every((id) => prev[id] === readBoard(id))) {
      return prev;
    }
    const next: Record<string, Board> = {};
    for (const id of ids) next[id] = readBoard(id);
    cache.current = next;
    return next;
  }, [ids]);

  return useSyncExternalStore(sub, get, () => EMPTY_BOARDS);
}

/**
 * Where each thing sits in its pile. Things that were already there keep
 * their place; new ones go on top (stamped with the time, so two people
 * adding at once land in the order it happened) or are spread evenly into the
 * gap they were slotted into (rubbing a stroke in half leaves two pieces
 * where the one was).
 */
function place(next: { id: string }[], map: Map<string, Rec>) {
  const out = new Array<number>(next.length);
  let prev = -Infinity;
  let i = 0;
  while (i < next.length) {
    const rec = map.get(next[i].id);
    if (rec && rec.o > prev) {
      out[i] = prev = rec.o;
      i++;
      continue;
    }
    // A run of new (or moved) things: find what they sit under.
    let j = i;
    let ceil = Infinity;
    for (; j < next.length; j++) {
      const r = map.get(next[j].id);
      if (r && r.o > prev) {
        ceil = r.o;
        break;
      }
    }
    const n = j - i;
    for (let k = 0; k < n; k++) {
      if (ceil === Infinity) out[i + k] = prev = Math.max(prev + 1, serverNow() + k);
      else if (prev === -Infinity) out[i + k] = ceil - (n - k);
      else out[i + k] = prev + ((ceil - prev) * (k + 1)) / (n + 1);
    }
    if (ceil !== Infinity && n) prev = out[i + n - 1];
    i = j;
  }
  return out;
}

export function updateBoard(spaceId: string, fn: (b: Board) => Board): Board {
  const s = stateFor(spaceId);
  const cur = readBoard(spaceId);
  const next = fn(cur);
  if (next === cur) return cur;
  const writes: Record<string, { o: number; j: string } | null> = {};
  for (const k of KINDS) {
    const list = next[k] as { id: string }[];
    if (list === (cur[k] as unknown)) continue;
    const map = s.maps[k];
    const order = place(list, map);
    const seen = new Set<string>();
    list.forEach((v, i) => {
      seen.add(v.id);
      const had = map.get(v.id);
      const o = order[i];
      if (had && had.v === v && had.o === o) return;
      const j = had && had.v === v ? had.j : JSON.stringify(v);
      if (had && had.j === j && had.o === o) {
        had.v = v;
        return;
      }
      map.set(v.id, { o, j, v });
      writes[`${k}/${v.id}`] = { o, j };
    });
    for (const id of [...map.keys()]) {
      if (seen.has(id)) continue;
      map.delete(id);
      writes[`${k}/${id}`] = null;
    }
  }
  if (!Object.keys(writes).length) return cur;
  s.stale = true;
  rebuild(s);
  s.subs.forEach((l) => l());
  update(ref(fbDb(), `boards/${spaceId}`), writes).catch(() => console.warn("perch: that didn't reach the board"));
  return s.board;
}

export function resetBoard(spaceId: string) {
  const s = stateFor(spaceId);
  for (const k of KINDS) s.maps[k].clear();
  s.stale = true;
  s.subs.forEach((l) => l());
  set(ref(fbDb(), `boards/${spaceId}`), null).catch(() => {});
}
