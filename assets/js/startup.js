try {
  const savedTheme = localStorage.getItem("lg-admin-theme");
  const theme = ["light", "dark", "system"].includes(savedTheme) ? savedTheme : "light";
  const effectiveTheme = theme === "system"
    ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : theme;
  document.documentElement.setAttribute("data-theme", effectiveTheme);
} catch { /* Use the default theme when storage is unavailable. */ }

(() => {
  const app = document.getElementById("app");
  let ready = false, failureShown = false;
  const timer = setTimeout(() => {
    if (!ready && !failureShown) window.__lgShowStartupFailure("Startup is taking longer than expected. Check your connection and retry.");
  }, 20000);
  window.__lgShowStartupFailure = (message) => {
    if (ready) return;
    failureShown = true;
    app.innerHTML = `<main class="admin-content" role="alert"><section class="page-header"><h1>Admin Panel could not start</h1><p id="startup-error-message"></p><button class="btn-primary" id="startup-retry" type="button">Retry</button></section></main>`;
    app.querySelector("#startup-error-message").textContent = message;
    app.querySelector("#startup-retry").addEventListener("click", () => window.location.reload());
  };
  window.__lgMarkAppReady = () => { ready = true; clearTimeout(timer); };
  window.addEventListener("error", (event) => {
    if (ready) return;
    if (event.target instanceof HTMLScriptElement && event.target.type === "module") window.__lgShowStartupFailure("A required application module could not load. Check the connection and retry.");
    else if (event.filename?.includes("/assets/js/")) window.__lgShowStartupFailure(event.message || "An application script failed during startup.");
  }, true);
  window.addEventListener("unhandledrejection", (event) => { if (!ready) window.__lgShowStartupFailure(event.reason?.message || "An initialization request failed."); });
})();

const localFirebase = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
  && !window.__LG_ADMIN_API_URL__;
if (localFirebase) document.getElementById("commerce-styles").disabled = true;
import(localFirebase ? "./app.js" : "./commerce-app.js").catch(error => {
  window.__lgShowStartupFailure(error.message);
});
