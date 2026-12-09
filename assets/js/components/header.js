
/**
 * LITTLE GENIUS ADMIN PANEL
 * HEADER COMPONENT
 */

import { getStateValue } from "../core/state.js";
import { getCurrentUser, logoutAdmin } from "../services/auth.js";
import { saveThemePreference } from "../services/admin-settings.js";
import { notify } from "../services/notifications.js";

const pageTitles = {
  "/dashboard": "Dashboard",
  "/products": "Products",
  "/categories": "Categories",
  "/orders": "Orders",
  "/customers": "Customers",
  "/payments": "Payments",
  "/coupons": "Coupons",
  "/reviews": "Reviews",
  "/messages": "Messages",
  "/reports": "Reports & Analytics",
  "/announcement-manager": "Announcement Manager",
  "/website-settings": "Website Settings",
  "/settings": "Admin Settings"
};

let headerRefreshHandlerInstalled = false;

/**
 * Render admin header.
 */
export function renderHeader() {
  const currentPage = getStateValue("currentPage") || "/dashboard";
  const profile = getStateValue("adminProfile");

  const title = pageTitles[currentPage] || "Dashboard";
  const name = escapeHTML(profile?.name || "Administrator");

  return `
    <header class="admin-header">

      <div class="header-left">
        <div class="header-page-title">
          <h1>${title}</h1>
          <p>Little Genius / ${title}</p>
        </div>

      </div>

      <div class="header-actions">

        <button
          type="button"
          id="theme-toggle"
          class="header-icon-button"
          aria-label="Toggle theme"
          title="Toggle light and dark mode"
        >
          ${document.documentElement.dataset.theme === "dark" ? "☀" : "☾"}
        </button>
        <div class="header-admin">
          <div class="header-admin-avatar">
            ${name.charAt(0).toUpperCase()}
          </div>

          <span>${name}</span>
        </div>

        <button
          type="button"
          id="admin-logout"
          class="header-logout-button"
        >
          Logout
        </button>

      </div>

    </header>
  `;
}

/**
 * Initialize header interactions.
 */
export function initializeHeader() {
  if (!headerRefreshHandlerInstalled) {
    headerRefreshHandlerInstalled = true;
    document.addEventListener("lg:header-refresh", () => {
      const themeButton = document.getElementById("theme-toggle");
      if (themeButton) {
        themeButton.textContent = document.documentElement.dataset.theme === "dark" ? "☀" : "☾";
      }
      const profile = getStateValue("adminProfile");
      const name = profile?.name || "Administrator";
      const nameNode = document.querySelector(".header-admin span");
      const avatarNode = document.querySelector(".header-admin-avatar");
      if (nameNode) nameNode.textContent = name;
      if (avatarNode) avatarNode.textContent = name.charAt(0).toUpperCase();
    });
  }

  document.getElementById("theme-toggle")?.addEventListener(
    "click",
    async () => {
      const button = document.getElementById("theme-toggle");
      const currentTheme = document.documentElement.dataset.theme || "light";
      const nextTheme = currentTheme === "dark" ? "light" : "dark";
      const user = getCurrentUser();
      if (!user) return;
      button.disabled = true;
      try {
        await saveThemePreference(user.uid, nextTheme);
        notify.success("Theme Updated", `${nextTheme} mode enabled.`);
        document.dispatchEvent(new CustomEvent("lg:header-refresh"));
      } catch (error) {
        notify.error("Theme Update Failed", error?.message || "Unable to save your theme preference.");
      } finally {
        button.disabled = false;
      }
    }
  );

  document.getElementById("admin-logout")?.addEventListener(
    "click",
    async () => {
      const confirmed = window.confirm(
        "Are you sure you want to log out?"
      );

      if (!confirmed) return;

      try {
        await logoutAdmin();

        const { navigate } = await import("../core/router.js");
        await navigate("/login", { replace: true });

      } catch (error) {
        notify.error("Logout Failed", error.message);
      }
    }
  );
}

/**
 * Escape dynamic HTML.
 */
function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}
