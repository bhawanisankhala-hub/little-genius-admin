
/**
 * LITTLE GENIUS ADMIN PANEL
 * APPLICATION ENTRY POINT
 */

import {
  registerRoute,
  initializeRouter,
  setNavigationGuard,
  navigate,
  getCurrentRoute
} from "./core/router.js";

import {
  initializeTheme,
  setState,
  getStateValue
} from "./core/state.js";

import { renderLogin } from "./modules/login/login.js";
import { renderAnnouncementManager } from "./modules/announcement/announcement.js";
import { renderDashboard } from "./modules/dashboard/dashboard.js";
import { renderOrders } from "./modules/orders/orders.js";
import { renderOrderDetails } from "./modules/orders/order-details.js";
import { renderPayments, renderPaymentDetails } from "./modules/payments/payments.js";
import { renderCustomers } from "./modules/customers/customers.js";
import { renderCustomerDetails } from "./modules/customers/customer-details.js";
import { renderProducts } from "./modules/products/products.js";
import { renderAddProduct, renderEditProduct } from "./modules/products/add-product.js";
import { renderProductDetails } from "./modules/products/product-details.js";
import { renderCategories } from "./modules/categories/categories.js";
import {
  renderCouponDetails,
  renderCouponForm,
  renderCouponUsageHistory,
  renderCoupons
} from "./modules/coupons/coupons.js";
import { renderAdminLayout } from "./layouts/admin-layout.js";
import { renderReviews, renderReviewDetails } from "./modules/reviews/reviews.js";
import { renderMessages, renderMessageDetails } from "./modules/messages/messages.js";
import { renderReports } from "./modules/reports/reports.js";
import { renderAdminSettings } from "./modules/settings/settings.js";
import { renderWebsiteSettings } from "./modules/website-settings/website-settings.js";
import {
  restoreAdminSession,
  revalidateAdminSession,
  getCurrentUser
} from "./services/auth.js";

const app = document.getElementById("app");
let authGuardCheckCount = 0;

function renderLoading(message = "Loading Little Genius...") {
  app.innerHTML = `
    <div class="app-loading">
      <div class="app-loading-spinner"></div>
      <p>${message}</p>
    </div>
  `;
}

function renderPlaceholder(title, description) {
  app.innerHTML = `
    <main class="admin-content">
      <section class="page-header">
        <h1>${title}</h1>
        <p>${description}</p>
      </section>
    </main>
  `;
}

function restoreRenderedRouteHash(from) {
  const authenticatedFallback = getStateValue("currentPage");
  const routePath = from || authenticatedFallback || "/login";
  const normalizedPath = routePath.startsWith("/")
    ? routePath
    : `/${routePath}`;
  const targetUrl = `${window.location.pathname}${window.location.search}#${normalizedPath}`;

  if (window.location.hash !== `#${normalizedPath}`) {
    window.history.replaceState(
      window.history.state,
      "",
      targetUrl
    );
  }
}

function setupAuthGuard() {
  setNavigationGuard(async ({ from, to }) => {
    authGuardCheckCount += 1;
    let authCheck;
    try {
      authCheck = await revalidateAdminSession({ redirectOnRestore: false });
    } finally {
      authGuardCheckCount -= 1;
    }

    const isAuthenticated = getStateValue("isAuthenticated");

    if (to === "/login" && isAuthenticated) {
      if (authCheck === true) {
        queueMicrotask(() => {
          navigate("/dashboard", { replace: true });
        });
      } else if (authCheck === null) {
        restoreRenderedRouteHash(from);
      }

      if (authCheck !== false) return false;
    }

    if (to !== "/login" && (!isAuthenticated || authCheck !== true)) {
      if (!isAuthenticated || authCheck === false) {
        queueMicrotask(() => {
          navigate("/login", { replace: true });
        });
      } else {
        restoreRenderedRouteHash(from);
      }
      return false;
    }

    return true;
  });

  document.addEventListener("lg:admin-auth-revoked", () => {
    if (window.location.hash !== "#/login") {
      navigate("/login", { replace: true });
    }
  });

  document.addEventListener("lg:admin-session-restored", () => {
    if (authGuardCheckCount !== 0) return;

    const hashPath = window.location.hash.startsWith("#")
      ? window.location.hash.slice(1)
      : "";

    if (hashPath === "/login") {
      navigate("/dashboard", { replace: true });
    } else if (!getCurrentRoute()) {
      const resumePath = hashPath ||
        getStateValue("currentPage") ||
        "/dashboard";
      navigate(resumePath, { replace: true });
    }
  });
}

