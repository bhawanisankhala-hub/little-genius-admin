import {
  getPreviousReportsBounds,
  getReportsQueryErrorDetails,
  getReportsBounds,
  getReportsDataset
} from "../../services/reports.js";
import { formatAdminDate } from "../../services/admin-settings.js";

const RANGE_OPTIONS = [
  ["today", "Today"], ["yesterday", "Yesterday"], ["7days", "Last 7 Days"],
  ["30days", "Last 30 Days"], ["thisMonth", "This Month"], ["lastMonth", "Last Month"],
  ["thisYear", "This Year"], ["allTime", "All Time"], ["custom", "Custom Date Range"]
];
const TABS = ["Overview", "Revenue", "Orders", "Products", "Customers", "Payments"];
const ORDER_STATUSES = ["Pending", "Confirmed", "Completed", "Cancelled"];
const PAYMENT_STATUSES = ["Pending", "Success", "Failed"];
const PAGE_SIZE = 20;
const numberFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const currencyFormat = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 2
});
const compactCurrencyFormat = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", notation: "compact", maximumFractionDigits: 1
});

let state;
let renderRevision = 0;

export function renderReports() {
  const root = document.getElementById("admin-page-content");
  if (!root) throw new Error("Admin page content container not found.");
  state = {
    range: "30days", draftRange: "30days", custom: null, data: null, loading: false, error: "",
    errorDetails: null,
    filterError: "", activeTab: "Overview", pages: {}
  };
  if (!root.dataset.reportsEventsBound) {
    root.addEventListener("submit", onSubmit);
    root.addEventListener("click", onClick);
    root.addEventListener("change", onChange);
    root.dataset.reportsEventsBound = "true";
  }
  render(root);
  loadReports(root);
}

async function loadReports(root, refresh = false) {
  const revision = ++renderRevision;
  state.loading = true;
  state.error = "";
  state.errorDetails = null;
  state.data = null;
  render(root);
  try {
    const bounds = getReportsBounds(state.range, state.custom);
    state.data = await getReportsDataset(bounds, { refresh });
    if (revision !== renderRevision) return;
    state.loading = false;
    render(root);
  } catch (error) {
    if (revision !== renderRevision) return;
    const errorCode = typeof error?.code === "string" ? error.code : "unknown-error";
    const errorMessage = typeof error?.message === "string" ? error.message : "No error message was provided.";
    state.errorDetails = {
      code: errorCode,
      message: errorMessage,
      query: getReportsQueryErrorDetails(error)
    };
    console.error("Reports data request failed", { code: errorCode, message: errorMessage });
    state.loading = false;
    state.data = null;
    state.error = "Reports could not be loaded. Review the Firebase diagnostic details, then retry.";
    render(root);
  }
}

