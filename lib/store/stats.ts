"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { increment, ref, update } from "firebase/database";
import { fbAuth, fbDb } from "@/lib/firebase/app";
import type { EmoteId, HatId, LowerId } from "@/lib/bird3d/params";
import { dueEndMs, isoDay, weekStart } from "@/lib/dates";
import { useLoaded, usePath, usePaths } from "./live";
import { isSitting } from "./spaces";
import type { HungFile, Presence, Sitting, Space } from "./types";

export type StudyLog = {
  id: string;
  branchId: string;
  startedAt: number;
  endedAt: number;
  durationSec: number;
};

export type DailyRollup = {
  minutes: number;
  sessions: number;
  hourBuckets?: Record<string, number>;
};

export type StudyStatsDoc = {
  sessions?: Record<string, StudyLog>;
  daily?: Record<string, DailyRollup>;
  meta?: {
    backfilledAt?: number;
    backfilledSpaceMs?: Record<string, number>;
    seenUnlocks?: Record<string, boolean>;
  };
};

export type UnlockRuleId =
  | "first_perch"
  | "first_cherry"
  | "friend_5m"
  | "three_cherries_week"
  | "five_cherries_week"
  | "sit_60m"
  | "finish_branch"
  | "finish_3_branches"
  | "upload_file_1"
  | "upload_file_3"
  | "upload_deck_1"
  | "past_midnight"
  | "streak_7"
  | "mins_15"
  | "hours_2"
  | "hours_5"
  | "hours_10";

export type UnlockBeat = {
  id: UnlockRuleId;
  title: string;
  reason: string;
  emote?: EmoteId;
  hat?: HatId;
  lower?: LowerId;
};

export type DayBucket = {
  iso: string;
  shortDate: string;
  fullDate: string;
  minutes: number;
  sessions: number;
  hourBuckets: Record<number, number>;
};

export type WeekBerry = {
  iso: string;
  short: string;
  narrow: string;
  minutes: number;
};

export const DEFAULT_DAILY_GOAL = 45;

export const GOAL_PRESETS = [
  { min: 15, label: "15 min" },
  { min: 30, label: "30 min" },
  { min: 45, label: "45 min" },
  { min: 60, label: "1 hr" },
  { min: 90, label: "1 h 30" },
  { min: 120, label: "2 hr" },
] as const;

export const HAT_OPTIONS: { id: HatId; label: string; rule?: UnlockRuleId; unlockText?: string }[] = [
  { id: "none", label: "none" },
  { id: "paper boat", label: "paper boat", rule: "upload_file_1", unlockText: "hang up a file" },
  { id: "nerd glasses", label: "nerd glasses", rule: "upload_deck_1", unlockText: "upload a flashcard deck" },
  { id: "beanie", label: "beanie", rule: "five_cherries_week", unlockText: "5 cherries in a week" },
  { id: "beret", label: "beret", rule: "past_midnight", unlockText: "sit past midnight" },
  { id: "snow cap", label: "snow cap", rule: "streak_7", unlockText: "7 days in a row" },
  { id: "twig crown", label: "twig crown", rule: "hours_10", unlockText: "10 h in all" },
];

export const LOWER_OPTIONS: { id: LowerId; label: string; rule?: UnlockRuleId; unlockText?: string }[] = [
  { id: "none", label: "none" },
  { id: "scarf", label: "scarf" },
  { id: "wool collar", label: "wool collar", rule: "mins_15", unlockText: "sit 15 min in all" },
  { id: "bow tie", label: "bow tie", rule: "hours_2", unlockText: "2 h in all" },
  { id: "tech bro lanyard", label: "tech bro lanyard", rule: "upload_file_3", unlockText: "hang up 3 files" },
  { id: "little bell", label: "little bell", rule: "finish_3_branches", unlockText: "finish 3 branches" },
  { id: "tiny satchel", label: "tiny satchel", rule: "hours_5", unlockText: "5 h in all" },
];

