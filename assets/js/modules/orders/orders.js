
/**
 * LITTLE GENIUS ADMIN PANEL
 * ORDERS MODULE
 */

import { getOrdersPage } from "../../services/orders.js";
import { formatAdminDate } from "../../services/admin-settings.js";
import { navigate } from "../../core/router.js";

const PAGE_SIZE = 20;

const STATUS_OPTIONS = {
  orderStatus: ["Pending", "Confirmed", "Completed", "Cancelled"],
  paymentStatus: ["Pending", "Success", "Failed"],
  downloadStatus: [
    "Not Available",
    "Available",
    "Partially Downloaded",
    "Fully Downloaded",
    "Expired"
  ]
};

let orders = [];
let hasMoreOrders = false;
let pageCursors = [null];
let currentPageIndex = 0;
let selectedOrders = new Set();
let isLoading = false;
let requestSequence = 0;

const escapeHTML = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);

const formatCurrency = (amount, currency = "INR") =>
  amount === null || amount === undefined || amount === "" || !Number.isFinite(Number(amount))
    ? "—"
    : new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency,
        maximumFractionDigits: 2
      }).format(Number(amount));

const formatDate = (value) => {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return formatAdminDate(date, { includeTime: true });
};

function getErrorMessage(error) {
  if (error?.code === "permission-denied") {
    return "You do not have permission to read these orders. Confirm your admin access and try again.";
  }
  if (["unavailable", "deadline-exceeded", "network-request-failed"].includes(error?.code)) {
    return "A network error prevented the orders from loading. Check your connection and retry.";
  }
  if (error?.code === "failed-precondition") {
    return "This order query is unavailable because a required Firestore index is not ready.";
  }
  return error?.message || "Unable to load orders. Please retry.";
}

function statusClass(value) {
  const normalized = String(value || "").toLowerCase();

  if (["success", "completed", "confirmed", "available"].includes(normalized)) {
    return "success";
  }

  if (["failed", "cancelled", "expired"].includes(normalized)) {
    return "danger";
  }

  if (normalized === "pending") return "warning";

  return "neutral";
}

function getFilters() {
  const root = document.getElementById("admin-page-content");

  return {
    orderStatus: root.querySelector("#order-status-filter").value,
    paymentStatus: root.querySelector("#payment-status-filter").value,
    downloadStatus: root.querySelector("#download-status-filter").value,
    productId: root.querySelector("#product-id-filter").value.trim(),
    startDate: root.querySelector("#start-date-filter").value,
    endDate: root.querySelector("#end-date-filter").value
  };
}

function getSearch() {
  return document
    .getElementById("order-search")
    .value.trim();
}

function getSort() {
  const root = document.getElementById("admin-page-content");

  return {
    sortBy: root.querySelector("#order-sort").value,
    sortDirection: root.querySelector("#sort-direction").value
  };
}

function renderStatus(value) {
  return `
    <span class="order-status-badge ${statusClass(value)}">
      ${escapeHTML(value || "Unknown")}
    </span>
  `;
}

function renderOrderRow(order) {
  const id = escapeHTML(order.orderId);
  const encodedId = encodeURIComponent(order.orderId || "");
  const customer = order.customerDetails || {};
  const products = Array.isArray(order.products)
    ? order.products.filter((product) => product && typeof product === "object")
    : [];

  const isSelected = selectedOrders.has(order.orderId);

  return `
    <tr>
      <td>
        <input
          type="checkbox"
          class="order-select"
          data-order-id="${id}"
          ${isSelected ? "checked" : ""}
          aria-label="Select order ${id}"
        >
      </td>

      <td>
        <a
          href="#/orders/${encodedId}"
          class="order-id-link"
          data-order-id="${id}"
          aria-label="View order ${id} details"
        >
          <strong class="order-id">${id}</strong>
        </a>
      </td>

      <td>
        <div class="order-customer">
          <strong>${escapeHTML(customer.name || "—")}</strong>
          <span>${escapeHTML(customer.email || "—")}</span>
        </div>
      </td>

      <td>${escapeHTML(formatDate(order.createdAt))}</td>

      <td>${products.length}</td>

      <td>
        <strong>${escapeHTML(
          formatCurrency(order.totalAmount, order.currency)
        )}</strong>
      </td>

      <td>${renderStatus(order.orderStatus)}</td>

      <td>${renderStatus(order.paymentStatus)}</td>

      <td>${renderStatus(order.downloadStatus)}</td>
    </tr>
  `;
}

