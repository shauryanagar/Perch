"use client";

import { putBlob } from "./blobs";
import { hangUp, newId } from "./spaces";
import type { HungFile } from "./types";

const MAX_MB = 8;
/** An .apkg is boiled down before it goes up, so it can start out bigger. */
const MAX_APKG_MB = 150;

export const FILE_KIND_LABEL: Record<HungFile["kind"], string> = {
  pdf: "PDF",
  image: "Photo",
  text: "Notes",
  deck: "Flashcards",
};

function kindOf(f: File): HungFile["kind"] | null {
  if (/\.apkg$/i.test(f.name)) return "deck";
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) return "pdf";
  if (f.type.startsWith("image/")) return "image";
  if (f.type.startsWith("text/") || /\.(txt|md)$/i.test(f.name)) return "text";
  return null;
}

export async function hangUpFile(
  spaceId: string,
  f: File,
  me: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const kind = kindOf(f);
  if (!kind) return { ok: false, error: "PDFs, photos, text files or Anki decks." };
  const cap = kind === "deck" ? MAX_APKG_MB : MAX_MB;
  if (f.size > cap * 1024 * 1024) {
    return { ok: false, error: `That's over ${cap} MB. Too heavy for the string.` };
  }

  const id = newId("file");
  let body: Blob = f;
  let name = f.name.replace(/\.[a-z0-9]+$/i, "").replace(/[\u0000-\u001f\u007f]/g, "").trim() || "Untitled";
  if (kind === "deck") {
    try {
      const { packApkg, readDeck } = await import("@/lib/deck/pack");
      body = await packApkg(f);
      name = (await readDeck(body))?.name?.replace(/[\u0000-\u001f\u007f]/g, "").trim() || name;
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error && e.message === "empty" ? "That deck has no cards in it." : "Couldn't read that deck.",
      };
    }
  }

  try {
    await putBlob(spaceId, id, body);
  } catch {
    return { ok: false, error: "Couldn't hang that one up." };
  }

  hangUp(spaceId, { id, name: name.slice(0, 40), kind, blob: id, by: me, addedAt: Date.now() });
  return { ok: true };
}
