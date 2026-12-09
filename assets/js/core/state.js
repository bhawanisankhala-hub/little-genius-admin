
/**
 * LITTLE GENIUS ADMIN PANEL
 * CENTRAL STATE MANAGEMENT
 */

const initialState = {
  user: null,
  adminProfile: null,
  adminPreferences: {
    timeZone: "Asia/Kolkata",
    dateFormat: "DD/MM/YYYY",
    timeFormat: "12-hour",
    currency: "INR"
  },
  adminPreferencesStatus: "idle",
  adminPreferencesError: null,
  adminPreferencesUid: null,
  isAuthenticated: false,
  isLoading: true,

  theme: ["light", "dark", "system"].includes(localStorage.getItem("lg-admin-theme"))
    ? localStorage.getItem("lg-admin-theme")
    : "light",

  sidebarCollapsed: false,
  mobileSidebarOpen: false,

  currentPage: "/login",

  notifications: [],
  unreadNotifications: 0
};

let state = { ...initialState };

const listeners = new Map();

/**
 * Read complete application state.
 */
export function getState() {
  return { ...state };
}

/**
 * Read a specific state value.
 */
export function getStateValue(key) {
  return state[key];
}

/**
 * Update application state.
 */
export function setState(updates) {
  if (!updates || typeof updates !== "object" || Array.isArray(updates)) {
    throw new Error("State updates must be an object.");
  }

  const previousState = state;

  state = {
    ...state,
    ...updates
  };

  Object.keys(updates).forEach((key) => {
    notifyListeners(key, state[key], previousState[key]);
  });

  notifyListeners("*", state, previousState);

  return getState();
}

/**
 * Subscribe to a specific state change.
 */
export function subscribe(key, callback) {
  if (typeof callback !== "function") {
    throw new Error("State subscriber must be a function.");
  }

  if (!listeners.has(key)) {
    listeners.set(key, new Set());
  }

  listeners.get(key).add(callback);

  return () => unsubscribe(key, callback);
}

/**
 * Remove a state subscriber.
 */
export function unsubscribe(key, callback) {
  const subscribers = listeners.get(key);

  if (!subscribers) return;

  subscribers.delete(callback);

  if (subscribers.size === 0) {
    listeners.delete(key);
  }
}

/**
 * Notify state subscribers.
 */
function notifyListeners(key, value, previousValue) {
  const subscribers = listeners.get(key);

  if (!subscribers) return;

  subscribers.forEach((callback) => {
    try {
      callback(value, previousValue);
    } catch (error) {
      console.error("State listener error:", error);
    }
  });
}

/**
 * Reset application state.
 */
export function resetState() {
  state = {
    ...initialState,
    user: null,
    adminProfile: null,
    isAuthenticated: false,
    isLoading: false,
    currentPage: "/login",
    notifications: [],
    unreadNotifications: 0
  };

  notifyListeners("*", state, null);

  return getState();
}

/**
 * Update theme preference.
 */
export function setTheme(theme) {
  if (!["light", "dark", "system"].includes(theme)) {
    throw new Error("Invalid theme. Use light, dark, or system.");
  }

  localStorage.setItem("lg-admin-theme", theme);

  const effectiveTheme = theme === "system"
    ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : theme;

  document.documentElement.setAttribute(
    "data-theme",
    effectiveTheme
  );

  setState({ theme });

  return theme;
}

/**
 * Initialize saved theme.
 */
export function initializeTheme() {
  const storedTheme = localStorage.getItem("lg-admin-theme");
  const savedTheme = ["light", "dark", "system"].includes(storedTheme)
    ? storedTheme
    : "light";

  setTheme(savedTheme);

  if (!window.__lgSystemThemeListenerInstalled) {
    window.__lgSystemThemeListenerInstalled = true;
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      if (getStateValue("theme") !== "system") return;
      setTheme("system");
      document.dispatchEvent(new CustomEvent("lg:header-refresh"));
    });
  }
}
