/**
 * Seeded randomness. Everything "imperfect" in Perch is derived from
 * (viewer seed + element key), so the same person sees the same wobble on
 * every visit, the server and client agree, and two people never match.
 */

/** cyrb53-style string hash → 32-bit unsigned int. */
export function hash(str: string): number {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h1 ^ h2) >>> 0;
}

export type Rng = {
  /** float in [0, 1) */
  next(): number;
  /** float in [min, max) */
  range(min: number, max: number): number;
  /** float in [-1, 1) */
  signed(): number;
  /** pick one */
  pick<T>(items: readonly T[]): T;
};

/** mulberry32 PRNG. Tiny, fast, good enough for wobble. */
export function rng(seed: string | number): Rng {
  let a = typeof seed === "number" ? seed >>> 0 : hash(seed);
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (min, max) => min + (max - min) * next(),
    signed: () => next() * 2 - 1,
    pick: (items) => items[Math.floor(next() * items.length)],
  };
}
