"use client";

import { MAX_CARDS, readApkg } from "./apkg";
import { cleanHtml } from "./html";

/**
 * What a hung-up deck is: one small JSON file (through the same files/blobs
 * paths as a PDF, lib/store/blobs.ts), not the .apkg itself. The .apkg is
 * read here, in the browser of whoever hangs it up, and boiled down to the
 * cards and the pictures they show, shrunk to fit.
 */

export type Card = { q: string; a: string; f?: 1 };
export type Deck = {
  v: 1;
  name: string;
  cards: Card[];
  media: Record<string, string>;
};

/** Same cap as every other hung-up file. */
const BUDGET = 7.5 * 1024 * 1024;
const MAX_SIDE = 1100;

export async function packApkg(file: File): Promise<Blob> {
  const raw = await readApkg(new Uint8Array(await file.arrayBuffer()), loadSql, file.name.replace(/\.apkg$/i, ""));
  const cards: Card[] = raw.cards.map((c) => ({
    q: cleanHtml(c.q),
    a: cleanHtml(c.a),
    ...(c.f ? { f: 1 as const } : {}),
  }));
  const textSize = JSON.stringify(cards).length;

  // Pictures share whatever room the words leave, smallest first so most of them make it.
  const media: Record<string, string> = {};
  let room = BUDGET - textSize;
  const shrunk: [string, string][] = [];
  for (const [name, bytes] of raw.media) {
    const url = await shrink(name, bytes);
    if (url) shrunk.push([name, url]);
  }
  for (const [name, url] of shrunk.sort((x, y) => x[1].length - y[1].length)) {
    if (url.length > room) continue;
    media[name] = url;
    room -= url.length;
  }

  const deck: Deck = { v: 1, name: raw.name, cards, media };
  return new Blob([JSON.stringify(deck)], { type: "application/json" });
}

export async function readDeck(blob: Blob): Promise<Deck | null> {
  try {
    const d = JSON.parse(await blob.text()) as Deck;
    if (d?.v !== 1 || !Array.isArray(d.cards)) return null;
    return { ...d, cards: d.cards.slice(0, MAX_CARDS), media: d.media ?? {} };
  } catch {
    return null;
  }
}

/** sql.js, loaded only when someone hangs up a deck. Its .wasm is copied to public/ by postinstall. */
async function loadSql() {
  const init = (await import("sql.js")).default;
  return init({ locateFile: () => "/sql-wasm.wasm" });
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
};

/** A picture as a data URL, at most MAX_SIDE across, re-encoded unless it's already small. */
async function shrink(name: string, bytes: Uint8Array): Promise<string | null> {
  const type = MIME[name.split(".").pop()?.toLowerCase() ?? ""];
  if (!type) return null; // sound, video, fonts: not shown
  const blob = new Blob([bytes as BlobPart], { type });
  // SVGs are drawings; leave them. GIFs might move; leave small ones be.
  if (type === "image/svg+xml" || (type === "image/gif" && bytes.length < 400_000) || bytes.length < 60_000) return toDataUrl(blob);
  try {
    const img = await createImageBitmap(blob);
    const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.width * k));
    c.height = Math.max(1, Math.round(img.height * k));
    const g = c.getContext("2d")!;
    // Screenshots with transparent bits would go black as JPEG/WebP-without-alpha; paint white first.
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    img.close();
    let out = await new Promise<Blob | null>((r) => c.toBlob(r, "image/webp", 0.78));
    // Safari can't write WebP and hands back a PNG instead.
    if (out && out.type !== "image/webp") out = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.82));
    if (!out) return toDataUrl(blob);
    return toDataUrl(out.size < bytes.length ? out : blob);
  } catch {
    return null;
  }
}

function toDataUrl(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}
