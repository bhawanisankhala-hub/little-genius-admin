import { getOrderDetails, getPaymentOrdersPage, getPaymentSummaryCounts } from "../../services/orders.js";
import { formatAdminDate } from "../../services/admin-settings.js";
import { navigate } from "../../core/router.js";

const PAGE_SIZE = 20;
const PAYMENT_STATUSES = ["Pending", "Success", "Failed"];
const PAYMENT_METHODS = new Set(["UPI", "Card", "Netbanking"]);

let detailRequestSequence = 0;

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function paymentStatusClass(status) {
  return ({ Success: "success", Pending: "warning", Failed: "danger" })[status] || "neutral";
}

function renderStatus(status) {
  if (!PAYMENT_STATUSES.includes(status)) return '<span class="payments-not-available">Not Available</span>';
  return `<span class="order-status-badge ${paymentStatusClass(status)}">${status}</span>`;
}

function availableText(value) {
  return typeof value === "string" && value.trim() ? escapeHTML(value.trim()) : "Not Available";
}

function paymentMethod(order) {
  return PAYMENT_METHODS.has(order.paymentMethod) ? order.paymentMethod : "Not Available";
}

function formatCurrency(amount, currency = "INR") {
  const normalizedCurrency = /^[A-Z]{3}$/.test(currency) ? currency : "INR";
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return "Not Available";
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: normalizedCurrency,
      maximumFractionDigits: 2
    }).format(Number(amount));
  } catch {
    return "Not Available";
  }
}

function formatDate(value) {
  if (!value) return "Not Available";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "Not Available";
  return formatAdminDate(date, { includeTime: true });
}

function customerName(order) {
  return order.customerDetails?.name || "Not Available";
}

function renderPaymentRow(order) {
  const orderId = String(order.orderId || "");
  const orderLink = `#/orders/${encodeURIComponent(orderId)}`;
  const paymentLink = `#/payments/${encodeURIComponent(orderId)}`;
  return `
    <tr>
      <td><a class="payments-order-link" href="${orderLink}" data-link>${escapeHTML(orderId || "Not Available")}</a></td>
      <td><div class="payments-customer"><strong>${escapeHTML(customerName(order))}</strong><span>${availableText(order.customerDetails?.email)}</span></div></td>
      <td><strong>${escapeHTML(formatCurrency(order.totalAmount, order.currency || "INR"))}</strong></td>
      <td>${renderStatus(order.paymentStatus)}</td>
      <td>${availableText(order.paymentId)}</td>
      <td>${escapeHTML(paymentMethod(order))}</td>
      <td>${escapeHTML(formatDate(order.paidAt))}</td>
      <td><a class="btn-secondary payments-view-link" href="${paymentLink}" data-link>Payment details</a></td>
    </tr>`;
}

function renderSummaryError(page, message) {
  const error = page.querySelector("#payments-summary-error");
  error.querySelector("span").textContent = message;
  error.hidden = false;
}

function renderSummary(page, counts) {
  page.querySelector('[data-payment-count="total"]').textContent = String(counts.total);
  page.querySelector('[data-payment-count="success"]').textContent = String(counts.success);
  page.querySelector('[data-payment-count="pending"]').textContent = String(counts.pending);
  page.querySelector('[data-payment-count="failed"]').textContent = String(counts.failed);
}

async function loadSummary(page, state) {
  const requestId = ++state.summaryRequestId;
  page.querySelector("#payments-summary-error").hidden = true;
  try {
    const counts = await getPaymentSummaryCounts();
    if (!page.isConnected || requestId !== state.summaryRequestId) return;
    renderSummary(page, counts);
  } catch (error) {
    if (!page.isConnected || requestId !== state.summaryRequestId) return;
    renderSummaryError(page, error.message || "Payment totals could not be loaded.");
  }
}

function updatePagination(page, state) {
  page.querySelector("#payments-page-number").textContent = `Page ${state.pageIndex + 1}`;
  page.querySelector("#payments-previous").disabled = state.pageIndex === 0 || state.loading;
  page.querySelector("#payments-next").disabled = !state.hasMore || state.loading || Boolean(state.pendingPage);
}