function render(root) {
  root.innerHTML = `<main class="admin-content reports-page">
    <header class="reports-header page-header">
      <div><p class="reports-eyebrow">BUSINESS INSIGHTS</p><h1>Reports &amp; Analytics</h1><p>Track orders, verified payments and product performance from recorded store data.</p></div>
      <button type="button" class="btn btn-secondary" data-report-refresh ${state.loading ? "disabled" : ""}>Refresh data</button>
    </header>
    <form class="reports-filter card" data-report-filter>
      <label><span>Reporting period</span><select name="range">${RANGE_OPTIONS.map(([value, label]) => `<option value="${value}" ${state.draftRange === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      ${state.draftRange === "custom" ? `<label><span>From (India time)</span><input type="date" name="startDate" value="${esc(state.custom?.start || "")}" required></label><label><span>To (India time)</span><input type="date" name="endDate" value="${esc(state.custom?.end || "")}" required></label>` : `<div class="reports-period-label"><span>Selected period</span><strong>${esc(rangeLabel(state.range, state.custom))}</strong></div>`}
      <div class="reports-filter-actions"><button class="btn btn-primary" type="submit" ${state.loading ? "disabled" : ""}>Apply</button></div>
      ${state.draftRange !== state.range ? `<small class="reports-draft-note">Loaded results still show ${esc(rangeLabel(state.range, state.custom))}. Select Apply to load the new period.</small>` : ""}
      ${state.filterError ? `<p class="reports-filter-error" role="alert">${esc(state.filterError)}</p>` : ""}
    </form>
    <nav class="reports-tabs" aria-label="Report sections">${TABS.map((tab) => `<button type="button" data-report-tab="${tab}" aria-pressed="${state.activeTab === tab}">${tab}</button>`).join("")}</nav>
    <section class="reports-content" aria-live="polite">${renderBody()}</section>
  </main>`;
}

function renderBody() {
  if (state.loading) return `<div class="reports-state card" role="status"><span class="reports-spinner" aria-hidden="true"></span><strong>Loading report data</strong><p>Reading the selected period in pages. This may take a moment for larger ranges.</p></div>`;
  if (state.error) return `<div class="reports-state reports-error card" role="alert"><strong>Reports unavailable</strong><p>${esc(state.error)}</p>${state.errorDetails ? renderReportDiagnostics(state.errorDetails) : ""}<button type="button" class="btn btn-primary" data-report-retry>Retry</button></div>`;
  if (!state.data) return "";
  const current = summarize(state.data.current);
  const previous = state.data.previous ? summarize(state.data.previous) : null;
  switch (state.activeTab) {
    case "Revenue": return renderRevenue(current, previous);
    case "Orders": return renderOrders(current, previous);
    case "Products": return renderProducts(current);
    case "Customers": return renderCustomers(current, previous, state.data);
    case "Payments": return renderPayments(current, previous);
    default: return renderOverview(current, previous, state.data);
  }
}

function renderReportDiagnostics(details) {
  const query = details.query;
  const filters = query?.filters?.length
    ? query.filters.map((filter) => `${filter.field} ${filter.operator} ${filter.value}`).join("; ")
    : "None";
  const ordering = query?.orderBy?.length
    ? query.orderBy.map((item) => `${item.field} ${item.direction}`).join("; ")
    : "None";
  return `<details class="reports-error-details"><summary>Diagnostic details</summary>
    <p><strong>${esc(details.code)}</strong>: ${esc(details.message)}</p>
    ${query ? `<p>Request: ${esc(query.name)}<br>Collection: ${esc(query.collection)}<br>Filters: ${esc(filters)}<br>Ordering: ${esc(ordering)}${query.aggregation ? `<br>Aggregation: ${esc(query.aggregation)}` : ""}${query.limit ? `<br>Limit: ${numberFormat.format(query.limit)}` : ""}${query.cursor ? `<br>Cursor: ${esc(query.cursor)}` : ""}</p>` : ""}
  </details>`;
}

function summarize(period) {
  const orders = period.orders;
  const paidOrders = period.paidOrders.filter((order) => order.paymentStatus === "Success");
  const totalOrders = orders.length;
  const statusCounts = Object.fromEntries(ORDER_STATUSES.map((status) => [
    status, orders.filter((order) => order.orderStatus === status).length
  ]));
  const paymentCounts = Object.fromEntries(PAYMENT_STATUSES.map((status) => [
    status, orders.filter((order) => order.paymentStatus === status).length
  ]));
  const unknownOrderStatuses = orders.filter((order) => !ORDER_STATUSES.includes(order.orderStatus)).length;
  const unknownPaymentStatuses = orders.filter((order) => !PAYMENT_STATUSES.includes(order.paymentStatus)).length;
  const paymentIdCounts = new Map();
  paidOrders.forEach((order) => {
    if (order.paymentId) paymentIdCounts.set(order.paymentId, (paymentIdCounts.get(order.paymentId) || 0) + 1);
  });
  const duplicatePaymentIds = [...paymentIdCounts.values()].filter((count) => count > 1).length;
  const amountsComplete = duplicatePaymentIds === 0 && paidOrders.every((order) => order.amount !== null && order.amount >= 0 && order.currency === "INR");
  const revenue = amountsComplete ? paidOrders.reduce((sum, order) => sum + order.amount, 0) : null;
  const averageOrderValue = revenue === null || !paidOrders.length ? null : revenue / paidOrders.length;
  const products = new Map();
  let productSnapshotsComplete = duplicatePaymentIds === 0;
  let unitsSold = 0;
  let productRevenue = 0;
  let unlinkedPurchases = 0;
  let invalidLineValue = false;
  let lifecycleConflicts = 0;
  const customers = new Map();

  for (const order of paidOrders) {
    if (order.orderStatus === "Cancelled") {
      lifecycleConflicts++;
      continue;
    }
    if (!order.customerId) unlinkedPurchases++;
    else {
      const customer = customers.get(order.customerId) || {
        id: order.customerId, name: order.customerName, email: order.customerEmail,
        orders: 0, spend: 0, spendComplete: true, firstPaidAt: null, lastPaidAt: null
      };
      customer.orders++;
      if (duplicatePaymentIds || order.amount === null || order.amount < 0 || order.currency !== "INR") customer.spendComplete = false;
      else customer.spend += order.amount;
      if (order.paidAt && (!customer.firstPaidAt || order.paidAt < customer.firstPaidAt)) customer.firstPaidAt = order.paidAt;
      if (order.paidAt && (!customer.lastPaidAt || order.paidAt > customer.lastPaidAt)) customer.lastPaidAt = order.paidAt;
      customers.set(order.customerId, customer);
    }

    if (!Array.isArray(order.items) || order.currency !== "INR") {
      productSnapshotsComplete = false;
      continue;
    }
    for (const item of order.items) {
      if (!item.productId || !Number.isSafeInteger(item.quantity) || item.quantity <= 0 || item.totalPrice === null || item.totalPrice < 0 || item.sellingPrice === null || item.sellingPrice < 0) {
        productSnapshotsComplete = false;
        invalidLineValue = true;
        continue;
      }
      const product = products.get(item.productId) || {
        id: item.productId, name: item.name || item.productId, units: 0, revenue: 0, priceWeighted: 0
      };
      product.units += item.quantity;
      product.revenue += item.totalPrice;
      product.priceWeighted += item.sellingPrice * item.quantity;
      unitsSold += item.quantity;
      productRevenue += item.totalPrice;
      products.set(item.productId, product);
    }
  }

  const supportedMethods = ["UPI", "Card", "Netbanking"];
  const methodCounts = Object.fromEntries(supportedMethods.map((method) => [
    method, orders.filter((order) => order.paymentMethod === method).length
  ]));
  const successfulMethodCounts = Object.fromEntries(supportedMethods.map((method) => [
    method, duplicatePaymentIds ? null : paidOrders.filter((order) => order.paymentMethod === method).length
  ]));
  const successfulMethodRevenue = Object.fromEntries(supportedMethods.map((method) => [
    method,
    paidOrders.filter((order) => order.paymentMethod === method && order.amount !== null && order.currency === "INR")
      .reduce((sum, order) => sum + order.amount, 0)
  ]));
  const methodNotRecorded = orders.filter((order) => !order.paymentMethod).length;
  const customerList = [...customers.values()].sort((a, b) => b.spend - a.spend || a.name.localeCompare(b.name));
  const linkedSpendComplete = duplicatePaymentIds === 0 && customerList.every((customer) => customer.spendComplete);
  const linkedRevenue = linkedSpendComplete ? customerList.reduce((sum, customer) => sum + customer.spend, 0) : null;
  const customerAverageSpend = linkedRevenue === null || !customerList.length ? null : linkedRevenue / customerList.length;

  return {
    orders, paidOrders, totalOrders, statusCounts, paymentCounts, unknownOrderStatuses, unknownPaymentStatuses, revenue, amountsComplete,
    successfulPayments: duplicatePaymentIds ? null : paidOrders.length, duplicatePaymentIds, averageOrderValue, products: [...products.values()],
    productSnapshotsComplete, invalidLineValue, unitsSold, productRevenue, customers: customerList,
    unlinkedPurchases, customerAverageSpend, methodCounts, successfulMethodCounts, successfulMethodRevenue, methodNotRecorded, lifecycleConflicts,
    paymentDateMissing: orders.filter((order) => order.paymentStatus === "Success" && !order.paidAt).length,
    newCustomers: period.newCustomers, customerRecords: period.customers, bounds: period.bounds
  };
}

function renderOverview(current, previous, data) {
  const metrics = [
    metric("Total Revenue", current.revenue, "currency", previous?.revenue, true, "Successful payments, by paid date"),
    metric("Total Orders", current.totalOrders, "number", previous?.totalOrders, true, "Orders placed in the selected period"),
    metric("Successful Orders", current.successfulPayments, "number", previous?.successfulPayments, true, "One order document counted once"),
    metric("Pending Orders", current.statusCounts.Pending, "number", previous?.statusCounts.Pending, false, "Order status: Pending"),
    metric("Cancelled Orders", current.statusCounts.Cancelled, "number", previous?.statusCounts.Cancelled, false, "Order status: Cancelled"),
    metric("Average Order Value", current.averageOrderValue, "currency", previous?.averageOrderValue, true, "Successful payments only"),
    metric("Total Customers", current.newCustomers, "number", previous?.newCustomers, true, "Customer records created in the selected period"),
    metric("Products Sold", current.productSnapshotsComplete ? current.unitsSold : null, "number", previous?.productSnapshotsComplete ? previous.unitsSold : null, true, "Units from successful order snapshots")
  ].join("");
  return `<div class="reports-section-stack"><div class="reports-metrics-grid">${metrics}</div>
    <div class="reports-chart-grid"><section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Sales trend</h2><p>Revenue by paid date and orders by order date, in India time.</p></div></div>${renderTrendChart(current)}</section>
      <section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Latest orders</h2><p>Most recently created order records.</p></div><a class="btn btn-secondary btn-sm" href="#/orders" data-link>View orders</a></div>${renderRecentOrders(current.orders)}</section></div>
    <div class="reports-chart-grid"><section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Top products</h2><p>Ranked using successful order product snapshots.</p></div></div>${current.productSnapshotsComplete ? renderBars(current.products.slice().sort((a,b) => b.units-a.units).slice(0,5).map((p) => [p.name, p.units, numberFormat.format(p.units)]), "units") : `<div class="reports-inline-empty">Ranking unavailable because successful order snapshots are incomplete.</div>`}</section>
      <section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Latest customer records</h2><p>Recent records with a stored creation date.</p></div><a class="btn btn-secondary btn-sm" href="#/customers" data-link>View customers</a></div>${renderCustomerActivity(data.latestCustomers)}</section></div>
    ${dataWarnings(current)}</div>`;
}

function renderRevenue(current, previous) {
  const rows = current.paidOrders.map((order) => [
    order.orderId, formatDate(order.paidAt), order.orderStatus, order.paymentMethod || "Not recorded",
    formatOrderAmount(order)
  ]);
  return `<div class="reports-section-stack"><div class="reports-metrics-grid reports-metrics-grid--three">
    ${metric("Total Revenue", current.revenue, "currency", previous?.revenue, true, "Successful payments by paid date")}
    ${metric("Successful Payment Revenue", current.revenue, "currency", previous?.revenue, true, "One order document per payment")}
    ${metric("Average Order Value", current.averageOrderValue, "currency", previous?.averageOrderValue, true, "Successful payments only")}</div>
    <div class="reports-chart-grid"><section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Revenue over time</h2><p>Verified successful payments grouped by paid date.</p></div></div>${renderTrendChart(current, "revenue")}</section>
    <section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Revenue by payment method</h2><p>Successful order amount by supported method.</p></div></div>${renderMethodBars(current, "revenue")}</section></div>
    <section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Period comparison</h2><p>${previous ? "Current period compared with the previous equal-length period." : "A previous-period comparison is unavailable for All Time."}</p></div></div>${previous ? renderComparison(current.revenue, previous.revenue, true) : `<div class="reports-inline-empty">No previous period for comparison.</div>`}</section>
    ${renderTablePanel("Revenue Report", ["Order ID", "Paid Date", "Order Status", "Payment Method", "Payment Amount"], rows, "revenue")}${dataWarnings(current)}</div>`;
}

function renderOrders(current, previous) {
  const rows = current.orders.map((order) => [order.orderId, formatDate(order.orderDate), order.customerName || "Not recorded", formatOrderAmount(order), order.paymentMethod || "Not recorded", order.paymentStatus, order.orderStatus]);
  return `<div class="reports-section-stack"><div class="reports-metrics-grid reports-metrics-grid--three">
    ${metric("Total Orders", current.totalOrders, "number", previous?.totalOrders, true, "All order statuses")}
    ${metric("Completed Orders", current.statusCounts.Completed, "number", previous?.statusCounts.Completed, true, "Order status: Completed")}
    ${metric("Confirmed Orders", current.statusCounts.Confirmed, "number", previous?.statusCounts.Confirmed, true, "Order status: Confirmed")}
    ${metric("Pending Orders", current.statusCounts.Pending, "number", previous?.statusCounts.Pending, false, "Order status: Pending")}
    ${metric("Cancelled Orders", current.statusCounts.Cancelled, "number", previous?.statusCounts.Cancelled, false, "Order status: Cancelled")}
    ${metric("Average Order Value", current.averageOrderValue, "currency", previous?.averageOrderValue, true, "Successful payment total ÷ successful orders")}</div>
    <div class="reports-chart-grid"><section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Orders over time</h2><p>Grouped by order creation date.</p></div></div>${renderTrendChart(current, "orders")}</section>
    <section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Order status distribution</h2><p>Existing order statuses in this period.</p></div></div>${renderBars(ORDER_STATUSES.map((status) => [status, current.statusCounts[status], numberFormat.format(current.statusCounts[status])]), "orders")}</section>
    <section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Orders by payment method</h2><p>Payment methods recorded on orders in this period.</p></div></div>${renderMethodBars(current, "orders")}</section>
    <section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Average order value trend</h2><p>Successful paid orders grouped by paid date.</p></div></div>${renderTrendChart(current, "aov")}</section></div>
    ${renderTablePanel("Orders Report", ["Order ID", "Order Date", "Customer", "Order Amount", "Payment Method", "Payment Status", "Order Status"], rows, "orders")}${dataWarnings(current)}</div>`;
}

function renderProducts(current, previous) {
  const unitRank = current.products.slice().sort((a,b) => b.units-a.units || b.revenue-a.revenue).slice(0,10);
  const revenueRank = current.products.slice().sort((a,b) => b.revenue-a.revenue || b.units-a.units).slice(0,10);
  const rows = current.products.slice().sort((a,b) => b.revenue-a.revenue).map((product) => [product.name, product.id, current.duplicatePaymentIds ? "Unavailable" : numberFormat.format(product.units), current.duplicatePaymentIds ? "Unavailable" : currencyFormat.format(product.revenue), current.duplicatePaymentIds ? "Unavailable" : currencyFormat.format(product.priceWeighted / product.units)]);
  return `<div class="reports-section-stack"><div class="reports-metrics-grid reports-metrics-grid--three">
    ${metric("Total Units Sold", current.productSnapshotsComplete ? current.unitsSold : null, "number", previous ? (previous.productSnapshotsComplete ? previous.unitsSold : null) : null, true, "Successful sales with valid item snapshots")}
    ${metric("Product Revenue", current.productSnapshotsComplete ? current.productRevenue : null, "currency", previous ? (previous.productSnapshotsComplete ? previous.productRevenue : null) : null, true, "Sum of historical line totals before order-level discounts")}
    ${metric("Products with Recorded Sales", current.products.length, "number", previous?.products.length, true, "Distinct product IDs in successful snapshots")}</div>
    <div class="reports-chart-grid"><section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Top products by units</h2><p>Top 10 from historical order snapshots.</p></div></div>${current.productSnapshotsComplete ? renderBars(unitRank.map((p) => [p.name, p.units, numberFormat.format(p.units)]), "units") : `<div class="reports-inline-empty">Ranking unavailable because successful order snapshots are incomplete.</div>`}</section>
    <section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Top products by revenue</h2><p>Snapshot line totals; order-level coupon discounts are not allocated to items.</p></div></div>${current.productSnapshotsComplete ? renderBars(revenueRank.map((p) => [p.name, p.revenue, currencyFormat.format(p.revenue)]), "revenue") : `<div class="reports-inline-empty">Ranking unavailable because successful order snapshots are incomplete.</div>`}</section></div>
    ${previous ? `<section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Product sales comparison</h2><p>Top products in the current period compared with the previous equal-length period.</p></div></div>${renderProductComparison(current, previous)}</section>` : ""}
    ${renderTablePanel("Product Performance Report", ["Product Name", "Product ID", "Units Sold", "Revenue", "Average Selling Price"], rows, "products")}
    <p class="reports-data-note">Average selling price is weighted from each order snapshot's sellingPrice and quantity. Current catalogue prices are not used.</p>${dataWarnings(current)}</div>`;
}

function renderCustomers(current, previous, data) {
  const rows = current.customers.map((customer) => [customer.name || "Not recorded", customer.email || "Not recorded", current.duplicatePaymentIds ? "Unavailable" : numberFormat.format(customer.orders), customer.spendComplete ? currencyFormat.format(customer.spend) : "Unavailable", current.duplicatePaymentIds ? "Unavailable" : formatDate(customer.firstPaidAt), current.duplicatePaymentIds ? "Unavailable" : formatDate(customer.lastPaidAt)]);
  const newComparison = previous ? comparisonText(current.newCustomers, previous.newCustomers, true) : "No previous period";
  const returning = current.duplicatePaymentIds ? null : current.customers.filter((customer) => customer.orders > 1).length;
  const avgSpend = current.customerAverageSpend;
  return `<div class="reports-section-stack"><div class="reports-metrics-grid reports-metrics-grid--three">
    ${metric("All-Time Customer Records", data.totalCustomers, "number", null, true, "Customer collection count")}
    ${metric("New Customers", current.newCustomers, "number", previous?.newCustomers, true, "Customer records created in selected period")}
    ${metric("Returning Customers", returning, "number", previous ? (previous.duplicatePaymentIds ? null : previous.customers.filter((customer) => customer.orders > 1).length) : null, true, "Linked customers with 2+ successful orders in period")}
    ${metric("Customers with Successful Purchases", current.duplicatePaymentIds ? null : current.customers.length, "number", previous?.customers.length, true, "Requires an order customerId link")}
    ${metric("Average Customer Spending", avgSpend, "currency", previous?.customerAverageSpend, true, "Linked successful orders in selected period")}
    ${metric("Unlinked Successful Orders", current.duplicatePaymentIds ? null : current.unlinkedPurchases, "number", previous?.unlinkedPurchases, false, "Not attributed without customerId")}</div>
    <div class="reports-chart-grid"><section class="card reports-panel"><div class="reports-panel-heading"><div><h2>New customers over time</h2><p>${esc(rangeLabel(state.range, state.custom))} · ${esc(newComparison)}</p></div></div>${renderBars(customerTrend(current), "customers")}</section>
    <section class="card reports-panel"><div class="reports-panel-heading"><div><h2>New vs returning customers</h2><p>Returning means 2+ linked successful orders in the selected period.</p></div></div>${current.duplicatePaymentIds ? `<div class="reports-inline-empty">Returning classification unavailable because payment IDs are duplicated.</div>` : renderBars([["New customer records", current.newCustomers, numberFormat.format(current.newCustomers)], ["Returning purchasers", returning, numberFormat.format(returning)]], "customers")}</section>
    <section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Top customers by spending</h2><p>Linked successful order records only.</p></div></div>${current.duplicatePaymentIds ? `<div class="reports-inline-empty">Customer spending is unavailable because payment IDs are duplicated.</div>` : renderBars(current.customers.filter((customer) => customer.spendComplete).slice(0,5).map((customer) => [customer.name || customer.id, customer.spend, currencyFormat.format(customer.spend)]), "spending")}</section></div>
    ${renderTablePanel("Customer Report", ["Customer Name", "Email", "Total Orders", "Total Spent", "First Paid Date", "Last Paid Date"], rows, "customers")}
    <p class="reports-data-note">Customer rows and spending use order-level customerId links. Purchases without a linked customer cannot be attributed. New customer counts use customer createdAt.</p>${dataWarnings(current)}</div>`;
}

function renderPayments(current, previous) {
  const rows = current.orders.map((order) => [order.orderId, formatDate(order.orderDate), order.paymentMethod || "Not recorded", order.paymentStatus, order.orderStatus, order.paymentStatus === "Success" ? formatOrderAmount(order) : "—"]);
  return `<div class="reports-section-stack"><div class="reports-metrics-grid reports-metrics-grid--three">
    ${metric("Successful Payments", current.successfulPayments, "number", previous?.successfulPayments, true, "Recorded paidAt in selected period")}
    ${metric("Pending Payments", current.paymentCounts.Pending, "number", previous?.paymentCounts.Pending, false, "Order payment status: Pending")}
    ${metric("Failed Payments", current.paymentCounts.Failed, "number", previous?.paymentCounts.Failed, false, "Order payment status: Failed")}
    ${metric("Successful Payment Amount", current.revenue, "currency", previous?.revenue, true, "Successful payments by paid date")}
    ${metric("UPI Payments", current.successfulMethodCounts.UPI, "number", null, true, "Recorded on successful payments")}
    ${metric("Card / Netbanking", current.duplicatePaymentIds ? null : `${numberFormat.format(current.successfulMethodCounts.Card)} / ${numberFormat.format(current.successfulMethodCounts.Netbanking)}`, "text", null, true, "Recorded successful payments")}</div>
    <div class="reports-chart-grid"><section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Payment status</h2><p>Payment statuses on orders created in the selected period.</p></div></div>${renderBars(PAYMENT_STATUSES.map((status) => [status, current.paymentCounts[status], numberFormat.format(current.paymentCounts[status])]), "payments")}</section>
    <section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Payment method distribution</h2><p>Recorded on orders in this period; only UPI, Card and Netbanking are recognized.</p></div></div>${renderMethodBars(current, "orders")}</section></div>
    <section class="card reports-panel"><div class="reports-panel-heading"><div><h2>Successful payment trend</h2><p>Grouped by recorded paidAt.</p></div></div>${renderTrendChart(current, "payments")}</section>
    ${renderTablePanel("Payment Report", ["Order ID", "Order Date", "Payment Method", "Payment Status", "Order Status", "Amount"], rows, "payments")}
    ${dataWarnings(current)}</div>`;
}

function metric(label, value, kind, previous, higherIsBetter, description) {
  const unavailable = value === null || value === undefined;
  const formatted = unavailable ? "Unavailable" : kind === "currency" ? currencyFormat.format(Number(value)) : kind === "number" ? numberFormat.format(Number(value)) : String(value);
  return `<article class="card reports-metric-card"><span class="reports-metric-label">${esc(label)}</span><strong class="${unavailable ? "is-unavailable" : ""}">${esc(formatted)}</strong><small>${esc(description)}</small>${previous === null || previous === undefined ? "" : `<span class="reports-trend ${trendClass(value, previous, higherIsBetter)}">${esc(comparisonText(value, previous, higherIsBetter))}</span>`}</article>`;
}

function renderTrendChart(summary, type = "overview") {
  if (type === "payments" && summary.duplicatePaymentIds) return `<div class="reports-inline-empty">Payment trend unavailable because payment IDs are duplicated across orders.</div>`;
  if ((type === "overview" || type === "revenue" || type === "aov") && !summary.amountsComplete) {
    return `<div class="reports-inline-empty">Revenue trend unavailable because successful order amounts are incomplete.</div>`;
  }
  const todayExclusive = shiftDay(getIndiaTodayKey(), 1);
  const selectedEnd = summary.bounds?.endDayExclusive || todayExclusive;
  const selectedStart = summary.bounds?.startDay || shiftDay(selectedEnd, -90);
  const end = selectedEnd;
  const start = (new Date(`${end}T00:00:00Z`) - new Date(`${selectedStart}T00:00:00Z`)) > 90 * 86400000
    ? shiftDay(end, -90)
    : selectedStart;
  const days = [];
  for (let key = start; key < end; key = shiftDay(key, 1)) days.push(key);
  const values = new Map(days.map((day) => [day, type === "aov" ? null : 0]));
  const source = type === "revenue" || type === "payments" || type === "aov" || type === "overview" ? summary.paidOrders : summary.orders;
  const metricKey = type === "orders" ? "orders" : type === "payments" ? "payments" : type === "aov" ? "aov" : "revenue";
  const averages = new Map(days.map((day) => [day, { total: 0, count: 0 }]));
  let plottedEvents = 0;
  for (const order of source) {
    if ((metricKey === "payments" || metricKey === "aov") && order.paymentStatus !== "Success") continue;
    const date = metricKey === "orders" ? order.orderDate : order.paidAt;
    if (!date) continue;
    const day = indiaDateKey(date);
    if (!values.has(day)) continue;
    if (metricKey === "aov") {
      if (order.amount !== null && order.currency === "INR") {
        const average = averages.get(day);
        average.total += order.amount;
        average.count++;
        plottedEvents++;
      }
      continue;
    }
    plottedEvents++;
    const increment = metricKey === "orders" || metricKey === "payments" ? 1 : (order.amount ?? 0);
    values.set(day, values.get(day) + increment);
  }
  if (metricKey === "aov") averages.forEach((average, day) => values.set(day, average.count ? average.total / average.count : null));
  const entries = [...values.entries()];
  if (!plottedEvents) return `<div class="reports-inline-empty">No activity recorded in the displayed trend window.</div>`;
  const numericValues = entries.map(([, value]) => value).filter((value) => value !== null);
  const max = Math.max(1, ...numericValues);
  const width = 840, height = 230, left = 44, right = 14, top = 16, bottom = 32;
  const x = (index) => left + (index / Math.max(1, entries.length - 1)) * (width - left - right);
  const y = (value) => top + (1 - value / max) * (height - top - bottom);
  let path = "";
  let hasPreviousPoint = false;
  entries.forEach(([, value], index) => {
    if (value === null) { hasPreviousPoint = false; return; }
    path += `${hasPreviousPoint ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)} `;
    hasPreviousPoint = true;
  });
  const colorClass = metricKey === "orders" ? "orders" : "revenue";
  const formatter = metricKey === "revenue" || metricKey === "aov" ? compactCurrencyFormat : numberFormat;
  const seriesLabel = metricKey === "orders" ? "Orders" : metricKey === "payments" ? "Successful payments" : metricKey === "aov" ? "Average order value" : "Successful revenue";
  return `<div class="reports-chart-wrap"><svg class="reports-line-chart ${colorClass}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${seriesLabel} trend for the latest 90 days of the selected range" preserveAspectRatio="none"><line class="reports-chart-gridline" x1="${left}" y1="${y(max)}" x2="${width-right}" y2="${y(max)}"/><line class="reports-chart-gridline" x1="${left}" y1="${y(0)}" x2="${width-right}" y2="${y(0)}"/><text class="reports-chart-axis" x="${left-5}" y="${y(max)+4}" text-anchor="end">${esc(formatter.format(max))}</text><text class="reports-chart-axis" x="${left-5}" y="${y(0)+4}" text-anchor="end">0</text><path class="reports-chart-line" d="${path}"/>${entries.map(([day,value],index) => value === null ? "" : `<circle class="reports-chart-point" cx="${x(index)}" cy="${y(value)}" r="2.6"><title>${esc(formatDateKey(day))}: ${esc(formatter.format(value))}</title></circle>`).join("")}<text class="reports-chart-axis" x="${left}" y="${height-8}">${esc(formatDateKey(start))}</text><text class="reports-chart-axis" x="${width-right}" y="${height-8}" text-anchor="end">${esc(formatDateKey(shiftDay(end,-1)))}</text></svg></div><p class="reports-chart-footnote">Daily view of the latest 90 days in the selected range.</p>`;
}

function renderBars(rows, kind) {
  if (!rows.length || rows.every((row) => Number(row[1]) === 0)) return `<div class="reports-inline-empty">No recorded ${esc(kind)} data for this period.</div>`;
  const max = Math.max(1, ...rows.map((row) => Number(row[1]) || 0));
  return `<div class="reports-bars">${rows.map(([label,value,display]) => `<div class="reports-bar-row"><div><span title="${esc(label)}">${esc(label)}</span><strong>${esc(display)}</strong></div><span class="reports-bar-track"><i style="width:${Math.max(0,Math.min(100,Number(value)/max*100))}%"></i></span></div>`).join("")}</div>`;
}

function renderMethodBars(summary, mode = "revenue") {
  if (mode === "revenue" && summary.duplicatePaymentIds) return `<div class="reports-inline-empty">Payment-method revenue is unavailable because payment IDs are duplicated across orders.</div>`;
  if (mode === "revenue" && !summary.amountsComplete) return `<div class="reports-inline-empty">Revenue by method is unavailable because some successful payment amounts are incomplete.</div>`;
  const counts = mode === "revenue" ? summary.successfulMethodRevenue : summary.methodCounts;
  const methods = ["UPI", "Card", "Netbanking"].map((method) => [method, counts[method], mode === "revenue" ? currencyFormat.format(counts[method]) : numberFormat.format(counts[method])]);
  return renderBars(methods, "payments");
}

function renderProductComparison(current, previous) {
  if (!current.productSnapshotsComplete || !previous.productSnapshotsComplete) return `<div class="reports-inline-empty">Product comparison unavailable because a period contains incomplete product snapshots.</div>`;
  const previousProducts = new Map(previous.products.map((product) => [product.id, product]));
  const rows = current.products.slice().sort((a, b) => b.units - a.units).slice(0, 5).map((product) => {
    const older = previousProducts.get(product.id);
    const before = older?.units || 0;
    return { name: product.name, current: product.units, previous: before };
  });
  if (!rows.length) return `<div class="reports-inline-empty">No products sold in the current period.</div>`;
  const max = Math.max(1, ...rows.flatMap((row) => [row.current, row.previous]));
  return `<div class="reports-product-comparison">${rows.map((row) => `<div><span>${esc(row.name)}</span><small>${numberFormat.format(row.current)} current · ${numberFormat.format(row.previous)} previous</small><i><b style="width:${row.current / max * 100}%"></b><em style="width:${row.previous / max * 100}%"></em></i></div>`).join("")}<p><span class="reports-legend-dot current"></span>Current <span class="reports-legend-dot previous"></span>Previous</p></div>`;
}

function customerTrend(summary) {
  const grouped = new Map();
  const start = summary.bounds?.startDay;
  const end = summary.bounds?.endDayExclusive;
  const useMonth = start && end && (new Date(`${end}T00:00:00Z`) - new Date(`${start}T00:00:00Z`)) > 45 * 86400000;
  for (const customer of summary.customerRecords) {
    if (!customer.createdAt) continue;
    const dateKey = indiaDateKey(customer.createdAt);
    const bucket = useMonth ? dateKey.slice(0, 7) : dateKey;
    grouped.set(bucket, (grouped.get(bucket) || 0) + 1);
  }
  return [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([key, value]) => [useMonth ? key : formatDateKey(key), value, numberFormat.format(value)]);
}

function renderComparison(current, previous, currency = false) {
  if (current === null || previous === null) return `<div class="reports-inline-empty">Comparison unavailable because a period contains incomplete values.</div>`;
  const max = Math.max(1, current, previous);
  return `<div class="reports-comparison"><div><span>Current period</span><strong>${esc(currency ? currencyFormat.format(current) : numberFormat.format(current))}</strong><i style="width:${Math.max(0,current/max*100)}%"></i></div><div><span>Previous period</span><strong>${esc(currency ? currencyFormat.format(previous) : numberFormat.format(previous))}</strong><i style="width:${Math.max(0,previous/max*100)}%"></i></div></div>`;
}

function renderTablePanel(title, headers, rows, reportKey) {
  const page = state.pages[reportKey] || 0;
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleRows = rows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  return `<section class="card reports-panel reports-table-panel"><div class="reports-panel-heading"><div><h2>${esc(title)}</h2><p>${numberFormat.format(rows.length)} matching records</p></div><button class="btn btn-secondary btn-sm" type="button" data-report-export="${reportKey}" ${rows.length ? "" : "disabled"}>Export CSV</button></div>${rows.length ? `<div class="reports-table-scroll"><table class="data-table reports-table"><thead><tr>${headers.map((header) => `<th>${esc(header)}</th>`).join("")}</tr></thead><tbody>${visibleRows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell ?? "—")}</td>`).join("")}</tr>`).join("")}</tbody></table></div><footer class="reports-table-pagination"><span>Page ${safePage+1} of ${totalPages}</span><div><button class="btn btn-secondary btn-sm" type="button" data-page="${reportKey}" data-direction="prev" ${safePage===0?"disabled":""}>Previous</button><button class="btn btn-secondary btn-sm" type="button" data-page="${reportKey}" data-direction="next" ${safePage>=totalPages-1?"disabled":""}>Next</button></div></footer>` : `<div class="reports-inline-empty">No matching records for this period.</div>`}</section>`;
}

