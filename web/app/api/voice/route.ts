import { createHmac } from "node:crypto";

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

// Public project identifiers (the same ones the browser uses; see lib/firebase/app.ts).
const FIREBASE_API_KEY = "AIzaSyB3d6nsfpjBOUnuXUum5dNr3pBtC5sgYkE";
const DATABASE_URL = "https://perch-study-7128-default-rtdb.firebaseio.com";

const TOKEN_TTL_S = 6 * 3600;

function env() {
  const url = process.env.LIVEKIT_URL;
  const key = process.env.LIVEKIT_API_KEY;
  const secret = process.env.LIVEKIT_API_SECRET;
  return url && key && secret ? { url, key, secret } : null;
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

/** Who this Firebase ID token belongs to, or null. Google checks the signature and expiry. */
async function uidOf(idToken: string): Promise<string | null> {
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
    cache: "no-store",
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { users?: { localId?: string }[] };
  return j.users?.[0]?.localId ?? null;
}

async function isMember(space: string, uid: string, idToken: string) {
  const res = await fetch(`${DATABASE_URL}/spaces/${space}/members/${uid}.json?auth=${encodeURIComponent(idToken)}`, { cache: "no-store" });
  return res.ok && (await res.json()) != null;
}

// Database keys can't hold these; anything else odd is refused too.
const SAFE = /^[A-Za-z0-9_-]{1,64}$/;

export async function POST(req: Request) {
  const lk = env();
  if (!lk) return Response.json({ error: "not set up" }, { status: 503 });

  const idToken = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  let body: { space?: unknown; tab?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "bad request" }, { status: 400 });
  }
  const space = typeof body.space === "string" ? body.space : "";
  const tab = typeof body.tab === "string" ? body.tab : "";
  if (!idToken || !SAFE.test(space) || !SAFE.test(tab)) return Response.json({ error: "bad request" }, { status: 400 });

  const uid = await uidOf(idToken).catch(() => null);
  if (!uid || !SAFE.test(uid)) return Response.json({ error: "signed out" }, { status: 401 });
  if (!(await isMember(space, uid, idToken).catch(() => false))) return Response.json({ error: "not on this branch" }, { status: 403 });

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
