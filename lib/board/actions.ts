"use client";

import { putBlob } from "@/lib/store/blobs";
import { newId, updateBoard } from "@/lib/store/spaces";
import { BOARD_H, BOARD_W } from "@/lib/store/types";

/** Big phone photos are slow to send and to fetch; nothing on a board needs more than this. */
const MAX_PX = 1800;

export async function shrink(blob: Blob, max = MAX_PX): Promise<{ blob: Blob; w: number; h: number }> {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k);
  const h = Math.round(bmp.height * k);
  if (k === 1 && blob.type !== "image/heic") {
    bmp.close?.();
    return { blob, w, h };
  }
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const out = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), "image/jpeg", 0.88));
  return { blob: out, w, h };
}

/**
 * Tape an image to the board: a photo, or a snip from a hung-up PDF. Lands
 * near the middle, a little crooked (nobody tapes things on straight), and a
 * little offset from the last thing so a few snips don't stack exactly.
 */
export async function tapeImage(spaceId: string, source: Blob, by: string, opts: { maxW?: number } = {}) {
  const { blob, w, h } = await shrink(source);
  const id = newId("img");
  await putBlob(spaceId, id, blob);
  const maxW = opts.maxW ?? 560;
  const k = Math.min(maxW / w, (BOARD_H * 0.6) / h, 1.6);
  const bw = Math.round(w * k);
  const bh = Math.round(h * k);
  updateBoard(spaceId, (b) => {
    const nth = b.items.filter((i) => i.kind === "image").length;
    const jitter = ((nth * 37) % 5) - 2;
    return {
      ...b,
      items: [
        ...b.items,
        {
          id,
          by,
          kind: "image",
          blob: id,
          x: Math.round(BOARD_W / 2 - bw / 2 + jitter * 24),
          y: Math.round(BOARD_H / 2 - bh / 2 + jitter * 18),
          w: bw,
          h: bh,
          rot: Math.round((Math.random() * 4 - 2) * 10) / 10,
        },
      ],
    };
  });
  return id;
}