function renderRecentOrders(orders) {
  const recent = orders.slice().sort((a,b) => (b.orderDate?.getTime() || 0) - (a.orderDate?.getTime() || 0)).slice(0,5);
  if (!recent.length) return `<div class="reports-inline-empty">No orders in this period.</div>`;
  return `<div class="reports-recent-list">${recent.map((order) => `<a href="#/orders/${encodeURIComponent(order.id)}" data-link><span><strong>${esc(order.orderId)}</strong><small>${esc(order.customerName || "Customer not recorded")} · ${esc(formatDate(order.orderDate))}</small></span><b>${esc(formatOrderAmount(order))}</b></a>`).join("")}</div>`;
}

function renderCustomerActivity(customers) {
  if (!customers.length) return `<div class="reports-inline-empty">No customer records with a recorded created date.</div>`;
  return `<div class="reports-recent-list">${customers.map((customer) => `<a href="#/customers/${encodeURIComponent(customer.id)}" data-link><span><strong>${esc(customer.name || "Customer")}</strong><small>${esc(customer.email || "Email not recorded")} · record created ${esc(formatDate(customer.createdAt))}</small></span><span class="reports-activity-tag">New record</span></a>`).join("")}</div>`;
}

function dataWarnings(summary) {
  const notices = [];
  if (!summary.amountsComplete) notices.push("Some successful orders have a missing, invalid or non-INR total. Revenue and average order value are unavailable rather than estimated.");
  if (!summary.productSnapshotsComplete) notices.push("Some successful orders have incomplete product snapshots. Product totals may be incomplete; missing values were not reconstructed from current catalogue prices.");
  if (summary.paymentDateMissing) notices.push(`${numberFormat.format(summary.paymentDateMissing)} successful order(s) in the order-date selection have no paidAt timestamp. They cannot be assigned to a date-filtered paid period; All Time can still count their recorded successful status and order amount.`);
  if (summary.methodNotRecorded) notices.push(`${numberFormat.format(summary.methodNotRecorded)} order(s) have no supported payment method recorded. Method breakdowns include only UPI, Card and Netbanking.`);
  if (summary.duplicatePaymentIds) notices.push(`${numberFormat.format(summary.duplicatePaymentIds)} payment ID(s) are attached to more than one successful order. Payment, product and customer totals affected by this ambiguity are shown as unavailable rather than double-counted.`);
  if (summary.lifecycleConflicts) notices.push(`${numberFormat.format(summary.lifecycleConflicts)} order(s) are both Cancelled and payment Success, which conflicts with the documented order lifecycle. Their verified payment remains in payment revenue; their products and customer purchases are excluded from sales analytics.`);
  if (summary.unknownOrderStatuses) notices.push(`${numberFormat.format(summary.unknownOrderStatuses)} order(s) have an unrecognized order status and are not included in named status counts.`);
  if (summary.unknownPaymentStatuses) notices.push(`${numberFormat.format(summary.unknownPaymentStatuses)} order(s) have an unrecognized payment status and are not included in named payment counts.`);
  return notices.length ? `<aside class="reports-data-warning" role="status">${notices.map((notice) => `<p>${esc(notice)}</p>`).join("")}</aside>` : "";
}

