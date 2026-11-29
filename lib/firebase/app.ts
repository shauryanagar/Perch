import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  signOut,
  updateCurrentUser,
  type Auth,
} from "firebase/auth";
import { forceWebSockets, getDatabase, type Database } from "firebase/database";

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || "",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || "",
  databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim() || "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim() || "",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim() || "",
};

// Per-tab Auth uses sessionStorage; a secondary IndexedDB instance seeds new tabs with the last sign-in.
let app: FirebaseApp | null = null;
let lastApp: FirebaseApp | null = null;
let tabAuth: Auth | null = null;
let lastAuth: Auth | null = null;
let db: Database | null = null;

const fbApp = () => {
  if (!config.apiKey || !config.databaseURL || !config.projectId) {
    throw new Error("Missing NEXT_PUBLIC_FIREBASE_* env vars. Copy .env.example to .env.local and fill in your Firebase config.");
  }
  return (app ??= getApps().find((a) => a.name === "[DEFAULT]") ?? initializeApp(config));
};

export function fbAuth(): Auth {
  if (tabAuth) return tabAuth;
  tabAuth = initializeAuth(fbApp(), {
    persistence: [browserSessionPersistence],
    popupRedirectResolver: browserPopupRedirectResolver,
  });
  return tabAuth;
}

function lastSignIn(): Auth {
  if (lastAuth) return lastAuth;
  lastApp ??= getApps().find((a) => a.name === "last") ?? initializeApp(config, "last");
  lastAuth = initializeAuth(lastApp, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  return lastAuth;
}

let restoring: Promise<void> | null = null;
export function authReady(): Promise<void> {
  return (restoring ??= (async () => {
    const auth = fbAuth();
    await auth.authStateReady();
    if (auth.currentUser) return;
    const last = lastSignIn();
    await last.authStateReady();
    if (last.currentUser) await updateCurrentUser(auth, last.currentUser).catch(() => {});
  })());
}

export async function rememberSignIn() {
  const user = fbAuth().currentUser;
  if (!user) return;
  const last = lastSignIn();
  await last.authStateReady();
  await updateCurrentUser(last, user).catch(() => {});
}

export async function signOutTab() {
  const auth = fbAuth();
  const uid = auth.currentUser?.uid;
  await signOut(auth);
  const last = lastSignIn();
  await last.authStateReady();
  if (uid && last.currentUser?.uid === uid) await signOut(last);
}

export const fbDb = (): Database => {
  if (db) return db;
  if (typeof window !== "undefined") {
    // Disallow JSONP long-polling fallback so a transient WebSocket failure never locks RTDB onto CSP-blocked script tags across reloads.
    forceWebSockets();
    try {
      window.localStorage.removeItem("firebase:previous_websocket_failure");
    } catch {
      /* ignore */
    }
  }
  db = getDatabase(fbApp());
  return db;
};
