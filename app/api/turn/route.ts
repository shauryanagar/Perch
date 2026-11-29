import { allowRequest, authOf, bearerToken, clientKey } from "@/lib/firebase/server";

/**
 * Relay servers for Talk (lib/voice/call.ts).
 *
 * Two people on networks that won't let them connect directly (campus Wi-Fi,
 * phones on mobile data) can only hear each other through a relay (TURN).
 * Relay credentials are short-lived and come from a provider, using a key that
 * must stay on the server, hence this route.
 *
 * Configure one in Vercel's environment variables (either works):
 *   Cloudflare: CF_TURN_KEY_ID + CF_TURN_API_TOKEN   (Realtime → TURN keys)
 *   Metered:    METERED_DOMAIN + METERED_API_KEY     (e.g. perch.metered.live)
 *
 * Requires an authenticated Firebase ID token so TURN relay credentials cannot
 * be harvested by anonymous callers. With no provider configured, returns public
 * STUN only.
 */

export const dynamic = "force-dynamic";

type IceServer = { urls: string | string[]; username?: string; credential?: string };

const STUN: IceServer[] = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
const UPSTREAM_TIMEOUT_MS = 6000;

async function cloudflare(): Promise<IceServer[] | null> {
  const id = process.env.CF_TURN_KEY_ID?.trim();
  const token = process.env.CF_TURN_API_TOKEN?.trim();
  if (!id || !token) return null;
  const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl: 6 * 3600 }),
    cache: "no-store",
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { iceServers?: IceServer | IceServer[] };
  if (!j.iceServers) return null;
  return Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers];
}

async function metered(): Promise<IceServer[] | null> {
  const domain = process.env.METERED_DOMAIN?.trim();
  const key = process.env.METERED_API_KEY?.trim();
  if (!domain || !key || !/^[a-z0-9.-]+$/i.test(domain)) return null;
  const res = await fetch(`https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(key)}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as IceServer[];
  return Array.isArray(j) && j.length ? j : null;
}

export async function GET(req: Request) {
  if (!(await allowRequest(clientKey(req, "turn"), 30, 60_000))) {
    return Response.json({ error: "too many requests" }, { status: 429, headers: { "Cache-Control": "no-store" } });
  }

  const idToken = bearerToken(req);
  if (!idToken) {
    return Response.json({ error: "signed out" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const auth = await authOf(idToken).catch(() => null);
  if (!auth) {
    return Response.json({ error: "signed out" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  if (!auth.emailVerified) {
    return Response.json({ error: "email not verified" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  if (!(await allowRequest(`turn:uid:${auth.uid}`, 20, 60_000))) {
    return Response.json({ error: "too many requests" }, { status: 429, headers: { "Cache-Control": "no-store" } });
  }

  let relays: IceServer[] | null = null;
  try {
    relays = (await cloudflare()) ?? (await metered());
  } catch {
    relays = null;
  }
  return Response.json(
    { iceServers: relays ? [...STUN, ...relays] : STUN, relay: !!relays },
    { headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } },
  );
}
