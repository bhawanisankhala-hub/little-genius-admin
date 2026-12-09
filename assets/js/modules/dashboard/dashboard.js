/**
 * LITTLE GENIUS ADMIN PANEL
 * DASHBOARD MODULE
 */

import { getStateValue } from "../../core/state.js";
import { formatAdminDate } from "../../services/admin-settings.js";
import {
  getDashboardChartData,
  getDashboardCustomerCount,
  getDashboardDateBounds,
  getDashboardDateMetrics,
  getDashboardLatestOrders,
  getDashboardProductCounts,
  getDashboardTodayRevenue,
  getDashboardTopProducts
} from "../../services/dashboard.js";

const DATE_FILTERS = [
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["7days", "Last 7 Days"],
  ["30days", "Last 30 Days"],
  ["thisMonth", "This Month"],
  ["lastMonth", "Last Month"],
  ["thisYear", "This Year"],
  ["allTime", "All Time"],
  ["custom", "Custom Range"]
];

const STATISTICS = [
  { title: "Total Revenue", icon: "₹", key: "totalRevenue" },
  { title: "Today's Revenue", icon: "₹", key: "todayRevenue" },
  { title: "Total Orders", icon: "▣", key: "totalOrders" },
  { title: "Successful Payments", icon: "✓", key: "successfulPayments" },
  { title: "Pending / Failed Payments", icon: "◷", key: "pendingFailedPayments" },
  { title: "Total Customers", icon: "♙", key: "totalCustomers" },
  { title: "Total Products", icon: "▤", key: "totalProducts" },
  { title: "Active / Inactive Products", icon: "◉", key: "productStatus" }
];

const compactCurrencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  notation: "compact",
  maximumFractionDigits: 1
});
const numberFormatter = new Intl.NumberFormat("en-IN");

let currentRange = "allTime";
let currentCustomDates = null;
let renderRevision = 0;
let dateMetricsRevision = 0;
let chartRevision = 0;
let topProductsRevision = 0;

