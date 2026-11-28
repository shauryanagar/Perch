"use client";

import { Wobble } from "./Wobble";

/** Small hand-drawn toggle pill: white with an ink line, filled ink when on. */
export function Chip({
  seedKey,
  on,
  className = "",
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { seedKey: string; on: boolean }) {
  return (
    <button type="button" className={`chip ${on ? "is-on" : ""} ${className}`} {...rest}>
      <Wobble seedKey={seedKey} fill={on ? "var(--ink)" : "#fff"} stroke="var(--ink)" strokeWidth={2} estWidth={120} />
      <span className="chip-label">{children}</span>
    </button>
  );
}
