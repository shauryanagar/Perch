/**
 * Shared server-only helpers for API routes (/api/voice, /api/turn):
 * Firebase ID token verification, branch membership check, and lightweight
 * per-instance sliding-window rate limiting.
 */

export const FIREBASE_API_KEY = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || "AIzaSyB3d6nsfpjBOUnuXUum5dNr3pBtC5sgYkE";
export const DATABASE_URL = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim() || "https://perch-study-7128-default-rtdb.firebaseio.com";

export const SAFE_KEY = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_TOKEN_LEN = 8192;
const FETCH_TIMEOUT_MS = 6000;

export function bearerToken(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (!auth) return null;
  const m = auth.match(/^Bearer\s+(\S+)$/i);
  if (!m) return null;
  const token = m[1];
  return token.length > 0 && token.length <= MAX_TOKEN_LEN ? token : null;
}

/** Verify Firebase ID token with Google Identity Toolkit; returns UID or null. */
export async function uidOf(idToken: string): Promise<string | null> {
  if (!idToken || idToken.length > MAX_TOKEN_LEN) return null;
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { users?: { localId?: string }[] };
  const uid = j.users?.[0]?.localId ?? null;
  return uid && SAFE_KEY.test(uid) ? uid : null;
}

export async function isSpaceMember(space: string, uid: string, idToken: string): Promise<boolean> {
  if (!SAFE_KEY.test(space) || !SAFE_KEY.test(uid)) return false;
  const res = await fetch(
    `${DATABASE_URL}/spaces/${encodeURIComponent(space)}/members/${encodeURIComponent(uid)}.json?auth=${encodeURIComponent(idToken)}`,
    {
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    },
  );
  return res.ok && (await res.json()) != null;
}

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

/** Best-effort per-process sliding-window rate limiter to dampen burst abuse. */
export function allowRequest(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  if (buckets.size > 2000) {
    for (const [k, b] of buckets) {
      if (b.resetAt <= now) buckets.delete(k);
    }
  }
  const cur = buckets.get(key);
  if (!cur || cur.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (cur.count >= maxRequests) return false;
  cur.count++;
  return true;
}

export function clientKey(req: Request, prefix: string): string {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = req.headers.get("x-real-ip")?.trim();
  return `${prefix}:${fwd || realIp || "local"}`;
}
