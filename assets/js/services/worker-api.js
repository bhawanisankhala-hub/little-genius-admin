const loopback = host => ["localhost", "127.0.0.1", "[::1]"].includes(host);
async function firebase() {
  const [{ auth, authPersistence }, sdk] = await Promise.all([
    import("../core/firebase.js"),
    import("https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js")
  ]);
  await authPersistence;
  await auth.authStateReady();
  return { auth, sdk };
}

function apiBase() {
  const configured = window.__LG_ADMIN_API_URL__;
  const local = loopback(location.hostname);
  const defaultHostedApi = location.hostname === "bhawanisankhala-hub.github.io"
    ? "https://little-genius-delivery-production.bhawanisankhala346.workers.dev"
    : location.origin;
  if (local && !configured) {
    throw new Error("Firebase Admin Worker is not configured. Set window.__LG_ADMIN_API_URL__ before loading the panel.");
  }
  const url = new URL(configured || defaultHostedApi);
  const localWorker = local && url.origin === "http://127.0.0.1:8787";
  if (url.username || url.password || (!localWorker && url.protocol !== "https:")) {
    throw new Error("Admin API must use the configured secure Worker origin.");
  }
  return url.origin;
}
async function requestApi(path, options = {}, retryUser = null, base = apiBase()) {
  if (!/^\/admin\/[a-z]+(?:-[a-z]+)*(?:\/[A-Za-z0-9_-]+)*(?:\?[^#]*)?$/.test(path)) throw new Error("Invalid admin route.");
  const method = String(options.method || "GET").toUpperCase();
  const headers = new Headers(options.headers || {});
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  const { auth } = await firebase();
  const user = auth.currentUser;
  try {
    if (!user || (retryUser && user !== retryUser)) throw new Error("Session changed.");
    headers.set("Authorization", "Bearer " + await user.getIdToken(Boolean(retryUser)));
    if (auth.currentUser !== user) throw new Error("Session changed.");
  } catch {
    document.dispatchEvent(new Event("lg:admin-session-expired"));
    throw new Error("Sign in to continue.");
  }
  let response;
  try {
    response = await fetch(`${base}${path}`, { ...options, method, headers, credentials: "omit",
      body: options.body === undefined ? undefined : JSON.stringify(options.body), cache: "no-store", redirect: "error" });
  } catch {
    throw new Error("Could not reach the configured Admin Worker.");
  }
  if (response.status === 401 && !retryUser) return requestApi(path, options, user, base);
  const data = await response.json().catch(() => null);
  if (!data) throw new Error("Invalid Admin Worker response. Check the API origin.");
  if (response.status === 403 && data.error !== "Permission denied.") document.dispatchEvent(new Event("lg:admin-session-expired"));
  if (!response.ok) {
    if (response.status === 401) document.dispatchEvent(new Event("lg:admin-session-expired"));
    throw new Error(data.error || `Request failed (${response.status}).`);
  }
  if (path === "/admin/session" && (data.user?.id !== user.uid || data.user?.role !== "admin" || !Array.isArray(data.user?.permissions))) {
    throw new Error("Invalid Firebase Admin Worker session.");
  }
  return data;
}
export function api(path, options = {}, retryUser = null) {
  return requestApi(path, options, retryUser, apiBase());
}
export function apiAt(baseUrl, path, options = {}) {
  let base;
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error();
    base = url.origin;
  } catch {
    throw new Error("Admin API must use a valid secure Worker origin.");
  }
  return requestApi(path, options, null, base);
}
export async function signIn(email, password) {
  apiBase();
  const { auth, sdk } = await firebase();
  await sdk.signInWithEmailAndPassword(auth, email.trim(), password);
  try { return await api("/admin/session"); }
  catch (error) { await sdk.signOut(auth); throw error; }
}
export async function signOut() {
  const { auth, sdk } = await firebase();
  return sdk.signOut(auth);
}
