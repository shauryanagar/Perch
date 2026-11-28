/**
 * Local verification state for Perch.
 *
 * Existing users (created before this policy) have no local marker and are
 * treated as verified. New users start unverified: they are prompted on their
 * first file upload, or on their second sign-up / sign-in if they did nothing.
 */

const NEW_USER_KEY = (uid: string) => `perch:newUser:${uid}`;
const IDLE_NEW_USER_KEY = "perch:idleNewUser";
const REQUIRE_ENTRY_KEY = (uid: string) => `perch:requireVerifyOnEntry:${uid}`;
const LAST_SENT_KEY = (uid: string) => `perch:verifyLastSent:${uid}`;

export const VERIFY_RESEND_COOLDOWN_MS = 60_000;

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export type LocalVerifyStatus = {
  needsVerification: boolean;
  requireOnEntry: boolean;
};

/** Read verification status for a user. Existing users (no marker) are treated as verified. */
export function readLocalVerifyStatus(uid: string, fbEmailVerified: boolean): LocalVerifyStatus {
  if (fbEmailVerified) {
    markLocalVerified(uid);
    return { needsVerification: false, requireOnEntry: false };
  }
  const ls = storage();
  if (!ls) return { needsVerification: false, requireOnEntry: false };
  const state = ls.getItem(NEW_USER_KEY(uid));
  if (state !== "pending") {
    return { needsVerification: false, requireOnEntry: false };
  }
  return {
    needsVerification: true,
    requireOnEntry: ls.getItem(REQUIRE_ENTRY_KEY(uid)) === "1",
  };
}

/** Record a brand-new sign-up. If a prior new user did nothing, require verification immediately on this second sign-up. */
export function recordNewSignUp(uid: string): LocalVerifyStatus {
  const ls = storage();
  if (!ls) return { needsVerification: true, requireOnEntry: false };

  const priorIdleUid = ls.getItem(IDLE_NEW_USER_KEY);
  const hasPriorIdle = Boolean(priorIdleUid && priorIdleUid !== uid);

  ls.setItem(NEW_USER_KEY(uid), "pending");
  ls.setItem(IDLE_NEW_USER_KEY, uid);

  if (hasPriorIdle) {
    ls.setItem(REQUIRE_ENTRY_KEY(uid), "1");
    return { needsVerification: true, requireOnEntry: true };
  }
  return { needsVerification: true, requireOnEntry: false };
}

/** Record a sign-in. If this is a new user who never did anything, require verification on entry. */
export function recordSignInCheck(uid: string, fbEmailVerified: boolean): LocalVerifyStatus {
  if (fbEmailVerified) {
    markLocalVerified(uid);
    return { needsVerification: false, requireOnEntry: false };
  }
  const ls = storage();
  if (!ls) return { needsVerification: false, requireOnEntry: false };

  const state = ls.getItem(NEW_USER_KEY(uid));
  if (state !== "pending") {
    return { needsVerification: false, requireOnEntry: false };
  }

  if (ls.getItem(IDLE_NEW_USER_KEY) === uid) {
    ls.setItem(REQUIRE_ENTRY_KEY(uid), "1");
  }
  return readLocalVerifyStatus(uid, false);
}

/** Mark that this user did something meaningful (so they aren't treated as idle). */
export function markUserActive(uid: string) {
  const ls = storage();
  if (!ls) return;
  if (ls.getItem(IDLE_NEW_USER_KEY) === uid) {
    ls.removeItem(IDLE_NEW_USER_KEY);
  }
}

/** Mark user verified locally once Firebase confirms emailVerified === true. */
export function markLocalVerified(uid: string) {
  const ls = storage();
  if (!ls) return;
  if (ls.getItem(NEW_USER_KEY(uid)) === "pending") {
    ls.setItem(NEW_USER_KEY(uid), "verified");
  }
  ls.removeItem(REQUIRE_ENTRY_KEY(uid));
  if (ls.getItem(IDLE_NEW_USER_KEY) === uid) {
    ls.removeItem(IDLE_NEW_USER_KEY);
  }
}

export function getVerifyCooldownSec(uid: string, now = Date.now()): number {
  const ls = storage();
  if (!ls) return 0;
  const raw = ls.getItem(LAST_SENT_KEY(uid));
  if (!raw) return 0;
  const elapsed = now - Number(raw);
  if (!Number.isFinite(elapsed) || elapsed >= VERIFY_RESEND_COOLDOWN_MS) return 0;
  return Math.ceil((VERIFY_RESEND_COOLDOWN_MS - elapsed) / 1000);
}

export function recordVerifyEmailSent(uid: string, now = Date.now()) {
  const ls = storage();
  if (!ls) return;
  ls.setItem(LAST_SENT_KEY(uid), String(now));
}
