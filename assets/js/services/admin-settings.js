/**
 * LITTLE GENIUS ADMIN PANEL
 * ADMIN PROFILE AND PREFERENCES SERVICE
 */

import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

import { auth, db } from "../core/firebase.js";
import { getStateValue, setState, setTheme } from "../core/state.js";

export const DEFAULT_ADMIN_PREFERENCES = Object.freeze({
  timeZone: "Asia/Kolkata",
  dateFormat: "DD/MM/YYYY",
  timeFormat: "12-hour",
  currency: "INR"
});

export function getAdminPreferences() {
  return {
    ...DEFAULT_ADMIN_PREFERENCES,
    ...(getStateValue("adminPreferences") || {})
  };
}

export function formatAdminDate(value, {
  timeZone,
  dateFormat,
  timeFormat,
  includeTime = false
} = {}) {
  if (!value) return "Not available";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "Not available";

  const preferences = getAdminPreferences();
  const zone = timeZone || preferences.timeZone;
  const datePattern = dateFormat || preferences.dateFormat;
  const clockPattern = timeFormat || preferences.timeFormat;
  const parts = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit", month: "2-digit", year: "numeric", timeZone: zone
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const dateLabel = datePattern === "YYYY-MM-DD"
    ? `${values.year}-${values.month}-${values.day}`
    : datePattern === "MM/DD/YYYY"
      ? `${values.month}/${values.day}/${values.year}`
      : `${values.day}/${values.month}/${values.year}`;

  if (!includeTime) return dateLabel;
  const timeLabel = new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: clockPattern === "12-hour",
    timeZone: zone
  }).format(date);
  return `${dateLabel} · ${timeLabel}`;
}

export function formatAdminCurrency(amount) {
  if (amount === null || amount === undefined || amount === "") return "Not available";
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return "Not available";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR"
  }).format(numericAmount);
}

const ALLOWED_TIME_ZONES = new Set([
  "Asia/Kolkata", "Asia/Dubai", "Europe/London", "America/New_York", "UTC"
]);
const ALLOWED_DATE_FORMATS = new Set(["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"]);
const ALLOWED_TIME_FORMATS = new Set(["12-hour", "24-hour"]);
let preferencesLoadInFlight = null;

function requireCurrentAdmin(uid) {
  if (!uid || auth.currentUser?.uid !== uid || !getStateValue("isAuthenticated")) {
    throw new Error("Your administrator session is no longer available. Sign in again.");
  }
}

export async function loadAdminPreferences(uid, { force = false } = {}) {
  requireCurrentAdmin(uid);
  if (
    !force &&
    getStateValue("adminPreferencesStatus") === "loaded" &&
    getStateValue("adminPreferencesUid") === uid
  ) {
    return Promise.resolve(getAdminPreferences());
  }
  if (preferencesLoadInFlight?.uid === uid) return preferencesLoadInFlight.promise;

  const entry = { uid, promise: null };
  entry.promise = readAdminPreferences(uid)
    .catch((error) => {
      if (auth.currentUser?.uid === uid) {
        setState({
          adminPreferencesStatus: "error",
          adminPreferencesError: {
            code: error?.code || null,
            message: error?.message || "Unable to load regional preferences."
          },
          adminPreferencesUid: uid
        });
      }
      throw error;
    })
    .finally(() => {
      if (preferencesLoadInFlight === entry) preferencesLoadInFlight = null;
    });
  preferencesLoadInFlight = entry;
  setState({
    adminPreferencesStatus: "loading",
    adminPreferencesError: null,
    adminPreferencesUid: uid
  });
  return entry.promise;
}

async function readAdminPreferences(uid) {
  const ref = doc(db, "adminUsers", uid, "preferences", "settings");
  const snapshot = await getDoc(ref);
  requireCurrentAdmin(uid);
  const stored = snapshot.exists() ? snapshot.data() : {};

  const preferences = snapshot.exists()
    ? {
        timeZone: stored.timeZone,
        dateFormat: stored.dateFormat,
        timeFormat: stored.timeFormat,
        currency: stored.currency
      }
    : { ...DEFAULT_ADMIN_PREFERENCES };

  validateAdminPreferences(preferences);
  setState({
    adminPreferences: preferences,
    adminPreferencesStatus: "loaded",
    adminPreferencesError: null,
    adminPreferencesUid: uid
  });
  document.dispatchEvent(new CustomEvent("lg:admin-preferences-changed", {
    detail: { ...preferences }
  }));
  return preferences;
}

export async function saveAdminPreferences(uid, preferences) {
  requireCurrentAdmin(uid);
  const normalizedPreferences = {
    timeZone: preferences.timeZone,
    dateFormat: preferences.dateFormat,
    timeFormat: preferences.timeFormat,
    currency: "INR"
  };
  validateAdminPreferences(normalizedPreferences);
  const value = {
    timeZone: normalizedPreferences.timeZone,
    dateFormat: normalizedPreferences.dateFormat,
    timeFormat: normalizedPreferences.timeFormat,
    currency: "INR",
    updatedAt: serverTimestamp(),
    updatedBy: uid
  };

  await setDoc(doc(db, "adminUsers", uid, "preferences", "settings"), value);
  setState({
    adminPreferences: normalizedPreferences,
    adminPreferencesStatus: "loaded",
    adminPreferencesError: null,
    adminPreferencesUid: uid
  });
  document.dispatchEvent(new CustomEvent("lg:admin-preferences-changed", {
    detail: { ...normalizedPreferences }
  }));
  return normalizedPreferences;
}

function validateAdminPreferences(preferences) {
  if (
    !ALLOWED_TIME_ZONES.has(preferences.timeZone) ||
    !ALLOWED_DATE_FORMATS.has(preferences.dateFormat) ||
    !ALLOWED_TIME_FORMATS.has(preferences.timeFormat) ||
    preferences.currency !== "INR"
  ) {
    const error = new Error("Saved regional preferences are invalid. Review the allowed values and try again.");
    error.code = "admin/invalid-preferences";
    throw error;
  }
}

export async function saveAdminName(uid, name) {
  requireCurrentAdmin(uid);
  const normalizedName = String(name || "").trim();
  if (!normalizedName || normalizedName.length > 120) {
    throw new Error("Enter a display name between 1 and 120 characters.");
  }

  await updateDoc(doc(db, "adminUsers", uid), { name: normalizedName });
  const profile = getStateValue("adminProfile") || {};
  setState({ adminProfile: { ...profile, name: normalizedName } });
  return normalizedName;
}

export async function saveThemePreference(uid, theme) {
  requireCurrentAdmin(uid);
  if (!["light", "dark", "system"].includes(theme)) {
    throw new Error("Choose a valid theme preference.");
  }

  await updateDoc(doc(db, "adminUsers", uid), { themePreference: theme });
  const profile = getStateValue("adminProfile") || {};
  setState({ adminProfile: { ...profile, themePreference: theme } });
  setTheme(theme);
  return theme;
}
