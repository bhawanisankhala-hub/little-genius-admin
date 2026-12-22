
/**
 * LITTLE GENIUS ADMIN PANEL
 * AUTHENTICATION SERVICE
 */

import {
  signInWithEmailAndPassword,
  signOut,
  onIdTokenChanged,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reload,
  updatePassword,
  verifyBeforeUpdateEmail
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";

import {
  doc,
  getDocFromServer
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

import {
  auth,
  db,
  authPersistence
} from "../core/firebase.js";

import {
  setState,
  resetState,
  getStateValue,
  setTheme
} from "../core/state.js";
import {
  DEFAULT_ADMIN_PREFERENCES,
  loadAdminPreferences
} from "./admin-settings.js";

let authObserverUnsubscribe = null;
let authObserverReadyPromise = null;
let resolveAuthObserverReady = null;
let authObserverReady = false;
let authSyncRevision = 0;
let latestAuthSyncRevision = 0;
let latestAuthSyncPromise = Promise.resolve({ success: false });
let lastAuthSync = null;
const authSyncWaiters = new Map();
let signOutPromise = null;
let signOutInProgress = false;
let suppressNextNullAuthRedirect = false;
let loginAttemptInProgress = false;
let adminProfileReadInFlight = null;
let adminRevalidationInFlight = null;
let revalidationEventsInstalled = false;

function preloadAdminPreferences(uid) {
  if (
    getStateValue("adminPreferencesUid") === uid &&
    getStateValue("adminPreferencesStatus") !== "idle"
  ) return;
  // Preferences are optional for authentication. The service stores any read
  // failure in application state so Settings can show a specific retryable error.
  void loadAdminPreferences(uid).catch(() => {});
}

/**
 * Wait for Firebase authentication persistence.
 */
async function waitForFirebase() {
  await authPersistence;
}

/**
 * Admin login.
 */
export async function loginAdmin(email, password) {
  if (loginAttemptInProgress) {
    throw new Error("A sign-in attempt is already in progress. Please wait.");
  }

  loginAttemptInProgress = true;
  const previousUser = getStateValue("user");

  try {
    await waitForFirebase();
    await startAuthStateObserver();

    if (!email || !password) {
      throw new Error("Email and password are required.");
    }

    setState({ isLoading: true });
    lastAuthSync = null;

    try {
      const credential = await signInWithEmailAndPassword(
        auth,
        email.trim(),
        password
      );

      const result = await waitForAuthSync(credential.user.uid);

      if (!result.success) {
        throw result.error || new Error("Admin verification failed.");
      }

      return result.profile;

    } catch (error) {
      if (isAuthorizationError(error)) {
        try {
          await signOutOnce();
        } catch (signOutError) {
          console.error("Sign out failed after login error:", signOutError);
        }
      }

      const hasExistingAuthenticatedSession =
        !isAuthorizationError(error) &&
        getStateValue("isAuthenticated") &&
        getStateValue("user")?.uid === previousUser?.uid &&
        auth.currentUser?.uid === previousUser?.uid;

      if (hasExistingAuthenticatedSession) {
        setState({ isLoading: false });
      } else {
        resetState();
      }

      throw new Error(
        getAuthErrorMessage(error)
      );
    }
  } finally {
    loginAttemptInProgress = false;
  }
}

/**
 * Admin logout.
 */
export async function logoutAdmin() {
  await waitForFirebase();

  await signOutOnce();

  resetState();
}

/**
 * Get currently authenticated Firebase user.
 */
export function getCurrentUser() {
  return auth.currentUser;
}

/** Refresh the signed-in user's current Firebase Authentication fields. */
export async function refreshAdminUser() {
  await waitForFirebase();
  const user = auth.currentUser;
  if (!user) throw new Error("Your administrator session is no longer available.");
  await reload(user);
  return user;
}

/** Reauthenticate the current administrator before a sensitive account change. */
export async function reauthenticateAdmin(password) {
  await waitForFirebase();
  const user = auth.currentUser;
  if (!user?.email) throw new Error("A signed-in email/password account is required.");
  if (!password) throw new Error("Enter your current password to continue.");

  const credential = EmailAuthProvider.credential(user.email, password);
  await reauthenticateWithCredential(user, credential);
  return user;
}

/** Change the signed-in administrator's password after reauthentication. */
export async function changeAdminPassword(currentPassword, newPassword) {
  const user = await reauthenticateAdmin(currentPassword);
  await updatePassword(user, newPassword);
}

/** Send Firebase's verification email for an address change. */
export async function requestAdminEmailChange(currentPassword, newEmail) {
  const user = await reauthenticateAdmin(currentPassword);
  const normalizedEmail = String(newEmail || "").trim();
  if (!normalizedEmail) throw new Error("Enter a new email address.");
  if (normalizedEmail.toLowerCase() === String(user.email || "").toLowerCase()) {
    throw new Error("The new email address matches your current email address.");
  }

  await verifyBeforeUpdateEmail(user, normalizedEmail);
}

/**
 * Listen for authentication changes.
 */
export function observeAuthState(callback) {
  return onIdTokenChanged(auth, callback);
}

/**
 * Revalidate the current user against backend admin authorization.
 * Returns true when authorized, false when definitively unauthorized,
 * and null when verification could not be completed or became stale.
 */
export async function revalidateAdminSession({ redirectOnRestore = true } = {}) {
  try {
    await waitForFirebase();

    const user = auth.currentUser;
    if (!user) {
      if (getStateValue("isAuthenticated")) resetState();
      return false;
    }

    if (adminRevalidationInFlight?.uid === user.uid) {
      const result = await adminRevalidationInFlight.promise;
      if (redirectOnRestore && result === true) {
        document.dispatchEvent(new CustomEvent("lg:admin-session-restored"));
      }
      return result;
    }

    const entry = { uid: user.uid, promise: null };
    // Check disabled accounts before taking the navigation revision.
    // A reload may emit a token notification, so keep it outside the observer.
    entry.promise = reload(user)
      .then(() => auth.currentUser === user ? revalidateAdminSessionUntilSettled() : false)
      .catch(async error => {
        if (!isAuthorizationError(error)) throw error;
        if (auth.currentUser === user) {
          resetState();
          await signOutOnce();
          document.dispatchEvent(new CustomEvent("lg:admin-auth-revoked"));
        }
        return false;
      })
      .finally(() => {
        if (adminRevalidationInFlight === entry) {
          adminRevalidationInFlight = null;
        }
      });

    adminRevalidationInFlight = entry;
    const result = await entry.promise;
    if (redirectOnRestore && result === true) {
      document.dispatchEvent(new CustomEvent("lg:admin-session-restored"));
    }
    return result;
  } catch (error) {
    console.warn("Admin session revalidation unavailable:", error);
    return null;
  }
}

async function revalidateAdminSessionUntilSettled() {
  const maxAttempts = 3;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const user = auth.currentUser;
    if (!user) {
      if (getStateValue("isAuthenticated")) resetState();
      return false;
    }

    const revision = authSyncRevision;
    const result = await revalidateAdminSessionOnce(
      user,
      revision
    );

    if (result !== "stale") return result;

    if (authSyncRevision !== revision) {
      await latestAuthSyncPromise;
    }
  }

  // Auth is changing continuously; fail closed for this navigation without
  // signing out or discarding the existing session.
  return null;
}

async function revalidateAdminSessionOnce(user, revision) {
  try {
    const profile = await readAdminProfileOnce(user);
    if (!isCurrentAuthUser(user, revision)) return "stale";

    const hasCurrentAdminState =
      getStateValue("isAuthenticated") &&
      getStateValue("user")?.uid === user.uid;

    if (!hasCurrentAdminState) {
      setState({
        user,
        adminProfile: profile,
        adminPreferences: { ...DEFAULT_ADMIN_PREFERENCES },
        adminPreferencesStatus: "idle",
        adminPreferencesError: null,
        adminPreferencesUid: null,
        isAuthenticated: true,
        isLoading: false,
        currentPage: "/dashboard"
      });
    }

    preloadAdminPreferences(user.uid);

    return true;
  } catch (error) {
    if (!isCurrentAuthUser(user, revision)) return "stale";

    if (isAuthorizationError(error)) {
      resetState();

      try {
        await signOutOnce();
      } catch (signOutError) {
        console.error("Sign out failed after admin revalidation:", signOutError);
      }

      document.dispatchEvent(new CustomEvent("lg:admin-auth-revoked"));
      return false;
    }

    console.warn("Admin session revalidation unavailable:", error);
    return null;
  }
}

function readAdminProfileOnce(user) {
  if (adminProfileReadInFlight?.uid === user.uid) {
    return adminProfileReadInFlight.promise;
  }

  const entry = { uid: user.uid, promise: null };
  // This read runs inside onIdTokenChanged. Reloading the user here can
  // trigger another notification and invalidate the pending route check.
  let timer;
  entry.promise = Promise.race([
    getDocFromServer(doc(db, "adminUsers", user.uid)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(
        "Admin profile verification timed out. Check your connection and try again."
      )), 15000);
    })
  ])
    .then((snapshot) => {
      if (!snapshot.exists()) {
        throw createAuthorizationError("Admin account is not active.");
      }

      const admin = snapshot.data();

      if (admin.status !== "active" || admin.role !== "admin") {
        throw createAuthorizationError("Admin account is not active.");
      }

      // Match the Worker session and dashboard read requirements for scoped admins.
      const required = ["session.read", "dashboard.read", "products.read", "categories.read",
        "orders.read", "customers.read", "audit.read", "payments.read"];
      if (admin.permissions !== undefined && (!Array.isArray(admin.permissions) ||
          !required.every(permission => admin.permissions.includes(permission)))) {
        throw createAuthorizationError("Dashboard access is not allowed.");
      }

      const themePreference = ["light", "dark", "system"].includes(admin.themePreference)
        ? admin.themePreference
        : "light";
      setTheme(themePreference);

      return {
        uid: user.uid,
        name: admin.name || null,
        email: admin.email || null,
        role: admin.role,
        dashboardOnly: admin.permissions !== undefined,
        status: admin.status,
        themePreference,
        lastLoginAt: admin.lastLoginAt || null
      };
    })
    .catch((error) => {
      if (isAuthorizationError(error)) {
        throw createAuthorizationError("Admin account is not active.");
      }
      throw error;
    })
    .finally(() => {
      clearTimeout(timer);
      if (adminProfileReadInFlight === entry) {
        adminProfileReadInFlight = null;
      }
    });

  adminProfileReadInFlight = entry;
  return entry.promise;
}

