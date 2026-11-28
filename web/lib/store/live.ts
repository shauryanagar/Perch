"use client";

import { useCallback, useRef, useSyncExternalStore } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { limitToLast, onChildAdded, onValue, orderByChild, push, query, ref, set, update, type Query } from "firebase/database";
import { fbAuth, fbDb } from "@/lib/firebase/app";

/**
 * A live, in-memory copy of the bits of the Realtime Database this tab is
 * looking at. Screens read it synchronously (`peek`, `usePath`) and it stays
 * current through one listener per path.
 *
 * - A path can carry a window: "sessions/abc?by=end&last=400".
 * - A path nobody has looked at for 30s stops listening (cost per frame: none).
 * - Listeners the rules turn away (signed out, not on that branch yet) are
 *   tried again when you sign in or join.
 */

type Listener = () => void;
type Entry = {
  path: string;
  value: unknown;
  loaded: boolean;
  ver: number;
  subs: Set<Listener>;
  off: (() => void) | null;
  idle: ReturnType<typeof setTimeout> | null;
};

const LINGER_MS = 30_000;
const entries = new Map<string, Entry>();
const browser = typeof window !== "undefined";

/** One id per tab: who a live message or a call connection came from. */
export const CLIENT = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

// ───────────── clock ─────────────

let offset = 0;
let booted = false;
function boot() {
  if (booted || !browser) return;
  booted = true;
  // Everyone's laptop clock is a little wrong; the server's is the one we share.
  onValue(ref(fbDb(), ".info/serverTimeOffset"), (s) => {
    offset = Number(s.val()) || 0;
  });
  let uid: string | null | undefined;
  onAuthStateChanged(fbAuth(), (u) => {
    const next = u?.uid ?? null;
    if (uid !== undefined && uid !== next) {
      // A different person (or nobody): forget everything the last one could see.
      for (const e of entries.values()) {
        e.off?.();
        e.off = null;
        e.value = undefined;
        e.loaded = false;
        emit(e);
      }
    }
    uid = next;
    rewatch();
  });
}

/** Now, by the server's clock. */
export const serverNow = () => Date.now() + offset;

// ───────────── the cache ─────────────

function emit(e: Entry) {
  e.ver++;
  e.subs.forEach((l) => l());
}

function attach(e: Entry) {
  if (e.off || !browser) return;
  boot();
  const [p, qs] = e.path.split("?");
  let q: Query = ref(fbDb(), p);
  if (qs) {
    const sp = new URLSearchParams(qs);
    q = query(q, orderByChild(sp.get("by") ?? "at"), limitToLast(Number(sp.get("last")) || 100));
  }
  e.off = onValue(
    q,
    (snap) => {
      e.value = snap.val() ?? undefined;
      e.loaded = true;
      emit(e);
    },
    () => {
      // Turned away by the rules. rewatch() tries again after a sign-in or a join.
      e.off = null;
    },
  );
}

function entryFor(path: string) {
  let e = entries.get(path);
  if (!e) entries.set(path, (e = { path, value: undefined, loaded: false, ver: 0, subs: new Set(), off: null, idle: null }));
  return e;
}

/** Try every listener the rules refused earlier. */
export function rewatch() {
  for (const e of entries.values()) if (!e.off && e.subs.size) attach(e);
}

export function subscribe(path: string, l: Listener) {
  const e = entryFor(path);
  if (e.idle) {
    clearTimeout(e.idle);
    e.idle = null;
  }
  e.subs.add(l);
  attach(e);
  return () => {
    e.subs.delete(l);
    if (e.subs.size || e.idle) return;
    e.idle = setTimeout(() => {
      e.idle = null;
      if (e.subs.size) return;
      e.off?.();
      entries.delete(path);
    }, LINGER_MS);
  };
}

const noop = () => {};
/** Keep a path live without rendering it (the heartbeat does this). Returns the release. */
export const hold = (path: string) => subscribe(path, noop);

/** What's cached right now. Doesn't start listening; pair it with a hook or `hold`. */
export function peek<T>(path: string, fallback: T): T {
  const v = entries.get(path)?.value;
  return v === undefined ? fallback : (v as T);
}