export function renderDashboard() {
  const app = document.getElementById("admin-page-content");

  if (!app) {
    throw new Error("Admin page content container not found.");
  }

  app.classList.add("dashboard-content");

  const revision = ++renderRevision;
  currentRange = "allTime";
  currentCustomDates = null;

  const admin = getStateValue("adminProfile");
  const adminName = admin?.name || "Admin";

  app.innerHTML = `
    <main class="admin-content dashboard-page">
      <section class="page-header dashboard-header">
        <div>
          <h1>Dashboard</h1>
          <p>Welcome back, ${escapeHTML(adminName)}! Here's your store overview.</p>
        </div>
        <div class="dashboard-date" id="dashboard-date"></div>
      </section>

      <section class="dashboard-filters" aria-labelledby="dashboard-range-heading">
        <div class="filter-heading">
          <h2 id="dashboard-range-heading">Date Range</h2>
          <span id="selected-date-label">All Time</span>
        </div>
        <div class="date-filter-buttons" id="date-filter-buttons">
          ${DATE_FILTERS.map(([key, label]) => `
            <button
              type="button"
              class="date-filter-btn ${key === "allTime" ? "active" : ""}"
              data-range="${key}"
              aria-pressed="${key === "allTime"}"
            >${label}</button>
          `).join("")}
        </div>
        <div class="custom-date-range" id="custom-date-range" hidden>
          <label>From<input type="date" id="dashboard-start-date"></label>
          <label>To<input type="date" id="dashboard-end-date"></label>
          <button type="button" id="apply-custom-date" class="btn btn-primary">Apply</button>
          <p class="dashboard-inline-error" id="custom-date-error" role="alert" hidden></p>
        </div>
      </section>

      <p class="dashboard-section-state" id="date-metrics-state" role="status" aria-live="polite" hidden></p>

      <section class="stats-grid dashboard-stats" id="dashboard-stats" aria-label="Store statistics">
        ${STATISTICS.map((stat) => `
          <article class="card stat-card dashboard-stat-card">
            <div class="stat-icon" aria-hidden="true">${stat.icon}</div>
            <div class="stat-content">
              <p>${stat.title}</p>
              <h2 id="stat-${stat.key}" aria-live="polite">—</h2>
              <span id="stat-detail-${stat.key}">Loading…</span>
            </div>
          </article>
        `).join("")}
      </section>

      <section class="card dashboard-panel sales-overview" aria-labelledby="sales-overview-heading">
        <div class="panel-heading">
          <div>
            <h2 id="sales-overview-heading">Sales Overview</h2>
            <span id="sales-chart-caption">Daily revenue and orders · latest 90 days in range</span>
          </div>
          <div class="chart-legend" aria-label="Chart legend">
            <span><i class="legend-dot revenue-dot"></i> Revenue</span>
            <span><i class="legend-dot orders-dot"></i> Orders</span>
          </div>
        </div>
        <div class="dashboard-section-state" id="sales-chart-state" role="status" aria-live="polite"></div>
        <div class="sales-chart-container" id="sales-chart-container" hidden></div>
      </section>

      <section class="card dashboard-panel recent-orders-panel" aria-labelledby="recent-orders-heading">
        <div class="panel-heading">
          <div>
            <h2 id="recent-orders-heading">Recent Orders</h2>
            <span>Latest 5 orders</span>
          </div>
          <a href="#/orders" class="btn btn-secondary" data-link>View All Orders</a>
        </div>
        <div class="dashboard-section-state" id="recent-orders-state" role="status" aria-live="polite"></div>
        <div class="table-responsive" id="recent-orders-table-wrap" hidden>
          <table class="admin-table recent-orders-table">
            <thead><tr>
              <th>Order ID</th><th>Customer</th><th>Product</th><th>Amount</th>
              <th>Payment Status</th><th>Date</th><th>Action</th>
            </tr></thead>
            <tbody id="recent-orders-body"></tbody>
          </table>
        </div>
      </section>

      <div class="dashboard-secondary-grid">
        <section class="card dashboard-panel dashboard-list-panel" aria-labelledby="top-products-heading">
          <div class="panel-heading">
            <div><h2 id="top-products-heading">Top 5 Products</h2><span>Ranked by successful order revenue in the selected range</span></div>
          </div>
          <div class="dashboard-section-state" id="top-products-state" role="status" aria-live="polite"></div>
          <ol class="dashboard-ranking-list" id="top-products-list" hidden></ol>
        </section>

        <section class="card dashboard-panel dashboard-list-panel" aria-labelledby="customer-activity-heading">
          <div class="panel-heading">
            <div><h2 id="customer-activity-heading">Latest 5 Customer Activities</h2><span>Recent order creation activity</span></div>
          </div>
          <div class="dashboard-section-state" id="customer-activity-state" role="status" aria-live="polite"></div>
          <ol class="dashboard-activity-list" id="customer-activity-list" hidden></ol>
        </section>
      </div>
    </main>
  `;

  updateDashboardDate();
  initializeDateFilters(revision);
  loadDashboard(revision);
}

function loadDashboard(revision) {
  const bounds = getDashboardDateBounds(currentRange, currentCustomDates);
  loadDateMetrics(bounds, revision);
  loadTodayRevenue(revision);
  loadCustomerCount(revision);
  loadProductCounts(revision);
  loadChart(bounds, revision);
  loadTopProducts(bounds, revision);
  loadRecentOrders(revision);
}

function updateDashboardDate() {
  const dateElement = document.getElementById("dashboard-date");
  if (!dateElement) return;

  dateElement.textContent = formatAdminDate(new Date());
}

function initializeDateFilters(revision) {
  const buttons = document.querySelectorAll(".date-filter-btn");
  const customRange = document.getElementById("custom-date-range");

  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      const range = button.dataset.range;
      buttons.forEach((item) => {
        const active = item === button;
        item.classList.toggle("active", active);
        item.setAttribute("aria-pressed", String(active));
      });

      customRange.hidden = range !== "custom";
      if (range === "custom") return;

      currentRange = range;
      currentCustomDates = null;
      document.getElementById("selected-date-label").textContent = button.textContent.trim();
      clearCustomDateError();
      loadSelectedRange(revision);
    });
  });

  document
    .getElementById("apply-custom-date")
    .addEventListener("click", () => applyCustomDateRange(revision));
}

