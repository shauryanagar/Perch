"use client";

import { useRef, useState } from "react";
import { useAuth } from "@/lib/auth/context";
import type { User } from "@/lib/auth/types";
import { putBlob } from "@/lib/store/blobs";
import { hangUp, newId } from "@/lib/store/spaces";
import type { HungFile } from "@/lib/store/types";
import { useSeed } from "@/lib/seed";
import { rng } from "@/lib/random";

/**
 * "hung up": the files for this deadline, pegged to a little line like notes
 * on a string. Tap one to read it (and snip from it). The dashed one hangs a new file.
 */

/** Files travel through the database for now (lib/store/blobs.ts), so they stay modest. */
const MAX_MB = 8;
const KIND: Record<HungFile["kind"], string> = { pdf: "PDF", image: "Photo", text: "Notes", deck: "Flashcards" };
/** An .apkg is boiled down before it goes up, so it can start out bigger. */
const MAX_APKG_MB = 150;

function kindOf(f: File): HungFile["kind"] | null {
  if (/\.apkg$/i.test(f.name)) return "deck";
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) return "pdf";
  if (f.type.startsWith("image/")) return "image";
  if (f.type.startsWith("text/") || /\.(txt|md)$/i.test(f.name)) return "text";
  return null;
}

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

  const add = async (f: File | undefined) => {
    if (!f) return;
    if (!requireVerifiedForUpload()) return;
    const kind = kindOf(f);
    if (!kind) return flash("PDFs, photos, text files or Anki decks.");
    const cap = kind === "deck" ? MAX_APKG_MB : MAX_MB;
    if (f.size > cap * 1024 * 1024) return flash(`That's over ${cap} MB. Too heavy for the string.`);
    const id = newId("file");
    let body: Blob = f;
    let name = f.name.replace(/\.[a-z0-9]+$/i, "");
    if (kind === "deck") {
      setBusy(true);
      try {
        const { packApkg, readDeck } = await import("@/lib/deck/pack");
        body = await packApkg(f);
        name = (await readDeck(body))?.name || name;
      } catch (e) {
        setBusy(false);
        return flash(e instanceof Error && e.message === "empty" ? "That deck has no cards in it." : "Couldn't read that deck.");
      }
    }
    try {
      await putBlob(spaceId, id, body);
    } catch {
      setBusy(false);
      return flash("Couldn't hang that one up.");
    }
    setBusy(false);
    hangUp(spaceId, { id, name: name.slice(0, 40), kind, blob: id, by: me, addedAt: Date.now() });
  };
  const flash = (t: string) => {
    setNote(t);
    setTimeout(() => setNote(null), 2600);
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
                    {KIND[f.kind]}, from {f.by === me ? "you" : (people[f.by]?.name ?? "someone")}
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
