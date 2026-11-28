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
 * The Firebase project behind Perch. These values identify the project; they
 * aren't secrets (what anyone may read or write is decided by
 * database.rules.json, not by hiding this).
 *
 * Only Auth and the Realtime Database are loaded. Slow Chromebooks pay for
 * every kilobyte, so nothing else from the SDK is imported anywhere.
 */
const config = {
  apiKey: "AIzaSyB3d6nsfpjBOUnuXUum5dNr3pBtC5sgYkE",
  authDomain: "perch-study-7128.firebaseapp.com",
  databaseURL: "https://perch-study-7128-default-rtdb.firebaseio.com",
  projectId: "perch-study-7128",
  appId: "1:1060630026155:web:91454c0c94272901a1a4ee",
  messagingSenderId: "1060630026155",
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

const fbApp = () => (app ??= getApps().find((a) => a.name === "[DEFAULT]") ?? initializeApp(config));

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
