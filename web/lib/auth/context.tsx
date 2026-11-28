"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { firebaseBackend } from "./firebase";
import type { AuthBackend, User, UserPrefs } from "./types";

/** The one place that picks a backend. Screens only ever see the AuthBackend interface. */
const backend: AuthBackend = firebaseBackend;

type AuthState = {
  /** False until the saved session has been checked (avoid flashing the wrong screen). */
  ready: boolean;
  user: User | null;
  exists: AuthBackend["exists"];
  signIn: AuthBackend["signIn"];
  signUp: AuthBackend["signUp"];
  signOut: () => Promise<void>;
  saveProfile: (profile: { name: string; color: string }) => Promise<User>;
  updatePrefs: (prefs: UserPrefs) => Promise<User>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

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

  const signOut = useCallback(async () => {
    await backend.signOut();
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
      // Optimistically apply immediately so UI & 3D birds update without waiting for round-trip.
      setUser((prev) => (prev ? { ...prev, ...prefs } : prev));
      const u = await backend.updatePrefs(user.uid, prefs);
      setUser(u);
      return u;
    },
    [user],
  );

  const value = useMemo(
    () => ({ ready, user, exists: backend.exists, signIn, signUp, signOut, saveProfile, updatePrefs }),
    [ready, user, signIn, signUp, signOut, saveProfile, updatePrefs],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside <AuthProvider>");
  return ctx;
}
