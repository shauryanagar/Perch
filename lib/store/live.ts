"use client";

import { useCallback, useRef, useSyncExternalStore } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { limitToLast, onChildAdded, onValue, orderByChild, push, query, ref, set, update, type Query } from "firebase/database";
import { fbAuth, fbDb } from "@/lib/firebase/app";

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

function clientToken(): string {
  const bytes = new Uint8Array(8);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 8; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 12);
}

export const CLIENT = clientToken() + Date.now().toString(36).slice(-4);

let offset = 0;
let booted = false;
function boot() {
  if (booted || !browser) return;
  booted = true;
  onValue(ref(fbDb(), ".info/serverTimeOffset"), (s) => {
    offset = Number(s.val()) || 0;
  });
  let uid: string | null | undefined;
  onAuthStateChanged(fbAuth(), (u) => {
    const next = u?.uid ?? null;
    if (uid !== undefined && uid !== next) {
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

export const serverNow = () => Date.now() + offset;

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
      // Retry via rewatch() after sign-in or joining the branch.
      e.off = null;
    },
  );
}

function entryFor(path: string) {
  let e = entries.get(path);
  if (!e) entries.set(path, (e = { path, value: undefined, loaded: false, ver: 0, subs: new Set(), off: null, idle: null }));
  return e;
}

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
export const hold = (path: string) => subscribe(path, noop);

export function peek<T>(path: string, fallback: T): T {
  const v = entries.get(path)?.value;
  return v === undefined ? fallback : (v as T);
}

export const isLoaded = (path: string) => !!entries.get(path)?.loaded;

export function usePath<T>(path: string | null, fallback: T): T {
  const sub = useCallback((l: Listener) => (path ? subscribe(path, l) : noop), [path]);
  const get = useCallback(() => (path ? peek(path, fallback) : fallback), [path, fallback]);
  return useSyncExternalStore(sub, get, () => fallback);
}

export function useLoaded(path: string | null): boolean {
  const sub = useCallback((l: Listener) => (path ? subscribe(path, l) : noop), [path]);
  return useSyncExternalStore(sub, () => (path ? isLoaded(path) : false), () => false);
}

const EMPTY: Record<string, never> = {};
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

export type Channel = {
  onmessage: ((e: { data: any }) => void) | null; // eslint-disable-line @typescript-eslint/no-explicit-any
  postMessage: (data: unknown) => void;
  close: () => void;
};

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
      const uid = fbAuth().currentUser?.uid;
      if (!uid) return;
      const r = push(base);
      if (!r.key) return;
      sent.push({ key: r.key, at: Date.now() });
      set(r, { uid, f: CLIENT, t: serverNow(), d: JSON.stringify(data) }).catch(noop);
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