function renderTable(root = document.getElementById("admin-page-content")) {
  if (!root) return;
  const tableBody = root.querySelector("#orders-table-body");
  if (!tableBody) return;

  if (!orders.length) {
    tableBody.innerHTML = `
      <tr>
        <td colspan="9" class="orders-empty">
          No orders found.
        </td>
      </tr>
    `;
  } else {
    tableBody.innerHTML = orders.map(renderOrderRow).join("");
  }

  root.querySelector("#orders-count").textContent =
    `${orders.length} orders on this page`;

  root.querySelector("#selected-count").textContent =
    `${selectedOrders.size} selected`;

  root.querySelector("#export-selected").disabled =
    selectedOrders.size === 0;

  root.querySelector("#select-all-orders").checked =
    orders.length > 0 &&
    orders.every((order) => selectedOrders.has(order.orderId));

  root.querySelector("#previous-page").disabled =
    currentPageIndex === 0 || isLoading;

  root.querySelector("#next-page").disabled =
    !hasMoreOrders || isLoading;

  root.querySelector("#page-number").textContent =
    `Page ${currentPageIndex + 1}`;
}

async function loadOrders() {
  const root = document.getElementById("admin-page-content");

  if (!root) return;

  const pageView = root.querySelector(".orders-page");
  if (!pageView) return;
  const requestId = ++requestSequence;
  const isCurrentRequest = () =>
    requestId === requestSequence && root.contains(pageView);

  isLoading = true;

  root.querySelector("#orders-loading").hidden = false;
  root.querySelector("#orders-error").hidden = true;

  renderTable(root);

  try {
    const filters = getFilters();
    const sorting = getSort();
    const result = await getOrdersPage({
      search: getSearch(),
      filters,
      pageSize: PAGE_SIZE,
      cursor: pageCursors[currentPageIndex],
      ...sorting
    });

    if (!isCurrentRequest()) return;
    orders = result.orders;
    hasMoreOrders = result.hasMore;
    pageCursors[currentPageIndex + 1] = result.nextCursor;

    selectedOrders.clear();

  } catch (error) {
    if (!isCurrentRequest()) return;
    console.error("Orders loading failed:", error);

    orders = [];
    hasMoreOrders = false;
    selectedOrders.clear();

    root.querySelector("#orders-error-message").textContent =
      getErrorMessage(error);
    root.querySelector("#orders-error").hidden = false;

  } finally {
    if (!isCurrentRequest()) return;
    isLoading = false;

    root.querySelector("#orders-loading").hidden = true;

    renderTable(root);
  }
}

function resetPagination() {
  pageCursors = [null];
  currentPageIndex = 0;
  hasMoreOrders = false;
  selectedOrders.clear();
}

function syncSortConstraints(root) {
  const filters = getFilters();
  const filtered = Boolean(
    filters.orderStatus || filters.paymentStatus || filters.downloadStatus ||
    filters.productId || filters.startDate || filters.endDate
  );
  const sortSelect = root.querySelector("#order-sort");
  [...sortSelect.options]
    .filter((option) => option.value !== "createdAt")
    .forEach((option) => { option.disabled = filtered; });

  root.querySelector("#sort-filter-note").hidden = !filtered;
  if (filtered && sortSelect.value !== "createdAt") {
    sortSelect.value = "createdAt";
  }
}

