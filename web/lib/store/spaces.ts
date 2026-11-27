"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { increment, onValue, ref, set, update } from "firebase/database";
import { fbDb } from "@/lib/firebase/app";
import type { User } from "@/lib/auth/types";
import { deleteBlob } from "./blobs";
import { peek, rewatch, serverNow, useLoaded, usePath, usePaths } from "./live";
import { MAX_BIRDS, type HungFile, type Presence, type Sitting, type Space } from "./types";

/**
 * Everything about spaces: making one, joining from a link, sitting down,
 * the time each person's spent on the branch, and hung-up files.
 * Backed by the Realtime Database (see lib/store/types.ts for the layout).
 *
 * Writes show up in this tab at once and reach everyone else a moment later.
 */

/** No heartbeat for this long = they closed the lid. Generous, because hidden tabs only tick once a minute. */
export const STALE_MS = 150_000;
export const HEARTBEAT_MS = 15_000;

const P = {
  space: (id: string) => `spaces/${id}`,
  mine: (uid: string) => `userSpaces/${uid}`,
  code: (code: string) => `codes/${code}`,
  presence: (id: string) => `presence/${id}`,
  totals: (id: string) => `totals/${id}`,
  // The last few hundred sittings are plenty for "nobody since Monday" and the week's dots.
  sessions: (id: string) => `sessions/${id}?by=end&last=400`,
  files: (id: string) => `files/${id}`,
};

const uid8 = () => Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 6);
export const newId = (p: string) => `${p}-${uid8()}`;

const write = (updates: Record<string, unknown>) =>
  update(ref(fbDb()), updates).catch(() => console.warn("perch: that didn't save. Are you online?"));

// ───────────── names ─────────────