async function loadPayments(page, state) {
  const targetPageIndex = state.pendingPage?.pageIndex ?? state.pageIndex;
  const targetCursor = state.pendingPage?.cursor ?? state.cursors[targetPageIndex] ?? null;
  const requestId = ++state.listRequestId;
  const loading = page.querySelector("#payments-loading");
  const error = page.querySelector("#payments-error");
  const empty = page.querySelector("#payments-empty");
  const tableWrapper = page.querySelector("#payments-table-wrapper");
  state.loading = true;
  loading.hidden = state.orders.length > 0;
  error.hidden = true;
  if (state.orders.length === 0) {
    empty.hidden = true;
    tableWrapper.hidden = true;
  }
  updatePagination(page, state);

  try {
    const result = await getPaymentOrdersPage({
      search: state.search,
      status: state.status,
      sortBy: state.sortBy,
      sortDirection: state.sortDirection,
      pageSize: state.pageSize,
      cursor: targetCursor
    });
    if (!page.isConnected || requestId !== state.listRequestId) return;

    state.pageIndex = targetPageIndex;
    state.cursors[targetPageIndex] = targetCursor;
    state.pendingPage = null;
    state.orders = result.orders;
    state.hasMore = result.hasMore;
    state.nextCursor = result.nextCursor;
    page.querySelector("#payments-table-body").innerHTML = result.orders.map(renderPaymentRow).join("");
    page.querySelector("#payments-result-count").textContent = state.search
      ? `${result.orders.length} matching payment order`
      : `${result.orders.length} payment orders on this page`;
    tableWrapper.hidden = result.orders.length === 0;
    empty.hidden = result.orders.length !== 0;
  } catch (loadError) {
    if (!page.isConnected || requestId !== state.listRequestId) return;
    state.pendingPage = { pageIndex: targetPageIndex, cursor: targetCursor };
    error.querySelector("span").textContent = loadError.message || "Payments could not be loaded.";
    error.hidden = false;
    page.querySelector("#payments-result-count").textContent = "Unable to load payment orders";
    loading.hidden = true;
    empty.hidden = true;
    tableWrapper.hidden = state.orders.length === 0;
  } finally {
    if (page.isConnected && requestId === state.listRequestId) {
      state.loading = false;
      loading.hidden = true;
      updatePagination(page, state);
    }
  }
}

function resetAndLoad(page, state) {
  state.pageIndex = 0;
  state.cursors = [null];
  state.pendingPage = null;
  state.nextCursor = null;
  state.hasMore = false;
  state.orders = [];
  return loadPayments(page, state);
}

function retryPayments(page, state) {
  return loadPayments(page, state);
}

function attachEvents(page, state) {
  page.querySelector("#payments-search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    state.search = page.querySelector("#payments-search-input").value.trim();
    resetAndLoad(page, state);
  });
  page.querySelector("#payments-status-filter").addEventListener("change", (event) => {
    state.status = event.target.value;
    resetAndLoad(page, state);
  });
  page.querySelector("#payments-sort").addEventListener("change", (event) => {
    state.sortBy = event.target.value;
    resetAndLoad(page, state);
  });
  page.querySelector("#payments-sort-direction").addEventListener("change", (event) => {
    state.sortDirection = event.target.value;
    resetAndLoad(page, state);
  });
  page.querySelector("#payments-page-size").addEventListener("change", (event) => {
    state.pageSize = Number(event.target.value);
    resetAndLoad(page, state);
  });
  page.querySelector("#payments-refresh").addEventListener("click", () => {
    Promise.all([resetAndLoad(page, state), loadSummary(page, state)]);
  });
  page.querySelector("#payments-summary-retry").addEventListener("click", () => loadSummary(page, state));
  page.querySelector("#payments-retry").addEventListener("click", () => retryPayments(page, state));
  page.querySelector("#payments-previous").addEventListener("click", () => {
    if (state.pageIndex <= 0 || state.loading) return;
    state.pendingPage = {
      pageIndex: state.pageIndex - 1,
      cursor: state.cursors[state.pageIndex - 1] ?? null
    };
    loadPayments(page, state);
  });
  page.querySelector("#payments-next").addEventListener("click", () => {
    if (!state.hasMore || !state.nextCursor || state.loading || state.pendingPage) return;
    state.pendingPage = { pageIndex: state.pageIndex + 1, cursor: state.nextCursor };
    loadPayments(page, state);
  });
}