function exportSelectedOrders() {
  const selected = orders.filter((order) =>
    selectedOrders.has(order.orderId)
  );

  if (!selected.length) return;

  const columns = [
    "Order ID",
    "Customer Name",
    "Customer Email",
    "Customer Phone",
    "Order Date",
    "Products",
    "Subtotal",
    "Discount",
    "Total Amount",
    "Currency",
    "Order Status",
    "Payment Status",
    "Download Status",
    "Payment ID"
  ];

  const rows = selected.map((order) => {
    const customer = order.customerDetails || {};

    return [
      order.orderId,
      customer.name,
      customer.email,
      customer.phone,
      order.createdAt,
      (Array.isArray(order.products) ? order.products : [])
        .filter((product) => product && typeof product === "object")
        .map((product) => `${product.name || "—"} x ${product.quantity ?? "—"}`)
        .join("; "),
      order.subtotal,
      order.discountAmount,
      order.totalAmount,
      order.currency,
      order.orderStatus,
      order.paymentStatus,
      order.downloadStatus,
      order.paymentId
    ];
  });

  const csvEscape = (value) =>
    `"${String(value ?? "").replace(/"/g, '""')}"`;

  const csv = [
    columns,
    ...rows
  ].map((row) => row.map(csvEscape).join(",")).join("\r\n");

  const blob = new Blob(
    ["\uFEFF" + csv],
    { type: "text/csv;charset=utf-8;" }
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = "little-genius-orders.csv";
  link.click();

  URL.revokeObjectURL(url);
}

function renderFilters() {
  return `
    <section class="orders-filter-panel">

      <div class="orders-filter-grid">

        <label>
          Order Status
          <select id="order-status-filter">
            <option value="">All statuses</option>
            ${STATUS_OPTIONS.orderStatus.map((value) =>
              `<option value="${value}">${value}</option>`
            ).join("")}
          </select>
        </label>

        <label>
          Payment Status
          <select id="payment-status-filter">
            <option value="">All statuses</option>
            ${STATUS_OPTIONS.paymentStatus.map((value) =>
              `<option value="${value}">${value}</option>`
            ).join("")}
          </select>
        </label>

        <label>
          Download Status
          <select id="download-status-filter">
            <option value="">All statuses</option>
            ${STATUS_OPTIONS.downloadStatus.map((value) =>
              `<option value="${value}">${value}</option>`
            ).join("")}
          </select>
        </label>

        <label>
          Product ID
          <input
            type="text"
            id="product-id-filter"
            placeholder="Enter product ID"
          >
        </label>

        <label>
          Start Date
          <input type="date" id="start-date-filter">
        </label>

        <label>
          End Date
          <input type="date" id="end-date-filter">
        </label>

      </div>

      <div class="orders-filter-actions">
        <button type="button" id="apply-filters" class="btn-primary">
          Apply Filters
        </button>

        <button type="button" id="reset-filters" class="btn-secondary">
          Reset Filters
        </button>
      </div>

    </section>
  `;
}

function bindEvents() {
  const root = document.getElementById("admin-page-content");
  const page = root.querySelector(".orders-page");

  root.querySelector("#orders-search-form")
    .addEventListener("submit", (event) => {
      event.preventDefault();
      resetPagination();
      loadOrders();
    });

  root.querySelector("#apply-filters")
    .addEventListener("click", () => {
      syncSortConstraints(root);
      resetPagination();
      loadOrders();
    });

  root.querySelector("#retry-orders")
    .addEventListener("click", () => loadOrders());

  root.querySelector("#reset-filters")
    .addEventListener("click", () => {
      root.querySelectorAll(
        ".orders-filter-grid input, .orders-filter-grid select"
      ).forEach((element) => {
        element.value = "";
      });

      syncSortConstraints(root);
      resetPagination();
      loadOrders();
    });

  root.querySelector(".orders-filter-grid")
    .addEventListener("change", () => syncSortConstraints(root));

  root.querySelector("#order-sort")
    .addEventListener("change", () => {
      resetPagination();
      loadOrders();
    });

  root.querySelector("#sort-direction")
    .addEventListener("change", () => {
      resetPagination();
      loadOrders();
    });

  root.querySelector("#select-all-orders")
    .addEventListener("change", (event) => {
      orders.forEach((order) => {
        if (event.target.checked) {
          selectedOrders.add(order.orderId);
        } else {
          selectedOrders.delete(order.orderId);
        }
      });

      renderTable(root);
    });

  page.addEventListener("change", (event) => {
    if (!event.target.matches(".order-select")) return;

    const orderId = event.target.dataset.orderId;

    if (event.target.checked) {
      selectedOrders.add(orderId);
    } else {
      selectedOrders.delete(orderId);
    }

    renderTable(root);
  });

  root.querySelector("#export-selected")
    .addEventListener("click", exportSelectedOrders);

  root.querySelector("#refresh-orders")
    .addEventListener("click", () => loadOrders());

  root.querySelector("#next-page")
    .addEventListener("click", () => {
      if (!hasMoreOrders || isLoading) return;

      currentPageIndex++;

      loadOrders();
    });

  root.querySelector("#previous-page")
    .addEventListener("click", () => {
      if (currentPageIndex === 0 || isLoading) return;

      currentPageIndex--;
      loadOrders();
    });
}

/**
 * Render Orders List page.
 */
export async function renderOrders() {
  const root = document.getElementById("admin-page-content");

  if (!root) {
    throw new Error("Admin page content container not found.");
  }

  root.innerHTML = `
    <section class="orders-page">

      <div class="page-header">
        <div>
          <h1 class="page-title">Orders</h1>
          <p class="page-description">
            Manage and track all customer orders.
          </p>
        </div>

        <button
          type="button"
          id="refresh-orders"
          class="btn-secondary"
        >
          ↻ Refresh
        </button>
      </div>

      <section class="orders-toolbar">

        <form id="orders-search-form" class="orders-search-form">
          <input
            type="search"
            id="order-search"
            placeholder="Search by exact Order ID..."
            aria-label="Search by Order ID"
          >

          <button type="submit" class="btn-primary">
            Search
          </button>
        </form>

        <div class="orders-sorting">
          <label>
            Sort By
            <select id="order-sort">
              <option value="createdAt">Order Date</option>
              <option value="totalAmount">Total Amount</option>
              <option value="orderId">Order ID</option>
            </select>
          </label>

          <label>
            Direction
            <select id="sort-direction">
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </label>
        </div>

        <p id="sort-filter-note" class="orders-sort-note" hidden>
          Filtered orders are sorted by order date to keep pagination complete.
        </p>

      </section>

      ${renderFilters()}

      <section class="orders-table-section">

        <div class="orders-table-header">
          <div>
            <h2>All Orders</h2>
            <p id="orders-count">Loading orders...</p>
          </div>

          <div class="orders-bulk-actions">
            <span id="selected-count">0 selected</span>

            <button
              type="button"
              id="export-selected"
              class="btn-secondary"
              disabled
            >
              Export Selected CSV
            </button>
          </div>
        </div>

        <p id="orders-loading" role="status" aria-live="polite" hidden>Loading orders...</p>
        <div id="orders-error" class="orders-error" role="alert" hidden>
          <span id="orders-error-message"></span>
          <button type="button" id="retry-orders" class="btn-secondary">Retry</button>
        </div>

        <div class="orders-table-wrapper">
          <table class="orders-table">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    id="select-all-orders"
                    aria-label="Select all orders on this page"
                  >
                </th>
                <th>Order ID</th>
                <th>Customer</th>
                <th>Date</th>
                <th>Items</th>
                <th>Total</th>
                <th>Order Status</th>
                <th>Payment</th>
                <th>Download</th>
              </tr>
            </thead>

            <tbody id="orders-table-body"></tbody>
          </table>
        </div>

        <div class="orders-pagination">
          <button
            type="button"
            id="previous-page"
            class="btn-secondary"
            disabled
          >
            Previous
          </button>

          <span id="page-number">Page 1</span>

          <button
            type="button"
            id="next-page"
            class="btn-secondary"
            disabled
          >
            Next
          </button>
        </div>

      </section>

    </section>
  `;

  resetPagination();
  isLoading = false;
  syncSortConstraints(root);
  bindEvents();
  await loadOrders();
}
