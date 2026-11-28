"use client";

/**
 * Cramming: one sitting, no calendar. Go through the pile; "Easy" puts a card
 * down, "Hard" tucks it back in a few cards later, so it keeps coming round
 * until it's easy too.
 *
 * Kept in this tab's sessionStorage, so closing the deck (or a reload) doesn't
 * lose your place, and nothing goes to the database. A new tab starts fresh.
 */

export type Cram = {
  /** Card indices still to go, the next one first. */
  left: number[];
  /** Put down as easy. */
  done: number[];
  /** How many times each card was hard (this round). */
  hard: Record<number, number>;
  /** Cards in the deck when this round started (a deck can't change, but just in case). */
  of: number;
};

/** How far back a hard card goes. A bit further each time it's hard again. */
const GAP = 3;

const key = (spaceId: string, fileId: string) => `perch:cram:${spaceId}:${fileId}`;

function shuffle(xs: number[]) {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function fresh(cards: number[], of: number): Cram {
  return { left: shuffle(cards), done: [], hard: {}, of };
}

export function loadCram(spaceId: string, fileId: string, of: number): Cram {
  try {
    const c = JSON.parse(sessionStorage.getItem(key(spaceId, fileId)) ?? "null") as Cram | null;
    if (c && c.of === of && Array.isArray(c.left) && Array.isArray(c.done)) return c;
  } catch {
    /* private mode, or junk: start over */
  }
  return fresh(
    Array.from({ length: of }, (_, i) => i),
    of,
  );
}

export function saveCram(spaceId: string, fileId: string, c: Cram) {
  try {
    sessionStorage.setItem(key(spaceId, fileId), JSON.stringify(c));
  } catch {
    /* fine: it just won't survive a reload */
  }
}

export function easy(c: Cram): Cram {
  const [card, ...rest] = c.left;
  if (card === undefined) return c;
  return { ...c, left: rest, done: [...c.done, card] };
}

export function hard(c: Cram): Cram {
  const [card, ...rest] = c.left;
  if (card === undefined) return c;
  const times = (c.hard[card] ?? 0) + 1;
  const at = Math.min(rest.length, GAP + times);
  return {
    ...c,
    left: [...rest.slice(0, at), card, ...rest.slice(at)],
    hard: { ...c.hard, [card]: times },
  };
}

/** The ones that were hard at least once this round. */
export function wereHard(c: Cram) {
  return Object.keys(c.hard).map(Number);
}