export async function renderPayments() {
  const root = document.getElementById("admin-page-content");
  if (!root) throw new Error("Admin page content container not found.");

  const state = {
    search: "",
    status: "All",
    sortBy: "createdAt",
    sortDirection: "desc",
    pageSize: PAGE_SIZE,
    pageIndex: 0,
    cursors: [null],
    nextCursor: null,
    hasMore: false,
    pendingPage: null,
    orders: [],
    loading: false,
    listRequestId: 0,
    summaryRequestId: 0
  };

  root.innerHTML = `
    <main class="payments-page">
      <header class="page-header payments-page-header">
        <div><h1 class="page-title">Payments</h1><p class="page-description">Review the payment status recorded on each order. Verified event history is not available yet.</p></div>
        <button type="button" id="payments-refresh" class="btn-secondary">Refresh</button>
      </header>

      <section class="stats-grid payments-summary-grid" aria-label="Payment summary">
        <article class="card stat-card"><span class="stat-icon" aria-hidden="true">₹</span><div><p>Total payment orders</p><h2 data-payment-count="total" role="status">—</h2><span>Pending, successful and failed</span></div></article>
        <article class="card stat-card"><span class="stat-icon" aria-hidden="true">✓</span><div><p>Successful</p><h2 data-payment-count="success" role="status">—</h2><span>Recorded as Success</span></div></article>
        <article class="card stat-card"><span class="stat-icon" aria-hidden="true">◷</span><div><p>Pending</p><h2 data-payment-count="pending" role="status">—</h2><span>Recorded as Pending</span></div></article>
        <article class="card stat-card"><span class="stat-icon" aria-hidden="true">!</span><div><p>Failed</p><h2 data-payment-count="failed" role="status">—</h2><span>Recorded as Failed</span></div></article>
      </section>
      <div id="payments-summary-error" class="payments-inline-error" role="alert" hidden><span></span><button type="button" id="payments-summary-retry" class="btn-secondary">Retry totals</button></div>

      <section class="orders-toolbar payments-toolbar" aria-label="Payment search and filters">
        <form id="payments-search-form" class="orders-search-form payments-search-form">
          <input id="payments-search-input" type="search" maxlength="100" placeholder="Search exact Order ID..." aria-label="Search by exact order ID">
          <button type="submit" class="btn-primary">Search</button>
        </form>
        <label class="payments-filter-label">Payment status
          <select id="payments-status-filter"><option value="All">All statuses</option>${PAYMENT_STATUSES.map((status) => `<option value="${status}">${status}</option>`).join("")}</select>
        </label>
        <div class="orders-sorting payments-sort-controls">
          <label>Sort by<select id="payments-sort"><option value="createdAt">Order date</option><option value="totalAmount">Amount</option><option value="orderId">Order ID</option></select></label>
          <label>Direction<select id="payments-sort-direction"><option value="desc">Descending</option><option value="asc">Ascending</option></select></label>
        </div>
        <p class="orders-sort-note payments-search-note">Search uses an exact Order ID. Payment records are the existing order documents.</p>
      </section>

      <section class="orders-table-section payments-table-section">
        <div class="orders-table-header"><div><h2>Payment orders</h2><p id="payments-result-count" aria-live="polite">Loading payment orders...</p></div></div>
        <div id="payments-loading" class="orders-loading" role="status" aria-live="polite">Loading payments...</div>
        <div id="payments-error" class="orders-error" role="alert" hidden><span></span><button type="button" id="payments-retry" class="btn-secondary">Retry</button></div>
        <div id="payments-empty" class="payments-empty-state" role="status" hidden><strong>No payment orders found</strong><p>Try another Order ID or payment status. Orders with unsupported or missing payment statuses are not presented as payment records.</p></div>
        <div id="payments-table-wrapper" class="orders-table-wrapper" hidden>
          <table class="orders-table payments-table">
            <thead><tr><th>Order ID</th><th>Customer</th><th>Amount</th><th>Payment status</th><th>Payment ID</th><th>Method</th><th>Paid date</th><th>Details</th></tr></thead>
            <tbody id="payments-table-body"></tbody>
          </table>
        </div>
        <div class="orders-pagination payments-pagination">
          <label>Rows per page<select id="payments-page-size"><option value="10">10</option><option value="20" selected>20</option><option value="50">50</option></select></label>
          <span id="payments-page-number">Page 1</span>
          <div class="orders-pagination-actions"><button type="button" id="payments-previous" class="btn-secondary" disabled>Previous</button><button type="button" id="payments-next" class="btn-secondary" disabled>Next</button></div>
        </div>
      </section>
    </main>`;

  const page = root.querySelector(".payments-page");
  attachEvents(page, state);
  await Promise.all([loadPayments(page, state), loadSummary(page, state)]);
}

function renderDetailInfo(label, value) {
  return `<div class="payment-detail-info"><dt>${escapeHTML(label)}</dt><dd>${value}</dd></div>`;
}

