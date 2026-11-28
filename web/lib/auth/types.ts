import type { EmoteId, HatId, LowerId } from "@/lib/bird3d/params";

/**
 * The shape an auth backend fills in (lib/auth/firebase.ts is the one in use).
 * Screens only ever talk to this interface.
 */

export type User = {
  uid: string;
  /** Yours when you're signed in. Empty for other people: nobody sees anyone else's email. */
  email: string;
  /** What friends call you. Empty until the bird is named. */
  name?: string;
  /** Identity colour: the stripe down your bird's tail. */
  color?: string;
  /** Equipped head accessory. */
  hat?: HatId;
  /** Equipped neck/body accessory. */
  lower?: LowerId;
  /** Preferred pat/preview emote. */
  emote?: EmoteId;
  /** Daily study goal in minutes (default 45). */
  dailyGoalMinutes?: number;
  createdAt: number;
};

export type UserPrefs = {
  hat?: HatId;
  lower?: LowerId;
  emote?: EmoteId;
  dailyGoalMinutes?: number;
};

/** Signed up and named their bird; otherwise onboarding isn't finished. */
export const hasProfile = (u: User | null): u is User & { name: string; color: string } => !!u?.name && !!u?.color;

export type AuthErrorCode = "wrong-password" | "email-taken" | "no-account" | "weak-password";

export class AuthError extends Error {
  constructor(public code: AuthErrorCode) {
    super(code);
  }
}

export interface AuthBackend {
  /** Whether an account exists for this email (decides "password" vs "pick a password"). */
  exists(email: string): Promise<boolean>;
  signIn(email: string, password: string): Promise<User>;
  signUp(email: string, password: string): Promise<User>;
  signOut(): Promise<void>;
  /** The signed-in user, if any (restored from the last session). */
  current(): Promise<User | null>;
  saveProfile(uid: string, profile: { name: string; color: string }): Promise<User>;
  updatePrefs(uid: string, prefs: UserPrefs): Promise<User>;
  /** Signed out (or in as someone else) behind the app's back: a token expired, say. */
  onChange(cb: (u: User | null) => void): () => void;
}
