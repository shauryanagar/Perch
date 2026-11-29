import type { User } from "@/lib/auth/types";
import { dayName, duration, weekStart } from "@/lib/dates";
import { isSitting, STALE_MS } from "./spaces";
import { MAX_BIRDS, type ChatMsg, type Presence, type Sitting, type Space } from "./types";

type PresenceMap = Record<string, Presence>;

export function sittersOf(space: Space, presence: PresenceMap, now = Date.now()) {
  return space.members
    .filter((uid) => isSitting(presence[uid], now))
    .sort((a, b) => (presence[a].since ?? 0) - (presence[b].since ?? 0));
}

export const firstName = (u: User | undefined) => u?.name ?? "Someone";

export function joinNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function lastLeft(spaceId: string, sessions: Sitting[], presence: PresenceMap, now: number) {
  let best = 0;
  for (const s of sessions) if (s.spaceId === spaceId && s.end > best) best = s.end;
  for (const p of Object.values(presence)) {
    if (p.since != null && now - p.lastSeen >= STALE_MS && p.lastSeen > best) best = p.lastSeen;
  }
  return best;
}

function sinceWhen(ts: number, now: number) {
  const h = (now - ts) / 3_600_000;
  if (h < 1) return "the last hour";
  if (h < 20) return "earlier today";
  if (h < 36) return "yesterday";
  return dayName(ts);
}

/** The line under a branch on the study tab. */
export function statusLine(
  space: Space,
  presence: PresenceMap,
  people: Record<string, User>,
  sessions: Sitting[],
  me: string,
  now = Date.now(),
): { text: string; live: boolean } {
  const sitters = sittersOf(space, presence, now);
  const room = MAX_BIRDS - space.members.length;
  if (sitters.length >= 2) {
    return { text: `${sitters.length} here now${room > 0 ? `, room for ${room} more` : ""}`, live: true };
  }
  if (sitters.length === 1) {
    const uid = sitters[0];
    const t = duration(now - (presence[uid].since ?? now));
    return { text: uid === me ? `You've been here ${t}` : `${firstName(people[uid])} has been here ${t}`, live: true };
  }
  const left = lastLeft(space.id, sessions, presence, now);
  if (!left) return { text: "Fresh snow. No footprints.", live: false };
  return { text: `An empty branch. Nobody since ${sinceWhen(left, now)}.`, live: false };
}

/** The shorter one in the sidebar list. */
export function shortStatus(space: Space, presence: PresenceMap, people: Record<string, User>, me: string, now = Date.now()) {
  const sitters = sittersOf(space, presence, now);
  if (sitters.length >= 2) return { text: `${sitters.length} here now`, live: true };
  if (sitters.length === 1) {
    const uid = sitters[0];
    const who = uid === me ? "You" : firstName(people[uid]);
    return { text: `${who}, ${duration(now - (presence[uid].since ?? now))}`, live: true };
  }
  return { text: "empty branch", live: false };
}

/** Mon–Sun: did I sit down anywhere that day? */
export function myWeek(me: string, sessions: Sitting[], sittingSince: number | null, now = Date.now()) {
  const start = weekStart(new Date(now));
  const days = [false, false, false, false, false, false, false];
  const mark = (from: number, to: number) => {
    for (let t = Math.max(from, start); t <= to; t += 3_600_000) {
      const i = Math.floor((t - start) / 86_400_000);
      if (i >= 0 && i < 7) days[i] = true;
    }
    const j = Math.floor((to - start) / 86_400_000);
    if (to >= start && j < 7) days[j] = true;
  };
  for (const s of sessions) if (s.uid === me && s.end >= start && s.end - s.start >= 60_000) mark(s.start, s.end);
  if (sittingSince) mark(sittingSince, now);
  return days;
}

const COUNT = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven"];

export function weekCopy(days: boolean[]) {
  const n = days.filter(Boolean).length;
  if (n === 0) return "Not a day yet. Week's young.";
  if (n === 7) return "Every single day. Easy now.";
  return `${COUNT[n]} day${n === 1 ? "" : "s"} so far.`;
}

// ───────────── the chat's asides ─────────────

const HOURS = ["", "an hour", "two hours", "three hours", "four hours", "five hours", "six hours"];

export type ChatAside = { id: string; at: number; text: string };

/**
 * The hand-lettered lines between messages: who sat down, who got up and how
 * long they lasted, and the hour marks of your own sitting. Nothing is stored
 * for these; they're read off the branch, so they can't go stale or be faked.
 */
export function chatAsides(
  space: Space,
  presence: PresenceMap,
  sessions: Sitting[],
  people: Record<string, User>,
  me: string,
  messages: ChatMsg[],
  now: number,
): ChatAside[] {
  // As far back as the chat on screen goes, and never more than half a day.
  const from = Math.max(now - 12 * 3_600_000, messages.length ? messages[0].at - 3_600_000 : 0);
  const who = (uid: string) => (uid === me ? "You" : firstName(people[uid]));
  const here = space.id;
  const mine = sessions.filter((s) => s.spaceId === here);
  const out: ChatAside[] = [];

  for (const s of mine) {
    if (s.end < from || s.end - s.start < 60_000) continue;
    out.push({ id: `up:${s.id}`, at: s.end, text: `${who(s.uid)} got up after ${duration(s.end - s.start)}.` });
  }

  for (const [uid, p] of Object.entries(presence)) {
    if (p.since == null || now - p.lastSeen < STALE_MS) continue;
    if (p.lastSeen < from || p.lastSeen - p.since < 60_000) continue;
    if (mine.some((s) => s.uid === uid && Math.abs(s.start - p.since!) < 5000)) continue;
    out.push({ id: `up:stale:${uid}:${p.since}`, at: p.lastSeen, text: `${who(uid)} got up after ${duration(p.lastSeen - p.since)}.` });
  }

  const sitters = sittersOf(space, presence, now);
  for (const uid of sitters) {
    const since = presence[uid].since ?? now;
    if (since < from) continue;
    let before = 0;
    for (const s of mine) if (s.uid === uid && s.end <= since && s.end > before) before = s.end;
    const gap = since - before;
    const back = before && gap > 20 * 3_600_000 ? ` First time since ${dayName(before)}.` : "";
    out.push({ id: `sat:${uid}:${since}`, at: since, text: `${who(uid)} sat down.${back}` });
  }

  // Your own hour marks. Only the latest: nobody needs a list of them.
  const since = presence[me]?.since;
  if (since != null && isSitting(presence[me], now)) {
    const h = Math.min(HOURS.length - 1, Math.floor((now - since) / 3_600_000));
    if (h >= 1) {
      const asleep = sitters.filter((u) => u !== me && presence[u].asleep).map((u) => firstName(people[u]));
      const tail = asleep.length ? ` ${joinNames(asleep)} ${asleep.length > 1 ? "are" : "is"} asleep.` : "";
      out.push({ id: `hour:${since}:${h}`, at: since + h * 3_600_000, text: `That's ${HOURS[h]}.${tail}` });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}
