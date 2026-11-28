import { FirebaseError } from "firebase/app";
import { createUserWithEmailAndPassword, onAuthStateChanged, signInWithEmailAndPassword, type User as FbUser } from "firebase/auth";
import { get, ref, set, update } from "firebase/database";
import { authReady, fbAuth, fbDb, rememberSignIn, signOutTab } from "@/lib/firebase/app";
import type { EmoteId, HatId, LowerId } from "@/lib/bird3d/params";
import { AuthError, type AuthBackend, type User, type UserPrefs } from "./types";

/**
 * Firebase Auth (email + password) for who you are, and users/{uid} in the
 * database for what friends see: your name and tail colour. Your email stays
 * in Auth; it's never written anywhere other people can read.
 *
 * No email is ever sent. That also means nobody has proved they own the
 * address they typed: fine among friends, worth a verification step before
 * this goes wider.
 */

/** Database keys can't contain dots. (The rules make the same swap; keep them in step.) */
const emailKey = (email: string) => email.toLowerCase().replace(/\./g, ",");

async function profile(u: FbUser): Promise<User> {
  const snap = await get(ref(fbDb(), `users/${u.uid}`));
  const v = (snap.val() ?? {}) as {
    name?: string;
    color?: string;
    hat?: HatId;
    lower?: LowerId;
    emote?: EmoteId;
    dailyGoalMinutes?: number;
    createdAt?: number;
  };
  return {
    uid: u.uid,
    email: u.email ?? "",
    name: v.name,
    color: v.color,
    hat: v.hat,
    lower: v.lower,
    emote: v.emote,
    dailyGoalMinutes: v.dailyGoalMinutes,
    createdAt: v.createdAt ?? Date.now(),
  };
}

function fail(err: unknown): never {
  const code = err instanceof FirebaseError ? err.code : "";
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/too-many-requests") throw new AuthError("wrong-password");
  if (code === "auth/user-not-found") throw new AuthError("no-account");
  if (code === "auth/email-already-in-use") throw new AuthError("email-taken");
  if (code === "auth/weak-password") throw new AuthError("weak-password");
  throw err;
}

export const firebaseBackend: AuthBackend = {
  /**
   * "Been here before?" Firebase won't say whether an address has an account
   * (on purpose), so sign-up leaves a marker we can ask about instead.
   */
  async exists(email) {
    try {
      return (await get(ref(fbDb(), `emails/${emailKey(email)}`))).exists();
    } catch {
      return false;
    }
  },

  async signIn(email, password) {
    try {
      const { user } = await signInWithEmailAndPassword(fbAuth(), email, password);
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
      const { user } = await createUserWithEmailAndPassword(fbAuth(), email, password);
      const createdAt = Date.now();
      await set(ref(fbDb(), `users/${user.uid}`), { createdAt });
      await set(ref(fbDb(), `emails/${emailKey(email)}`), true).catch(() => {});
      await rememberSignIn();
      return { uid: user.uid, email, createdAt };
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
    await update(ref(fbDb(), `users/${uid}`), { name: p.name, color: p.color });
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
    if (Object.keys(patch).length) await update(ref(fbDb(), `users/${uid}`), patch);
    return profile(u);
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
