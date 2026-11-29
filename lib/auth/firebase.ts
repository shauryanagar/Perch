import { FirebaseError } from "firebase/app";
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  type User as FbUser,
} from "firebase/auth";
import { get, ref, set, update } from "firebase/database";
import { authReady, fbAuth, fbDb, rememberSignIn, signOutTab } from "@/lib/firebase/app";
import type { EmoteId, HatId, LowerId } from "@/lib/bird3d/params";
import { AuthError, type AuthBackend, type User, type UserPrefs } from "./types";
import { readLocalVerifyStatus, recordNewSignUp, recordSignInCheck } from "./verification";

// RTDB keys cannot contain ., #, $, [, ], or /.
const emailKey = (email: string) => {
  const k = email.toLowerCase().replace(/\./g, ",");
  return /[.#$\[\]/]/.test(k) || !k ? null : k;
};

const ONB_KEY = (uid: string) => `perch:onboardingCompleted:${uid}`;
const DB_TIMEOUT_MS = 8000;

const isVerifiedUser = (u: FbUser) => u.emailVerified || u.providerData.some((p) => p.providerId !== "password");

function assertOnline() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new AuthError("offline");
  }
}

async function withOnlineTimeout<T>(run: () => Promise<T>, ms = DB_TIMEOUT_MS): Promise<T> {
  assertOnline();
  const task = run();
  if (typeof window === "undefined") return task;
  // Prevent unhandled rejection if the offline/timeout branch wins the race first.
  task.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | null = null;
  let onOffline: (() => void) | null = null;
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        onOffline = () => reject(new AuthError("offline"));
        window.addEventListener("offline", onOffline, { once: true });
        timer = setTimeout(() => reject(new AuthError("offline")), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (onOffline) window.removeEventListener("offline", onOffline);
  }
}

function readLocalOnboarding(uid: string): boolean | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem(ONB_KEY(uid));
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    /* ignore */
  }
  return undefined;
}

function writeLocalOnboarding(uid: string, done: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ONB_KEY(uid), done ? "true" : "false");
  } catch {
    /* ignore */
  }
}

async function profile(u: FbUser): Promise<User> {
  const snap = await withOnlineTimeout(() => get(ref(fbDb(), `users/${u.uid}`)));
  const v = (snap.val() ?? {}) as {
    name?: string;
    color?: string;
    hat?: HatId;
    lower?: LowerId;
    emote?: EmoteId;
    dailyGoalMinutes?: number;
    onboardingCompleted?: boolean;
    createdAt?: number;
  };
  const localOnb = readLocalOnboarding(u.uid);
  const onboardingCompleted = v.onboardingCompleted ?? localOnb;
  const verify = readLocalVerifyStatus(u.uid, isVerifiedUser(u));
  return {
    uid: u.uid,
    email: u.email ?? "",
    name: v.name,
    color: v.color,
    hat: v.hat,
    lower: v.lower,
    emote: v.emote,
    dailyGoalMinutes: v.dailyGoalMinutes,
    onboardingCompleted,
    emailVerified: !verify.needsVerification,
    needsVerification: verify.needsVerification,
    verificationRequiredNow: verify.requireOnEntry,
    createdAt: v.createdAt ?? Date.now(),
  };
}

function fail(err: unknown): never {
  if (err instanceof AuthError) throw err;
  const code = err instanceof FirebaseError ? err.code : "";
  if (code === "auth/network-request-failed" || (typeof navigator !== "undefined" && navigator.onLine === false)) {
    throw new AuthError("offline");
  }
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/too-many-requests") throw new AuthError("wrong-password");
  if (code === "auth/user-not-found") throw new AuthError("no-account");
  if (code === "auth/email-already-in-use") throw new AuthError("email-taken");
  if (code === "auth/weak-password") throw new AuthError("weak-password");
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") throw new AuthError("popup-closed");
  if (code === "auth/popup-blocked") throw new AuthError("popup-blocked");
  if (code === "auth/operation-not-allowed") throw new AuthError("google-disabled");
  if (code === "auth/unauthorized-domain") throw new AuthError("unauthorized-domain");
  if (code === "auth/account-exists-with-different-credential") throw new AuthError("different-credential");
  console.error("Firebase auth error:", err);
  throw err;
}

