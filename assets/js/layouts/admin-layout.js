
/**
 * LITTLE GENIUS ADMIN PANEL
 * MAIN ADMIN LAYOUT
 */

import { renderSidebar } from "../components/sidebar.js";
import {
  renderHeader,
  initializeHeader
} from "../components/header.js";

/**
 * Render common admin layout.
 */
export async function renderAdminLayout(pageRenderer) {
  const app = document.getElementById("app");

  app.innerHTML = `
    <div class="admin-app">

      ${renderSidebar()}

      <div class="admin-main">

        ${renderHeader()}

        <div
          class="admin-content"
          id="admin-page-content"
        ></div>

      </div>

    </div>
  `;

  // Initialize header controls
  initializeHeader();

  // Render requested page inside the layout
  if (typeof pageRenderer === "function") {
    await pageRenderer();
  }
}
