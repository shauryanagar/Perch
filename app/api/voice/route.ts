import { createHmac } from "node:crypto";
import { SAFE_KEY, allowRequest, authOf, bearerToken, clientKey, isSpaceMember } from "@/lib/firebase/server";

/**
 * The key to a branch's LiveKit room, for Talk (lib/voice/livekit.ts).
 *
 * Set these in Vercel's environment variables (LiveKit Cloud → Settings → API keys):
 *   LIVEKIT_URL         wss://<project>.livekit.cloud
 *   LIVEKIT_API_KEY
 *   LIVEKIT_API_SECRET
 *
 * Without them, GET says so and Talk goes straight between browsers instead.
 *
 * POST hands out a room token only to someone signed in (their Firebase ID
 * token is checked with Google) who is a member of that branch (checked
 * against the database). The token only lets them use a microphone, in that
 * one room, for a few hours.
 */

export const dynamic = "force-dynamic";

const TOKEN_TTL_S = 6 * 3600;
const MAX_BODY_BYTES = 4096;

function env() {
  const url = process.env.LIVEKIT_URL?.trim();
  const key = process.env.LIVEKIT_API_KEY?.trim();
  const secret = process.env.LIVEKIT_API_SECRET?.trim();
  if (!url || !key || !secret) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "wss:" && parsed.protocol !== "https:") return null;
  } catch {
    return null;
  }
  return { url, key, secret };
}

export async function GET() {
  return Response.json({ livekit: !!env() }, { headers: { "Cache-Control": "no-store" } });
}

const b64 = (v: string | Buffer) => Buffer.from(v).toString("base64url");

function sign(claims: Record<string, unknown>, secret: string) {
  const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64(JSON.stringify(claims));
  const sig = b64(createHmac("sha256", secret).update(`${head}.${body}`).digest());
  return `${head}.${body}.${sig}`;
}

export async function POST(req: Request) {
  const lk = env();
  if (!lk) return Response.json({ error: "not set up" }, { status: 503, headers: { "Cache-Control": "no-store" } });

  if (!(await allowRequest(clientKey(req, "voice"), 30, 60_000))) {
    return Response.json({ error: "too many requests" }, { status: 429, headers: { "Cache-Control": "no-store" } });
  }

  const contentLength = Number(req.headers.get("content-length") || "0");
  if (contentLength > MAX_BODY_BYTES) {
    return Response.json({ error: "bad request" }, { status: 413, headers: { "Cache-Control": "no-store" } });
  }

  const idToken = bearerToken(req);
  let body: { space?: unknown; tab?: unknown };
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) {
      return Response.json({ error: "bad request" }, { status: 413, headers: { "Cache-Control": "no-store" } });
    }
    body = JSON.parse(raw) as { space?: unknown; tab?: unknown };
  } catch {
    return Response.json({ error: "bad request" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const space = typeof body?.space === "string" ? body.space : "";
  const tab = typeof body?.tab === "string" ? body.tab : "";
  if (!idToken || !SAFE_KEY.test(space) || !SAFE_KEY.test(tab)) {
    return Response.json({ error: "bad request" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const auth = await authOf(idToken).catch(() => null);
  if (!auth) return Response.json({ error: "signed out" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  if (!auth.emailVerified) {
    return Response.json({ error: "email not verified" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const uid = auth.uid;
  if (!(await allowRequest(`voice:uid:${uid}`, 20, 60_000))) {
    return Response.json({ error: "too many requests" }, { status: 429, headers: { "Cache-Control": "no-store" } });
  }
  if (!(await isSpaceMember(space, uid, idToken).catch(() => false))) {
    return Response.json({ error: "not on this branch" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const now = Math.floor(Date.now() / 1000);
  const token = sign(
    {
      iss: lk.key,
      // One identity per tab: the same person in two tabs mustn't kick themselves off.
      sub: `${uid}:${tab}`,
      name: uid,
      nbf: now - 10,
      exp: now + TOKEN_TTL_S,
      video: {
        room: `perch-${space}`,
        roomJoin: true,
        canSubscribe: true,
        canPublish: true,
        canPublishData: false,
        canPublishSources: ["microphone"],
      },
    },
    lk.secret,
  );
  return Response.json({ url: lk.url, token }, { headers: { "Cache-Control": "no-store" } });
}
