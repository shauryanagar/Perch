import { rng } from "@/lib/random";

export type HatId = "none" | "nerd glasses" | "beanie" | "paper boat" | "beret" | "twig crown" | "snow cap";
export type LowerId = "none" | "scarf" | "bow tie" | "little bell" | "wool collar" | "tiny satchel" | "tech bro lanyard";
export type EmoteId = "chirp" | "squee" | "flutter" | "dance" | "griddy" | "six seven" | "determined" | "sleepy" | "tilt";

/** Pure bird config data (no three.js). Units: 1 = body width, feet at y = 0. */
export type BirdParams = {
  accent?: string;
  hat?: HatId;
  lower?: LowerId;
  yaw: number;
  sleepDir: -1 | 1;
  tailPitch: number;
  tailYaw: number;
  headRoll: number;
  fluff: number;
  width: number;
  height: number;
  eyeSize: number;
  shoulderTint: number;
  restless: number;
  chatty: number;
  phase: number;
};

export function birdParams(seed: string): BirdParams {
  const r = rng(`${seed}:bird`);
  const side = r.next() < 0.5 ? -1 : 1;
  return {
    yaw: side * r.range(0.3, 0.7),
    sleepDir: r.next() < 0.5 ? -1 : 1,
    tailPitch: r.range(-0.2, 0.55),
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
