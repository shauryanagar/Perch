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
 * With neither, this answers with public STUN only: direct connections still
 * work, relayed ones don't.
 */

export const dynamic = "force-dynamic";

type IceServer = { urls: string | string[]; username?: string; credential?: string };

const STUN: IceServer[] = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];

async function cloudflare(): Promise<IceServer[] | null> {
  const id = process.env.CF_TURN_KEY_ID;
  const token = process.env.CF_TURN_API_TOKEN;
  if (!id || !token) return null;
  const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${id}/credentials/generate-ice-servers`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl: 6 * 3600 }),
    cache: "no-store",
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { iceServers?: IceServer | IceServer[] };
  if (!j.iceServers) return null;
  return Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers];
}

async function metered(): Promise<IceServer[] | null> {
  const domain = process.env.METERED_DOMAIN;
  const key = process.env.METERED_API_KEY;
  if (!domain || !key) return null;
  const res = await fetch(`https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(key)}`, { cache: "no-store" });
  if (!res.ok) return null;
  const j = (await res.json()) as IceServer[];
  return Array.isArray(j) && j.length ? j : null;
}

export async function GET() {
  let relays: IceServer[] | null = null;
  try {
    relays = (await cloudflare()) ?? (await metered());
  } catch {
    relays = null;
  }
  return Response.json(
    { iceServers: relays ? [...STUN, ...relays] : STUN, relay: !!relays },
    // Credentials last hours; the browser can keep them for one.
    { headers: { "Cache-Control": "private, max-age=3600" } },
  );
}
