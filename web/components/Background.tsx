import { rng } from "@/lib/random";

/**
 * Winter sky. Same cool gradient for everyone, but where the soft light
 * pools (and how warm the far glow is) comes from the viewer's seed —
 * no two spaces look identical.
 */
export function Background({ seed }: { seed: string }) {
  const r = rng(`${seed}:sky`);
  const sun = { x: r.range(8, 30), y: r.range(4, 16), size: r.range(32, 44) };
  const glow = { x: r.range(62, 90), y: r.range(25, 45), size: r.range(30, 42), warmth: r.range(0.18, 0.32) };
  const low = { x: r.range(20, 60), y: r.range(78, 95) };

  const layers = [
    `radial-gradient(${sun.size}vmax ${sun.size * 0.8}vmax at ${sun.x}% ${sun.y}%, rgba(255,255,255,0.55), rgba(255,255,255,0) 70%)`,
    `radial-gradient(${glow.size}vmax ${glow.size}vmax at ${glow.x}% ${glow.y}%, rgba(246,222,226,${glow.warmth.toFixed(2)}), rgba(246,222,226,0) 70%)`,
    `radial-gradient(50vmax 30vmax at ${low.x}% ${low.y}%, rgba(255,255,255,0.45), rgba(255,255,255,0) 70%)`,
    `linear-gradient(180deg, var(--sky-top) 0%, var(--sky-mid) 50%, var(--sky-bottom) 100%)`,
  ];

  return <div className="sky" aria-hidden style={{ backgroundImage: layers.join(",") }} />;
}
