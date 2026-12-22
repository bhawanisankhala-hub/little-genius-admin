
/**
 * LITTLE GENIUS ADMIN PANEL
 * ADMIN LOGIN PAGE
 */

import { loginAdmin } from "../../services/auth.js";
import { notify } from "../../services/notifications.js";

export async function renderLogin() {
  const app = document.getElementById("app");

  app.innerHTML = `
    <main class="login-page">
      <section class="login-card">

        <div class="login-brand">
          <div class="login-brand-icon">LG</div>
          <h1>Little Genius</h1>
          <p>ADMINISTRATION PORTAL</p>
        </div>

        <div class="login-heading">
          <h2>Welcome Back!</h2>
          <p>Sign in to manage your store.</p>
        </div>

        <form id="admin-login-form">

          <div class="form-group">
            <label for="admin-email">Email Address</label>
            <input
              type="email"
              id="admin-email"
              name="email"
              placeholder="Enter your admin email"
              autocomplete="username"
              required
            >
          </div>

          <div class="form-group">
            <label for="admin-password">Password</label>

            <div class="password-field">
              <input
                type="password"
                id="admin-password"
                name="password"
                placeholder="Enter your password"
                autocomplete="current-password"
                required
              >

              <button
                type="button"
                id="toggle-password"
                class="password-toggle"
                aria-label="Show password"
              >
                Show
              </button>
            </div>
          </div>

          <button
            type="submit"
            id="login-submit"
            class="btn btn-primary login-submit"
          >
            <span id="login-button-text">Sign In</span>
          </button>

          <p
            id="login-error"
            class="login-error"
            role="alert"
            hidden
          ></p>

        </form>

        <div class="login-footer">
          <span>Secure Admin Access</span>
          <span>Little Genius © 2026</span>
        </div>

      </section>
    </main>
  `;

  const form = document.getElementById("admin-login-form");
  const passwordInput = document.getElementById("admin-password");
  const toggleButton = document.getElementById("toggle-password");
  const submitButton = document.getElementById("login-submit");
  const buttonText = document.getElementById("login-button-text");
  const errorElement = document.getElementById("login-error");

  // Show or hide password
  toggleButton.addEventListener("click", () => {
    const isPassword = passwordInput.type === "password";

    passwordInput.type = isPassword ? "text" : "password";

    toggleButton.textContent = isPassword ? "Hide" : "Show";

    toggleButton.setAttribute(
      "aria-label",
      isPassword ? "Hide password" : "Show password"
    );
  });

  // Admin login submission
  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    errorElement.hidden = true;
    submitButton.disabled = true;
    buttonText.textContent = "Signing In...";

    const email = document.getElementById("admin-email").value.trim();
    const password = passwordInput.value;

    try {
      await loginAdmin(email, password);

      const { navigate } = await import("../../core/router.js");
      if (!await navigate("/dashboard")) {
        throw new Error("Could not verify dashboard access. Please try again.");
      }

      notify.success(
        "Login Successful",
        "Welcome to Little Genius Admin Panel."
      );

    } catch (error) {
      errorElement.textContent = error.message;
      errorElement.hidden = false;

      submitButton.disabled = false;
      buttonText.textContent = "Sign In";
    }
  });
}
