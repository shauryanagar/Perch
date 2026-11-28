"use client";

import { useRef, useState } from "react";
import { useAuth } from "@/lib/auth/context";
import type { User } from "@/lib/auth/types";
import { FILE_KIND_LABEL, hangUpFile } from "@/lib/store/upload";
import type { HungFile } from "@/lib/store/types";
import { useSeed } from "@/lib/seed";
import { rng } from "@/lib/random";

/**
 * "hung up": the files for this deadline, pegged to a little line like notes
 * on a string. Tap one to read it (and snip from it). The dashed one hangs a new file.
 */
export function HungUp({
  spaceId,
  me,
  people,
  files,
  onOpen,
  canHang = true,
  isFinished = false,
}: {
  spaceId: string;
  me: string;
  people: Record<string, User>;
  files: HungFile[];
  onOpen: (f: HungFile) => void;
  canHang?: boolean;
  isFinished?: boolean;
}) {
  const { requireVerifiedForUpload } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seed = useSeed(`hung:${spaceId}`);
  const allowHang = canHang && !isFinished;

  const flash = (t: string) => {
    setNote(t);
    setTimeout(() => setNote(null), 2600);
  };

  const add = async (f: File | undefined) => {
    if (!f) return;
    if (!requireVerifiedForUpload()) return;
    if (/\.apkg$/i.test(f.name)) setBusy(true);
    const res = await hangUpFile(spaceId, f, me);
    setBusy(false);
    if (!res.ok) flash(res.error);
  };

  return (
    <section className="hung">
      <h2 className="hand sec-title">hung up</h2>
      <div className="hung-line">
        <svg className="hung-string" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden>
          <path d="M0 3.2 C 30 1.6, 60 4.6, 100 2.6" fill="none" stroke="var(--bark)" strokeWidth="3" vectorEffect="non-scaling-stroke" />
        </svg>
        <ul className="hung-cards">
          {files.map((f, i) => {
            // Each card hangs a bit differently (seeded, so it doesn't jiggle on re-render).
            const tilt = rng(`${seed}:${f.id}`).range(-2.4, 2.4);
            return (
              <li key={f.id} style={{ "--tilt": `${tilt.toFixed(2)}deg`, "--drop": `${(i % 2) * 6}px` } as React.CSSProperties}>
                <button type="button" className="hung-card" onClick={() => onOpen(f)}>
                  <span className="hung-name">{f.name}</span>
                  <span className="hand hung-meta">
                    {FILE_KIND_LABEL[f.kind]}, from {f.by === me ? "you" : (people[f.by]?.name ?? "someone")}
                  </span>
                </button>
              </li>
            );
          })}
          {allowHang && (
            <li style={{ "--tilt": "0deg", "--drop": "0px" } as React.CSSProperties}>
              <button
                type="button"
                className="hung-card hung-add"
                disabled={busy}
                onClick={() => {
                  if (!requireVerifiedForUpload()) return;
                  input.current?.click();
                }}
              >
                <span>{busy ? "Unpacking the deck…" : "Hang up a file"}</span>
              </button>
              <input
                ref={input}
                type="file"
                accept=".pdf,application/pdf,image/*,.txt,.md,text/plain,.apkg"
                hidden
                onChange={(e) => {
                  add(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </li>
          )}
        </ul>
      </div>
      {note && (
        <p className="hung-note" aria-live="polite">
          {note}
        </p>
      )}
      {!allowHang && !files.length && <p className="sec-empty">{isFinished ? "Nothing was hung up." : "Nothing hung up yet."}</p>}
    </section>
  );
}
