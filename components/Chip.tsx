"use client";

import { Wobble } from "./Wobble";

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
