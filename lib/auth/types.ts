import type { EmoteId, HatId, LowerId } from "@/lib/bird3d/params";

export type User = {
  uid: string;
  email: string;
  name?: string;
  color?: string;
  hat?: HatId;
  lower?: LowerId;
  emote?: EmoteId;
  dailyGoalMinutes?: number;
  onboardingCompleted?: boolean;
  emailVerified?: boolean;
  needsVerification?: boolean;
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

export const hasProfile = (u: User | null): u is User & { name: string; color: string } => !!u?.name && !!u?.color;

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
  | "different-credential"
  | "offline";

export class AuthError extends Error {
  constructor(public code: AuthErrorCode) {
    super(code);
  }
}

export interface AuthBackend {
  exists(email: string): Promise<boolean>;
  signIn(email: string, password: string): Promise<User>;
  signUp(email: string, password: string): Promise<User>;
  signInWithGoogle(): Promise<User>;
  signOut(): Promise<void>;
  current(): Promise<User | null>;
  saveProfile(uid: string, profile: { name: string; color: string }): Promise<User>;
  updatePrefs(uid: string, prefs: UserPrefs): Promise<User>;
  sendVerification(): Promise<void>;
  refreshVerification(): Promise<User | null>;
  sendPasswordReset(email: string): Promise<void>;
  onChange(cb: (u: User | null) => void): () => void;
}