function onSubmit(event) {
  if (!event.target.matches("[data-report-filter]")) return;
  event.preventDefault();
  const form = event.target;
  const range = form.elements.range.value;
  try {
    const custom = range === "custom" ? { start: form.elements.startDate.value, end: form.elements.endDate.value } : null;
    getReportsBounds(range, custom);
    state.range = range;
    state.draftRange = range;
    state.custom = custom;
    state.pages = {};
    state.filterError = "";
    loadReports(document.getElementById("admin-page-content"), true);
  } catch (error) {
    state.filterError = error?.message || "Choose a valid reporting period.";
    render(document.getElementById("admin-page-content"));
  }
}

function onChange(event) {
  if (event.target.name !== "range") return;
  const root = document.getElementById("admin-page-content");
  const range = event.target.value;
  state.draftRange = range;
  if (range === "custom" && state.range !== "custom") state.custom = null;
  state.filterError = "";
  render(root);
}

function onClick(event) {
  const root = document.getElementById("admin-page-content");
  const tab = event.target.closest("[data-report-tab]");
  if (tab) { state.activeTab = tab.dataset.reportTab; render(root); return; }
  if (event.target.closest("[data-report-refresh]")) { loadReports(root, true); return; }
  if (event.target.closest("[data-report-retry]")) { loadReports(root, true); return; }
  const pageButton = event.target.closest("[data-page]");
  if (pageButton && !pageButton.disabled) {
    const key = pageButton.dataset.page;
    const delta = pageButton.dataset.direction === "next" ? 1 : -1;
    state.pages[key] = Math.max(0, (state.pages[key] || 0) + delta);
    render(root); return;
  }
  const exportButton = event.target.closest("[data-report-export]");
  if (exportButton) exportReport(exportButton.dataset.reportExport);
}