/** "Assignment 9" → "A9", like people actually write it. Everything else stays as typed. */
export function shortTask(task: string) {
  const t = task.trim();
  const a = t.match(/^assignment\s*#?\s*(\d+)$/i);
  if (a) return `A${a[1]}`;
  const ps = t.match(/^problem\s*set\s*#?\s*(\d+)$/i);
  if (ps) return `PS${ps[1]}`;
  return t;
}

export const spaceTitle = (s: Pick<Space, "course" | "task">) => `${s.course}: ${shortTask(s.task)}`;

function slug(course: string, task: string) {
  const c = course.toLowerCase().replace(/[^a-z0-9]/g, "");
  const words = task.toLowerCase().split(/\s+/).filter(Boolean);
  const t =
    words.length > 1
      ? words.map((w) => (/\d/.test(w) ? w.replace(/\D/g, "") : (w[0] ?? "").replace(/[^a-z0-9]/g, ""))).join("")
      : (words[0] ?? "").replace(/[^a-z0-9]/g, "").slice(0, 8);
  // A random tail so two MATH 137 A9 spaces don't collide (and so links can't be guessed).
  return [c, t, Math.random().toString(36).slice(2, 7)].filter(Boolean).join("-");
}

// ───────────── spaces ─────────────

/** As stored: members is { uid: when they joined }. */
type RawSpace = Omit<Space, "members"> & { members?: Record<string, number> };

const shaped = new WeakMap<object, Space>();
function toSpace(raw: RawSpace | null | undefined): Space | null {
  if (!raw || typeof raw !== "object") return null;
  let s = shaped.get(raw);
  if (!s) {
    const m = raw.members ?? {};
    // In the order they joined: that's the order of seats on the invite page.
    s = { ...raw, members: Object.keys(m).sort((a, b) => m[a] - m[b] || (a < b ? -1 : 1)) };
    shaped.set(raw, s);
    s.members.forEach(wantUser);
  }
  return s;
}

export function createSpace(input: { course: string; task: string; due: string }, by: string): Space {
  const now = serverNow();
  const raw: RawSpace = {
    id: `s-${uid8()}${Math.random().toString(36).slice(2, 8)}`,
    code: slug(input.course, input.task),
    course: input.course.trim().toUpperCase(),
    task: input.task.trim(),
    due: input.due,
    createdBy: by,
    createdAt: now,
    members: { [by]: now },
  };
  write({ [P.space(raw.id)]: raw, [P.code(raw.code)]: raw.id, [`${P.mine(by)}/${raw.id}`]: true });
  return { ...raw, members: [by] };
}

/** Uses the copy of the space this tab is already showing (the link page), so it answers at once. */
export function joinSpace(id: string, uid: string): "ok" | "full" | "missing" {
  const s = toSpace(peek<RawSpace | null>(P.space(id), null));
  if (!s) return "missing";
  if (s.members.includes(uid)) return "ok";
  if (s.members.length >= MAX_BIRDS) return "full";
  write({ [`${P.space(id)}/members/${uid}`]: serverNow(), [`${P.mine(uid)}/${id}`]: true }).then(rewatch);
  return "ok";
}

const NO_IDS: Record<string, true> = {};

export function useSpaces(uid: string | undefined): Space[] {
  const ids = usePath<Record<string, true>>(uid ? P.mine(uid) : null, NO_IDS);
  const paths = useMemo(() => Object.keys(ids).sort().map(P.space), [ids]);
  const raws = usePaths<RawSpace>(paths);
  return useMemo(
    () =>
      Object.values(raws)
        .map(toSpace)
        .filter((s): s is Space => !!s)
        // Soonest deadline first; that's what you'll open.
        .sort((a, b) => a.due.localeCompare(b.due) || a.createdAt - b.createdAt),
    [raws],
  );
}

export function useSpace(id: string | undefined): Space | null {
  return toSpace(usePath<RawSpace | null>(id ? P.space(id) : null, null));
}

/** False while we're still asking; lets a screen wait instead of saying "not here". */
export const useSpaceLoaded = (id: string | undefined) => useLoaded(id ? P.space(id) : null);

export function useSpaceByCode(code: string | undefined): { space: Space | null; loaded: boolean } {
  const codePath = code ? P.code(code) : null;
  const id = usePath<string | null>(codePath, null);
  const codeLoaded = useLoaded(codePath);
  const space = toSpace(usePath<RawSpace | null>(id ? P.space(id) : null, null));
  const spaceLoaded = useLoaded(id ? P.space(id) : null);
  return { space, loaded: codeLoaded && (!id || spaceLoaded) };
}

// ───────────── people ─────────────

/**
 * Names and tail colours of everyone on your branches. Anyone we come across
 * (a member of a space this tab has loaded) gets looked up once and kept live.
 */
const people = { map: {} as Record<string, User>, subs: new Set<() => void>(), wanted: new Set<string>() };

function wantUser(uid: string) {
  if (people.wanted.has(uid) || typeof window === "undefined") return;
  people.wanted.add(uid);
  onValue(
    ref(fbDb(), `users/${uid}`),
    (snap) => {
      const v = snap.val() as { name?: string; color?: string; createdAt?: number } | null;
      people.map = { ...people.map, [uid]: { uid, email: "", name: v?.name, color: v?.color, createdAt: v?.createdAt ?? 0 } };
      people.subs.forEach((l) => l());
    },
    () => people.wanted.delete(uid),
  );
}

const NO_PEOPLE: Record<string, User> = {};
const subPeople = (l: () => void) => {
  people.subs.add(l);
  return () => {
    people.subs.delete(l);
  };
};
export function usePeople(): Record<string, User> {
  return useSyncExternalStore(subPeople, () => people.map, () => NO_PEOPLE);
}

// ───────────── sitting ─────────────

export type PresenceMap = Record<string, Presence>;
type Totals = Record<string, number>;
const NO_PRESENCE: PresenceMap = {};
const NO_TOTALS: Totals = {};

export const isSitting = (p: Presence | undefined, now = serverNow()): p is Presence & { since: number } =>
  !!p && p.since != null && now - p.lastSeen < STALE_MS;

export function sit(spaceId: string, uid: string) {
  const now = serverNow();
  const p = peek<PresenceMap>(P.presence(spaceId), NO_PRESENCE)[uid];
  write({ [`${P.presence(spaceId)}/${uid}`]: { since: isSitting(p, now) ? p.since : now, lastSeen: now, asleep: false } });
}

/** Called every HEARTBEAT_MS while sitting: keeps you on the branch and banks the time. */
export function heartbeat(spaceId: string, uid: string, asleep: boolean) {
  const now = serverNow();
  const p = peek<PresenceMap>(P.presence(spaceId), NO_PRESENCE)[uid];
  if (!p || p.since == null) return;
  // Hidden tabs tick slowly; never bank more than a few minutes from one beat.
  const delta = Math.max(0, Math.min(now - p.lastSeen, 3 * 60_000));
  write({
    [`${P.presence(spaceId)}/${uid}/lastSeen`]: now,
    [`${P.presence(spaceId)}/${uid}/asleep`]: asleep,
    ...(delta ? { [`${P.totals(spaceId)}/${uid}`]: increment(delta) } : {}),
  });
}

/** Stand up. Returns the sitting that just ended (for the "that's a night" card). */
export function flyOff(spaceId: string, uid: string, at = serverNow()): Sitting | null {
  const p = peek<PresenceMap>(P.presence(spaceId), NO_PRESENCE)[uid];
  if (!p || p.since == null) return null;
  const end = Math.min(at, p.lastSeen + STALE_MS);
  const delta = Math.max(0, Math.min(end - p.lastSeen, 3 * 60_000));
  // Named after the sit-down itself, so two tabs tidying up the same closed laptop write one record, not two.
  const ended: Sitting = { id: `t-${uid.slice(0, 8)}-${p.since.toString(36)}`, uid, spaceId, start: p.since, end };
  write({
    [`${P.presence(spaceId)}/${uid}`]: { lastSeen: end, asleep: false },
    [`sessions/${spaceId}/${ended.id}`]: ended,
    ...(delta ? { [`${P.totals(spaceId)}/${uid}`]: increment(delta) } : {}),
  });
  return ended;
}

/** Anyone whose heartbeat stopped (closed laptop, crashed tab) gets stood up at their last beat. */
export function reapStale(spaceIds: string[]) {
  const now = serverNow();
  for (const id of spaceIds) {
    const m = peek<PresenceMap>(P.presence(id), NO_PRESENCE);
    for (const [uid, p] of Object.entries(m)) {
      if (p.since != null && now - p.lastSeen >= STALE_MS) flyOff(id, uid, p.lastSeen);
    }
  }
}

/**
 * A phone that's been locked (or a laptop lid shut) can't say it's nodded
 * off: its page has stopped. So a bird whose heartbeat has gone quiet for a
 * few beats shows as asleep to everyone else, well before it's stood up.
 */
const QUIET_MS = 50_000;

function withNaps(m: PresenceMap, now: number): PresenceMap {
  let out: PresenceMap | null = null;
  for (const [uid, p] of Object.entries(m)) {
    if (p.since == null || p.asleep || now - p.lastSeen < QUIET_MS) continue;
    (out ??= { ...m })[uid] = { ...p, asleep: true };
  }
  return out ?? m;
}

export function usePresence(spaceId: string | undefined) {
  const raw = usePath<PresenceMap>(spaceId ? P.presence(spaceId) : null, NO_PRESENCE);
  const now = useNow(10_000);
  return useMemo(() => withNaps(raw, now), [raw, now]);
}

/** Presence on several branches at once: { spaceId: who's there }. */
export function usePresenceOf(spaceIds: string[]): Record<string, PresenceMap> {
  const key = spaceIds.join(",");
  const paths = useMemo(() => (key ? key.split(",").map(P.presence) : []), [key]);
  const raw = usePaths<PresenceMap>(paths);
  const now = useNow(10_000);
  return useMemo(() => Object.fromEntries(Object.entries(raw).map(([p, v]) => [p.slice("presence/".length), withNaps(v, now)])), [raw, now]);
}

export const readPresence = (spaceId: string) => peek<PresenceMap>(P.presence(spaceId), NO_PRESENCE);
export const presencePath = P.presence;

export const useTotals = (spaceId: string | undefined) => usePath<Totals>(spaceId ? P.totals(spaceId) : null, NO_TOTALS);

/** Totals across many spaces at once (the "Everyone" leaderboard). */
export function useTotalsAcross(spaceIds: string[]): Totals {
  const key = spaceIds.join(",");
  const paths = useMemo(() => (key ? key.split(",").map(P.totals) : []), [key]);
  const raw = usePaths<Totals>(paths);
  return useMemo(() => {
    const out: Totals = {};
    for (const t of Object.values(raw)) for (const [uid, ms] of Object.entries(t)) out[uid] = (out[uid] ?? 0) + ms;
    return out;
  }, [raw]);
}

/** Every sitting on these branches, oldest first. */
export function useSessions(spaceIds: string[]): Sitting[] {
  const key = spaceIds.join(",");
  const paths = useMemo(() => (key ? key.split(",").map(P.sessions) : []), [key]);
  const raw = usePaths<Record<string, Sitting>>(paths);
  return useMemo(
    () =>
      Object.values(raw)
        .flatMap((m) => Object.values(m))
        .sort((a, b) => a.end - b.end),
    [raw],
  );
}

/** Re-render every `ms` (for timers). The time is the server's, so everyone's "52 min" agrees. */
export function useNow(ms = 20_000) {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    setNow(serverNow());
    const t = setInterval(() => setNow(serverNow()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

// ───────────── hung up ─────────────

const NO_FILES: Record<string, HungFile> = {};
export function useFiles(spaceId: string | undefined): HungFile[] {
  const raw = usePath<Record<string, HungFile>>(spaceId ? P.files(spaceId) : null, NO_FILES);
  return useMemo(() => Object.values(raw).sort((a, b) => a.addedAt - b.addedAt), [raw]);
}

export function hangUp(spaceId: string, file: HungFile) {
  set(ref(fbDb(), `${P.files(spaceId)}/${file.id}`), file).catch(() => {});
}

export function takeDown(spaceId: string, fileId: string) {
  const f = peek<Record<string, HungFile>>(P.files(spaceId), NO_FILES)[fileId];
  set(ref(fbDb(), `${P.files(spaceId)}/${fileId}`), null).catch(() => {});
  if (f) deleteBlob(spaceId, f.blob);
  // Whatever was drawn on it goes with it.
  set(ref(fbDb(), `marks/${spaceId}/${fileId}`), null).catch(() => {});
}

// ───────────── whiteboard ─────────────

export { readBoard, resetBoard, updateBoard, useBoard } from "./board";
