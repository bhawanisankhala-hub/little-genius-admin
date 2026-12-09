
/**
 * LITTLE GENIUS ADMIN PANEL
 * SPA ROUTER
 */

const routes = new Map();

let currentRoute = null;
let navigationGuard = null;
let routeLeaveGuard = null;
const additionalRouteLeaveGuards = new Set();
let navigationSequence = 0;

const normalizePath = (path) => {
  const cleanPath = String(path || "/")
    .split("?")[0]
    .replace(/\/+$/, "");

  return cleanPath || "/";
};

/**
 * Register application routes.
 */
export function registerRoute(path, config) {
  const normalizedPath = normalizePath(path);

  if (!config || typeof config.render !== "function") {
    throw new Error(`Invalid route configuration: ${normalizedPath}`);
  }

  routes.set(normalizedPath, config);
}

/**
 * Find a matching route and extract dynamic parameters.
 */
function matchRoute(path) {
  const normalizedPath = normalizePath(path);

  // Exact route match
  if (routes.has(normalizedPath)) {
    return {
      route: routes.get(normalizedPath),
      params: {}
    };
  }

  const requestedSegments = normalizedPath.split("/").filter(Boolean);

  for (const [pattern, route] of routes.entries()) {
    const patternSegments = pattern.split("/").filter(Boolean);

    if (patternSegments.length !== requestedSegments.length) {
      continue;
    }

    const params = {};
    let matches = true;

    for (let i = 0; i < patternSegments.length; i++) {
      const patternSegment = patternSegments[i];
      const requestedSegment = requestedSegments[i];

      if (patternSegment.startsWith(":")) {
        const paramName = patternSegment.slice(1);
        params[paramName] = decodeURIComponent(requestedSegment);
      } else if (patternSegment !== requestedSegment) {
        matches = false;
        break;
      }
    }

    if (matches) {
      return { route, params };
    }
  }

  return null;
}

/**
 * Register a navigation guard.
 */
export function setNavigationGuard(guard) {
  navigationGuard = guard;
}

/** Register an optional module guard for unsaved work before route changes. */
export function setRouteLeaveGuard(guard) {
  routeLeaveGuard = typeof guard === "function" ? guard : null;
}

/** Add a route leave check without replacing a module's existing guard. */
export function addRouteLeaveGuard(guard) {
  if (typeof guard !== "function") {
    throw new Error("Route leave guard must be a function.");
  }
  additionalRouteLeaveGuards.add(guard);
  return () => additionalRouteLeaveGuards.delete(guard);
}

/**
 * Get current route.
 */
export function getCurrentRoute() {
  return currentRoute;
}

/**
 * Navigate to another page.
 */
export async function navigate(path, options = {}) {
  const targetPath = normalizePath(path);
  const match = matchRoute(targetPath);

  if (!match) {
    console.warn(`Route not found: ${targetPath}`);
    return false;
  }

  const { route, params } = match;

  const leaveGuards = [routeLeaveGuard, ...additionalRouteLeaveGuards].filter(Boolean);
  for (const guard of leaveGuards) {
    const allowed = await guard({ from: currentRoute, to: targetPath });
    if (allowed === false) return false;
  }

  if (navigationGuard) {
    const allowed = await navigationGuard({
      from: currentRoute,
      to: targetPath,
      route,
      params
    });

    if (allowed === false) {
      return false;
    }
  }

  const navigationId = ++navigationSequence;
  try {
    document.dispatchEvent(new CustomEvent("lg:route-start", {
      detail: { path: targetPath, route, params }
    }));
    await route.render({
      params,
      path: targetPath
    });

    if (navigationId !== navigationSequence) return false;

    currentRoute = targetPath;

    if (!options.replace) {
      window.history.pushState({}, "", `#${targetPath}`);
    } else {
      window.history.replaceState({}, "", `#${targetPath}`);
    }

    document.dispatchEvent(
      new CustomEvent("lg:route-changed", {
        detail: {
          path: targetPath,
          route,
          params
        }
      })
    );

    return true;

  } catch (error) {
    console.error("Navigation failed:", error);

    document.dispatchEvent(
      new CustomEvent("lg:route-error", {
        detail: {
          path: targetPath,
          error
        }
      })
    );

    return false;
  }
}

/**
 * Resolve the current browser URL.
 */
export async function resolveRoute() {
  const hash = window.location.hash;

  const path = normalizePath(
    hash.startsWith("#") ? hash.slice(1) : "/"
  );

  return navigate(path, { replace: true });
}

/**
 * Initialize SPA routing.
 */
export function initializeRouter() {
  window.addEventListener("popstate", resolveRoute);

  window.addEventListener("hashchange", () => {
    if (
      normalizePath(window.location.hash.slice(1)) !== currentRoute
    ) {
      resolveRoute();
    }
  });

  document.addEventListener("click", (event) => {
    const link = event.target.closest("[data-link]");

    if (!link) return;

    const target = link.getAttribute("href");

    if (!target || !target.startsWith("#")) return;

    event.preventDefault();

    navigate(target.slice(1));
  });

  return resolveRoute();
}