function exportReport(key) {
  const current = summarize(state.data.current);
  const rowsByKey = {
    revenue: { headers: ["Order ID", "Paid Date", "Order Status", "Payment Method", "Amount INR"], rows: current.paidOrders.map((o) => [o.orderId, csvDate(o.paidAt), o.orderStatus, o.paymentMethod || "Not recorded", validINRAmount(o) ? o.amount : "Unavailable"]) },
    orders: { headers: ["Order ID", "Order Date", "Customer", "Order Amount INR", "Payment Method", "Payment Status", "Order Status"], rows: current.orders.map((o) => [o.orderId, csvDate(o.orderDate), o.customerName || "Not recorded", validINRAmount(o) ? o.amount : "Unavailable", o.paymentMethod || "Not recorded", o.paymentStatus, o.orderStatus]) },
    products: { headers: ["Product Name", "Product ID", "Units Sold", "Snapshot Line Revenue INR", "Average Selling Price INR"], rows: [...(current.productSnapshotsComplete ? [] : [["WARNING: incomplete product/payment data; totals are unavailable or partial", "", "", "", ""]]), ...current.products.map((p) => [p.name, p.id, current.duplicatePaymentIds ? "Unavailable" : p.units, current.duplicatePaymentIds ? "Unavailable" : p.revenue, current.duplicatePaymentIds ? "Unavailable" : p.priceWeighted / p.units])] },
    customers: { headers: ["Customer Name", "Email", "Successful Orders in Period", "Spent INR", "First Paid Date", "Last Paid Date"], rows: current.customers.map((c) => [c.name || "Not recorded", c.email || "Not recorded", c.orders, c.spendComplete ? c.spend : "Unavailable", csvDate(c.firstPaidAt), csvDate(c.lastPaidAt)]) },
    payments: { headers: ["Order ID", "Order Date", "Payment Method", "Payment Status", "Order Status", "Amount INR"], rows: current.orders.map((o) => [o.orderId, csvDate(o.orderDate), o.paymentMethod || "Not recorded", o.paymentStatus, o.orderStatus, o.paymentStatus === "Success" ? (validINRAmount(o) ? o.amount : "Unavailable") : ""]) }
  };
  const report = rowsByKey[key];
  if (!report) return;
  const csv = [report.headers, ...report.rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `little-genius-${key}-${state.range}-${new Date().toISOString().slice(0,10)}.csv`;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function csvCell(value) {
  let text = String(value ?? "");
  if (typeof value === "string" && /^[\t\r ]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function csvDate(value) { return value ? formatAdminDate(value, { includeTime: true }) : "Not recorded"; }
function validINRAmount(order) { return order.amount !== null && order.amount >= 0 && order.currency === "INR"; }
function formatOrderAmount(order) { return validINRAmount(order) ? currencyFormat.format(order.amount) : "Unavailable"; }
function formatDate(value) {
  if (!value) return "Not recorded";
  return formatAdminDate(value);
}
function formatDateKey(key) { return formatAdminDate(new Date(`${key}T12:00:00Z`), { timeZone: "UTC" }); }
function indiaDateKey(date) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function getIndiaTodayKey() { return indiaDateKey(new Date()); }
function shiftDay(key, days) { const date = new Date(`${key}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0,10); }
function rangeLabel(range, custom) { return range === "custom" && custom ? `${custom.start} – ${custom.end} (India time)` : RANGE_OPTIONS.find(([value]) => value === range)?.[1] || "Selected range"; }
function comparisonText(current, previous, higherIsBetter) {
  if (current === null || current === undefined || previous === null || previous === undefined) return "Comparison unavailable";
  if (previous === 0) return current === 0 ? "No change vs previous" : `New in this period · ${higherIsBetter ? "positive" : "negative"}`;
  const percent = ((current - previous) / Math.abs(previous)) * 100;
  if (percent === 0) return "No change vs previous";
  const movement = current > previous ? "higher" : "lower";
  const impact = ((current > previous) === higherIsBetter) ? "positive" : "negative";
  return `${Math.abs(percent).toFixed(1)}% ${movement} · ${impact} vs previous`;
}
function trendClass(current, previous, higherIsBetter) {
  if (current === null || previous === null || previous === undefined) return "trend-neutral";
  if (current === previous) return "trend-neutral";
  return ((current > previous) === higherIsBetter) ? "trend-positive" : "trend-negative";
}
function esc(value) { return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[char]); }
