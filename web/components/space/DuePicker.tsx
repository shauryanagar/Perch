"use client";

import { useMemo, useRef } from "react";
import { dueChoices, fromIso, isoDay } from "@/lib/dates";
import { Chip } from "@/components/Chip";

/** Shared due-day chip row + native date picker used by NewSpace and onboarding. */
export function DuePicker({
  due,
  picked,
  onSelect,
  labelId = "due-label",
  seedPrefix = "due",
}: {
  due: string | null;
  picked: string | null;
  onSelect: (dueIso: string, pickedIso: string | null) => void;
  labelId?: string;
  seedPrefix?: string;
}) {
  const dateRef = useRef<HTMLInputElement>(null);
  const choices = useMemo(() => dueChoices(), []);

  const pickedLabel = picked
    ? fromIso(picked).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
    : "Pick a day";

  return (
    <div className="newsp-chips" role="radiogroup" aria-labelledby={labelId}>
      {choices.map((c) => (
        <Chip
          key={c.iso}
          seedKey={`${seedPrefix}:${c.label}`}
          on={due === c.iso && !picked}
          role="radio"
          aria-checked={due === c.iso && !picked}
          onClick={() => onSelect(c.iso, null)}
        >
          {c.label}
        </Chip>
      ))}
      <span className="newsp-pick">
        <Chip seedKey={`${seedPrefix}:pick`} on={!!picked} tabIndex={-1} aria-hidden>
          {pickedLabel}
        </Chip>
        <input
          ref={dateRef}
          type="date"
          className="newsp-date"
          value={picked ?? ""}
          min={isoDay(new Date())}
          aria-label={picked ? `Due date: ${pickedLabel}` : "Pick a day"}
          onClick={(e) => {
            // Direct tap opens native iOS/mobile pickers; desktop non-webkit browsers also benefit from showPicker().
            if (!window.matchMedia("(pointer: coarse)").matches) {
              try {
                e.currentTarget.showPicker?.();
              } catch {
                /* indicator click already opens it */
              }
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              try {
                e.currentTarget.showPicker?.();
              } catch {
                e.currentTarget.click();
              }
            }
          }}
          onChange={(e) => {
            if (!e.target.value) return;
            onSelect(e.target.value, e.target.value);
          }}
        />
      </span>
    </div>
  );
}
