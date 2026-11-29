"use client";

import { get, ref, set, update } from "firebase/database";
import { fbAuth, fbDb } from "@/lib/firebase/app";

const PIECE = 240 * 1024;
const MAX_CHUNKS = 64;
const MAX_BLOBS_PER_SPACE = 200;
const DB = "perch-blobs";
const STORE = "blobs";

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function cachePut(key: string, blob: Blob) {
  try {
    const db = await idb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    /* private mode: it just gets fetched again next time */
  }
}

async function cacheGet(key: string): Promise<Blob | null> {
  try {
    const db = await idb();
    const blob = await new Promise<Blob | null>((resolve) => {
      const req = db.transaction(STORE).objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as Blob) ?? null);
      req.onerror = () => resolve(null);
    });
    db.close();
    return blob;
  } catch {
    return null;
  }
}

async function cacheDelete(key: string) {
  try {
    const db = await idb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    /* ignore */
  }
}

function toBase64(piece: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(",") + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(piece);
  });
}

function fromBase64(s: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(s);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function claimBlobSlot(spaceId: string, blobId: string, uid: string): Promise<string> {
  const existing = await get(ref(fbDb(), `blobSlots/${spaceId}`)).catch(() => null);
  const used = (existing?.val() as Record<string, unknown> | null) ?? {};
  for (let i = 0; i < MAX_BLOBS_PER_SPACE; i++) {
    const slot = String(i);
    if (used[slot]) continue;
    try {
      await set(ref(fbDb(), `blobSlots/${spaceId}/${slot}`), { id: blobId, by: uid });
      await update(ref(fbDb()), {
        [`blobs/${spaceId}/${blobId}/by`]: uid,
        [`blobs/${spaceId}/${blobId}/slot`]: slot,
      });
      return slot;
    } catch {
      await set(ref(fbDb(), `blobSlots/${spaceId}/${slot}`), null).catch(() => {});
    }
  }
  throw new Error("too-many-blobs");
}

export async function putBlob(spaceId: string, id: string, blob: Blob) {
  const uid = fbAuth().currentUser?.uid;
  if (!uid) throw new Error("signed-out");
  const base = `blobs/${spaceId}/${id}`;
  const n = Math.max(1, Math.ceil(blob.size / PIECE));
  if (n > MAX_CHUNKS) throw new Error("too-big");
  const slot = await claimBlobSlot(spaceId, id, uid);
  try {
    for (let i = 0; i < n; i++) {
      await set(ref(fbDb(), `${base}/chunks/${i}`), await toBase64(blob.slice(i * PIECE, (i + 1) * PIECE)));
    }
    // Written last: a blob without this is an upload that never finished.
    await set(ref(fbDb(), `${base}/meta`), { type: blob.type || "application/octet-stream", size: blob.size, n });
  } catch (err) {
    await update(ref(fbDb()), { [base]: null, [`blobSlots/${spaceId}/${slot}`]: null }).catch(() => {});
    throw err;
  }
  cachePut(`${spaceId}/${id}`, blob);
}

export async function migrateBlob(fromSpaceId: string, toSpaceId: string, id: string, ownerUid: string) {
  const uid = fbAuth().currentUser?.uid;
  if (!uid) return;
  const snap = await get(ref(fbDb(), `blobs/${fromSpaceId}/${id}`));
  const val = snap.val() as { by?: string; meta?: { type?: string; size?: number; n?: number }; chunks?: Record<string, string> } | null;
  if (!val?.meta || !val.chunks) return;
  const existing = await get(ref(fbDb(), `blobSlots/${toSpaceId}`)).catch(() => null);
  const used = (existing?.val() as Record<string, unknown> | null) ?? {};
  for (let i = 0; i < MAX_BLOBS_PER_SPACE; i++) {
    const slot = String(i);
    if (used[slot]) continue;
    try {
      await set(ref(fbDb(), `blobSlots/${toSpaceId}/${slot}`), { id, by: uid });
      await set(ref(fbDb(), `blobs/${toSpaceId}/${id}`), {
        by: val.by ?? ownerUid,
        slot,
        chunks: val.chunks,
        meta: val.meta,
      });
      return;
    } catch {
      await set(ref(fbDb(), `blobSlots/${toSpaceId}/${slot}`), null).catch(() => {});
    }
  }
}

export async function getBlob(spaceId: string, id: string): Promise<Blob | null> {
  const key = `${spaceId}/${id}`;
  const hit = await cacheGet(key);
  if (hit) return hit;
  const snap = await get(ref(fbDb(), `blobs/${key}`));
  const v = snap.val() as { meta?: { type?: string; n?: number }; chunks?: string[] | Record<string, string> } | null;
  const n = v?.meta?.n;
  if (!v?.meta || !v.chunks || typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MAX_CHUNKS) return null;
  const parts: BlobPart[] = [];
  for (let i = 0; i < n; i++) {
    const piece = (v.chunks as Record<string, string>)[i];
    if (typeof piece !== "string") return null;
    const bytes = fromBase64(piece);
    if (!bytes) return null;
    parts.push(bytes);
  }
  const type = typeof v.meta.type === "string" ? v.meta.type.slice(0, 128) : "application/octet-stream";
  const blob = new Blob(parts, { type });
  cachePut(key, blob);
  return blob;
}

/** Object URLs, cached per id so a photo on the board isn't re-read every render. */
const urls = new Map<string, Promise<string | null>>();

export async function deleteBlob(spaceId: string, id: string) {
  const key = `${spaceId}/${id}`;
  const existing = urls.get(key);
  urls.delete(key);
  existing?.then((u) => u && URL.revokeObjectURL(u)).catch(() => {});
  void cacheDelete(key);
  const slotSnap = await get(ref(fbDb(), `blobs/${key}/slot`)).catch(() => null);
  const slot = slotSnap?.val();
  const patch: Record<string, null> = { [`blobs/${key}`]: null };
  if (typeof slot === "string" && slot) patch[`blobSlots/${spaceId}/${slot}`] = null;
  await update(ref(fbDb()), patch).catch(() => {});
}

export function blobUrl(spaceId: string, id: string) {
  const key = `${spaceId}/${id}`;
  let p = urls.get(key);
  if (!p) {
    p = getBlob(spaceId, id)
      .then((b) => (b ? URL.createObjectURL(b) : null))
      .catch(() => null);
    // Not there yet (someone's still sending it)? Don't remember the miss.
    p.then((u) => !u && urls.delete(key));
    urls.set(key, p);
  }
  return p;
}