function renderPaymentDetail(page, order) {
  const orderId = String(order.orderId || "");
  const amount = escapeHTML(formatCurrency(order.totalAmount, order.currency || "INR"));
  page.querySelector("[data-payment-detail-content]").innerHTML = `
    <nav class="payments-detail-navigation" aria-label="Payment navigation">
      <a class="btn-outline" href="#/payments" data-link><span aria-hidden="true">&#8592;</span><span>Back to Payments</span></a>
    </nav>
    <header class="payment-detail-hero payment-detail-card">
      <div class="payment-detail-hero-copy">
        <p class="payments-eyebrow">Payment record</p>
        <h1 class="page-title">${escapeHTML(orderId || "Order payment")}</h1>
        <p class="page-description">Payment information recorded on this order.</p>
      </div>
      <div class="payment-detail-hero-side">
        <div class="payment-detail-total"><span>Order amount</span><strong>${amount}</strong></div>
        <div class="payment-detail-header-actions">
          ${renderStatus(order.paymentStatus)}
          <a class="btn-primary" href="#/orders/${encodeURIComponent(orderId)}" data-link><span>View Order Details</span><span aria-hidden="true">&#8594;</span></a>
        </div>
      </div>
    </header>
    <section class="payment-detail-card">
      <div class="payment-detail-card-heading"><div><p class="payments-eyebrow">Transaction</p><h2>Payment information</h2><p>Values shown here come from the existing order record.</p></div></div>
      <dl class="payment-detail-grid">
        ${renderDetailInfo("Payment ID", availableText(order.paymentId))}
        ${renderDetailInfo("Payment method", escapeHTML(paymentMethod(order)))}
        ${renderDetailInfo("Paid date", escapeHTML(formatDate(order.paidAt)))}
        ${renderDetailInfo("Currency", availableText(order.currency))}
      </dl>
    </section>
    <section class="payment-detail-card" aria-labelledby="payment-order-info-title">
      <div class="payment-detail-card-heading"><div><p class="payments-eyebrow">Customer &amp; order</p><h2 id="payment-order-info-title">Order information</h2></div></div>
      <dl class="payment-detail-grid">
        ${renderDetailInfo("Order ID", escapeHTML(orderId || "Not Available"))}
        ${renderDetailInfo("Customer", escapeHTML(customerName(order)))}
        ${renderDetailInfo("Customer email", availableText(order.customerDetails?.email))}
        ${renderDetailInfo("Order date", escapeHTML(formatDate(order.createdAt)))}
      </dl>
    </section>
    <section class="payment-detail-card payment-events-placeholder" aria-labelledby="payment-event-history-title">
      <div class="payment-detail-card-heading"><div><p class="payments-eyebrow">Verification</p><h2 id="payment-event-history-title">Payment event history</h2></div></div>
      <div class="payments-empty-state"><div class="payment-events-empty-content"><span class="payment-events-empty-icon" aria-hidden="true">&#8635;</span><strong>No verified payment events yet</strong><p>Verified event history is not part of the current order schema. This view does not infer verification from frontend claims or create synthetic events.</p></div></div>
    </section>`;
}

export async function renderPaymentDetails(orderId) {
  const root = document.getElementById("admin-page-content");
  if (!root) throw new Error("Admin page content container not found.");
  root.innerHTML = `
    <main class="payments-page payment-detail-page">
      <div class="orders-loading" data-payment-detail-loading role="status">Loading payment details...</div>
      <div class="orders-error" data-payment-detail-error role="alert" hidden><span></span><button type="button" class="btn-secondary" data-payment-detail-retry>Retry</button><a class="btn-outline" href="#/payments" data-link><span aria-hidden="true">&#8592;</span><span>Back to Payments</span></a></div>
      <div data-payment-detail-content></div>
    </main>`;
  const page = root.querySelector(".payment-detail-page");
  const loading = page.querySelector("[data-payment-detail-loading]");
  const error = page.querySelector("[data-payment-detail-error]");

  const load = async () => {
    const currentRequestId = ++detailRequestSequence;
    loading.hidden = false;
    error.hidden = true;
    try {
      const order = await getOrderDetails(orderId);
      if (!page.isConnected || currentRequestId !== detailRequestSequence) return;
      if (!order) throw new Error("Order not found.");
      if (!PAYMENT_STATUSES.includes(order.paymentStatus)) {
        throw new Error("This order does not have a supported payment status.");
      }
      renderPaymentDetail(page, order);
      loading.hidden = true;
    } catch (loadError) {
      if (!page.isConnected || currentRequestId !== detailRequestSequence) return;
      loading.hidden = true;
      error.querySelector("span").textContent = loadError.message || "Payment details could not be loaded.";
      error.hidden = false;
    }
  };

  page.querySelector("[data-payment-detail-retry]").addEventListener("click", load);
  await load();
}
