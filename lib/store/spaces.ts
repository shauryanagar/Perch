"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { get, increment, onValue, ref, set, update } from "firebase/database";
import { fbAuth, fbDb } from "@/lib/firebase/app";
import type { User } from "@/lib/auth/types";
import type { EmoteId, HatId, LowerId } from "@/lib/bird3d/params";
import { ARCHIVE_MS, dueEndMs } from "@/lib/dates";
import { deleteBlob, migrateBlob } from "./blobs";
import { peek, rewatch, serverNow, useLoaded, usePath, usePaths } from "./live";
import { recordStudyLog } from "./stats";
import { MAX_BIRDS, type HungFile, type InvitePreview, type Presence, type Sitting, type Space } from "./types";

export const STALE_MS = 150_000;
export const HEARTBEAT_MS = 15_000;

const P = {
  space: (id: string) => `spaces/${id}`,
  mine: (uid: string) => `userSpaces/${uid}`,
  code: (code: string) => `codes/${code}`,
  presence: (id: string) => `presence/${id}`,
  totals: (id: string) => `totals/${id}`,
  sessions: (id: string) => `sessions/${id}?by=end&last=400`,
  files: (id: string) => `files/${id}`,
};

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
function randomToken(len: number): string {
  const bytes = new Uint8Array(len);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < len; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = "";
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

const uid8 = () => Date.now().toString(36).slice(-4) + randomToken(4);
export const newId = (p: string) => `${p}-${uid8()}`;

function sitterKey(uid: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < uid.length; i++) {
    h ^= uid.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `s${(h >>> 0).toString(36)}`;
}

const write = (updates: Record<string, unknown>) =>
  update(ref(fbDb()), updates).catch(() => console.warn("perch: that didn't save. Are you online?"));

/** The "who's sitting" preview on the invite page. Kept apart from presence so it can never stop you sitting. */
const writeSitter = (code: string | undefined, uid: string, value: unknown) => {
  if (!code) return;
  update(ref(fbDb()), { [`${P.code(code)}/sitters/${sitterKey(uid)}`]: value }).catch(() => {});
};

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

export const spaceTitle = (s: Pick<Space, "course" | "task">) =>
  s.course && s.task ? `${s.course}: ${shortTask(s.task)}` : s.course || shortTask(s.task);

/** Parse a single "MATH 137: Quiz 10" style line into course + task for createSpace. */
export function parseCourseAndTask(raw: string): { course: string; task: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { course: "", task: "" };
  const colon = trimmed.indexOf(":");
  if (colon !== -1) {
    return { course: trimmed.slice(0, colon).trim(), task: trimmed.slice(colon + 1).trim() };
  }
  const courseCode = trimmed.match(/^([A-Za-z]{2,6}\s*\d{2,4}[A-Za-z]?)\s+(.+)$/);
  if (courseCode) {
    return { course: courseCode[1].trim(), task: courseCode[2].trim() };
  }
  const space = trimmed.indexOf(" ");
  if (space !== -1) {
    return { course: trimmed.slice(0, space).trim(), task: trimmed.slice(space + 1).trim() };
  }
  return { course: trimmed, task: "" };
}

/** "Quiz 9" → "Quiz 10", "Quiz 9?" → "Quiz 10?", "Midterm" → "Midterm 2". */
export function incrementTask(task: string) {
  const t = task.trim();
  if (!t) return "";
  const m = t.match(/^(.*?)(\d+)([^\d]*)$/);
  if (m) return `${m[1]}${Number(m[2]) + 1}${m[3]}`;
  return `${t} 2`;
}

function slug(course: string, task: string) {
  const c = course.toLowerCase().replace(/[^a-z0-9]/g, "");
  const words = task.toLowerCase().split(/\s+/).filter(Boolean);
  const t =
    words.length > 1
      ? words.map((w) => (/\d/.test(w) ? w.replace(/\D/g, "") : (w[0] ?? "").replace(/[^a-z0-9]/g, ""))).join("")
      : (words[0] ?? "").replace(/[^a-z0-9]/g, "").slice(0, 8);
  // A CSPRNG random tail so two MATH 137 A9 spaces don't collide and links cannot be enumerated.
  return [c, t, randomToken(12)].filter(Boolean).join("-");
}

// ───────────── lifecycle (finished + 30-day expiry) ─────────────

export function finishedAtOf(s: Pick<Space, "due" | "dueAt" | "finishedAt">): number {
  return s.finishedAt ?? s.dueAt ?? dueEndMs(s.due);
}

/** Always at least 30 full days after finishing. */
export function expiresAtOf(s: Pick<Space, "due" | "dueAt" | "finishedAt" | "expiresAt">): number {
  const fin = finishedAtOf(s);
  return Math.max(s.expiresAt ?? 0, fin + ARCHIVE_MS);
}

export function isFinishedSpace(s: Pick<Space, "due" | "dueAt" | "finishedAt">, now = serverNow()): boolean {
  return now >= finishedAtOf(s);
}

export function isExpiredSpace(s: Pick<Space, "due" | "dueAt" | "finishedAt" | "expiresAt">, now = serverNow()): boolean {
  const fin = finishedAtOf(s);
  const exp = expiresAtOf(s);
  return exp - fin >= ARCHIVE_MS && now >= exp;
}

const stampedIds = new Set<string>();
export async function stampFinishedSpace(s: Space, now = serverNow()) {
  if (!isFinishedSpace(s, now)) return;
  if (s.finishedAt != null && s.expiresAt != null) return;
  if (stampedIds.has(s.id)) return;
  stampedIds.add(s.id);
  const fin = Math.min(now, finishedAtOf(s));
  const exp = Math.max(expiresAtOf(s), fin + ARCHIVE_MS);
  const updates: Record<string, unknown> = {};
  if (s.finishedAt == null) updates[`${P.space(s.id)}/finishedAt`] = fin;
  if (s.expiresAt == null) updates[`${P.space(s.id)}/expiresAt`] = exp;
  if (Object.keys(updates).length) await write(updates);
  if (s.finishedAt == null) {
    set(ref(fbDb(), `${P.code(s.code)}/finishedAt`), fin).catch(() => {});
  }
}

const purgedIds = new Set<string>();
/** Strictly verifies 30 full days have elapsed after finishing before deleting from RTDB. */
export async function purgeExpiredSpace(s: Space, now = serverNow(), migrateToId?: string) {
  const fin = finishedAtOf(s);
  const exp = expiresAtOf(s);
  if (exp - fin < ARCHIVE_MS || now < exp) return;
  if (purgedIds.has(s.id)) return;
  purgedIds.add(s.id);
  try {
    // Ensure expiresAt exists on legacy spaces without dueAt so security rules can verify 30 days.
    if (!s.dueAt && (s.finishedAt == null || s.expiresAt == null)) {
      const safeFin = Math.min(now - ARCHIVE_MS, fin);
      const safeExp = safeFin + ARCHIVE_MS;
      if (now < safeExp) return;
      await write({
        ...(s.finishedAt == null ? { [`${P.space(s.id)}/finishedAt`]: safeFin } : {}),
        ...(s.expiresAt == null ? { [`${P.space(s.id)}/expiresAt`]: safeExp } : {}),
      });
    }
    // If this branch was spun off into a still-living branch, carry its hung-up files forward before deletion.
    if (migrateToId) {
      const filesSnap = await get(ref(fbDb(), P.files(s.id)));
      const oldFiles = (filesSnap.val() as Record<string, HungFile> | null) ?? {};
      for (const f of Object.values(oldFiles)) {
        await migrateBlob(s.id, migrateToId, f.blob, f.by);
        await set(ref(fbDb(), `${P.files(migrateToId)}/${f.id}`), f);
      }
    }
    const children: Record<string, null> = {
      [P.presence(s.id)]: null,
      [P.totals(s.id)]: null,
      [`sessions/${s.id}`]: null,
      [P.files(s.id)]: null,
      [`boards/${s.id}`]: null,
      [`marks/${s.id}`]: null,
      [`blobs/${s.id}`]: null,
      [`blobSlots/${s.id}`]: null,
      [`chat/${s.id}`]: null,
      [`chatRead/${s.id}`]: null,
      [`live/${s.id}`]: null,
      [`calls/${s.id}`]: null,
      [P.code(s.code)]: null,
    };
    for (const uid of s.members) children[`${P.mine(uid)}/${s.id}`] = null;
    await update(ref(fbDb()), children);
    await update(ref(fbDb()), { [P.space(s.id)]: null });
  } catch {
    purgedIds.delete(s.id);
  }
}

// ───────────── spaces ─────────────

/** As stored: members is { uid: when they joined }. */
type RawSpace = Omit<Space, "members"> & {
  members?: Record<string, number>;
  seats?: Record<string, { uid: string; code: string }>;
};

const shaped = new WeakMap<object, Space>();
function toSpace(raw: RawSpace | null | undefined): Space | null {
  if (!raw || typeof raw !== "object") return null;
  let s = shaped.get(raw);
  if (!s) {
    const m = raw.members ?? {};
    const { seats: _seats, ...rest } = raw;
    // In the order they joined: that's the order of seats on the invite page.
    s = { ...rest, members: Object.keys(m).sort((a, b) => m[a] - m[b] || (a < b ? -1 : 1)) };
    shaped.set(raw, s);
    s.members.forEach((uid) => wantUser(uid, s!.id));
  }
  return s;
}

export function createSpace(
  input: { course: string; task: string; due: string; members?: string[]; spunFrom?: string },
  by: string,
): Space {
  const now = serverNow();
  const extras = [...new Set((input.members ?? []).filter((uid) => uid && uid !== by))].slice(0, MAX_BIRDS - 1);
  const membersMap: Record<string, number> = { [by]: now };
  extras.forEach((uid, i) => {
    membersMap[uid] = now + i + 1;
  });
  const code = slug(input.course, input.task);
  const seats: Record<string, { uid: string; code: string }> = {};
  const slots: Record<string, true> = {};
  [by, ...extras].forEach((uid, i) => {
    seats[String(i)] = { uid, code };
    slots[String(i)] = true;
  });
  const raw: RawSpace = {
    id: `s-${uid8()}${randomToken(6)}`,
    code,
    course: input.course.trim().toUpperCase(),
    task: input.task.trim(),
    due: input.due,
    dueAt: dueEndMs(input.due),
    ...(input.spunFrom ? { spunFrom: input.spunFrom } : {}),
    createdBy: by,
    createdAt: now,
    members: membersMap,
    seats,
  };
  const hostName = people.map[by]?.name;
  const invite: InvitePreview = {
    id: raw.id,
    course: raw.course,
    task: raw.task,
    due: raw.due,
    dueAt: raw.dueAt,
    ...(hostName ? { host: hostName } : {}),
    slots,
  };
  const primary = write({ [P.space(raw.id)]: raw, [`${P.mine(by)}/${raw.id}`]: true }).then(async () => {
    if (!invite.host) {
      const nameSnap = await get(ref(fbDb(), `users/${by}/name`)).catch(() => null);
      const name = nameSnap?.val();
      if (typeof name === "string" && name) invite.host = name;
    }
    await write({ [P.code(raw.code)]: invite });
  });
  if (extras.length) {
    primary.then(() => {
      const extraWrites: Record<string, unknown> = {};
      for (const uid of extras) {
        extraWrites[`${P.mine(uid)}/${raw.id}`] = true;
        extraWrites[`mates/${uid}/${by}`] = raw.id;
        extraWrites[`mates/${by}/${uid}`] = raw.id;
      }
      write(extraWrites);
    });
  }
  const { seats: _seats, ...rest } = raw;
  return { ...rest, members: [by, ...extras] };
}

/** Claims one of the 6 seat slots using the invite code and adds the user to the space. */
export async function joinSpace(
  id: string,
  uid: string,
  code: string,
  takenSlots?: Record<string, boolean>,
): Promise<"ok" | "full" | "missing"> {
  if (!id || !uid || !code) return "missing";
  const already = peek<boolean | null>(`${P.mine(uid)}/${id}`, null);
  if (already) return "ok";

  const order = Array.from({ length: MAX_BIRDS }, (_, i) => String(i));
  const candidates = [
    ...order.filter((slot) => !takenSlots?.[slot]),
    ...order.filter((slot) => takenSlots?.[slot]),
  ];
  for (const slot of candidates) {
    try {
      await update(ref(fbDb()), {
        [`${P.space(id)}/seats/${slot}`]: { uid, code },
        [`${P.space(id)}/members/${uid}`]: serverNow(),
        [`${P.mine(uid)}/${id}`]: true,
      });
      set(ref(fbDb(), `${P.code(code)}/slots/${slot}`), true).catch(() => {});
      rewatch();
      return "ok";
    } catch {
      const mem = await get(ref(fbDb(), `${P.space(id)}/members/${uid}`)).catch(() => null);
      if (mem?.exists()) {
        await set(ref(fbDb(), `${P.mine(uid)}/${id}`), true).catch(() => {});
        rewatch();
        return "ok";
      }
    }
  }
  return "full";
}

const NO_IDS: Record<string, true> = {};

/** All non-expired spaces (active + archived), triggering 30-day cleanup for any expired ones. */
export function useAllSpaces(uid: string | undefined): Space[] {
  const ids = usePath<Record<string, true>>(uid ? P.mine(uid) : null, NO_IDS);
  const paths = useMemo(() => Object.keys(ids).sort().map(P.space), [ids]);
  const raws = usePaths<RawSpace>(paths);
  const now = useNow(60_000);
  const list = useMemo(
    () =>
      Object.values(raws)
        .map(toSpace)
        .filter((s): s is Space => !!s),
    [raws],
  );
  useEffect(() => {
    for (const s of list) {
      if (!isExpiredSpace(s, now)) continue;
      // Walk forward if a descendant exists so migrated files land on a living branch.
      const living = new Map(list.filter((x) => !isExpiredSpace(x, now)).map((x) => [x.spunFrom ?? "", x]));
      let target = living.get(s.id);
      if (!target) {
        const seen = new Set<string>([s.id]);
        let cur: Space | undefined = list.find((x) => x.spunFrom === s.id);
        while (cur && !seen.has(cur.id)) {
          seen.add(cur.id);
          if (!isExpiredSpace(cur, now)) {
            target = cur;
            break;
          }
          cur = list.find((x) => x.spunFrom === cur!.id);
        }
      }
      purgeExpiredSpace(s, now, target?.id);
    }
  }, [list, now]);
  return useMemo(() => list.filter((s) => !isExpiredSpace(s, now)), [list, now]);
}

/**
 * Collapses spun-off branches into one Library branch renamed to the newest head,
 * carrying earlier hung-up files/boards along. Active branches first, then archived.
 */
export function buildLibraryBranches(spaces: Space[], now = serverNow()): { head: Space; lineage: Space[] }[] {
  const byId = new Map(spaces.map((s) => [s.id, s]));
  const hasChild = new Set<string>();
  for (const s of spaces) if (s.spunFrom && byId.has(s.spunFrom)) hasChild.add(s.spunFrom);

  const heads = spaces.filter((s) => !hasChild.has(s.id));
  heads.sort((a, b) => {
    const fa = isFinishedSpace(a, now);
    const fb = isFinishedSpace(b, now);
    if (fa !== fb) return fa ? 1 : -1;
    if (!fa) return a.due.localeCompare(b.due) || a.createdAt - b.createdAt;
    return finishedAtOf(b) - finishedAtOf(a) || b.createdAt - a.createdAt;
  });

  return heads.map((head) => {
    const lineage: Space[] = [head];
    const seen = new Set<string>([head.id]);
    let cur = head;
    while (cur.spunFrom && !seen.has(cur.spunFrom)) {
      const parent = byId.get(cur.spunFrom);
      if (!parent) break;
      seen.add(parent.id);
      lineage.push(parent);
      cur = parent;
    }
    return { head, lineage };
  });
}

/** Active (unfinished, non-expired) spaces, soonest deadline first. */
export function useSpaces(uid: string | undefined): Space[] {
  const all = useAllSpaces(uid);
  const now = useNow(60_000);
  return useMemo(
    () =>
      all
        .filter((s) => !isFinishedSpace(s, now))
        // Soonest deadline first; that's what you'll open.
        .sort((a, b) => a.due.localeCompare(b.due) || a.createdAt - b.createdAt),
    [all, now],
  );
}

/** Finished spaces within the 30-day retention window, most recently finished first. */
export function useArchivedSpaces(uid: string | undefined): Space[] {
  const all = useAllSpaces(uid);
  const now = useNow(60_000);
  return useMemo(
    () =>
      all
        .filter((s) => isFinishedSpace(s, now))
        .sort((a, b) => finishedAtOf(b) - finishedAtOf(a) || b.createdAt - a.createdAt),
    [all, now],
  );
}

export function useSpace(id: string | undefined): Space | null {
  const s = toSpace(usePath<RawSpace | null>(id ? P.space(id) : null, null));
  const now = useNow(60_000);
  const expired = !!s && isExpiredSpace(s, now);
  useEffect(() => {
    if (s && expired) purgeExpiredSpace(s, now);
  }, [s, expired, now]);
  return expired ? null : s;
}

/** False while we're still asking; lets a screen wait instead of saying "not here". */
export const useSpaceLoaded = (id: string | undefined) => useLoaded(id ? P.space(id) : null);

export function useInviteByCode(code: string | undefined): { invite: InvitePreview | null; loaded: boolean } {
  const codePath = code ? P.code(code) : null;
  const raw = usePath<InvitePreview | string | null>(codePath, null);
  const loaded = useLoaded(codePath);
  const invite = useMemo<InvitePreview | null>(() => {
    if (!raw) return null;
    if (typeof raw === "string") return { id: raw, course: "", task: "", due: "" };
    if (typeof raw === "object" && typeof raw.id === "string") return raw;
    return null;
  }, [raw]);
  return { invite, loaded };
}

export function useIsMember(spaceId: string | undefined, uid: string | undefined): boolean {
  return usePath<boolean>(spaceId && uid ? `${P.mine(uid)}/${spaceId}` : null, false);
}

export function useIsMemberKnown(spaceId: string | undefined, uid: string | undefined): boolean {
  return useLoaded(spaceId && uid ? `${P.mine(uid)}/${spaceId}` : null);
}

// ───────────── people ─────────────

/**
 * Names and tail colours of everyone on your branches. Anyone we come across
 * (a member of a space this tab has loaded) gets looked up once and kept live.
 */
const people = { map: {} as Record<string, User>, subs: new Set<() => void>(), wanted: new Set<string>() };
const mateLinks = new Set<string>();

function wantUser(uid: string, spaceId?: string) {
  if (typeof window === "undefined") return;
  const me = fbAuth().currentUser?.uid;
  const mateKey = me && spaceId && uid !== me ? `${spaceId}:${uid}` : null;
  const linkPromise =
    mateKey && !mateLinks.has(mateKey)
      ? (mateLinks.add(mateKey),
        update(ref(fbDb()), {
          [`mates/${uid}/${me}`]: spaceId,
          [`mates/${me}/${uid}`]: spaceId,
        }).catch(() => mateLinks.delete(mateKey)))
      : Promise.resolve();
  if (people.wanted.has(uid)) return;
  people.wanted.add(uid);
  void linkPromise.then(() => {
    if (!people.wanted.has(uid)) return;
    onValue(
      ref(fbDb(), `users/${uid}`),
      (snap) => {
        const v = snap.val() as {
          name?: string;
          color?: string;
          hat?: HatId;
          lower?: LowerId;
          emote?: EmoteId;
          dailyGoalMinutes?: number;
          createdAt?: number;
        } | null;
        people.map = {
          ...people.map,
          [uid]: {
            uid,
            email: "",
            name: v?.name,
            color: v?.color,
            hat: v?.hat,
            lower: v?.lower,
            emote: v?.emote,
            dailyGoalMinutes: v?.dailyGoalMinutes,
            createdAt: v?.createdAt ?? 0,
          },
        };
        people.subs.forEach((l) => l());
      },
      () => people.wanted.delete(uid),
    );
  });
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
  const since = isSitting(p, now) ? p.since : now;
  const sp = peek<RawSpace | null>(P.space(spaceId), null);
  const u = people.map[uid];
  write({ [`${P.presence(spaceId)}/${uid}`]: { since, lastSeen: now, asleep: false } });
  writeSitter(sp?.code, uid, {
    name: u?.name ?? "someone",
    ...(u?.color ? { color: u.color } : {}),
    asleep: false,
    since,
    lastSeen: now,
  });
}

/** Called every HEARTBEAT_MS while sitting: keeps you on the branch and banks the time. */
export function heartbeat(spaceId: string, uid: string, asleep: boolean) {
  const now = serverNow();
  const p = peek<PresenceMap>(P.presence(spaceId), NO_PRESENCE)[uid];
  if (!p || p.since == null) return;
  // Hidden tabs tick slowly; never bank more than a few minutes from one beat.
  const delta = Math.max(0, Math.min(now - p.lastSeen, 3 * 60_000));
  const sp = peek<RawSpace | null>(P.space(spaceId), null);
  const u = people.map[uid];
  write({
    [`${P.presence(spaceId)}/${uid}/lastSeen`]: now,
    [`${P.presence(spaceId)}/${uid}/asleep`]: asleep,
    ...(delta ? { [`${P.totals(spaceId)}/${uid}`]: increment(delta) } : {}),
  });
  writeSitter(sp?.code, uid, {
    name: u?.name ?? "someone",
    ...(u?.color ? { color: u.color } : {}),
    asleep,
    since: p.since,
    lastSeen: now,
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
  const sp = peek<RawSpace | null>(P.space(spaceId), null);
  write({
    [`${P.presence(spaceId)}/${uid}`]: { lastSeen: end, asleep: false },
    [`sessions/${spaceId}/${ended.id}`]: ended,
    ...(delta ? { [`${P.totals(spaceId)}/${uid}`]: increment(delta) } : {}),
  });
  writeSitter(sp?.code, uid, null);
  recordStudyLog(ended);
  return ended;
}

/** Stand up your own stale sessions (closed laptop, crashed tab) at their last beat. */
export function reapStale(spaceIds: string[]) {
  const me = fbAuth().currentUser?.uid;
  if (!me) return;
  const now = serverNow();
  for (const id of spaceIds) {
    const p = peek<PresenceMap>(P.presence(id), NO_PRESENCE)[me];
    if (p && p.since != null && now - p.lastSeen >= STALE_MS) flyOff(id, me, p.lastSeen);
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

/** Totals grouped by spaceId: { spaceId: { uid: ms } }. */
export function useTotalsMap(spaceIds: string[]): Record<string, Totals> {
  const key = spaceIds.join(",");
  const paths = useMemo(() => (key ? key.split(",").map(P.totals) : []), [key]);
  const raw = usePaths<Totals>(paths);
  return useMemo(() => {
    const out: Record<string, Totals> = {};
    for (const [p, t] of Object.entries(raw)) out[p.slice("totals/".length)] = t;
    return out;
  }, [raw]);
}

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

/** All hung-up files across many branches at once, newest first (live: deletes vanish immediately). */
export function useFilesAcross(spaceIds: string[]): { spaceId: string; file: HungFile }[] {
  const key = spaceIds.join(",");
  const paths = useMemo(() => (key ? key.split(",").map(P.files) : []), [key]);
  const raw = usePaths<Record<string, HungFile>>(paths);
  return useMemo(() => {
    const out: { spaceId: string; file: HungFile }[] = [];
    for (const [p, map] of Object.entries(raw)) {
      const spaceId = p.slice("files/".length);
      for (const file of Object.values(map)) out.push({ spaceId, file });
    }
    return out.sort((a, b) => b.file.addedAt - a.file.addedAt);
  }, [raw]);
}

export function hangUp(spaceId: string, file: HungFile) {
  set(ref(fbDb(), `${P.files(spaceId)}/${file.id}`), file).catch(() => {});
}

export function takeDown(spaceId: string, fileId: string) {
  const f = peek<Record<string, HungFile>>(P.files(spaceId), NO_FILES)[fileId];
  // Clear marks in the same atomic write while files/$spaceId/$fileId still exists for owner verification.
  update(ref(fbDb()), {
    [`marks/${spaceId}/${fileId}`]: null,
    [`${P.files(spaceId)}/${fileId}`]: null,
  }).catch(() => {});
  if (f) deleteBlob(spaceId, f.blob);
}

// ───────────── whiteboard ─────────────

export { readBoard, resetBoard, updateBoard, useBoard, useBoardsAcross } from "./board";
