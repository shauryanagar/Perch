export const FIREBASE_API_KEY = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || "";
export const DATABASE_URL = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim() || "";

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

export type VerifiedAuth = { uid: string; emailVerified: boolean };

function decodeJwtClaims(idToken: string): { email_verified?: boolean; firebase?: { sign_in_provider?: string } } | null {
  try {
    const parts = idToken.split(".");
    if (parts.length !== 3) return null;
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    return JSON.parse(json) as { email_verified?: boolean; firebase?: { sign_in_provider?: string } };
  } catch {
    return null;
  }
}

export async function authOf(idToken: string): Promise<VerifiedAuth | null> {
  if (!FIREBASE_API_KEY || !idToken || idToken.length > MAX_TOKEN_LEN) return null;
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as {
    users?: { localId?: string; emailVerified?: boolean; providerUserInfo?: { providerId?: string }[] }[];
  };
  const user = j.users?.[0];
  const uid = user?.localId ?? null;
  if (!uid || !SAFE_KEY.test(uid)) return null;
  const claims = decodeJwtClaims(idToken);
  const signInProvider = claims?.firebase?.sign_in_provider;
  const emailVerified = Boolean(
    user?.emailVerified ||
      claims?.email_verified === true ||
      (typeof signInProvider === "string" && signInProvider !== "password"),
  );
  return { uid, emailVerified };
}

export async function uidOf(idToken: string): Promise<string | null> {
  const auth = await authOf(idToken);
  return auth?.emailVerified ? auth.uid : null;
}

export async function isSpaceMember(space: string, uid: string, idToken: string): Promise<boolean> {
  if (!DATABASE_URL || !SAFE_KEY.test(space) || !SAFE_KEY.test(uid)) return false;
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

function allowMemory(key: string, maxRequests: number, windowMs: number): boolean {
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

function kvConfig(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL)?.trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN)?.trim();
  if (!url || !token) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
  } catch {
    return null;
  }
  return { url: url.replace(/\/+$/, ""), token };
}

/** Shared Redis/KV sliding-window rate limiter with per-process fallback when unconfigured. */
export async function allowRequest(key: string, maxRequests: number, windowMs: number): Promise<boolean> {
  const kv = kvConfig();
  if (!kv) return allowMemory(key, maxRequests, windowMs);
  const windowBucket = Math.floor(Date.now() / windowMs);
  const rk = `rl:${key}:${windowBucket}`;
  const ttlSec = Math.max(1, Math.ceil(windowMs / 1000) + 1);
  try {
    const res = await fetch(`${kv.url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${kv.token}`, "Content-Type": "application/json" },
      body: JSON.stringify([
        ["INCR", rk],
        ["EXPIRE", rk, ttlSec, "NX"],
      ]),
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return allowMemory(key, maxRequests, windowMs);
    const results = (await res.json()) as { result?: number }[];
    const count = Number(results?.[0]?.result);
    if (!Number.isFinite(count)) return allowMemory(key, maxRequests, windowMs);
    return count <= maxRequests;
  } catch {
    return allowMemory(key, maxRequests, windowMs);
  }
}

export function clientKey(req: Request, prefix: string): string {
  const vercelFwd = req.headers.get("x-vercel-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean).pop();
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  const flyIp = req.headers.get("fly-client-ip")?.trim();
  const xff = req.headers.get("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean).pop();
  const realIp = req.headers.get("x-real-ip")?.trim();
  const raw = vercelFwd || cfIp || flyIp || xff || realIp || "local";
  const safe = raw.replace(/[^a-zA-Z0-9.:_-]/g, "").slice(0, 64) || "local";
  return `${prefix}:${safe}`;
}
