/**
 * LITTLE GENIUS ADMIN PANEL
 * ADMIN SETTINGS PAGE
 */

import { APP_CONFIG } from "../../core/config.js";
import { addRouteLeaveGuard } from "../../core/router.js";
import { getStateValue, setTheme } from "../../core/state.js";
import {
  changeAdminPassword,
  getCurrentUser,
  logoutAdmin,
  requestAdminEmailChange,
  refreshAdminUser
} from "../../services/auth.js";
import {
  DEFAULT_ADMIN_PREFERENCES,
  getAdminPreferences,
  loadAdminPreferences,
  formatAdminDate,
  saveAdminName,
  saveAdminPreferences,
  saveThemePreference
} from "../../services/admin-settings.js";
let cleanupPreviousRender = null;

const TIME_ZONES = [
  ["Asia/Kolkata", "India Standard Time (Asia/Kolkata)"],
  ["Asia/Dubai", "Gulf Standard Time (Asia/Dubai)"],
  ["Europe/London", "United Kingdom (Europe/London)"],
  ["America/New_York", "Eastern Time (America/New_York)"],
  ["UTC", "Coordinated Universal Time (UTC)"]
];

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function displayDate(value, timeZone = "Asia/Kolkata", format = "DD/MM/YYYY", timeFormat = "12-hour") {
  return formatAdminDate(value, {
    timeZone,
    dateFormat: format,
    timeFormat,
    includeTime: true
  });
}

function setFeedback(element, kind, message) {
  if (!element) return;
  element.className = `settings-feedback ${kind ? `is-${kind}` : ""}`.trim();
  element.textContent = message;
  element.hidden = !message;
}

function optionList(options, selected) {
  return options.map(([value, label]) => `
    <option value="${escapeHTML(value)}" ${value === selected ? "selected" : ""}>${escapeHTML(label)}</option>
  `).join("");
}

