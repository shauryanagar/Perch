/** Dates the way a person says them: "due Sunday", "in 3 days", "Thursday night". */

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MS_DAY = 86_400_000;
export const ARCHIVE_DAYS = 30;
export const ARCHIVE_MS = ARCHIVE_DAYS * MS_DAY;

export const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const fromIso = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Local midnight at the end of a due date (when the space automatically finishes). */
export function dueEndMs(iso: string) {
  return addDays(fromIso(iso), 1).getTime();
}

export function daysUntil(iso: string, now = new Date()) {
  return Math.round((fromIso(iso).getTime() - startOfDay(now).getTime()) / MS_DAY);
}

/** Quietly tells how many days remain before an archived branch clears. */
export function expiryLabel(expiresAt: number, now = Date.now()) {
  const days = Math.max(0, Math.ceil((expiresAt - now) / MS_DAY));
  if (days <= 0) return "clears today";
  if (days === 1) return "clears in 1 day";
  return `clears in ${days} days`;
}

/**
 * The quick picks under "when's it due?": tomorrow, then the next Monday and
 * Wednesday (when most things are due), skipping repeats.
 */
export function dueChoices(now = new Date()): { label: string; iso: string }[] {
  const out: { label: string; iso: string }[] = [];
  const add = (d: Date, label: string) => {
    const iso = isoDay(d);
    if (!out.some((o) => o.iso === iso)) out.push({ label, iso });
  };
  add(addDays(now, 1), "Tomorrow");
  for (const target of [1, 3, 2]) {
    if (out.length >= 3) break;
    const n = (target - now.getDay() + 7) % 7 || 7;
    if (n === 1) continue; // that's tomorrow, already a chip (Tuesday fills in)
    const d = addDays(now, n);
    add(d, DAYS[d.getDay()]);
  }
  return out.sort((a, b) => a.iso.localeCompare(b.iso));
}

/** "due tomorrow", "due Sunday", "due in 9 days", "was due Monday". */
export function dueLabel(iso: string, now = new Date()) {
  const n = daysUntil(iso, now);
  const day = DAYS[fromIso(iso).getDay()];
  if (n < 0) return n === -1 ? "was due yesterday" : `was due ${day}`;
  if (n === 0) return "due today";
  if (n === 1) return "due tomorrow";
  if (n < 7) return `due ${day}`;
  return `due in ${n} days`;
}

/** The space header's longer form: "due Sunday, in 3 days". */
export function dueLong(iso: string, now = new Date()) {
  const n = daysUntil(iso, now);
  if (n <= 1 || n >= 7) return dueLabel(iso, now);
  return `${dueLabel(iso, now)}, in ${n} days`;
}

/** "1 h 20", "52 min", "a minute". Calm: no seconds ticking. */
export function duration(ms: number) {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return "a minute";
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}

/** The big sitting timer: "0 min", "52 min", "1 h 20". */
export function clock(ms: number) {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}

/** "Thursday night", "Sunday morning". */
export function partOfDay(ts: number) {
  const d = new Date(ts);
  const h = d.getHours();
  const part = h < 5 ? "night" : h < 12 ? "morning" : h < 17 ? "afternoon" : h < 21 ? "evening" : "night";
  // Past midnight still belongs to the night before.
  const day = h < 5 ? DAYS[(d.getDay() + 6) % 7] : DAYS[d.getDay()];
  return { day, part };
}

/** Monday 00:00 of this week. */
export function weekStart(now = new Date()) {
  return addDays(startOfDay(now), -((now.getDay() + 6) % 7)).getTime();
}

export const dayName = (ts: number) => DAYS[new Date(ts).getDay()];
