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
  /** False for newly signed-up general users until they finish or skip onboarding. */
  onboardingCompleted?: boolean;
  /** True for existing users or once Firebase emailVerified is true. */
  emailVerified?: boolean;
  /** True only for new users who have not verified their email yet. */
  needsVerification?: boolean;
  /** True when a new user did nothing and returned (second sign-up / sign-in). */
  verificationRequiredNow?: boolean;
  createdAt: number;
};

export type UserPrefs = {
  hat?: HatId;
  lower?: LowerId;
  emote?: EmoteId;
  dailyGoalMinutes?: number;
  onboardingCompleted?: boolean;
};

/** Signed up and named their bird; otherwise profile isn't set up. */
export const hasProfile = (u: User | null): u is User & { name: string; color: string } => !!u?.name && !!u?.color;

/** Finished or bypassed first-time onboarding (legacy profiles without the flag count as done). */
export const hasCompletedOnboarding = (u: User | null): u is User & { name: string; color: string } =>
  hasProfile(u) && u.onboardingCompleted !== false;

export type AuthErrorCode =
  | "wrong-password"
  | "email-taken"
  | "no-account"
  | "weak-password"
  | "invalid-email"
  | "too-many-requests"
  | "popup-closed"
  | "popup-blocked"
  | "google-disabled"
  | "unauthorized-domain"
  | "different-credential";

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
  signInWithGoogle(): Promise<User>;
  signOut(): Promise<void>;
  /** The signed-in user, if any (restored from the last session). */
  current(): Promise<User | null>;
  saveProfile(uid: string, profile: { name: string; color: string }): Promise<User>;
  updatePrefs(uid: string, prefs: UserPrefs): Promise<User>;
  sendVerification(): Promise<void>;
  refreshVerification(): Promise<User | null>;
  sendPasswordReset(email: string): Promise<void>;
  /** Signed out (or in as someone else) behind the app's back: a token expired, say. */
  onChange(cb: (u: User | null) => void): () => void;
}
