import { NextResponse, type NextRequest } from "next/server";

import { SEED_COOKIE } from "./lib/seed-cookie";

const SAFE_SEED = /^[A-Za-z0-9_-]{1,32}$/;

function livekitConnectOrigins(): string[] {
  const raw = process.env.LIVEKIT_URL?.trim();
  if (!raw) return [];
  try {
    const u = new URL(raw);
    const origins = [`wss://${u.host}`, `https://${u.host}`];
    if (u.protocol === "ws:" || u.protocol === "http:") {
      origins.push(`ws://${u.host}`, `http://${u.host}`);
    }
    return origins;
  } catch {
    return [];
  }
}

const LIVEKIT_ORIGINS = livekitConnectOrigins();
const IS_PROD = process.env.NODE_ENV === "production";

function firebaseFrameOrigin(): string[] {
  const domain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim();
  if (!domain || !/^[a-z0-9.-]+$/i.test(domain)) return [];
  return [`https://${domain}`];
}

function buildCsp(nonce?: string): string {
  const connectSources = [
    "'self'",
    "blob:",
    "data:",
    "https://*.firebaseio.com",
    "wss://*.firebaseio.com",
    "https://*.googleapis.com",
    "https://accounts.google.com",
    "https://*.livekit.cloud",
    "wss://*.livekit.cloud",
    ...LIVEKIT_ORIGINS,
    ...(IS_PROD ? [] : ["ws:", "wss:"]),
  ].join(" ");

  const frameSources = [
    "'self'",
    "blob:",
    ...firebaseFrameOrigin(),
    "https://accounts.google.com",
  ].join(" ");

  const scriptSources = [
    "'self'",
    ...(nonce ? [`'nonce-${nonce}'`] : []),
    "'wasm-unsafe-eval'",
    ...(IS_PROD ? [] : ["'unsafe-eval'"]),
    "https://apis.google.com",
    "https://accounts.google.com",
  ].join(" ");

  return [
    "default-src 'self'",
    `script-src ${scriptSources}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.googleusercontent.com",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    `connect-src ${connectSources}`,
    `frame-src ${frameSources}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function applySecurityHeaders(response: NextResponse, isHttps: boolean, csp: string) {
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  response.headers.set("Permissions-Policy", "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)");
  if (isHttps) {
    response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}

// Assign a per-viewer seed cookie on first visit for deterministic hand-drawn styles.
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isHttps = request.nextUrl.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";

  if (pathname.startsWith("/api/")) {
    const apiCsp = buildCsp();
    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && !["same-origin", "same-site", "none"].includes(fetchSite)) {
      const denied = NextResponse.json({ error: "forbidden" }, { status: 403 });
      denied.headers.set("Vary", "Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site");
      applySecurityHeaders(denied, isHttps, apiCsp);
      return denied;
    }
    const res = NextResponse.next();
    res.headers.set("Vary", "Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site");
    applySecurityHeaders(res, isHttps, apiCsp);
    return res;
  }

  const isAsset = /\.(?:wasm|mjs|js|css|png|jpg|svg|ico|woff2)$/i.test(pathname);
  if (isAsset) {
    const res = NextResponse.next();
    applySecurityHeaders(res, isHttps, buildCsp());
    return res;
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = buildCsp(nonce);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const existing = request.cookies.get(SEED_COOKIE)?.value;
  if (existing && SAFE_SEED.test(existing)) {
    const res = NextResponse.next({ request: { headers: requestHeaders } });
    applySecurityHeaders(res, isHttps, csp);
    return res;
  }

  const seed = crypto.randomUUID().slice(0, 8);
  request.cookies.set(SEED_COOKIE, seed);
  requestHeaders.set("cookie", request.headers.get("cookie") ?? `${SEED_COOKIE}=${seed}`);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.cookies.set(SEED_COOKIE, seed, {
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
    sameSite: "lax",
    httpOnly: true,
    secure: isHttps,
  });
  applySecurityHeaders(response, isHttps, csp);
  return response;
}

export const config = {
  matcher: ["/((?!_next|favicon.ico).*)"],
};