/** Ordered 3x3 by desire: Row 1 starters, Row 2 primary hooks, Row 3 depth unlocks. */
export const EMOTE_OPTIONS: { id: EmoteId; label: string; aside: string; rule?: UnlockRuleId; unlockText?: string }[] = [
  { id: "chirp", label: "chirp", aside: "chirp chirp" },
  { id: "sleepy", label: "sleepy loaf", aside: "z z z" },
  { id: "tilt", label: "head tilt", aside: "?" },
  { id: "squee", label: "squee", aside: "squee!", rule: "first_perch", unlockText: "create your first perch" },
  { id: "flutter", label: "flutter", aside: "flit flit", rule: "first_cherry", unlockText: "get your first cherry" },
  { id: "six seven", label: "6 7", aside: "6  7", rule: "friend_5m", unlockText: "sit with a friend, 5 min" },
  { id: "griddy", label: "griddy", aside: "right foot creep", rule: "three_cherries_week", unlockText: "3 cherries in a week" },
  { id: "determined", label: "determined", aside: "...", rule: "sit_60m", unlockText: "sit 60 min in one go" },
  { id: "dance", label: "dance", aside: "♪ ♪", rule: "finish_branch", unlockText: "finish a branch" },
];

export const UNLOCK_BEATS: UnlockBeat[] = [
  {
    id: "first_perch",
    title: "squee",
    reason: "Created your first perch",
    emote: "squee",
  },
  {
    id: "mins_15",
    title: "wool collar",
    reason: "Sat 15 minutes in all",
    lower: "wool collar",
  },
  {
    id: "upload_file_1",
    title: "paper boat",
    reason: "Hung up a file",
    hat: "paper boat",
  },
  {
    id: "upload_deck_1",
    title: "nerd glasses",
    reason: "Uploaded a flashcard deck",
    hat: "nerd glasses",
  },
  {
    id: "first_cherry",
    title: "flutter",
    reason: "Got your first cherry",
    emote: "flutter",
  },
  {
    id: "friend_5m",
    title: "6 7",
    reason: "Sat with a friend for 5 minutes",
    emote: "six seven",
  },
  {
    id: "past_midnight",
    title: "beret",
    reason: "Sat past midnight",
    hat: "beret",
  },
  {
    id: "hours_2",
    title: "bow tie",
    reason: "Studied 2 hours in all",
    lower: "bow tie",
  },
  {
    id: "upload_file_3",
    title: "tech bro lanyard",
    reason: "Hung up 3 files",
    lower: "tech bro lanyard",
  },
  {
    id: "three_cherries_week",
    title: "griddy",
    reason: "Three cherries in one week",
    emote: "griddy",
  },
  {
    id: "five_cherries_week",
    title: "beanie",
    reason: "Five cherries in one week",
    hat: "beanie",
  },
  {
    id: "sit_60m",
    title: "determined",
    reason: "Sat 60 minutes in one go",
    emote: "determined",
  },
  {
    id: "finish_branch",
    title: "dance",
    reason: "Finished a branch",
    emote: "dance",
  },
  {
    id: "finish_3_branches",
    title: "little bell",
    reason: "Finished 3 branches",
    lower: "little bell",
  },
  {
    id: "hours_5",
    title: "tiny satchel",
    reason: "Studied 5 hours in all",
    lower: "tiny satchel",
  },
  {
    id: "streak_7",
    title: "snow cap",
    reason: "Studied 7 days in a row",
    hat: "snow cap",
  },
  {
    id: "hours_10",
    title: "twig crown",
    reason: "Studied 10 hours in all",
    hat: "twig crown",
  },
];

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEK_DAYS = [
  { short: "Mon", narrow: "M" },
  { short: "Tue", narrow: "T" },
  { short: "Wed", narrow: "W" },
  { short: "Thu", narrow: "T" },
  { short: "Fri", narrow: "F" },
  { short: "Sat", narrow: "S" },
  { short: "Sun", narrow: "S" },
];

