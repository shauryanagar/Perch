import { NextResponse, type NextRequest } from "next/server";

import { SEED_COOKIE } from "./lib/seed-cookie";

/**
 * Every viewer gets a random seed on first visit. All the hand-drawn wobble,
 * branch shapes and background light derive from it, so your Perch looks the
 * same each time you come back, and different from your friend's.
 */
export function proxy(request: NextRequest) {
  if (request.cookies.has(SEED_COOKIE)) return NextResponse.next();

  const seed = crypto.randomUUID().slice(0, 8);
  // Make the cookie visible to this very request's server render…
  request.cookies.set(SEED_COOKIE, seed);
  const response = NextResponse.next({ request: { headers: request.headers } });
  // …and persist it.
  response.cookies.set(SEED_COOKIE, seed, { maxAge: 60 * 60 * 24 * 365, path: "/", sameSite: "lax" });
  return response;
}

export const config = {
  matcher: ["/((?!_next|favicon.ico).*)"],
};