export const firebaseBackend: AuthBackend = {
  /**
   * "Been here before?" Firebase won't say whether an address has an account
   * (on purpose), so sign-up leaves a marker we can ask about instead.
   */
  async exists(email) {
    const key = emailKey(email);
    if (!key) return false;
    try {
      return (await withOnlineTimeout(() => get(ref(fbDb(), `emails/${key}`)))).exists();
    } catch (err) {
      if (err instanceof AuthError) throw err;
      return false;
    }
  },

  async signIn(email, password) {
    try {
      assertOnline();
      const { user } = await signInWithEmailAndPassword(fbAuth(), email, password);
      recordSignInCheck(user.uid, isVerifiedUser(user));
      await rememberSignIn();
      return await profile(user);
    } catch (err) {
      fail(err);
    }
  },

  async signUp(email, password) {
    // Firebase's floor is 6; ours is a little higher.
    if (password.length < 8) throw new AuthError("weak-password");
    try {
      assertOnline();
      const { user } = await createUserWithEmailAndPassword(fbAuth(), email, password);
      const createdAt = Date.now();
      await withOnlineTimeout(() => set(ref(fbDb(), `users/${user.uid}`), { createdAt }));
      writeLocalOnboarding(user.uid, false);
      update(ref(fbDb(), `users/${user.uid}`), { onboardingCompleted: false }).catch(() => {});
      const ek = emailKey(email);
      if (ek) await withOnlineTimeout(() => set(ref(fbDb(), `emails/${ek}`), true)).catch(() => {});
      const verify = recordNewSignUp(user.uid);
      await rememberSignIn();
      return {
        uid: user.uid,
        email,
        onboardingCompleted: false,
        emailVerified: !verify.needsVerification,
        needsVerification: verify.needsVerification,
        verificationRequiredNow: verify.requireOnEntry,
        createdAt,
      };
    } catch (err) {
      fail(err);
    }
  },

  async signInWithGoogle() {
    try {
      assertOnline();
      const provider = new GoogleAuthProvider();
      const { user } = await signInWithPopup(fbAuth(), provider);
      const existing = await withOnlineTimeout(() => get(ref(fbDb(), `users/${user.uid}`))).catch(() => null);
      if (!existing?.exists()) {
        const createdAt = Date.now();
        await withOnlineTimeout(() => set(ref(fbDb(), `users/${user.uid}`), { createdAt }));
        writeLocalOnboarding(user.uid, false);
        update(ref(fbDb(), `users/${user.uid}`), { onboardingCompleted: false }).catch(() => {});
        const ek = user.email ? emailKey(user.email) : null;
        if (ek) await withOnlineTimeout(() => set(ref(fbDb(), `emails/${ek}`), true)).catch(() => {});
      }
      await rememberSignIn();
      return await profile(user);
    } catch (err) {
      fail(err);
    }
  },

  async signOut() {
    await signOutTab();
  },

  async current() {
    await authReady();
    const auth = fbAuth();
    if (!auth.currentUser) return null;
    try {
      return await profile(auth.currentUser);
    } catch {
      return null;
    }
  },

  async saveProfile(uid, p) {
    const u = fbAuth().currentUser;
    if (!u || u.uid !== uid) throw new AuthError("no-account");
    await withOnlineTimeout(() => update(ref(fbDb(), `users/${uid}`), { name: p.name, color: p.color }));
    return profile(u);
  },

  async updatePrefs(uid, prefs: UserPrefs) {
    const u = fbAuth().currentUser;
    if (!u || u.uid !== uid) throw new AuthError("no-account");
    const patch: Record<string, unknown> = {};
    if (prefs.hat !== undefined) patch.hat = prefs.hat;
    if (prefs.lower !== undefined) patch.lower = prefs.lower;
    if (prefs.emote !== undefined) patch.emote = prefs.emote;
    if (prefs.dailyGoalMinutes !== undefined) patch.dailyGoalMinutes = prefs.dailyGoalMinutes;
    if (prefs.onboardingCompleted !== undefined) {
      writeLocalOnboarding(uid, prefs.onboardingCompleted);
      patch.onboardingCompleted = prefs.onboardingCompleted;
    }
    if (Object.keys(patch).length) {
      try {
        await withOnlineTimeout(() => update(ref(fbDb(), `users/${uid}`), patch));
      } catch (err) {
        if (err instanceof AuthError) throw err;
        // If remote database rules haven't been deployed for onboardingCompleted yet, persist the rest and keep local fallback.
        if (prefs.onboardingCompleted !== undefined && Object.keys(patch).length > 1) {
          const { onboardingCompleted: _, ...rest } = patch;
          await withOnlineTimeout(() => update(ref(fbDb(), `users/${uid}`), rest));
        } else if (prefs.onboardingCompleted === undefined) {
          throw err;
        }
      }
    }
    return profile(u);
  },

  async sendVerification() {
    assertOnline();
    const u = fbAuth().currentUser;
    if (!u) throw new AuthError("no-account");
    await sendEmailVerification(u);
  },

  async refreshVerification() {
    assertOnline();
    const u = fbAuth().currentUser;
    if (!u) return null;
    await u.reload();
    return profile(u);
  },

  async sendPasswordReset(email) {
    try {
      assertOnline();
      await sendPasswordResetEmail(fbAuth(), email);
    } catch (err) {
      const code = err instanceof FirebaseError ? err.code : "";
      if (code === "auth/invalid-email") throw new AuthError("invalid-email");
      if (code === "auth/too-many-requests") throw new AuthError("too-many-requests");
      if (code === "auth/user-not-found") throw new AuthError("no-account");
      fail(err);
    }
  },

  onChange(cb) {
    let first = true;
    return onAuthStateChanged(fbAuth(), (u) => {
      // The first call is the state current() already reported.
      if (first) return void (first = false);
      if (!u) return cb(null);
      profile(u).then(cb, () => cb(null));
    });
  },
};
