
/**
 * LITTLE GENIUS ADMIN PANEL
 * BACKEND API SERVICE
 */

import {
  httpsCallable
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-functions.js";

import { functions } from "../core/firebase.js";

/**
 * Call a Firebase Cloud Function.
 */
export async function callFunction(
  functionName,
  payload = {}
) {
  if (!functionName || typeof functionName !== "string") {
    throw new Error("A valid function name is required.");
  }

  try {
    const callable = httpsCallable(
      functions,
      functionName
    );

    const response = await callable(payload);

    return response.data;

  } catch (error) {
    // Keep the callable code available to feature services without logging
    // the raw Firebase error object or any attached request details.
    console.error(`API request failed (${functionName}): ${error?.code || "unknown"}`);
    const apiError = new Error(error?.message || "Something went wrong. Please try again.");
    if (error?.code) apiError.code = error.code;
    throw apiError;
  }
}

/**
 * Check backend health.
 */
export async function checkBackendHealth() {
  return callFunction("healthCheck");
}

/**
 * Get authenticated admin profile.
 */
export async function fetchAdminProfile() {
  return callFunction("getAdminProfile");
}

/**
 * Verify admin account.
 */
export async function verifyAdmin() {
  return callFunction("verifyAdminAccount");
}

/**
 * Check whether an API response was successful.
 */
export function isApiSuccess(response) {
  return response?.success === true;
}