function settingsIcon(name) {
  const paths = {
    profile: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
    security: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
    appearance: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18a9 9 0 0 0 0-18Z"/>',
    regional: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>',
    account: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 9h8M8 13h5"/>'
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths[name] || paths.account}</svg>`;
}

function makeSettingsMarkup(user, profile, preferences, preferencesError = null) {
  const name = profile?.name || user?.displayName || "";
  const email = user?.email || "Not available";
  const role = profile?.role || "Not available";
  const status = profile?.status || "Not available";
  const created = displayDate(user?.metadata?.creationTime, preferences.timeZone, preferences.dateFormat, preferences.timeFormat);
  const lastSignIn = displayDate(user?.metadata?.lastSignInTime, preferences.timeZone, preferences.dateFormat, preferences.timeFormat);
  const timeZoneOptions = optionList(TIME_ZONES, preferences.timeZone);
  const theme = getStateValue("theme") || "light";

  return `
    <main class="admin-settings-page">
      <header class="settings-page-heading">
        <div>
          <p class="settings-eyebrow">CONTROL CENTER</p>
          <h2>Admin Settings</h2>
          <p>Manage your profile, sign-in security, appearance, and regional preferences.</p>
        </div>
        <span class="settings-account-badge"><span></span><strong>Administrator</strong><small>Active account</small></span>
      </header>

      <div class="settings-layout">
        <nav class="settings-section-nav" aria-label="Admin settings sections">
          <button type="button" data-settings-nav="profile" class="is-active"><span>01</span>Profile</button>
          <button type="button" data-settings-nav="security"><span>02</span>Security</button>
          <button type="button" data-settings-nav="appearance"><span>03</span>Appearance</button>
          <button type="button" data-settings-nav="regional"><span>04</span>Regional</button>
        </nav>

        <div class="settings-sections">
          <section class="settings-card" id="settings-profile" data-settings-section="profile">
            <div class="settings-card-heading">
              <div class="settings-card-icon">${settingsIcon("profile")}</div>
              <div><p class="settings-card-kicker">YOUR ACCOUNT</p><h3>Profile</h3><p>Manage the identity shown across your Admin Panel.</p></div>
            </div>
            <div class="settings-profile-summary">
              <div class="settings-profile-avatar">${escapeHTML((name || "A").charAt(0).toUpperCase())}</div>
              <div class="settings-profile-identity"><strong>${escapeHTML(name || "Administrator")}</strong><span>${escapeHTML(email)}</span></div>
              <div class="settings-profile-badges"><span class="settings-role-pill">${escapeHTML(role)}</span><span class="settings-status-pill"><i></i>${escapeHTML(status)}</span></div>
            </div>
            <div class="settings-profile-grid">
              <form id="settings-profile-form" class="settings-form settings-subcard" novalidate>
                <div class="settings-subcard-heading"><h4>Display name</h4><p>Only your name can be changed here.</p></div>
                <label class="settings-field" for="settings-display-name">
                  <span>Admin name</span>
                  <input id="settings-display-name" name="name" type="text" maxlength="120" required autocomplete="name" value="${escapeHTML(name)}">
                  <small>Shown in the account menu and admin interface.</small>
                </label>
                <div class="settings-form-actions">
                  <button class="settings-button settings-button-primary" type="submit">Save changes</button>
                  <button class="settings-button settings-button-secondary" type="button" data-cancel-form="settings-profile-form">Cancel</button>
                </div>
                <p class="settings-feedback" id="profile-feedback" role="status" aria-live="polite" hidden></p>
              </form>
              <section class="settings-subcard settings-account-card" id="settings-account" aria-labelledby="settings-account-title">
                <div class="settings-subcard-heading"><h4 id="settings-account-title">Account information</h4><p>Verified account details are read-only.</p></div>
                <dl class="settings-information-grid">
                  <div><dt>Authentication email</dt><dd>${escapeHTML(email)}</dd></div>
                  <div><dt>Email verification</dt><dd data-email-verification>${user?.emailVerified ? "Verified" : "Not verified"}</dd></div>
                  <div><dt>Admin role</dt><dd>${escapeHTML(role)}</dd></div>
                  <div><dt>Account status</dt><dd>${escapeHTML(status)}</dd></div>
                  <div><dt>Account created</dt><dd>${escapeHTML(created)}</dd></div>
                  <div><dt>App version</dt><dd>${escapeHTML(APP_CONFIG.version || "Not available")}</dd></div>
                </dl>
              </section>
            </div>
          </section>

          <section class="settings-card" id="settings-security" data-settings-section="security">
            <div class="settings-card-heading">
              <div class="settings-card-icon">${settingsIcon("security")}</div>
              <div><p class="settings-card-kicker">PROTECT YOUR ACCOUNT</p><h3>Security</h3><p>Update credentials with Firebase Authentication re-verification.</p></div>
            </div>
            <div class="settings-security-grid">
              <form id="settings-password-form" class="settings-form settings-subcard" novalidate>
                <div class="settings-subcard-heading"><h4>Change password</h4><p>Re-enter your current password to confirm this change.</p></div>
                <label class="settings-field" for="settings-current-password">
                  <span>Current password</span>
                  <span class="settings-password-wrap"><input id="settings-current-password" name="currentPassword" type="password" required autocomplete="current-password"><button type="button" data-toggle-password="settings-current-password" aria-label="Show current password">Show</button></span>
                </label>
                <div class="settings-form-grid">
                  <label class="settings-field" for="settings-new-password">
                    <span>New password</span>
                    <span class="settings-password-wrap"><input id="settings-new-password" name="newPassword" type="password" minlength="6" required autocomplete="new-password"><button type="button" data-toggle-password="settings-new-password" aria-label="Show new password">Show</button></span>
                  </label>
                  <label class="settings-field" for="settings-confirm-password">
                    <span>Confirm new password</span>
                    <span class="settings-password-wrap"><input id="settings-confirm-password" name="confirmPassword" type="password" minlength="6" required autocomplete="new-password"><button type="button" data-toggle-password="settings-confirm-password" aria-label="Show confirmed password">Show</button></span>
                  </label>
                </div>
                <p class="settings-field-hint">Use at least 6 characters. Your Firebase project may require a stronger password.</p>
                <div class="settings-form-actions">
                  <button class="settings-button settings-button-primary" type="submit">Update password</button>
                  <button class="settings-button settings-button-secondary" type="button" data-cancel-form="settings-password-form">Clear</button>
                </div>
                <p class="settings-feedback" id="password-feedback" role="status" aria-live="polite" hidden></p>
              </form>

              <form id="settings-email-form" class="settings-form settings-subcard" novalidate>
                <div class="settings-subcard-heading"><h4>Change email</h4><p>Firebase keeps your current email active until the new address is verified.</p></div>
                <div class="settings-email-current"><span>Current address</span><strong>${escapeHTML(email)}</strong><span class="settings-verification-pill" data-current-email-status>${user?.emailVerified ? "Verified" : "Not verified"}</span></div>
                <label class="settings-field" for="settings-email-password">
                  <span>Current password</span>
                  <span class="settings-password-wrap"><input id="settings-email-password" name="currentPassword" type="password" required autocomplete="current-password"><button type="button" data-toggle-password="settings-email-password" aria-label="Show current password">Show</button></span>
                </label>
                <div class="settings-form-grid">
                  <label class="settings-field" for="settings-new-email"><span>New email address</span><input id="settings-new-email" name="newEmail" type="email" required autocomplete="email"></label>
                  <label class="settings-field" for="settings-confirm-email"><span>Confirm new email</span><input id="settings-confirm-email" name="confirmEmail" type="email" required autocomplete="email"></label>
                </div>
                <div class="settings-form-actions">
                  <button class="settings-button settings-button-primary" type="submit">Send verification</button>
                  <button class="settings-button settings-button-secondary" type="button" data-cancel-form="settings-email-form">Cancel</button>
                </div>
                <p class="settings-feedback" id="email-feedback" role="status" aria-live="polite" hidden></p>
              </form>
            </div>
            <div class="settings-session-row">
              <div class="settings-session-mark">${settingsIcon("account")}</div>
              <div><strong>Signed in account</strong><span>Current session: ${escapeHTML(email)}${lastSignIn === "Not available" ? "" : ` · Last sign-in ${escapeHTML(lastSignIn)}`}</span></div>
              <button type="button" class="settings-button settings-button-danger" id="settings-logout">Log out</button>
            </div>
          </section>

          <section class="settings-card" id="settings-appearance" data-settings-section="appearance">
            <div class="settings-card-heading">
              <div class="settings-card-icon">${settingsIcon("appearance")}</div>
              <div><p class="settings-card-kicker">YOUR WORKSPACE</p><h3>Appearance</h3><p>Choose the look that feels right. Your choice is saved to your admin profile.</p></div>
            </div>
            <form id="settings-appearance-form" class="settings-form" novalidate>
              <fieldset class="settings-theme-options">
                <legend class="settings-field-label">Theme preference</legend>
                <label class="settings-theme-option">
                  <input type="radio" name="theme" value="light" ${theme === "light" ? "checked" : ""}>
                  <span class="settings-theme-preview settings-theme-preview-light"><span class="preview-window"><i></i><i></i><i></i></span><span class="settings-theme-option-copy"><strong>Light</strong><small>Bright and clear</small><b>Selected</b></span></span>
                </label>
                <label class="settings-theme-option">
                  <input type="radio" name="theme" value="dark" ${theme === "dark" ? "checked" : ""}>
                  <span class="settings-theme-preview settings-theme-preview-dark"><span class="preview-window"><i></i><i></i><i></i></span><span class="settings-theme-option-copy"><strong>Dark</strong><small>Easy on the eyes</small><b>Selected</b></span></span>
                </label>
                <label class="settings-theme-option">
                  <input type="radio" name="theme" value="system" ${theme === "system" ? "checked" : ""}>
                  <span class="settings-theme-preview settings-theme-preview-system"><span class="preview-window"><i></i><i></i><i></i></span><span class="settings-theme-option-copy"><strong>System</strong><small>Follow this device</small><b>Selected</b></span></span>
                </label>
              </fieldset>
              <div class="settings-form-actions">
                <button class="settings-button settings-button-primary" type="submit">Save appearance</button>
                <button class="settings-button settings-button-secondary" type="button" data-cancel-form="settings-appearance-form">Cancel</button>
              </div>
              <p class="settings-feedback" id="appearance-feedback" role="status" aria-live="polite" hidden></p>
            </form>
          </section>

          <section class="settings-card" id="settings-regional" data-settings-section="regional">
            <div class="settings-card-heading">
              <div class="settings-card-icon">${settingsIcon("regional")}</div>
              <div><p class="settings-card-kicker">DISPLAY FORMAT</p><h3>Regional preferences</h3><p>Personal date and time display settings. They do not change stored timestamps or business calculations.</p></div>
            </div>
            ${preferencesError ? `
              <div class="settings-inline-alert" role="alert">
                <div class="settings-alert-icon">!</div>
                <div class="settings-alert-copy">
                  <strong>Regional preferences could not be loaded</strong>
                  <p>${escapeHTML(preferencesError.message)}</p>
                  ${preferencesError.code || preferencesError.detail ? `
                    <details class="settings-error-details">
                      <summary>Technical details</summary>
                      <code data-preferences-error-code>${escapeHTML(preferencesError.code || "Error code unavailable")}</code>
                      <p data-preferences-error-detail>${escapeHTML(preferencesError.detail || "No Firebase error message was captured.")}</p>
                    </details>
                  ` : ""}
                </div>
                <button class="settings-button settings-button-secondary" id="settings-preferences-retry" type="button">Retry</button>
              </div>
            ` : ""}
            <form id="settings-regional-form" class="settings-form" novalidate>
              <div class="settings-regional-grid">
                <label class="settings-field" for="settings-time-zone"><span>Time zone</span><select id="settings-time-zone" name="timeZone" ${preferencesError ? "disabled" : ""}>${timeZoneOptions}</select><small>Used when displaying dates and times.</small></label>
                <label class="settings-field" for="settings-date-format"><span>Date format</span><select id="settings-date-format" name="dateFormat" ${preferencesError ? "disabled" : ""}>${optionList([["DD/MM/YYYY", "DD / MM / YYYY"], ["MM/DD/YYYY", "MM / DD / YYYY"], ["YYYY-MM-DD", "YYYY - MM - DD"]], preferences.dateFormat)}</select></label>
                <label class="settings-field" for="settings-time-format"><span>Time format</span><select id="settings-time-format" name="timeFormat" ${preferencesError ? "disabled" : ""}>${optionList([["12-hour", "12-hour clock"], ["24-hour", "24-hour clock"]], preferences.timeFormat)}</select></label>
                <div class="settings-field"><span>Currency display</span><div class="settings-currency-lock"><strong>₹ &nbsp; INR</strong><span>Indian rupee</span><i>Store currency</i></div><small>Currency conversion is not supported. Values remain in INR.</small></div>
              </div>
              <div class="settings-form-actions">
                <button class="settings-button settings-button-primary" type="submit" ${preferencesError ? "disabled" : ""}>Save preferences</button>
                <button class="settings-button settings-button-secondary" type="button" data-cancel-form="settings-regional-form">Reset</button>
              </div>
              <p class="settings-feedback" id="regional-feedback" role="status" aria-live="polite" hidden></p>
            </form>
          </section>
        </div>
      </div>
    </main>
  `;
}
function authErrorMessage(error) {
  const code = String(error?.code || "").replace(/^auth\//, "");
  const messages = {
    "wrong-password": "The current password is incorrect.",
    "invalid-credential": "The current password could not be verified.",
    "weak-password": "Choose a stronger password with at least 6 characters.",
    "requires-recent-login": "Please sign in again, then retry this account change.",
    "email-already-in-use": "That email address is already in use.",
    "invalid-email": "Enter a valid email address.",
    "too-many-requests": "Too many attempts. Wait a while and try again."
  };
  return messages[code] || error?.message || "The request could not be completed. Try again.";
}

function settingsOperationError(error, action) {
  const code = String(error?.code || "").replace(/^(firestore|auth)\//, "");
  if (code === "permission-denied") {
    return `Firestore denied ${action}. No changes were saved. Confirm the deployed Rules allow an active admin to access only their own settings.`;
  }
  if (code === "unauthenticated" || code === "admin/session-unavailable") {
    return "Your administrator session is no longer valid. Sign in again before saving.";
  }
  if (code === "unavailable" || code === "network-request-failed") {
    return `The connection prevented ${action}. Your changes are still on this page; retry when the connection is available.`;
  }
  return error?.message || `Unable to ${action}. No changes were saved.`;
}

function preferenceReadErrorMessage(error) {
  const code = String(error?.code || "").replace(/^firestore\//, "");
  let message;
  if (code === "permission-denied") {
    message = "Firestore denied access to your private regional preferences. The rest of Settings remains available; regional values are locked until owner-only access is available in the active Rules.";
  } else if (code === "unavailable" || code === "network-request-failed") {
    message = "Regional preferences could not be reached. The rest of Settings remains available; retry before editing or saving these values.";
  } else if (code === "admin/invalid-preferences") {
    message = "The saved regional preferences do not match the supported schema. They were not overwritten; review the private preferences document before saving.";
  } else {
    message = `Regional preferences could not be loaded${error?.message ? `: ${error.message}` : ". Retry the read before saving."}`;
  }
  return {
    message,
    code: error?.code || null,
    detail: error?.message || null
  };
}

export async function renderAdminSettings() {
  cleanupPreviousRender?.();
  const root = document.getElementById("admin-page-content");
  if (!root) return;
  const user = getCurrentUser();
  const profile = getStateValue("adminProfile");
  if (!user || !profile || !getStateValue("isAuthenticated")) {
    root.innerHTML = '<div class="settings-load-error" role="alert">Your admin session could not be verified. Please sign in again.</div>';
    return;
  }

  root.innerHTML = '<div class="settings-loading" role="status">Loading your settings…</div>';
  let preferences = { ...DEFAULT_ADMIN_PREFERENCES };
  let preferencesError = null;
  const preferenceStatus = getStateValue("adminPreferencesUid") === user.uid
    ? getStateValue("adminPreferencesStatus")
    : "idle";
  if (preferenceStatus === "loaded") {
    preferences = getAdminPreferences();
  } else if (preferenceStatus === "error") {
    preferencesError = preferenceReadErrorMessage(getStateValue("adminPreferencesError"));
  } else {
    try {
      preferences = await loadAdminPreferences(user.uid);
    } catch (error) {
      if (
        !getStateValue("isAuthenticated") ||
        getCurrentUser()?.uid !== user.uid
      ) {
        root.innerHTML = '<div class="settings-load-error" role="alert">Your admin session ended while Settings was loading. Please sign in again.</div>';
        return;
      }
      preferencesError = preferenceReadErrorMessage(error);
    }
  }

  root.innerHTML = makeSettingsMarkup(user, profile, preferences, preferencesError);
  const dirtyForms = new Set();
  let savedTheme = getStateValue("adminProfile")?.themePreference || getStateValue("theme") || "light";
  const feedback = {
    profile: document.getElementById("profile-feedback"),
    password: document.getElementById("password-feedback"),
    email: document.getElementById("email-feedback"),
    appearance: document.getElementById("appearance-feedback"),
    regional: document.getElementById("regional-feedback")
  };

  const forms = [...root.querySelectorAll("form")];
  const setFormDirty = (form, dirty = true) => {
    if (dirty) dirtyForms.add(form.id);
    else dirtyForms.delete(form.id);
  };

  forms.forEach((form) => {
    form.addEventListener("input", () => setFormDirty(form));
    form.addEventListener("change", () => setFormDirty(form));
  });

  root.querySelector("#settings-preferences-retry")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const alert = root.querySelector(".settings-inline-alert");
    button.disabled = true;
    button.textContent = "Loading preferences…";
    try {
      preferences = await loadAdminPreferences(user.uid, { force: true });
      root.querySelector("#settings-time-zone").value = preferences.timeZone;
      root.querySelector("#settings-date-format").value = preferences.dateFormat;
      root.querySelector("#settings-time-format").value = preferences.timeFormat;
      root.querySelectorAll("#settings-regional select:not(#settings-currency)").forEach((select) => {
        select.disabled = false;
      });
      root.querySelector('#settings-regional-form [type="submit"]').disabled = false;
      const accountFields = root.querySelectorAll("#settings-account .settings-information-grid dd");
      if (accountFields[4]) {
        accountFields[4].textContent = displayDate(
          user.metadata?.creationTime,
          preferences.timeZone,
          preferences.dateFormat,
          preferences.timeFormat
        );
      }
      alert?.remove();
    } catch (error) {
      if (
        !getStateValue("isAuthenticated") ||
        getCurrentUser()?.uid !== user.uid
      ) {
        root.innerHTML = '<div class="settings-load-error" role="alert">Your admin session ended while Settings was loading. Please sign in again.</div>';
        return;
      }
      const details = preferenceReadErrorMessage(error);
      const text = alert?.querySelector("p");
      if (text) text.textContent = details.message;
      const codeNode = alert?.querySelector("[data-preferences-error-code]");
      const detailNode = alert?.querySelector("[data-preferences-error-detail]");
      if (codeNode) codeNode.textContent = details.code || "Error code unavailable";
      if (detailNode) detailNode.textContent = details.detail || "No Firebase error message was captured.";
      button.disabled = false;
      button.textContent = "Retry loading preferences";
    }
  });

  function cancelForm(form) {
    form.reset();
    resetPasswordVisibility(form);
    setFormDirty(form, false);
    const key = form.id.replace("settings-", "").replace("-form", "");
    const target = feedback[key];
    setFeedback(target, "", "");
    if (form.id === "settings-profile-form") {
      const input = form.elements.name;
      input.value = profile.name || user.displayName || "";
    }
    if (form.id === "settings-appearance-form") {
      form.elements.theme.value = savedTheme;
      setTheme(savedTheme);
      document.dispatchEvent(new CustomEvent("lg:header-refresh"));
    }
    if (form.id === "settings-regional-form") {
      form.elements.timeZone.value = preferences.timeZone;
      form.elements.dateFormat.value = preferences.dateFormat;
      form.elements.timeFormat.value = preferences.timeFormat;
      form.elements.currency.value = "INR";
    }
  }

  root.querySelectorAll("[data-cancel-form]").forEach((button) => {
    button.addEventListener("click", () => {
      const form = document.getElementById(button.dataset.cancelForm);
      if (form) cancelForm(form);
    });
  });

  root.querySelectorAll("[data-toggle-password]").forEach((button) => {
    button.dataset.showAriaLabel = button.getAttribute("aria-label") || "Show password";
    button.addEventListener("click", () => {
      const input = document.getElementById(button.dataset.togglePassword);
      if (!input) return;
      const isHidden = input.type !== "password";
      input.type = isHidden ? "password" : "text";
      button.textContent = isHidden ? "Show" : "Hide";
      button.setAttribute(
        "aria-label",
        isHidden
          ? button.dataset.showAriaLabel
          : button.dataset.showAriaLabel.replace(/^Show\b/, "Hide")
      );
    });
  });

  function resetPasswordVisibility(form) {
    form.querySelectorAll("[data-toggle-password]").forEach((button) => {
      const input = document.getElementById(button.dataset.togglePassword);
      if (input) input.type = "password";
      button.textContent = "Show";
      button.setAttribute("aria-label", button.dataset.showAriaLabel || "Show password");
    });
  }

  root.querySelectorAll("[data-settings-nav]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const target = document.getElementById(`settings-${link.dataset.settingsNav}`);
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
      root.querySelectorAll("[data-settings-nav]").forEach((item) => item.classList.toggle("is-active", item === link));
    });
  });

  const headerRefresh = () => {
    const form = document.getElementById("settings-appearance-form");
    savedTheme = getStateValue("adminProfile")?.themePreference || savedTheme;
    if (form && !dirtyForms.has(form.id)) {
      form.elements.theme.value = savedTheme;
    }
  };
  document.addEventListener("lg:header-refresh", headerRefresh);

  document.getElementById("settings-appearance-form").addEventListener("change", (event) => {
    if (event.target.name !== "theme") return;
    setTheme(event.target.value);
    document.dispatchEvent(new CustomEvent("lg:header-refresh"));
  });

  const refreshEmailAfterVerification = async () => {
    if (document.visibilityState === "hidden") return;
    try {
      const previousEmail = user.email;
      await refreshAdminUser();
      const authEmail = getCurrentUser()?.email || "Not available";
      const emailValue = document.querySelector("#settings-account .settings-information-grid > div:first-child dd");
      const emailSummary = document.querySelector("#settings-security .settings-email-current strong");
      const sessionSummary = document.querySelector(".settings-session-row span");
      const verificationValue = document.querySelector("#settings-account .settings-information-grid > div:nth-child(2) dd");
      const verificationSummary = document.querySelector("[data-current-email-status]");
      if (emailValue) emailValue.textContent = authEmail;
      if (emailSummary) emailSummary.textContent = authEmail;
      if (sessionSummary) sessionSummary.textContent = `Signed in as ${authEmail}`;
      if (verificationValue) verificationValue.textContent = getCurrentUser()?.emailVerified ? "Verified" : "Not verified";
      if (verificationSummary) verificationSummary.textContent = getCurrentUser()?.emailVerified ? "Verified" : "Not verified";
      if (previousEmail && authEmail.toLowerCase() !== previousEmail.toLowerCase()) {
        setFeedback(feedback.email, "success", "The new email address was verified and is now active.");
      }
    } catch { /* The displayed authenticated email remains the last verified value. */ }
  };
  window.addEventListener("focus", refreshEmailAfterVerification);
  document.addEventListener("visibilitychange", refreshEmailAfterVerification);

  document.getElementById("settings-profile-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('[type="submit"]');
    const name = form.elements.name.value.trim();
    if (!name || name.length > 120) {
      setFeedback(feedback.profile, "error", "Enter a display name between 1 and 120 characters.");
      return;
    }
    button.disabled = true;
    try {
      const savedName = await saveAdminName(user.uid, name);
      profile.name = savedName;
      root.querySelector(".settings-profile-summary strong").textContent = savedName;
      root.querySelector(".settings-profile-avatar").textContent = savedName.charAt(0).toUpperCase();
      const headerName = document.querySelector(".header-admin span");
      const headerAvatar = document.querySelector(".header-admin-avatar");
      if (headerName) headerName.textContent = savedName;
      if (headerAvatar) headerAvatar.textContent = savedName.charAt(0).toUpperCase();
      form.elements.name.value = savedName;
      setFormDirty(form, false);
      setFeedback(feedback.profile, "success", "Your display name was saved.");
      document.dispatchEvent(new CustomEvent("lg:header-refresh"));
    } catch (error) {
      setFeedback(feedback.profile, "error", settingsOperationError(error, "saving your display name"));
    } finally { button.disabled = false; }
  });

  document.getElementById("settings-password-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const current = form.elements.currentPassword.value;
    const next = form.elements.newPassword.value;
    const confirm = form.elements.confirmPassword.value;
    if (!current || next.length < 6 || next !== confirm) {
      setFeedback(feedback.password, "error", next !== confirm ? "The new passwords do not match." : "Enter your current password and a new password of at least 6 characters.");
      return;
    }
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await changeAdminPassword(current, next);
      form.reset();
      resetPasswordVisibility(form);
      setFormDirty(form, false);
      setFeedback(feedback.password, "success", "Your password was updated successfully.");
    } catch (error) {
      setFeedback(feedback.password, "error", authErrorMessage(error));
    } finally { button.disabled = false; }
  });

  document.getElementById("settings-email-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const password = form.elements.currentPassword.value;
    const email = form.elements.newEmail.value.trim();
    const confirm = form.elements.confirmEmail.value.trim();
    if (!password || !email || email.toLowerCase() !== confirm.toLowerCase()) {
      setFeedback(feedback.email, "error", email.toLowerCase() !== confirm.toLowerCase() ? "The email addresses do not match." : "Complete all fields with a valid email address.");
      return;
    }
    if (!form.elements.newEmail.checkValidity() || !form.elements.confirmEmail.checkValidity()) {
      setFeedback(feedback.email, "error", "Enter a valid email address in both fields.");
      return;
    }
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await requestAdminEmailChange(password, email);
      form.reset();
      resetPasswordVisibility(form);
      setFormDirty(form, false);
      setFeedback(feedback.email, "success", "Firebase sent a verification email. The account email changes only after you verify the new address.");
    } catch (error) {
      setFeedback(feedback.email, "error", authErrorMessage(error));
    } finally { button.disabled = false; }
  });

  document.getElementById("settings-appearance-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await saveThemePreference(user.uid, form.elements.theme.value);
      savedTheme = form.elements.theme.value;
      setFormDirty(form, false);
      setFeedback(feedback.appearance, "success", "Your appearance preference was saved.");
      document.dispatchEvent(new CustomEvent("lg:header-refresh"));
    } catch (error) {
      setFeedback(feedback.appearance, "error", settingsOperationError(error, "saving your appearance preference"));
    } finally { button.disabled = false; }
  });

  document.getElementById("settings-regional-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      preferences = await saveAdminPreferences(user.uid, {
        timeZone: form.elements.timeZone.value,
        dateFormat: form.elements.dateFormat.value,
        timeFormat: form.elements.timeFormat.value,
        currency: "INR"
      });
      const accountFields = root.querySelectorAll("#settings-account .settings-information-grid dd");
      if (accountFields[4]) {
        accountFields[4].textContent = displayDate(
          user.metadata?.creationTime,
          preferences.timeZone,
          preferences.dateFormat,
          preferences.timeFormat
        );
      }
      const sessionSummary = document.querySelector(".settings-session-row span");
      if (sessionSummary) {
        sessionSummary.textContent = `Signed in as ${user.email || "Not available"}${user.metadata?.lastSignInTime ? ` · Last sign-in ${displayDate(user.metadata.lastSignInTime, preferences.timeZone, preferences.dateFormat, preferences.timeFormat)}` : ""}`;
      }
      setFormDirty(form, false);
      setFeedback(feedback.regional, "success", "Your regional preferences were saved.");
    } catch (error) {
      setFeedback(feedback.regional, "error", settingsOperationError(error, "saving your regional preferences"));
    } finally { button.disabled = false; }
  });

  document.getElementById("settings-logout").addEventListener("click", async () => {
    if (dirtyForms.size && !window.confirm("You have unsaved settings. Log out and discard them?")) return;
    if (!window.confirm("Log out of the Little Genius Admin Panel?")) return;
    const button = document.getElementById("settings-logout");
    button.disabled = true;
    let signedOut = false;
    try {
      const { navigate } = await import("../../core/router.js");
      if (dirtyForms.has("settings-appearance-form")) setTheme(savedTheme);
      await logoutAdmin();
      signedOut = true;
      dirtyForms.clear();
      const navigated = await navigate("/login", { replace: true });
      if (!navigated) {
        window.location.replace(`${window.location.pathname}${window.location.search}#/login`);
      }
    } catch (error) {
      if (signedOut) {
        window.location.replace(`${window.location.pathname}${window.location.search}#/login`);
        return;
      }
      button.disabled = false;
      window.alert(error?.message || "Unable to log out.");
    }
  });

  const leaveGuard = () => {
    if (!dirtyForms.size) return true;
    const discard = window.confirm("You have unsaved settings. Discard your changes and leave this page?");
    if (discard) {
      if (dirtyForms.has("settings-appearance-form")) {
        setTheme(savedTheme);
        document.dispatchEvent(new CustomEvent("lg:header-refresh"));
      }
      dirtyForms.clear();
    }
    return discard;
  };
  const beforeUnload = (event) => {
    if (!dirtyForms.size) return;
    event.preventDefault();
    event.returnValue = "";
  };
  const routeChanged = (event) => {
    if (event.detail?.path === "/settings") return;
    removeLeaveGuard();
    document.removeEventListener("lg:route-changed", routeChanged);
    document.removeEventListener("lg:header-refresh", headerRefresh);
    window.removeEventListener("focus", refreshEmailAfterVerification);
    document.removeEventListener("visibilitychange", refreshEmailAfterVerification);
    window.removeEventListener("beforeunload", beforeUnload);
  };

  const removeLeaveGuard = addRouteLeaveGuard(leaveGuard);
  document.addEventListener("lg:route-changed", routeChanged);
  window.addEventListener("beforeunload", beforeUnload);
  cleanupPreviousRender = () => {
    removeLeaveGuard();
    document.removeEventListener("lg:route-changed", routeChanged);
    document.removeEventListener("lg:header-refresh", headerRefresh);
    window.removeEventListener("focus", refreshEmailAfterVerification);
    document.removeEventListener("visibilitychange", refreshEmailAfterVerification);
    window.removeEventListener("beforeunload", beforeUnload);
  };
}