function isAuthorizationError(error) {
  const code = String(error?.code || "").replace(/^(functions|firestore)\//, "");
  return [
    "auth/user-disabled",
    "auth/user-token-expired",
    "auth/invalid-user-token",
    "unauthenticated",
    "permission-denied",
    "admin/permission-denied"
  ].includes(code);
}

function createAuthorizationError(message) {
  const error = new Error(message);
  error.code = "admin/permission-denied";
  return error;
}

function installRevalidationEvents() {
  if (revalidationEventsInstalled) return;
  revalidationEventsInstalled = true;

  const revalidate = () => {
    if (document.visibilityState === "hidden") return;
    void revalidateAdminSession();
  };

  window.addEventListener("focus", revalidate);
  document.addEventListener("visibilitychange", revalidate);
}

function signOutOnce() {
  if (!signOutPromise) {
    signOutInProgress = true;
    suppressNextNullAuthRedirect = Boolean(auth.currentUser);
    signOutPromise = signOut(auth).catch((error) => {
      suppressNextNullAuthRedirect = false;
      throw error;
    }).finally(() => {
      signOutPromise = null;
      signOutInProgress = false;
      if (auth.currentUser) suppressNextNullAuthRedirect = false;
    });
  }

  return signOutPromise;
}

function waitForAuthSync(uid) {
  if (lastAuthSync?.uid === uid) {
    return Promise.resolve(lastAuthSync);
  }

  return new Promise((resolve) => {
    const waiters = authSyncWaiters.get(uid) || [];
    waiters.push(resolve);
    authSyncWaiters.set(uid, waiters);
  });
}

function settleAuthSync(uid, result) {
  lastAuthSync = result;

  const waiters = authSyncWaiters.get(uid) || [];
  authSyncWaiters.delete(uid);
  waiters.forEach((resolve) => resolve(result));
}

function settleAllAuthSyncWaiters(result) {
  for (const [uid, waiters] of authSyncWaiters) {
    authSyncWaiters.delete(uid);
    waiters.forEach((resolve) => resolve(result));
  }
}

function settleSupersededAuthSyncWaiters(currentUid) {
  for (const [uid, waiters] of authSyncWaiters) {
    if (uid === currentUid) continue;

    authSyncWaiters.delete(uid);
    waiters.forEach((resolve) => resolve({
      success: false,
      uid,
      error: new Error("Authentication session changed before verification completed.")
    }));
  }
}

function isCurrentAuthUser(user, revision) {
  return (
    revision === authSyncRevision &&
    auth.currentUser?.uid === user.uid
  );
}

async function syncAdminAuthState(user) {
  // Firebase can deliver an older null notification after a newer account is
  // already current. Ignore it so it cannot clear or redirect that session.
  if (!user && auth.currentUser) {
    return { success: false, stale: true, user: null };
  }

  const revision = ++authSyncRevision;

  if (!user) {
    const wasAuthenticated = getStateValue("isAuthenticated");
    const currentPage = getStateValue("currentPage");
    const suppressRedirect = signOutInProgress ||
      suppressNextNullAuthRedirect;
    suppressNextNullAuthRedirect = false;
    const hadProtectedPage = typeof currentPage === "string" &&
      currentPage !== "/login" &&
      currentPage !== "/";

    resetState();
    settleAllAuthSyncWaiters({
      success: false,
      error: new Error("Authentication session ended.")
    });

    if ((wasAuthenticated || hadProtectedPage) && !suppressRedirect) {
      document.dispatchEvent(new CustomEvent("lg:admin-auth-revoked"));
    }

    return { success: false, user: null };
  }

  settleSupersededAuthSyncWaiters(user.uid);

  const previousUser = getStateValue("user");
  const previousUid = previousUser?.uid === user.uid
    ? previousUser.uid
    : null;

  if (!previousUid) {
    setState({
      user: null,
      adminProfile: null,
      adminPreferences: { ...DEFAULT_ADMIN_PREFERENCES },
      adminPreferencesStatus: "idle",
      adminPreferencesError: null,
      adminPreferencesUid: null,
      isAuthenticated: false,
      isLoading: true
    });
  } else {
    setState({ isLoading: true });
  }

  try {
    const profile = await readAdminProfileOnce(user);

    if (!isCurrentAuthUser(user, revision)) {
      return { success: false, stale: true };
    }

    const authenticatedState = {
      user,
      adminProfile: profile,
      isAuthenticated: true,
      isLoading: false
    };

    if (!previousUid) {
      authenticatedState.currentPage = "/dashboard";
    }

    setState(authenticatedState);
    preloadAdminPreferences(user.uid);

    const result = { success: true, uid: user.uid, profile };
    settleAuthSync(user.uid, result);
    return result;
  } catch (error) {
    if (!isCurrentAuthUser(user, revision)) {
      return { success: false, stale: true, error };
    }

    if (isAuthorizationError(error)) {
      resetState();
    } else if (previousUid) {
      setState({ isLoading: false });
    } else {
      resetState();
    }

    settleAuthSync(user.uid, { success: false, uid: user.uid, error });

    if (isAuthorizationError(error)) {
      try {
        await signOutOnce();
      } catch (signOutError) {
        console.error("Sign out failed after admin verification:", signOutError);
      }

      document.dispatchEvent(new CustomEvent("lg:admin-auth-revoked"));
    }

    return { success: false, uid: user.uid, error };
  }
}

function startAuthStateObserver() {
  if (authObserverUnsubscribe) {
    return authObserverReadyPromise;
  }

  authObserverReadyPromise = new Promise((resolve) => {
    resolveAuthObserverReady = resolve;
  });

  authObserverUnsubscribe = observeAuthState((user) => {
    const syncPromise = syncAdminAuthState(user);
    latestAuthSyncRevision = authSyncRevision;
    latestAuthSyncPromise = syncPromise;

    syncPromise.then((result) => {
      if (!authObserverReady) {
        authObserverReady = true;
        resolveAuthObserverReady(result.success);
        resolveAuthObserverReady = null;
      } else if (result.success && !result.stale && !loginAttemptInProgress && !adminRevalidationInFlight) {
        document.dispatchEvent(new CustomEvent("lg:admin-session-restored"));
      }
    });
  });

  installRevalidationEvents();

  return authObserverReadyPromise;
}

/**
 * Convert Firebase errors into readable messages.
 */
function getAuthErrorMessage(error) {
  const messages = {
    "auth/invalid-credential": "Invalid email or password.",
    "auth/user-disabled": "This account has been disabled.",
    "auth/too-many-requests": "Too many attempts. Please try again later.",
    "auth/network-request-failed": "Network connection failed.",
    "auth/invalid-email": "Please enter a valid email address."
  };

  return messages[error.code] ||
    error.message ||
    "Login failed. Please try again.";
}

export async function restoreAdminSession() {
  try {
    await authPersistence;
    return await startAuthStateObserver();
  } catch (error) {
    console.error("Session restoration failed:", error);

    if (isAuthorizationError(error)) {
      try {
        await signOutOnce();
      } catch (signOutError) {
        console.error("Sign out failed:", signOutError);
      }
    }

    resetState();
    return false;
  }
}
