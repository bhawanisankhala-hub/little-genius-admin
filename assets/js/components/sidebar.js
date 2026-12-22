
/**
 * LITTLE GENIUS ADMIN PANEL
 * SIDEBAR COMPONENT
 */

import { getStateValue } from "../core/state.js";

const menuGroups = [
  {
    title: "OVERVIEW",
    items: [
      { label: "Dashboard", icon: "▦", path: "/dashboard" }
    ]
  },
  {
    title: "STORE MANAGEMENT",
    items: [
      { label: "Orders", icon: "▣", path: "/orders" },
      { label: "Customers", icon: "♙", path: "/customers" },
      { label: "Payments", icon: "₹", path: "/payments" },
      { label: "Products", icon: "P", path: "/products" },
      { label: "Coupons", icon: "%", path: "/coupons" },
      { label: "Categories", icon: "C", path: "/categories" },
    ]
  },
  {
    title: "CUSTOMER EXPERIENCE",
    items: [
      { label: "Messages", icon: "M", path: "/messages" },
      { label: "Reviews", icon: "R", path: "/reviews" }
    ]
  },
  {
    title: "INSIGHTS & SETTINGS",
    items: [
      { label: "Reports & Analytics", icon: "▥", path: "/reports" },
      { label: "Announcement Manager", icon: "▤", path: "/announcement-manager" },
      { label: "Website Settings", icon: "⌕", path: "/website-settings" },
      { label: "Admin Settings", icon: "☷", path: "/settings" },
    ]
  }
];

/**
 * Render sidebar navigation.
 */
export function renderSidebar() {
  const profile = getStateValue("adminProfile");
  const currentPage = getStateValue("currentPage") || "/dashboard";

  const adminName = escapeHTML(profile?.name || "Administrator");
  const adminRole = escapeHTML(profile?.role || "Admin");

  const groupsHTML = menuGroups.map((group) => `
    <div class="sidebar-group">
      <p class="sidebar-group-title">${group.title}</p>

      ${group.items.map((item) => `
        <a
          href="#${item.path}"
          data-link
          class="sidebar-link ${currentPage === item.path ? "active" : ""}"
          aria-label="${item.label}"
        >
          <span class="sidebar-link-icon">${item.icon}</span>
          <span class="sidebar-link-label">${item.label}</span>
        </a>
      `).join("")}
    </div>
  `).join("");

  return `
    <aside class="admin-sidebar" id="admin-sidebar">

      <div class="sidebar-brand">
        <div class="sidebar-brand-icon">LG</div>

        <div class="sidebar-brand-text">
          <strong>Little Genius</strong>
          <span>ADMIN PANEL</span>
        </div>
        </div>

      <nav class="sidebar-navigation" aria-label="Main navigation">
        ${groupsHTML}
      </nav>

      <div class="sidebar-profile">
        <div class="sidebar-avatar">
          ${adminName.charAt(0).toUpperCase()}
        </div>

        <div class="sidebar-profile-info">
          <strong>${adminName}</strong>
          <span>${adminRole}</span>
        </div>
      </div>

    </aside>
  `;
}

/**
 * Escape dynamic text before rendering.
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