/** Splits [startMs, endMs] into local calendar days and local hour buckets (minutes). */
export function splitIntervalByDayAndHour(startMs: number, endMs: number) {
  const out: Record<string, { minutes: number; hourBuckets: Record<number, number> }> = {};
  if (endMs <= startMs) return out;
  let cur = startMs;
  while (cur < endMs) {
    const d = new Date(cur);
    const nextHour = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
    const sliceEnd = Math.min(endMs, nextHour);
    const mins = (sliceEnd - cur) / 60_000;
    const key = isoDay(d);
    const h = d.getHours();
    const entry = (out[key] ??= { minutes: 0, hourBuckets: {} });
    entry.minutes += mins;
    entry.hourBuckets[h] = (entry.hourBuckets[h] ?? 0) + mins;
    cur = sliceEnd;
  }
  return out;
}

/** Records a completed sitting into `studyStats/{uid}` when the signed-in user owns it. */
export function recordStudyLog(sitting: Sitting) {
  if (typeof window === "undefined") return;
  const authUid = fbAuth().currentUser?.uid;
  if (!authUid || authUid !== sitting.uid) return;
  const durationSec = Math.round((sitting.end - sitting.start) / 1000);
  if (durationSec < 30) return;

  const log: StudyLog = {
    id: sitting.id,
    branchId: sitting.spaceId,
    startedAt: sitting.start,
    endedAt: sitting.end,
    durationSec,
  };

  const slices = splitIntervalByDayAndHour(sitting.start, sitting.end);
  const updates: Record<string, unknown> = {
    [`studyStats/${sitting.uid}/sessions/${sitting.id}`]: log,
  };
  for (const [day, data] of Object.entries(slices)) {
    const mins = Math.round(data.minutes);
    if (mins <= 0) continue;
    updates[`studyStats/${sitting.uid}/daily/${day}/minutes`] = increment(mins);
    updates[`studyStats/${sitting.uid}/daily/${day}/sessions`] = increment(1);
    for (const [h, hm] of Object.entries(data.hourBuckets)) {
      const hMins = Math.round(hm);
      if (hMins > 0) updates[`studyStats/${sitting.uid}/daily/${day}/hourBuckets/${h}`] = increment(hMins);
    }
  }
  update(ref(fbDb()), updates).catch(() => {});
}

export function formatHourRange(hour: number): string {
  const fmt = (h: number) => {
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}`;
  };
  const suffix = (h: number) => ((h % 24) < 12 ? "am" : "pm");
  const next = (hour + 1) % 24;
  if (suffix(hour) === suffix(next)) return `${fmt(hour)} to ${fmt(next)} ${suffix(next)}`;
  return `${fmt(hour)} ${suffix(hour)} to ${fmt(next)} ${suffix(next)}`;
}

export function formatDurationMin(totalMin: number): string {
  const mTotal = Math.max(0, Math.round(totalMin));
  if (mTotal === 0) return "0 min";
  const h = Math.floor(mTotal / 60);
  const m = mTotal % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} h`;
  return `${h} h ${String(m).padStart(2, "0")}`;
}

