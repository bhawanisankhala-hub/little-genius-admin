
/**
 * LITTLE GENIUS ADMIN PANEL
 * CUSTOMER DETAILS MODULE
 */

import {
  getCustomerDetails,
  getCustomerPurchaseHistory
} from "../../services/customers.js";
import { navigate } from "../../core/router.js";

const PAGE_SIZE = 10;

let currentCustomerId = null;
let currentPage = 1;
let customer = null;
let orders = [];
let hasMore = false;
let isLoading = false;
let customerRouteRequestId = 0;

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };

    return entities[char];
  });
}

function formatCurrency(amount = 0, currency = "INR") {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: currency || "INR",
    maximumFractionDigits: 2
  }).format(Number(amount) || 0);
}

function formatDate(value) {
  if (!value) return "—";

  let date;

  if (typeof value.toDate === "function") {
    date = value.toDate();
  } else if (typeof value === "object") {
    const seconds = value.seconds ?? value._seconds;

    if (typeof seconds === "number") {
      date = new Date(seconds * 1000);
    } else {
      return "—";
    }
  } else if (typeof value === "number") {
    date = new Date(
      value < 1000000000000 ? value * 1000 : value
    );
  } else {
    date = new Date(value);
  }

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function getInitials(name = "") {
  return String(name)
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("") || "C";
}

function renderOrderStatus(status = "") {
  const value = String(status || "Unknown");
  const className = value.toLowerCase().replace(/[^a-z0-9]+/g, "-");

  return `
    <span class="customer-order-status ${escapeHTML(className)}">
      ${escapeHTML(value)}
    </span>
  `;
}

function renderPurchaseRows() {
  if (!orders.length) {
    return `
      <tr>
        <td colspan="5" class="customers-empty">
          No successful purchases found.
        </td>
      </tr>
    `;
  }

  return orders.map((order) => {
    const orderId = escapeHTML(order.orderId || "");

    return `
      <tr>
        <td>
          <a
            href="#/orders/${encodeURIComponent(order.orderId || "")}"
            class="customer-order-link"
            data-order-id="${orderId}"
          >
            ${orderId || "—"}
          </a>
        </td>

<td>
          <strong>
            ${formatCurrency(order.totalAmount, order.currency)}
          </strong>
        </td>

        <td>
          ${renderOrderStatus(order.orderStatus)}
        </td>

        <td>
          ${escapeHTML(order.paymentStatus || "—")}
        </td>

        <td>
          ${formatDate(order.createdAt)}
        </td>
      </tr>
    `;
  }).join("");
}

function renderPage() {
  const container = document.getElementById("admin-page-content");

  if (!container) return;

  container.innerHTML = `
    <main class="customer-details-page">

      <div class="customer-details-topbar">
        <button
          type="button"
          class="btn-secondary"
          id="back-to-customers"
        >
          ← Back to Customers
        </button>
      </div>

      <header class="customer-details-header">
        <div>
          <h1 class="page-title">Customer Details</h1>
          <p class="page-description">
            View customer information and complete purchase history.
          </p>
        </div>
      </header>

      <section class="customer-details-profile" id="customer-profile">
        <div class="customers-loading">
          Loading customer information...
        </div>
      </section>

      <section class="customer-details-stats" id="customer-summary">
        <article class="customer-stat-card">
          <span>Total Orders</span>
          <h2>—</h2>
        </article>

        <article class="customer-stat-card">
          <span>Total Spent</span>
          <h2>—</h2>
        </article>

        <article class="customer-stat-card">
          <span>Last Order</span>
          <h2>—</h2>
        </article>
      </section>

      <section class="customer-information-section">
        <div class="customer-section-heading">
          <h2>Personal Information</h2>
        </div>

        <div class="customer-information-grid" id="customer-information">
          <p class="customers-loading">
            Loading information...
          </p>
        </div>
      </section>

      <section class="customer-purchase-section">
        <div class="customer-section-heading">
          <div>
            <h2>Purchase History</h2>
            <p id="customer-orders-count">
              Loading purchase history...
            </p>
          </div>
        </div>

        <div class="customers-table-wrapper">
          <table class="customers-table">
            <thead>
              <tr>
                <th>Order ID</th>                <th>Amount Paid</th>
                <th>Order Status</th>
                <th>Payment</th>
                <th>Order Date</th>
              </tr>
            </thead>

            <tbody id="customer-purchase-body">
              <tr>
                <td colspan="5" class="customers-loading">
                  Loading purchase history...
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="customers-pagination">
          <span id="customer-history-page">Page 1</span>

          <div>
            <button
              type="button"
              id="customer-history-previous"
              class="btn-secondary"
              disabled
            >
              Previous
            </button>

            <button
              type="button"
              id="customer-history-next"
              class="btn-secondary"
              disabled
            >
              Next
            </button>
          </div>
        </div>
      </section>

      <p
        id="customer-details-error"
        class="customers-error"
        role="alert"
        hidden
      ></p>

    </main>
  `;

  document
    .getElementById("back-to-customers")
    ?.addEventListener("click", () => navigate("/customers"));

  document
    .getElementById("customer-history-previous")
    ?.addEventListener("click", () => {
      if (currentPage > 1 && !isLoading) {
        currentPage--;
        loadPurchaseHistory();
      }
    });

  document
    .getElementById("customer-history-next")
    ?.addEventListener("click", () => {
      if (hasMore && !isLoading) {
        currentPage++;
        loadPurchaseHistory();
      }
    });

  document
    .getElementById("customer-purchase-body")
    ?.addEventListener("click", (event) => {
      const link = event.target.closest("[data-order-id]");

      if (!link) return;

      event.preventDefault();

      const orderId = link.dataset.orderId;

      if (orderId) {
        navigate(`/orders/${encodeURIComponent(orderId)}`);
      }
    });
}

function renderCustomerProfile(data) {
  const profile = document.getElementById("customer-profile");

  if (profile) {
    profile.innerHTML = `
      <div class="customer-details-identity">
        <div class="customer-details-avatar">
          ${escapeHTML(getInitials(data.name))}
        </div>

        <div>
          <h2>${escapeHTML(data.name || "Unnamed Customer")}</h2>
          <p>${escapeHTML(data.email || "—")}</p>
        </div>
      </div>

      <div class="customer-details-id">
        <span>Customer ID</span>
        <strong>${escapeHTML(data.customerId || currentCustomerId)}</strong>
      </div>
    `;
  }

  const summary = document.getElementById("customer-summary");

  if (summary) {
    summary.innerHTML = `
      <article class="customer-stat-card">
        <span>Total Orders</span>
        <h2>${Number(data.totalOrders) || 0}</h2>
      </article>

      <article class="customer-stat-card">
        <span>Total Spent</span>
        <h2>${formatCurrency(data.totalSpent)}</h2>
      </article>

      <article class="customer-stat-card">
        <span>Last Order</span>
        <h2>${formatDate(data.lastOrderAt)}</h2>
      </article>
    `;
  }

  const information = document.getElementById("customer-information");

  if (information) {
    information.innerHTML = `
      <div class="customer-information-item">
        <span>Full Name</span>
        <strong>${escapeHTML(data.name || "—")}</strong>
      </div>

      <div class="customer-information-item">
        <span>Email Address</span>
        <strong>${escapeHTML(data.email || "—")}</strong>
      </div>

      <div class="customer-information-item">
        <span>Phone Number</span>
        <strong>${escapeHTML(data.phone || "—")}</strong>
      </div>

      <div class="customer-information-item">
        <span>Customer Since</span>
        <strong>${formatDate(data.createdAt)}</strong>
      </div>

      <div class="customer-information-item">
        <span>Last Updated</span>
        <strong>${formatDate(data.updatedAt)}</strong>
      </div>
    `;
  }
}

function updatePurchaseHistory() {
  const body = document.getElementById("customer-purchase-body");

  if (body) {
    body.innerHTML = renderPurchaseRows();
  }

  const count = document.getElementById("customer-orders-count");

  if (count) {
    count.textContent =
      `${orders.length} successful purchases displayed`;
  }

  const pageInfo = document.getElementById("customer-history-page");
  const previous = document.getElementById("customer-history-previous");
  const next = document.getElementById("customer-history-next");

  if (pageInfo) pageInfo.textContent = `Page ${currentPage}`;
  if (previous) previous.disabled = currentPage <= 1 || isLoading;
  if (next) next.disabled = !hasMore || isLoading;
}

function showError(message) {
  const element = document.getElementById("customer-details-error");

  if (!element) return;

  element.textContent = message;
  element.hidden = false;
}

async function loadCustomerDetails(requestId) {
  const requestedCustomerId = currentCustomerId;

  try {
    const response = await getCustomerDetails(requestedCustomerId);

    if (requestId !== customerRouteRequestId) return;

    if (!response?.success) {
      throw new Error(
        response?.message || "Unable to retrieve customer details."
      );
    }

    const data = response.data || {};
    customer = data.customer || data;

    if (!customer || !customer.customerId) {
      throw new Error("Customer information was not found.");
    }

    renderCustomerProfile(customer);

  } catch (error) {
    if (requestId !== customerRouteRequestId) return;

    console.error("CUSTOMER DETAILS ERROR:", error);
    showError(error.message || "Unable to load customer details.");
  }
}

async function loadPurchaseHistory(requestId = customerRouteRequestId) {
  if (isLoading) return;

  const requestedCustomerId = currentCustomerId;
  const requestedPage = currentPage;
  isLoading = true;

  const body = document.getElementById("customer-purchase-body");

  if (body) {
    body.innerHTML = `
      <tr>
        <td colspan="5" class="customers-loading">
          Loading purchase history...
        </td>
      </tr>
    `;
  }

  try {
    const response = await getCustomerPurchaseHistory(
      requestedCustomerId,
      requestedPage,
      PAGE_SIZE
    );

    if (requestId !== customerRouteRequestId) return;

    if (!response?.success) {
      throw new Error(
        response?.message || "Unable to retrieve purchase history."
      );
    }

    const data = response.data || {};

    orders = Array.isArray(data.orders) ? data.orders : [];
    hasMore = Boolean(data.hasMore);

    updatePurchaseHistory();

  } catch (error) {
    if (requestId !== customerRouteRequestId) return;

    console.error("CUSTOMER PURCHASE HISTORY ERROR:", error);

    if (body) {
      body.innerHTML = `
        <tr>
          <td colspan="5" class="customers-empty">
            Unable to load purchase history.
          </td>
        </tr>
      `;
    }

    showError(error.message || "Unable to load purchase history.");

  } finally {
    if (requestId === customerRouteRequestId) {
      isLoading = false;
      updatePurchaseHistory();
    }
  }
}

export async function renderCustomerDetails({ params } = {}) {
  const requestId = ++customerRouteRequestId;
  currentCustomerId = params?.customerId || null;
  currentPage = 1;
  customer = null;
  orders = [];
  hasMore = false;
  isLoading = false;

  renderPage();

  if (!currentCustomerId) {
    showError("Customer ID is missing.");
    return;
  }

  await Promise.all([
    loadCustomerDetails(requestId),
    loadPurchaseHistory(requestId)
  ]);
}
