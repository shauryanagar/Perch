"use client";

import { Wobble } from "./Wobble";

type Props = React.InputHTMLAttributes<HTMLInputElement> & {
  ref?: React.Ref<HTMLInputElement>;
  seedKey: string;
  /** Fixed text on the right of the box, e.g. a unit. */
  suffix?: string;
};

/**
 * Hand-drawn input. The outline is a Wobble (a touch off); the text, caret and
 * hit area are a plain, straight <input> on top of it.
 */
export function TextField({ seedKey, suffix, className = "", ...input }: Props) {
  return (
    <div className={`field ${suffix ? "has-suffix" : ""} ${className}`}>
      <Wobble seedKey={seedKey} fill="#fff" stroke="var(--ink)" strokeWidth={2} estWidth={420} />
      <input className="field-input" {...input} />
      {suffix && (
        <span className="field-suffix" aria-hidden>
          {suffix}
        </span>
      )}
    </div>
  );
}
