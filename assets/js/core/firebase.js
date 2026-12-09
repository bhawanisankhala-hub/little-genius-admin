
/**
 * LITTLE GENIUS ADMIN PANEL
 * FIREBASE INITIALIZATION
 */

import {
  initializeApp,
  getApps,
  getApp
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";

import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  connectAuthEmulator
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";

import {
  getFirestore,
  connectFirestoreEmulator
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app-check.js";

import {
  getFunctions,
  connectFunctionsEmulator
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-functions.js";

import {
  firebaseConfig,
  APP_CONFIG
} from "./config.js";

// Initialize Firebase
const app = getApps().length
  ? getApp()
  : initializeApp(firebaseConfig);

// Public Fraud Defense site key; no secret key belongs in browser code.
const APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY = "6Lf1I0MuAAAAALGlc-54C7MHK1pua87lnmnapW1c";

const APP_CHECK_REGISTRY_KEY = Symbol.for("littleGenius.appCheckInstances");
function initializeAppCheckOnce(app) {
  let registry = globalThis[APP_CHECK_REGISTRY_KEY];
  if (!(registry instanceof WeakMap)) {
    registry = new WeakMap();
    globalThis[APP_CHECK_REGISTRY_KEY] = registry;
  }
  if (registry.has(app)) return registry.get(app);

  const instance = initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY),
    isTokenAutoRefreshEnabled: true
  });
  registry.set(app, instance);
  return instance;
}

if (APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY) {
  initializeAppCheckOnce(app);
}

// Initialize Firebase services
export const auth = getAuth(app);
export const db = getFirestore(app);
export const functions = getFunctions(app, APP_CONFIG.region);

// Persistent admin login session
export const authPersistence = setPersistence(
  auth,
  browserLocalPersistence
);

// Connect emulators only on local development server
const isLocalhost = [
  "localhost",
  "127.0.0.1"
].includes(window.location.hostname);

if (APP_CONFIG.useEmulators && isLocalhost) {
  const host = APP_CONFIG.emulator.host;

  connectAuthEmulator(
    auth,
    `http://${host}:${APP_CONFIG.emulator.authPort}`,
    { disableWarnings: true }
  );

  connectFirestoreEmulator(
    db,
    host,
    APP_CONFIG.emulator.firestorePort
  );

  connectFunctionsEmulator(
    functions,
    host,
    APP_CONFIG.emulator.functionsPort
  );

  console.info("Little Genius: Firebase Emulators Connected");
}

// Export Firebase app
export { app };
