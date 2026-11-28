import { rng } from "@/lib/random";

export type HatId = "none" | "nerd glasses" | "beanie" | "paper boat" | "beret" | "twig crown" | "snow cap";
export type LowerId = "none" | "scarf" | "bow tie" | "little bell" | "wool collar" | "tiny satchel" | "tech bro lanyard";
export type EmoteId = "chirp" | "squee" | "flutter" | "dance" | "griddy" | "six seven" | "determined" | "sleepy" | "tilt";

/**
 * Everything that makes one shima enaga different from the next.
 * Pure data (no three.js) so the DOM side can read it too.
 *
 * Units: 1 = the body's width. Feet sit at y = 0.
 */
export type BirdParams = {
  /** The person's identity colour, shown as a stripe down the tail. */
  accent?: string;
  /** Equipped head accessory. */
  hat?: HatId;
  /** Equipped neck/body accessory. */
  lower?: LowerId;
  /** Body turn away from the viewer, radians. Never zero: a bird square-on looks like a sticker. */
  yaw: number;
  /** Which way it lies when asleep: -1 head left, 1 head right. */
  sleepDir: -1 | 1;
  /** Tail angle at rest, radians. Negative = drooping, positive = cocked up. */
  tailPitch: number;
  tailYaw: number;
  /** Resting head tilt, radians. Some birds just hold their head a bit crooked. */
  headRoll: number;
  /** Fluffiness: multiplies fur length. Cold birds puff up. */
  fluff: number;
  /** Body proportions, ±a few percent. */
  width: number;
  height: number;
  eyeSize: number;
  /** How much pinkish-grey shows on the shoulders. */
  shoulderTint: number;
  /** Personal rhythm: how often it looks around, chirps, flicks its tail. */
  restless: number;
  chatty: number;
  /** Phase offsets so birds never move in sync. */
  phase: number;
};

export function birdParams(seed: string): BirdParams {
  const r = rng(`${seed}:bird`);
  const side = r.next() < 0.5 ? -1 : 1;
  return {
    yaw: side * r.range(0.3, 0.7),
    sleepDir: r.next() < 0.5 ? -1 : 1,
    tailPitch: r.range(-0.2, 0.55), // mostly level-to-cocked, so the identity stripe shows
    tailYaw: r.range(-0.15, 0.15),
    headRoll: r.range(-0.12, 0.12),
    fluff: r.range(0.85, 1.2),
    width: r.range(0.96, 1.05),
    height: r.range(0.95, 1.06),
    eyeSize: r.range(0.9, 1.12),
    shoulderTint: r.range(0.25, 0.6),
    restless: r.range(0.7, 1.4),
    chatty: r.range(0.6, 1.5),
    phase: r.range(0, 1000),
  };
}

/** Layout box the bird is drawn in, in body-width units. Feet sit `BOX_BELOW` above the bottom. */
export const BOX_W = 2.7;
export const BOX_H = 1.9;
export const BOX_BELOW = 0.28;
