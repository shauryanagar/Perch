"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { VerifyEmailPane, type VerifyReason } from "@/components/VerifyEmailPane";
import { firebaseBackend } from "./firebase";
import type { AuthBackend, User, UserPrefs } from "./types";
import { getVerifyCooldownSec, markUserActive, recordVerifyEmailSent } from "./verification";

/** The one place that picks a backend. Screens only ever see the AuthBackend interface. */
const backend: AuthBackend = firebaseBackend;

type AuthState = {
  /** False until the saved session has been checked (avoid flashing the wrong screen). */
  ready: boolean;
  user: User | null;
  exists: AuthBackend["exists"];
  signIn: AuthBackend["signIn"];
  signUp: AuthBackend["signUp"];
  signInWithGoogle: AuthBackend["signInWithGoogle"];
  signOut: () => Promise<void>;
  saveProfile: (profile: { name: string; color: string }) => Promise<User>;
  updatePrefs: (prefs: UserPrefs) => Promise<User>;
  sendPasswordReset: AuthBackend["sendPasswordReset"];
  /** Returns true if allowed to upload; otherwise opens the verification pane and returns false. */
  requireVerifiedForUpload: () => boolean;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [verifyReason, setVerifyReason] = useState<VerifyReason | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const autoTriggeredForUid = useRef<string | null>(null);
  const prefsSeq = useRef(0);

  useEffect(() => {
    let off = () => {};
    let alive = true;
    backend.current().then((u) => {
      if (!alive) return;
      setUser(u);
      setReady(true);
      off = backend.onChange(setUser);
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  const sendVerificationEmail = useCallback(async () => {
    if (!user) return { ok: false, error: "Not signed in." };
    const wait = getVerifyCooldownSec(user.uid);
    if (wait > 0) {
      setCooldownSec(wait);
      return { ok: false, cooldownSec: wait };
    }
    try {
      await backend.sendVerification();
      recordVerifyEmailSent(user.uid);
      setCooldownSec(60);
      return { ok: true };
    } catch {
      return { ok: false, error: "Couldn't send the link right now." };
    }
  }, [user]);

  const openVerification = useCallback(
    (reason: VerifyReason) => {
      setVerifyReason(reason);
      if (user) {
        const wait = getVerifyCooldownSec(user.uid);
        setCooldownSec(wait);
        if (wait === 0) {
          void sendVerificationEmail();
        }
      }
    },
    [user, sendVerificationEmail],
  );

  // If a new user did nothing and returned (second sign-up or sign-in), show the pane automatically.
  useEffect(() => {
    if (!user?.verificationRequiredNow) {
      if (!user) autoTriggeredForUid.current = null;
      return;
    }
    if (autoTriggeredForUid.current === user.uid) return;
    autoTriggeredForUid.current = user.uid;
    openVerification("second-signup");
  }, [user, openVerification]);

  // Tick resend cooldown while the pane is open.
  useEffect(() => {
    if (!verifyReason || cooldownSec <= 0) return;
    const t = setTimeout(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [verifyReason, cooldownSec]);

  const checkVerification = useCallback(async () => {
    const refreshed = await backend.refreshVerification();
    if (refreshed) setUser(refreshed);
    if (refreshed && !refreshed.needsVerification) {
      setVerifyReason(null);
      return true;
    }
    return false;
  }, []);

  // Re-check automatically when returning from clicking the link in another tab.
  useEffect(() => {
    if (!verifyReason) return;
    const onFocus = () => {
      void checkVerification();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [verifyReason, checkVerification]);

  const signIn = useCallback(async (email: string, pw: string) => {
    const u = await backend.signIn(email, pw);
    setUser(u);
    return u;
  }, []);

  const signUp = useCallback(async (email: string, pw: string) => {
    const u = await backend.signUp(email, pw);
    setUser(u);
    return u;
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const u = await backend.signInWithGoogle();
    setUser(u);
    return u;
  }, []);

  const signOut = useCallback(async () => {
    await backend.signOut();
    setVerifyReason(null);
    autoTriggeredForUid.current = null;
    setUser(null);
  }, []);

  const saveProfile = useCallback(
    async (profile: { name: string; color: string }) => {
      if (!user) throw new Error("not signed in");
      const u = await backend.saveProfile(user.uid, profile);
      setUser(u);
      return u;
    },
    [user],
  );

  const updatePrefs = useCallback(
    async (prefs: UserPrefs) => {
      if (!user) throw new Error("not signed in");
      const seq = ++prefsSeq.current;
      // Optimistically apply immediately so UI & 3D birds update without waiting for round-trip.
      setUser((prev) => (prev ? { ...prev, ...prefs } : prev));
      const u = await backend.updatePrefs(user.uid, prefs);
      if (prefsSeq.current === seq) setUser(u);
      return u;
    },
    [user],
  );

  const requireVerifiedForUpload = useCallback(() => {
    if (!user) return true;
    if (user.needsVerification && !user.emailVerified) {
      openVerification("upload");
      return false;
    }
    markUserActive(user.uid);
    return true;
  }, [user, openVerification]);

  const value = useMemo(
    () => ({
      ready,
      user,
      exists: backend.exists,
      signIn,
      signUp,
      signInWithGoogle,
      signOut,
      saveProfile,
      updatePrefs,
      sendPasswordReset: backend.sendPasswordReset,
      requireVerifiedForUpload,
    }),
    [ready, user, signIn, signUp, signInWithGoogle, signOut, saveProfile, updatePrefs, requireVerifiedForUpload],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {verifyReason && user && (
        <VerifyEmailPane
          email={user.email}
          reason={verifyReason}
          cooldownSec={cooldownSec}
          onCheck={checkVerification}
          onResend={sendVerificationEmail}
          onDismiss={verifyReason === "upload" ? () => setVerifyReason(null) : undefined}
          onSignOut={signOut}
        />
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside <AuthProvider>");
  return ctx;
}