export function formatGoalShort(min: number): string {
  if (min < 60) return `${min}m goal`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h goal` : `${h}h ${m}m goal`;
}

export function formatGoalPhrase(min: number): string {
  const preset = GOAL_PRESETS.find((p) => p.min === min);
  return preset ? `${preset.label} a day` : `${min} min a day`;
}

function dayLabels(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return {
    shortDate: `${m}/${String(d).padStart(2, "0")}`,
    fullDate: `${MONTHS_SHORT[m - 1]} ${d}`,
    date: new Date(y, m - 1, d),
  };
}

export function markUnlockSeenNow(uid: string, ids: UnlockRuleId[]) {
  if (!uid || !ids.length || typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(`perch:seenUnlocks:${uid}`);
    const cur = raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    for (const id of ids) cur[id] = true;
    window.localStorage.setItem(`perch:seenUnlocks:${uid}`, JSON.stringify(cur));
  } catch {
    /* ignore */
  }
  const authUid = fbAuth().currentUser?.uid;
  if (authUid === uid) {
    const patch: Record<string, boolean> = {};
    for (const id of ids) patch[`studyStats/${uid}/meta/seenUnlocks/${id}`] = true;
    update(ref(fbDb()), patch).catch(() => {});
  }
}

const EMPTY_DOC: StudyStatsDoc = {};

function overlapsAfterMidnight(startMs: number, endMs: number): boolean {
  if (endMs <= startMs) return false;
  const startDay = new Date(startMs);
  let dayStart = new Date(startDay.getFullYear(), startDay.getMonth(), startDay.getDate()).getTime();
  while (dayStart < endMs) {
    const windowEnd = dayStart + 4 * 3_600_000;
    if (Math.min(endMs, windowEnd) > Math.max(startMs, dayStart)) return true;
    const d = new Date(dayStart);
    dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  }
  return false;
}

/**
 * Merges persistent `studyStats/{uid}`, historical `sessions`, historical `totals`
 * (1 pt = 1 min), and any active live sitting into daily buckets + streak + insights,
 * while idempotently backfilling historical branch points on first visit.
 */
export function useStudyStats(
  uid: string | undefined,
  allSpaces: Space[],
  sessions: Sitting[],
  totalsBySpace: Record<string, Record<string, number>>,
  presenceOf: Record<string, Record<string, Presence>>,
  now: number,
  dailyGoal = DEFAULT_DAILY_GOAL,
) {
  const path = uid ? `studyStats/${uid}` : null;
  const doc = usePath<StudyStatsDoc>(path, EMPTY_DOC);
  const loaded = useLoaded(path);
  const spaceKey = useMemo(() => allSpaces.map((s) => s.id).sort().join(","), [allSpaces]);
  const filePaths = useMemo(() => (spaceKey ? spaceKey.split(",").map((id) => `files/${id}`) : []), [spaceKey]);
  const filesBySpace = usePaths<Record<string, HungFile>>(filePaths);
  const [settled, setSettled] = useState(false);
  const backfilledRef = useRef<string | null>(null);
  const [localSeen, setLocalSeen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSettled(false);
    if (!uid) return;
    const t = setTimeout(() => setSettled(true), 600);
    return () => clearTimeout(t);
  }, [uid]);

  useEffect(() => {
    if (!uid || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(`perch:seenUnlocks:${uid}`);
      if (raw) setLocalSeen(JSON.parse(raw) as Record<string, boolean>);
    } catch {
      /* ignore */
    }
  }, [uid]);

  const markUnlocksSeen = useCallback(
    (ids: UnlockRuleId[]) => {
      if (!uid || !ids.length) return;
      setLocalSeen((prev) => {
        const next = { ...prev };
        for (const id of ids) next[id] = true;
        try {
          window.localStorage.setItem(`perch:seenUnlocks:${uid}`, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
      const authUid = fbAuth().currentUser?.uid;
      if (authUid === uid) {
        const patch: Record<string, boolean> = {};
        for (const id of ids) patch[`studyStats/${uid}/meta/seenUnlocks/${id}`] = true;
        update(ref(fbDb()), patch).catch(() => {});
      }
    },
    [uid],
  );

  // Idempotent backfill of existing historical sessions and unallocated branch totals.
  useEffect(() => {
    if (!uid || !loaded || !allSpaces.length) return;
    const authUid = fbAuth().currentUser?.uid;
    if (!authUid || authUid !== uid) return;

    const existingSessions = doc.sessions ?? {};
    const existingSpaceMs = doc.meta?.backfilledSpaceMs ?? {};
    const updates: Record<string, unknown> = {};
    let hasWrites = false;

    const mySessions = sessions.filter((s) => s.uid === uid && s.end > s.start);
    const sessionMsBySpace: Record<string, number> = {};
    const lastEndBySpace: Record<string, number> = {};

    for (const s of mySessions) {
      sessionMsBySpace[s.spaceId] = (sessionMsBySpace[s.spaceId] ?? 0) + (s.end - s.start);
      lastEndBySpace[s.spaceId] = Math.max(lastEndBySpace[s.spaceId] ?? 0, s.end);
      if (existingSessions[s.id]) continue;
      const durationSec = Math.round((s.end - s.start) / 1000);
      if (durationSec < 30) continue;
      hasWrites = true;
      updates[`studyStats/${uid}/sessions/${s.id}`] = {
        id: s.id,
        branchId: s.spaceId,
        startedAt: s.start,
        endedAt: s.end,
        durationSec,
      } satisfies StudyLog;
      const slices = splitIntervalByDayAndHour(s.start, s.end);
      for (const [day, data] of Object.entries(slices)) {
        const mins = Math.round(data.minutes);
        if (mins <= 0) continue;
        updates[`studyStats/${uid}/daily/${day}/minutes`] = increment(mins);
        updates[`studyStats/${uid}/daily/${day}/sessions`] = increment(1);
        for (const [h, hm] of Object.entries(data.hourBuckets)) {
          const hMins = Math.round(hm);
          if (hMins > 0) updates[`studyStats/${uid}/daily/${day}/hourBuckets/${h}`] = increment(hMins);
        }
      }
    }

    const tsNow = Date.now();
    for (const sp of allSpaces) {
      const totalMs = totalsBySpace[sp.id]?.[uid] ?? 0;
      const sessMs = sessionMsBySpace[sp.id] ?? 0;
      const alreadyBackfilled = existingSpaceMs[sp.id] ?? 0;
      const p = presenceOf[sp.id]?.[uid];
      const liveMs = p?.since != null ? Math.max(0, p.lastSeen - p.since) : 0;
      const targetHistoricalMs = Math.max(0, totalMs - sessMs - liveMs);
      const deltaMs = targetHistoricalMs - alreadyBackfilled;
      if (deltaMs >= 60_000) {
        hasWrites = true;
        const deltaMin = Math.round(deltaMs / 60_000);
        const anchorTs = Math.min(tsNow, lastEndBySpace[sp.id] || sp.finishedAt || sp.dueAt || sp.createdAt || tsNow);
        const anchorDay = isoDay(new Date(anchorTs));
        const anchorHour = new Date(anchorTs).getHours();
        const bfId = `bf-${sp.id}`;
        updates[`studyStats/${uid}/sessions/${bfId}`] = {
          id: bfId,
          branchId: sp.id,
          startedAt: anchorTs - deltaMs,
          endedAt: anchorTs,
          durationSec: Math.round(deltaMs / 1000),
        } satisfies StudyLog;
        updates[`studyStats/${uid}/daily/${anchorDay}/minutes`] = increment(deltaMin);
        updates[`studyStats/${uid}/daily/${anchorDay}/sessions`] = increment(1);
        updates[`studyStats/${uid}/daily/${anchorDay}/hourBuckets/${anchorHour}`] = increment(deltaMin);
        updates[`studyStats/${uid}/meta/backfilledSpaceMs/${sp.id}`] = targetHistoricalMs;
      }
    }

    if (hasWrites) {
      const sig = `${uid}:${Object.keys(updates).length}`;
      if (backfilledRef.current !== sig) {
        backfilledRef.current = sig;
        updates[`studyStats/${uid}/meta/backfilledAt`] = tsNow;
        update(ref(fbDb()), updates).catch(() => {});
      }
    }
  }, [uid, loaded, doc.sessions, doc.meta?.backfilledSpaceMs, allSpaces, sessions, totalsBySpace, presenceOf]);

  // Pure read-time merge so stats are complete on first render (even before writes settle).
  return useMemo(() => {
    const dailyMap = new Map<string, { minutes: number; sessions: number; hourBuckets: Record<number, number> }>();
    const addToDay = (iso: string, mins: number, sessCount: number, hours?: Record<string | number, number>) => {
      if (mins <= 0 && sessCount <= 0) return;
      let cur = dailyMap.get(iso);
      if (!cur) {
        cur = { minutes: 0, sessions: 0, hourBuckets: {} };
        dailyMap.set(iso, cur);
      }
      cur.minutes += mins;
      cur.sessions += sessCount;
      if (hours) {
        for (const [h, hm] of Object.entries(hours)) {
          const hn = Number(h);
          cur.hourBuckets[hn] = (cur.hourBuckets[hn] ?? 0) + hm;
        }
      }
    };

    for (const [day, r] of Object.entries(doc.daily ?? {})) {
      addToDay(day, r.minutes ?? 0, r.sessions ?? 0, r.hourBuckets);
    }

    const storedSessions = doc.sessions ?? {};
    const mySessions = uid ? sessions.filter((s) => s.uid === uid && s.end > s.start) : [];
    const sessionMsBySpace: Record<string, number> = {};
    const lastEndBySpace: Record<string, number> = {};

    for (const s of mySessions) {
      sessionMsBySpace[s.spaceId] = (sessionMsBySpace[s.spaceId] ?? 0) + (s.end - s.start);
      lastEndBySpace[s.spaceId] = Math.max(lastEndBySpace[s.spaceId] ?? 0, s.end);
      if (storedSessions[s.id]) continue;
      const slices = splitIntervalByDayAndHour(s.start, s.end);
      for (const [day, data] of Object.entries(slices)) {
        addToDay(day, Math.round(data.minutes), 1, data.hourBuckets);
      }
    }

    // Fold in any untracked historical totals not yet persisted to studyStats.
    const backfilledSpaceMs = doc.meta?.backfilledSpaceMs ?? {};
    if (uid) {
      for (const sp of allSpaces) {
        const totalMs = totalsBySpace[sp.id]?.[uid] ?? 0;
        const sessMs = sessionMsBySpace[sp.id] ?? 0;
        const already = backfilledSpaceMs[sp.id] ?? 0;
        const p = presenceOf[sp.id]?.[uid];
        const liveMs = p?.since != null ? Math.max(0, p.lastSeen - p.since) : 0;
        const deltaMs = Math.max(0, totalMs - sessMs - liveMs) - already;
        if (deltaMs >= 60_000) {
          const anchorTs = Math.min(now, lastEndBySpace[sp.id] || sp.finishedAt || sp.dueAt || sp.createdAt || now);
          const anchorDay = isoDay(new Date(anchorTs));
          const anchorHour = new Date(anchorTs).getHours();
          const mins = Math.round(deltaMs / 60_000);
          addToDay(anchorDay, mins, 1, { [anchorHour]: mins });
        }
      }

      // Overlay any active live sitting so today's bar & berries tick live.
      for (const sp of allSpaces) {
        const p = presenceOf[sp.id]?.[uid];
        if (isSitting(p, now) && now > p.since) {
          const slices = splitIntervalByDayAndHour(p.since, now);
          for (const [day, data] of Object.entries(slices)) {
            addToDay(day, Math.round(data.minutes), 1, data.hourBuckets);
          }
        }
      }
    }

    const todayDate = new Date(now);
    const todayIso = isoDay(todayDate);
    const todayMin = Math.round(dailyMap.get(todayIso)?.minutes ?? 0);

    // Current week (Mon..Sun)
    const ws = new Date(weekStart(todayDate));
    const weekDays: WeekBerry[] = WEEK_DAYS.map((wd, i) => {
      const d = new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + i);
      const iso = isoDay(d);
      return {
        iso,
        short: wd.short,
        narrow: wd.narrow,
        minutes: Math.round(dailyMap.get(iso)?.minutes ?? 0),
      };
    });
    const thisWeekMin = weekDays.reduce((a, d) => a + d.minutes, 0);

    let allTimeMin = 0;
    for (const v of dailyMap.values()) allTimeMin += Math.round(v.minutes);

    // Streak: consecutive days with >0 minutes ending today (or yesterday if today is 0).
    let streakDays = 0;
    const startOffset = (dailyMap.get(todayIso)?.minutes ?? 0) > 0 ? 0 : 1;
    for (let i = startOffset; i < 365; i++) {
      const d = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() - i);
      const mins = dailyMap.get(isoDay(d))?.minutes ?? 0;
      if (mins > 0) streakDays++;
      else break;
    }

    // Earliest recorded day for chart paging bounds
    let earliestIso = todayIso;
    for (const [iso, val] of dailyMap.entries()) {
      if (val.minutes > 0 && iso < earliestIso) earliestIso = iso;
    }
    const earliestDate = dayLabels(earliestIso).date;
    const totalSpanDays = Math.max(10, Math.ceil((todayDate.getTime() - earliestDate.getTime()) / 86_400_000) + 1);
    const maxWindowIndex = Math.max(0, Math.ceil(totalSpanDays / 10) - 1);

    const getWindow = (windowIndex: number): DayBucket[] => {
      const out: DayBucket[] = [];
      const endOffset = windowIndex * 10;
      for (let i = 9; i >= 0; i--) {
        const d = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() - endOffset - i);
        const iso = isoDay(d);
        const rec = dailyMap.get(iso);
        const lbl = dayLabels(iso);
        out.push({
          iso,
          shortDate: lbl.shortDate,
          fullDate: lbl.fullDate,
          minutes: Math.round(rec?.minutes ?? 0),
          sessions: rec?.sessions ?? 0,
          hourBuckets: rec?.hourBuckets ?? {},
        });
      }
      return out;
    };

    // Unlock rules evaluated across live + historical data
    let gotFirstCherry = false;
    let pastMidnight = false;
    const weekCherryDays = new Map<number, number>();
    const activeDays: number[] = [];
    for (const [iso, val] of dailyMap.entries()) {
      if (val.minutes > 0) {
        activeDays.push(dayLabels(iso).date.getTime());
      }
      if ((val.hourBuckets[0] ?? 0) > 0 || (val.hourBuckets[1] ?? 0) > 0 || (val.hourBuckets[2] ?? 0) > 0 || (val.hourBuckets[3] ?? 0) > 0) {
        pastMidnight = true;
      }
      if (val.minutes >= dailyGoal) {
        gotFirstCherry = true;
        const d = dayLabels(iso).date;
        const wsMs = weekStart(d);
        weekCherryDays.set(wsMs, (weekCherryDays.get(wsMs) ?? 0) + 1);
      }
    }
    const threeCherriesWeek = [...weekCherryDays.values()].some((count) => count >= 3);
    const fiveCherriesWeek = [...weekCherryDays.values()].some((count) => count >= 5);

    activeDays.sort((a, b) => a - b);
    let maxStreakDays = 0;
    let curRun = 0;
    for (let i = 0; i < activeDays.length; i++) {
      if (i > 0 && Math.round((activeDays[i] - activeDays[i - 1]) / 86_400_000) === 1) {
        curRun++;
      } else {
        curRun = 1;
      }
      if (curRun > maxStreakDays) maxStreakDays = curRun;
    }

    // 60 min in one go (from live sitting, branch sessions, or persistent studyStats sessions)
    let sat60Min = false;
    for (const s of mySessions) {
      if (s.end - s.start >= 60 * 60_000) sat60Min = true;
      if (!pastMidnight && overlapsAfterMidnight(s.start, s.end)) pastMidnight = true;
    }
    if (!sat60Min || !pastMidnight) {
      for (const s of Object.values(storedSessions)) {
        if (!s.id.startsWith("bf-") && s.durationSec >= 3600) sat60Min = true;
        if (!pastMidnight && !s.id.startsWith("bf-") && overlapsAfterMidnight(s.startedAt, s.endedAt)) {
          pastMidnight = true;
        }
      }
    }
    if ((!sat60Min || !pastMidnight) && uid) {
      for (const sp of allSpaces) {
        const p = presenceOf[sp.id]?.[uid];
        if (isSitting(p, now)) {
          if (now - p.since >= 60 * 60_000) sat60Min = true;
          if (!pastMidnight && overlapsAfterMidnight(p.since, now)) pastMidnight = true;
        }
      }
    }

    // Sit with a friend >= 5 min (session overlaps or live co-sitting)
    let friend5m = false;
    if (uid) {
      const bySpace = new Map<string, Sitting[]>();
      for (const s of sessions) {
        let arr = bySpace.get(s.spaceId);
        if (!arr) bySpace.set(s.spaceId, (arr = []));
        arr.push(s);
      }
      for (const list of bySpace.values()) {
        const mine = list.filter((s) => s.uid === uid && s.end > s.start).sort((a, b) => a.start - b.start);
        const others = list.filter((s) => s.uid !== uid && s.end > s.start).sort((a, b) => a.start - b.start);
        let i = 0;
        let j = 0;
        while (i < mine.length && j < others.length) {
          const a = mine[i];
          const b = others[j];
          const ov = Math.min(a.end, b.end) - Math.max(a.start, b.start);
          if (ov >= 5 * 60_000) {
            friend5m = true;
            break;
          }
          if (a.end < b.end) i++;
          else j++;
        }
        if (friend5m) break;
      }
      if (!friend5m) {
        for (const sp of allSpaces) {
          const map = presenceOf[sp.id] ?? {};
          const myP = map[uid];
          if (!isSitting(myP, now)) continue;
          for (const [otherUid, otherP] of Object.entries(map)) {
            if (otherUid === uid || !isSitting(otherP, now)) continue;
            const ov = now - Math.max(myP.since, otherP.since);
            if (ov >= 5 * 60_000) {
              friend5m = true;
              break;
            }
          }
          if (friend5m) break;
        }
      }
    }

    let uploadedFilesCount = 0;
    let uploadedDecksCount = 0;
    if (uid) {
      for (const map of Object.values(filesBySpace)) {
        for (const f of Object.values(map)) {
          if (f.by !== uid) continue;
          uploadedFilesCount++;
          if (f.kind === "deck") uploadedDecksCount++;
        }
      }
    }

    const finishedBranchesCount = uid
      ? allSpaces.filter(
          (sp) =>
            now >= (sp.finishedAt ?? sp.dueAt ?? dueEndMs(sp.due)) &&
            ((totalsBySpace[sp.id]?.[uid] ?? 0) >= 60_000 || mySessions.some((s) => s.spaceId === sp.id)),
        ).length
      : 0;
    const firstPerch = !!uid && allSpaces.some((sp) => sp.createdBy === uid);

    const unlocks: Record<UnlockRuleId, boolean> = {
      first_perch: firstPerch,
      first_cherry: gotFirstCherry,
      friend_5m: friend5m,
      three_cherries_week: threeCherriesWeek,
      five_cherries_week: fiveCherriesWeek,
      sit_60m: sat60Min,
      finish_branch: finishedBranchesCount >= 1,
      finish_3_branches: finishedBranchesCount >= 3,
      upload_file_1: uploadedFilesCount >= 1,
      upload_file_3: uploadedFilesCount >= 3,
      upload_deck_1: uploadedDecksCount >= 1,
      past_midnight: pastMidnight,
      streak_7: maxStreakDays >= 7 || streakDays >= 7,
      mins_15: allTimeMin >= 15,
      hours_2: allTimeMin >= 2 * 60,
      hours_5: allTimeMin >= 5 * 60,
      hours_10: allTimeMin >= 10 * 60,
    };

    const seenMap = { ...(doc.meta?.seenUnlocks ?? {}), ...localSeen };
    const readyForUnlocks = loaded || settled;
    const unseenBeats = readyForUnlocks ? UNLOCK_BEATS.filter((b) => unlocks[b.id] && !seenMap[b.id]) : [];

    return {
      loaded: readyForUnlocks,
      todayMin,
      thisWeekMin,
      allTimeMin,
      weekDays,
      streakDays,
      maxWindowIndex,
      getWindow,
      unlocks,
      unseenBeats,
      markUnlocksSeen,
    };
  }, [
    doc.daily,
    doc.sessions,
    doc.meta?.backfilledSpaceMs,
    doc.meta?.seenUnlocks,
    localSeen,
    markUnlocksSeen,
    uid,
    allSpaces,
    sessions,
    totalsBySpace,
    presenceOf,
    filesBySpace,
    now,
    loaded,
    settled,
    dailyGoal,
  ]);
}
