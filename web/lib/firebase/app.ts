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
import { getDatabase, type Database } from "firebase/database";

/**
 * The Firebase project behind Perch. Values come from NEXT_PUBLIC_FIREBASE_*
 * environment variables in .env.local (what anyone may read or write is decided
 * by database.rules.json).
 *
 * Only Auth and the Realtime Database are loaded. Slow Chromebooks pay for
 * every kilobyte, so nothing else from the SDK is imported anywhere.
 */
const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || "",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || "",
  databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim() || "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim() || "",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim() || "",
};

/**
 * Who's signed in is per tab, so you can be yourself in one tab and a friend
 * in another and watch both birds on one branch (the way it worked before
 * there was a backend). A brand-new tab picks up whoever signed in last, like
 * any normal site.
 *
 * Two Auth instances do that: this tab's (sessionStorage) is the one the app
 * and the database use; "last" (IndexedDB, shared by every tab) only
 * remembers the most recent sign-in so a new tab can start from it.
 */
let app: FirebaseApp | null = null;
let lastApp: FirebaseApp | null = null;
let tabAuth: Auth | null = null;
let lastAuth: Auth | null = null;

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

/** Ready to use: this tab's sign-in, or (in a fresh tab) whoever signed in last. */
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

/** After signing in (or up) in this tab: new tabs start as this person. */
export async function rememberSignIn() {
  const user = fbAuth().currentUser;
  if (!user) return;
  const last = lastSignIn();
  await last.authStateReady();
  await updateCurrentUser(last, user).catch(() => {});
}

/** Sign this tab out. New tabs forget it too, but only if it was the last one in. */
export async function signOutTab() {
  const auth = fbAuth();
  const uid = auth.currentUser?.uid;
  await signOut(auth);
  const last = lastSignIn();
  await last.authStateReady();
  if (uid && last.currentUser?.uid === uid) await signOut(last);
}

/** Browser only: call this from effects and handlers, never while rendering on the server. */
export const fbDb = (): Database => getDatabase(fbApp());