function applyCustomDateRange(revision) {
  const start = document.getElementById("dashboard-start-date").value;
  const end = document.getElementById("dashboard-end-date").value;

  if (!start || !end) {
    showCustomDateError("Choose both a start and end date.");
    return;
  }
  if (start > end) {
    showCustomDateError("Start date cannot be later than end date.");
    return;
  }

  currentRange = "custom";
  currentCustomDates = { start, end };
  const label = `${formatDate(start)} – ${formatDate(end)}`;
  document.getElementById("selected-date-label").textContent = label;
  clearCustomDateError();
  document.querySelectorAll(".date-filter-btn").forEach((button) => {
    const active = button.dataset.range === "custom";
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  loadSelectedRange(revision);
}

function loadSelectedRange(revision) {
  const bounds = getDashboardDateBounds(currentRange, currentCustomDates);
  loadDateMetrics(bounds, revision);
  loadChart(bounds, revision);
  loadTopProducts(bounds, revision);
}

function loadDateMetrics(bounds, revision) {
  const requestRevision = ++dateMetricsRevision;
  const state = document.getElementById("date-metrics-state");
  if (!state) return;
  state.hidden = true;

  ["totalRevenue", "totalOrders", "successfulPayments", "pendingFailedPayments"]
    .forEach((key) => {
      setMetric(key, "—", "Loading…");
    });

  getDashboardDateMetrics(bounds).then((metrics) => {
    if (!isCurrent(revision) || requestRevision !== dateMetricsRevision) return;
    setMetric("totalRevenue", formatCurrency(metrics.totalRevenue), "Successful payments · selected range");
    setMetric("totalOrders", formatNumber(metrics.totalOrders), "All order statuses · selected range");
    setMetric("successfulPayments", formatNumber(metrics.successfulPayments), "By payment date · selected range");
    setMetric(
      "pendingFailedPayments",
      `${formatNumber(metrics.pendingPayments)} / ${formatNumber(metrics.failedPayments)}`,
      "Pending / Failed · by order date"
    );
  }).catch((error) => {
    if (!isCurrent(revision) || requestRevision !== dateMetricsRevision) return;
    setMetric("totalRevenue", "—", "Unavailable");
    setMetric("totalOrders", "—", "Unavailable");
    setMetric("successfulPayments", "—", "Unavailable");
    setMetric("pendingFailedPayments", "—", "Unavailable");
    showRetryState(state, "Could not load date-filtered metrics.", error, () => loadDateMetrics(bounds, revision));
  });
}

function loadTodayRevenue(revision) {
  setMetric("todayRevenue", "—", "Loading…");
  getDashboardTodayRevenue().then((revenue) => {
    if (!isCurrent(revision)) return;
    setMetric("todayRevenue", formatCurrency(revenue), "Successful payments · today in India");
  }).catch((error) => {
    if (!isCurrent(revision)) return;
    setMetric("todayRevenue", "—", "Unavailable");
    setMetricRetry("todayRevenue", "Could not load today's revenue.", error, () => loadTodayRevenue(revision));
  });
}

function loadCustomerCount(revision) {
  setMetric("totalCustomers", "—", "Loading…");
  getDashboardCustomerCount().then((count) => {
    if (!isCurrent(revision)) return;
    setMetric("totalCustomers", formatNumber(count), "All customer documents");
  }).catch((error) => {
    if (!isCurrent(revision)) return;
    setMetric("totalCustomers", "—", "Unavailable");
    setMetricRetry("totalCustomers", "Could not load customer count.", error, () => loadCustomerCount(revision));
  });
}

function loadProductCounts(revision) {
  setMetric("totalProducts", "—", "Loading…");
  setMetric("productStatus", "—", "Loading…");
  getDashboardProductCounts().then((products) => {
    if (!isCurrent(revision)) return;
    setMetric("totalProducts", formatNumber(products.totalProducts), "Non-deleted products");
    setMetric(
      "productStatus",
      `${formatNumber(products.activeProducts)} / ${formatNumber(products.inactiveProducts)}`,
      "Active / Inactive · non-deleted"
    );
  }).catch((error) => {
    if (!isCurrent(revision)) return;
    setMetric("totalProducts", "—", "Unavailable");
    setMetric("productStatus", "—", "Unavailable");
    const detail = document.getElementById("stat-detail-totalProducts");
    if (detail) detail.innerHTML = retryMarkup("Could not load product counts.", error);
    const retry = detail?.querySelector("button");
    retry?.addEventListener("click", () => loadProductCounts(revision));
  });
}

function loadChart(bounds, revision) {
  const requestRevision = ++chartRevision;
  const state = document.getElementById("sales-chart-state");
  const chart = document.getElementById("sales-chart-container");
  if (!state || !chart) return;
  chart.hidden = true;
  setSectionState(state, "loading", "Loading sales trends…");

  getDashboardChartData(bounds).then((data) => {
    if (!isCurrent(revision) || requestRevision !== chartRevision) return;
    if (data.tooMany) {
      setSectionState(state, "empty", "This trend exceeds the 5,000-document limit. Choose a narrower date range.");
      return;
    }
    if (data.invalidData) {
      setSectionState(state, "empty", "Trend data is incomplete, so a reliable chart cannot be shown.");
      return;
    }
    if (data.empty) {
      setSectionState(state, "empty", "No orders or successful payments in this date range.");
      return;
    }

    state.hidden = true;
    chart.innerHTML = renderSalesChart(data.days);
    chart.hidden = false;
    const caption = document.getElementById("sales-chart-caption");
    if (caption) caption.textContent = `Daily revenue and orders · ${formatRange(data.startDay, data.endDayExclusive)}`;
  }).catch((error) => {
    if (!isCurrent(revision) || requestRevision !== chartRevision) return;
    showRetryState(state, "Could not load sales trends.", error, () => loadChart(bounds, revision));
  });
}

function loadTopProducts(bounds, revision) {
  const requestRevision = ++topProductsRevision;
  const state = document.getElementById("top-products-state");
  const list = document.getElementById("top-products-list");
  if (!state || !list) return;
  list.hidden = true;
  setSectionState(state, "loading", "Loading product rankings…");

  getDashboardTopProducts(bounds).then((result) => {
    if (!isCurrent(revision) || requestRevision !== topProductsRevision) return;
    if (result.tooMany) {
      setSectionState(state, "empty", "More than 5,000 successful orders match this range. Narrow the date range for a complete ranking.");
      return;
    }
    if (result.invalidData) {
      setSectionState(state, "empty", "Reliable product rankings are unavailable because order product snapshots are incomplete.");
      return;
    }
    if (result.empty) {
      setSectionState(state, "empty", "No successful product orders in this date range.");
      return;
    }

    state.hidden = true;
    list.innerHTML = result.products.map((product, index) => `
      <li>
        <span class="dashboard-rank">${index + 1}</span>
        <span class="dashboard-ranking-name">${escapeHTML(product.name)}</span>
        <span class="dashboard-ranking-meta">${formatNumber(product.quantity)} sold</span>
        <strong>${formatCurrency(product.revenue)}</strong>
      </li>
    `).join("");
    list.hidden = false;
  }).catch((error) => {
    if (!isCurrent(revision) || requestRevision !== topProductsRevision) return;
    showRetryState(state, "Could not load product rankings.", error, () => loadTopProducts(bounds, revision));
  });
}

function loadRecentOrders(revision) {
  const state = document.getElementById("recent-orders-state");
  const table = document.getElementById("recent-orders-table-wrap");
  const activityState = document.getElementById("customer-activity-state");
  const activityList = document.getElementById("customer-activity-list");
  if (!state || !table || !activityState || !activityList) return;

  table.hidden = true;
  activityList.hidden = true;
  setSectionState(state, "loading", "Loading recent orders…");
  setSectionState(activityState, "loading", "Loading recent activity…");

  getDashboardLatestOrders().then((orders) => {
    if (!isCurrent(revision)) return;
    renderRecentOrders(orders, state, table);
    renderCustomerActivities(orders, activityState, activityList);
  }).catch((error) => {
    if (!isCurrent(revision)) return;
    showRetryState(state, "Could not load recent orders.", error, () => loadRecentOrders(revision));
    showRetryState(activityState, "Could not load recent customer activity.", error, () => loadRecentOrders(revision));
  });
}

function renderRecentOrders(orders, state, table) {
  if (orders.length === 0) {
    setSectionState(state, "empty", "No orders to display yet.");
    return;
  }

  const body = document.getElementById("recent-orders-body");
  body.innerHTML = orders.map((order) => {
    const product = order.products[0];
    const productLabel = product
      ? `${product.name || "Product"}${product.quantity > 0 ? ` × ${formatNumber(product.quantity)}` : ""}${order.products.length > 1 ? ` + ${order.products.length - 1} more` : ""}`
      : "—";
    const encodedId = encodeURIComponent(order.orderId);

    return `
      <tr>
        <td><strong>${escapeHTML(order.orderId)}</strong></td>
        <td>${escapeHTML(order.customerName || "Guest customer")}</td>
        <td>${escapeHTML(productLabel)}</td>
        <td>${formatCurrency(order.totalAmount, order.currency)}</td>
        <td>${renderStatus(order.paymentStatus)}</td>
        <td>${formatTimestamp(order.createdAt)}</td>
        <td><a class="dashboard-order-link" href="#/orders/${encodedId}" data-link>View</a></td>
      </tr>
    `;
  }).join("");

  state.hidden = true;
  table.hidden = false;
}

function renderCustomerActivities(orders, state, list) {
  if (orders.length === 0) {
    setSectionState(state, "empty", "No customer order activity to display yet.");
    return;
  }

  list.innerHTML = orders.map((order) => `
    <li>
      <span class="dashboard-activity-avatar" aria-hidden="true">${escapeHTML((order.customerName || "G").slice(0, 1).toUpperCase())}</span>
      <span class="dashboard-activity-copy">
        <strong>${escapeHTML(order.customerName || "Guest customer")}</strong>
        <span>Created order <a href="#/orders/${encodeURIComponent(order.orderId)}" data-link>${escapeHTML(order.orderId)}</a></span>
      </span>
      <time>${formatTimestamp(order.createdAt)}</time>
    </li>
  `).join("");
  state.hidden = true;
  list.hidden = false;
}

function renderSalesChart(days) {
  const width = 960;
  const height = 320;
  const margin = { top: 22, right: 58, bottom: 48, left: 64 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const count = Math.max(days.length - 1, 1);
  const maxRevenue = Math.max(1, ...days.map((day) => day.revenue));
  const maxOrders = Math.max(1, ...days.map((day) => day.orders));
  const x = (index) => margin.left + (days.length === 1 ? plotWidth / 2 : (index / count) * plotWidth);
  const revenueY = (value) => margin.top + plotHeight - (value / maxRevenue) * plotHeight;
  const ordersY = (value) => margin.top + plotHeight - (value / maxOrders) * plotHeight;
  const revenuePath = days.map((day, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${revenueY(day.revenue).toFixed(1)}`).join(" ");
  const ordersPath = days.map((day, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${ordersY(day.orders).toFixed(1)}`).join(" ");
  const grid = [0, 1, 2, 3, 4].map((step) => {
    const y = margin.top + (plotHeight * step) / 4;
    const revenueValue = maxRevenue * (1 - step / 4);
    const orderValue = Math.round(maxOrders * (1 - step / 4));
    return `
      <line class="dashboard-chart-grid" x1="${margin.left}" y1="${y}" x2="${width - margin.right}" y2="${y}" />
      <text class="dashboard-chart-axis-label" x="${margin.left - 8}" y="${y + 4}" text-anchor="end">${escapeHTML(formatCompactCurrency(revenueValue))}</text>
      <text class="dashboard-chart-axis-label" x="${width - margin.right + 8}" y="${y + 4}" text-anchor="start">${orderValue}</text>
    `;
  }).join("");
  const labelIndexes = [...new Set([0, Math.floor((days.length - 1) / 3), Math.floor((days.length - 1) * 2 / 3), days.length - 1])];
  const labels = labelIndexes.map((index) => `
    <text class="dashboard-chart-axis-label" x="${x(index)}" y="${height - 14}" text-anchor="middle">${escapeHTML(formatShortDate(days[index].day))}</text>
  `).join("");
  const points = days.map((day, index) => `
    <circle class="dashboard-chart-point revenue-point" cx="${x(index)}" cy="${revenueY(day.revenue)}" r="3">
      <title>${escapeHTML(formatShortDate(day.day))}: ${escapeHTML(formatCurrency(day.revenue))} revenue</title>
    </circle>
    <circle class="dashboard-chart-point orders-point" cx="${x(index)}" cy="${ordersY(day.orders)}" r="3">
      <title>${escapeHTML(formatShortDate(day.day))}: ${day.orders} orders</title>
    </circle>
  `).join("");

  return `
    <svg class="dashboard-sales-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily successful revenue and order counts">
      ${grid}
      <path class="dashboard-chart-line revenue-line" d="${revenuePath}" />
      <path class="dashboard-chart-line orders-line" d="${ordersPath}" />
      ${points}${labels}
    </svg>
  `;
}

function showRetryState(element, message, error, retry) {
  element.innerHTML = `${escapeHTML(message)}${error?.message ? ` <span class="dashboard-error-detail">${escapeHTML(error.message)}</span>` : ""} <button type="button" class="btn btn-secondary dashboard-retry">Retry</button>`;
  element.className = "dashboard-section-state error";
  element.hidden = false;
  element.querySelector("button")?.addEventListener("click", retry);
}

function setSectionState(element, kind, message) {
  element.className = `dashboard-section-state ${kind}`;
  element.textContent = message;
  element.hidden = false;
}

function setMetric(key, value, detail) {
  const valueElement = document.getElementById(`stat-${key}`);
  const detailElement = document.getElementById(`stat-detail-${key}`);
  if (valueElement) valueElement.textContent = value;
  if (detailElement) detailElement.textContent = detail;
}

function setMetricRetry(key, message, error, retry) {
  const detail = document.getElementById(`stat-detail-${key}`);
  if (!detail) return;
  detail.innerHTML = retryMarkup(message, error);
  detail.querySelector("button")?.addEventListener("click", retry);
}

function retryMarkup(message, error) {
  return `${escapeHTML(message)}${error?.message ? ` <span class="dashboard-error-detail">${escapeHTML(error.message)}</span>` : ""} <button type="button" class="dashboard-inline-retry">Retry</button>`;
}

function showCustomDateError(message) {
  const error = document.getElementById("custom-date-error");
  if (!error) return;
  error.textContent = message;
  error.hidden = false;
}

function clearCustomDateError() {
  const error = document.getElementById("custom-date-error");
  if (error) error.hidden = true;
}

function renderStatus(status) {
  const normalized = String(status || "Unknown");
  const classes = {
    Success: "success",
    Pending: "warning",
    Failed: "danger"
  };
  return `<span class="orders-status ${classes[normalized] || "neutral"}">${escapeHTML(normalized)}</span>`;
}

function formatCurrency(value, currency = "INR") {
  if (!Number.isFinite(Number(value))) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 2
  }).format(Number(value));
}

function formatCompactCurrency(value) {
  return compactCurrencyFormatter.format(value || 0);
}

function formatNumber(value) {
  return numberFormatter.format(value || 0);
}

function formatTimestamp(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "—";
  return formatAdminDate(date, { includeTime: true });
}

function formatShortDate(dateKey) {
  return formatAdminDate(new Date(`${dateKey}T12:00:00Z`), { timeZone: "UTC" });
}

function formatDate(dateKey) {
  return formatAdminDate(new Date(`${dateKey}T12:00:00Z`), { timeZone: "UTC" });
}

function formatRange(startDay, endDayExclusive) {
  const endDay = shiftDateKey(endDayExclusive, -1);
  return `${formatDate(startDay)} – ${formatDate(endDay)}`;
}

function shiftDateKey(dateKey, amount) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function isCurrent(revision) {
  return revision === renderRevision && Boolean(document.getElementById("dashboard-stats"));
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}