function setupRoutes() {
  registerRoute("/", {
    render: async () => {
      renderPlaceholder(
        "Welcome to Little Genius",
        "Preparing your Admin Panel..."
      );
    }
  });

  registerRoute("/login", {
    render: renderLogin
  });

  registerRoute("/dashboard", {
    render: async () => {
      setState({ currentPage: "/dashboard" });
      await renderAdminLayout(renderDashboard);
    }
  });

  registerRoute("/orders", {
    render: async () => {
      setState({ currentPage: "/orders" });
      await renderAdminLayout(renderOrders);
    }
  });

  registerRoute("/payments", {
    render: async () => {
      setState({ currentPage: "/payments" });
      await renderAdminLayout(renderPayments);
    }
  });

  registerRoute("/payments/:orderId", {
    render: async ({ params }) => {
      setState({ currentPage: "/payments" });
      await renderAdminLayout(() => renderPaymentDetails(params.orderId));
    }
  });

  registerRoute("/products", {
    render: async () => {
      setState({ currentPage: "/products" });
      await renderAdminLayout(renderProducts);
    }
  });

  registerRoute("/categories", {
    render: async () => {
      setState({ currentPage: "/categories" });
      await renderAdminLayout(renderCategories);
    }
  });

  registerRoute("/coupons", {
    render: async () => {
      setState({ currentPage: "/coupons" });
      await renderAdminLayout(renderCoupons);
    }
  });

  registerRoute("/coupons/new", {
    render: async () => {
      setState({ currentPage: "/coupons" });
      await renderAdminLayout(() => renderCouponForm());
    }
  });

  registerRoute("/coupons/:couponId/edit", {
    render: async ({ params }) => {
      setState({ currentPage: "/coupons" });
      await renderAdminLayout(() => renderCouponForm(params.couponId));
    }
  });

  registerRoute("/coupons/:couponId/usages", {
    render: async ({ params }) => {
      setState({ currentPage: "/coupons" });
      await renderAdminLayout(() => renderCouponUsageHistory(params.couponId));
    }
  });

  registerRoute("/coupons/:couponId", {
    render: async ({ params }) => {
      setState({ currentPage: "/coupons" });
      await renderAdminLayout(() => renderCouponDetails(params.couponId));
    }
  });

  registerRoute("/products/new", {
    render: async () => {
      setState({ currentPage: "/products" });
      await renderAdminLayout(renderAddProduct);
    }
  });

  registerRoute("/products/:productId/edit", {
    render: async ({ params }) => {
      setState({ currentPage: "/products" });
      await renderAdminLayout(() => renderEditProduct(params.productId));
    }
  });

  registerRoute("/products/:productId", {
    render: async ({ params }) => {
      setState({ currentPage: "/products" });
      await renderAdminLayout(() => renderProductDetails(params.productId));
    }
  });

  registerRoute("/orders/:orderId", {
    render: async ({ params }) => {
      setState({ currentPage: "/orders" });
      await renderAdminLayout(() =>
        renderOrderDetails(params.orderId)
      );
    }
  });

  registerRoute("/customers", {
    render: async () => {
      setState({ currentPage: "/customers" });
      await renderAdminLayout(renderCustomers);
    }
  });

  registerRoute("/customers/:customerId", {
    render: async ({ params }) => {
      setState({ currentPage: "/customers" });

      await renderAdminLayout(() =>
        renderCustomerDetails({ params })
      );
    }
  });

  registerRoute("/reviews", {
    render: async () => {
      setState({ currentPage: "/reviews" });
      await renderAdminLayout(renderReviews);
    }
  });

  registerRoute("/reviews/:reviewId", {
    render: async ({ params }) => {
      setState({ currentPage: "/reviews" });
      await renderAdminLayout(() => renderReviewDetails(params.reviewId));
    }
  });

  registerRoute("/messages", {
    render: async () => {
      setState({ currentPage: "/messages" });
      await renderAdminLayout(renderMessages);
    }
  });

  registerRoute("/messages/:messageId", {
    render: async ({ params }) => {
      setState({ currentPage: "/messages" });
      await renderAdminLayout(() => renderMessageDetails(params.messageId));
    }
  });

  registerRoute("/reports", {
    render: async () => {
      setState({ currentPage: "/reports" });
      await renderAdminLayout(renderReports);
    }
  });

  registerRoute("/announcement-manager", {
    render: async () => {
      setState({ currentPage: "/announcement-manager" });
      await renderAdminLayout(renderAnnouncementManager);
    }
  });

  registerRoute("/settings", {
    render: async () => {
      setState({ currentPage: "/settings" });
      await renderAdminLayout(renderAdminSettings);
    }
  });

  registerRoute("/website-settings", {
    render: async () => {
      setState({ currentPage: "/website-settings" });
      await renderAdminLayout(renderWebsiteSettings);
    }
  });

}

async function initializeApp() {
  try {
    renderLoading();
    initializeTheme();
    setupRoutes();
    await restoreAdminSession();
    setupAuthGuard();

    if (!window.location.hash) {
      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}${window.location.search}#/login`
      );
    }

    await initializeRouter();
  } catch (error) {
    console.error("Application initialization failed:", error);

    app.innerHTML = `
      <main class="admin-content">
        <h1>Something went wrong</h1>
        <p>Unable to start Little Genius Admin Panel.</p>
        <p>Please refresh the page and try again.</p>
      </main>
    `;
  }
}

initializeApp();