export const isLoaded = (path: string) => !!entries.get(path)?.loaded;

/** Live value at a path. */
export function usePath<T>(path: string | null, fallback: T): T {
  const sub = useCallback((l: Listener) => (path ? subscribe(path, l) : noop), [path]);
  const get = useCallback(() => (path ? peek(path, fallback) : fallback), [path, fallback]);
  return useSyncExternalStore(sub, get, () => fallback);
}

/** True once the server has answered for this path (even if the answer was "nothing there"). */
export function useLoaded(path: string | null): boolean {
  const sub = useCallback((l: Listener) => (path ? subscribe(path, l) : noop), [path]);
  return useSyncExternalStore(sub, () => (path ? isLoaded(path) : false), () => false);
}

const EMPTY: Record<string, never> = {};
/** Several paths at once: { path: value }. Paths with nothing there are left out. */
export function usePaths<T>(paths: string[]): Record<string, T> {
  const key = paths.join("\n");
  const memo = useRef<{ sig: string; out: Record<string, T> }>({ sig: "", out: EMPTY });
  const sub = useCallback(
    (l: Listener) => {
      const offs = (key ? key.split("\n") : []).map((p) => subscribe(p, l));
      return () => offs.forEach((off) => off());
    },
    [key],
  );
  const get = useCallback(() => {
    const list = key ? key.split("\n") : [];
    const sig = key + "|" + list.map((p) => entries.get(p)?.ver ?? 0).join(",");
    if (memo.current.sig !== sig) {
      const out: Record<string, T> = {};
      for (const p of list) {
        const v = entries.get(p)?.value;
        if (v !== undefined) out[p] = v as T;
      }
      memo.current = { sig, out };
    }
    return memo.current.out;
  }, [key]);
  return useSyncExternalStore(sub, get, () => EMPTY as Record<string, T>);
}

// ───────────── live messages ─────────────

export type Channel = {
  onmessage: ((e: { data: any }) => void) | null; // eslint-disable-line @typescript-eslint/no-explicit-any
  postMessage: (data: unknown) => void;
  close: () => void;
};

/**
 * Fire-and-forget messages to everyone else on a branch: ink while it's still
 * being drawn, "Maya is typing". Name is "<kind>:<spaceId>". Nothing here is
 * kept: each message is swept a few seconds after it's sent.
 */
export function channelFor(name: string): Channel | null {
  if (!browser) return null;
  boot();
  const cut = name.indexOf(":");
  const base = ref(fbDb(), `live/${name.slice(cut + 1)}/${name.slice(0, cut)}`);
  const since = serverNow() - 1500;
  const sent: { key: string; at: number }[] = [];
  let open = true;

  const chan: Channel = {
    onmessage: null,
    postMessage(data) {
      if (!open) return;
      const r = push(base);
      if (!r.key) return;
      sent.push({ key: r.key, at: Date.now() });
      set(r, { f: CLIENT, t: serverNow(), d: JSON.stringify(data) }).catch(noop);
    },
    close() {
      open = false;
      off();
      clearInterval(sweeper);
      sweep(Infinity);
    },
  };

  const sweep = (olderThan: number) => {
    const now = Date.now();
    const gone: Record<string, null> = {};
    while (sent.length && (olderThan === Infinity || now - sent[0].at > olderThan)) gone[sent.shift()!.key] = null;
    if (Object.keys(gone).length) update(base, gone).catch(noop);
  };
  const sweeper = setInterval(() => sweep(5000), 2500);

  const off = onChildAdded(
    query(base, orderByChild("t"), limitToLast(60)),
    (snap) => {
      const m = snap.val() as { f?: unknown; t?: unknown; d?: unknown } | null;
      if (!m || typeof m.f !== "string" || typeof m.t !== "number" || typeof m.d !== "string" || m.f === CLIENT) return;
      if (m.t < since) {
        // Left behind by a tab that closed mid-stroke.
        if (m.t < since - 60_000) set(snap.ref, null).catch(noop);
        return;
      }
      try {
        const parsed = JSON.parse(m.d);
        if (parsed && typeof parsed === "object") chan.onmessage?.({ data: parsed });
      } catch {
        /* not ours to read */
      }
    },
    noop,
  );
  return chan;
}
