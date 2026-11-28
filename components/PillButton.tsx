"use client";

import { Wobble } from "./Wobble";

type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  seedKey: string;
  estWidth?: number;
  size?: "md" | "lg";
  /** ink = dark filled (the main thing to do); outline = white with an ink line (the other things). */
  tone?: "ink" | "outline";
};

/** Hand-drawn pill. The shape is a little off; the hit area and label are not. */
export function PillButton({ seedKey, estWidth, size = "md", tone = "ink", className = "", children, ...rest }: Props) {
  return (
    <button className={`pill pill-${size} pill-${tone} ${className}`} {...rest}>
      {tone === "ink" ? (
        <Wobble seedKey={seedKey} fill="var(--ink)" estWidth={estWidth} />
      ) : (
        <Wobble seedKey={seedKey} fill="rgba(255,255,255,0.72)" stroke="var(--ink)" strokeWidth={2} estWidth={estWidth} />
      )}
      <span className="pill-label">{children}</span>
    </button>
  );
}
