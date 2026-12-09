
/**
 * LITTLE GENIUS ADMIN PANEL
 * ORDER DETAILS MODULE
 */

import { getOrderDetails } from "../../services/orders.js";
import { formatAdminDate } from "../../services/admin-settings.js";
import { navigate } from "../../core/router.js";

let detailRequestSequence = 0;

const escapeHTML = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);

const safeImageUrl = (value) => {
  if (!value) return "";

  try {
    const url = new URL(value, window.location.origin);

    if (url.protocol === "https:" || url.protocol === "http:") {
      return escapeHTML(url.href);
    }
  } catch {
    return "";
  }

  return "";
};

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

  let dateValue = value;

  if (typeof value === "object" && !(value instanceof Date)) {
    const seconds = value.seconds ?? value._seconds;

    if (typeof seconds === "number") {
      dateValue = seconds * 1000;
    }
  }

  const date = new Date(dateValue);

  if (Number.isNaN(date.getTime())) return "—";

  return formatAdminDate(date, { includeTime: true });
};

function statusClass(value) {
  const normalized = String(value || "").toLowerCase();

  if ([
    "success",
    "paid",
    "completed",
    "confirmed",
    "available",
    "fully downloaded"
  ].includes(normalized)) {
    return "success";
  }

  if ([
    "failed",
    "cancelled",
    "expired"
  ].includes(normalized)) {
    return "danger";
  }

  if ([
    "pending",
    "processing"
  ].includes(normalized)) {
    return "warning";
  }

  return "neutral";
}

function renderStatus(value) {
  return `
    <span class="order-status-badge ${statusClass(value)}">
      ${escapeHTML(value || "Unknown")}
    </span>
  `;
}

function renderInfo(label, value) {
  const displayValue =
    value === null || value === undefined || value === ""
      ? "—"
      : String(value);

  return `
    <div class="order-detail-info">
      <span>${escapeHTML(label)}</span>
      <strong>${escapeHTML(displayValue)}</strong>
    </div>
  `;
}

function renderProducts(order) {
  const products = Array.isArray(order.products)
    ? order.products.filter((product) => product && typeof product === "object")
    : [];

  if (!products.length) {
    return `<p>No products found in this order.</p>`;
  }

  return `
    <div class="order-products-table-wrapper">
      <table class="orders-table">
        <thead>
          <tr>
            <th>Product</th>
            <th>Selling Price</th>
            <th>Quantity</th>
            <th>Page Count</th>
            <th>File Format</th>
            <th>Total</th>
          </tr>
        </thead>

        <tbody>
          ${products.map((product) => {
            const imageUrl = safeImageUrl(product.mainImage);

            return `
              <tr>
                <td>
                  <div class="order-product-cell">
                    ${
                      imageUrl
                        ? `<img
                            src="${imageUrl}"
                            alt="${escapeHTML(product.name)}"
                            class="order-product-image"
                            loading="lazy"
                          >`
                        : ""
                    }

                    <div>
                      <strong>${escapeHTML(product.name)}</strong>
                      <span>
                        Product ID: ${escapeHTML(product.productId)}
                      </span>
                    </div>
                  </div>
                </td>

                <td>
                  ${escapeHTML(formatCurrency(
                    product.sellingPrice,
                    order.currency
                  ))}
                </td>

                <td>${escapeHTML(product.quantity ?? "—")}</td>
                <td>${escapeHTML(product.pageCount ?? "—")}</td>
                <td>${escapeHTML(product.fileFormat || "—")}</td>

                <td>
                  <strong>
                    ${escapeHTML(formatCurrency(
                      product.totalPrice,
                      order.currency
                    ))}
                  </strong>
                </td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderOrder(order) {
  const customer = order.customerDetails || {};
  const currency = order.currency || "INR";

  return `
    <section class="order-details-page">

      <div class="page-header order-details-header">
        <div>
          <button
            type="button"
            id="back-to-orders"
            class="btn-secondary"
          >
            ← Back to Orders
          </button>

          <h1 class="page-title">Order Details</h1>

          <p class="page-description">
            Complete information about this customer order.
          </p>
        </div>

        <div class="order-details-header-status">
          ${renderStatus(order.orderStatus)}
          ${renderStatus(order.paymentStatus)}
        </div>
      </div>

      <section class="order-detail-card">
        <div class="order-detail-card-header">
          <div>
            <h2>Order Information</h2>
            <p>
              Order ID: <strong>${escapeHTML(order.orderId)}</strong>
            </p>
          </div>

          ${renderStatus(order.downloadStatus)}
        </div>

        <div class="order-detail-grid">
          ${renderInfo("Order ID", order.orderId)}
          ${renderInfo("Order Date", formatDate(order.createdAt))}
          ${renderInfo("Last Updated", formatDate(order.updatedAt))}
          ${renderInfo("Payment Date", formatDate(order.paidAt))}
          ${renderInfo("Order Status", order.orderStatus)}
          ${renderInfo("Customer ID", order.customerId)}
          ${renderInfo("Currency", currency)}
        </div>
      </section>

      <section class="order-detail-card">
        <h2>Customer Information</h2>

        <div class="order-detail-grid">
          ${renderInfo("Customer Name", customer.name)}
          ${renderInfo("Email Address", customer.email)}
          ${renderInfo("Phone Number", customer.phone)}
        </div>
      </section>

      <section class="order-detail-card">
        <div class="order-detail-card-header">
          <div>
            <h2>Ordered Products</h2>
            <p>
              ${Array.isArray(order.products)
                ? order.products.filter((product) => product && typeof product === "object").length
                : 0}
              products in this order
            </p>
          </div>
        </div>

        ${renderProducts(order)}
      </section>

      <section class="order-detail-card">
        <h2>Payment Information</h2>

        <div class="order-detail-grid">
          ${renderInfo("Payment Status", order.paymentStatus)}
          ${renderInfo("Payment ID", order.paymentId)}
        </div>
        <p class="order-history-unavailable">
          Payment event history is not stored in the current order schema.
        </p>
      </section>

      <section class="order-detail-card">
        <h2>Download Information</h2>
        <div class="order-detail-grid">
          ${renderInfo("Download Status", order.downloadStatus)}
        </div>
        <p class="order-history-unavailable">
          Download history is not stored in the current order schema.
        </p>
      </section>

      <section class="order-detail-card order-summary-card">
        <h2>Order Summary</h2>

        <div class="order-summary-row">
          <span>Subtotal</span>
          <strong>
            ${escapeHTML(formatCurrency(order.subtotal, currency))}
          </strong>
        </div>

        <div class="order-summary-row">
          <span>Discount</span>
          <strong>
            ${escapeHTML(
              order.discountAmount !== null &&
              order.discountAmount !== undefined &&
              order.discountAmount !== "" &&
              Number.isFinite(Number(order.discountAmount))
                ? `-${formatCurrency(Math.abs(Number(order.discountAmount)), currency)}`
                : "—"
            )}
          </strong>
        </div>

        <div class="order-summary-row order-summary-total">
          <span>Total Amount</span>
          <strong>
            ${escapeHTML(formatCurrency(order.totalAmount, currency))}
          </strong>
        </div>
      </section>

      <section class="order-detail-card">
        <h2>Coupon Information</h2>

        ${
          order.couponDetails
            ? `<pre class="order-coupon-details">${escapeHTML(
                JSON.stringify(order.couponDetails, null, 2)
              )}</pre>`
            : `<p>No coupon applied to this order.</p>`
        }
      </section>

    </section>
  `;
}

function attachBackButton(root) {
  const button = root.querySelector("#back-to-orders");

  if (button) {
    button.addEventListener("click", () => {
      navigate("/orders");
    });
  }
}

async function loadOrderDetails(orderId, root) {
  const requestId = ++detailRequestSequence;
  root.innerHTML = `
    <section class="order-details-page">
      <p role="status" aria-live="polite">Loading order details...</p>
    </section>
  `;
  const requestView = root.querySelector(".order-details-page");

  try {
    const order = await getOrderDetails(orderId);
    if (requestId !== detailRequestSequence || !root.contains(requestView)) return;
    if (!order) throw new Error("Order not found.");

    root.innerHTML = renderOrder(order);
    attachBackButton(root);
  } catch (error) {
    if (requestId !== detailRequestSequence || !root.contains(requestView)) return;
    console.error("Order details loading failed:", error);

    const message = error?.code === "permission-denied"
      ? "You do not have permission to read this order. Confirm your admin access and retry."
      : ["unavailable", "deadline-exceeded", "network-request-failed"].includes(error?.code)
        ? "A network error prevented this order from loading. Check your connection and retry."
        : error?.message || "Unable to load this order. Please retry.";

    root.innerHTML = `
      <section class="order-details-page">
        <button type="button" id="back-to-orders" class="btn-secondary">
          Back to Orders
        </button>
        <div class="order-detail-card">
          <h2>Unable to Load Order</h2>
          <p class="orders-error">${escapeHTML(message)}</p>
          <button type="button" id="retry-order-details" class="btn-secondary">Retry</button>
        </div>
      </section>
    `;

    attachBackButton(root);
    root.querySelector("#retry-order-details")
      ?.addEventListener("click", () => loadOrderDetails(orderId, root));
  }
}

/**
 * Render Order Details page.
 */
export async function renderOrderDetails(orderId) {
  const root = document.getElementById("admin-page-content");

  if (!root) {
    throw new Error("Admin page content container not found.");
  }

  root.innerHTML = `
    <section class="order-details-page">
      <p>Loading order details...</p>
    </section>
  `;

  try {
    if (
      typeof orderId !== "string" ||
      !orderId.trim()
    ) {
      throw new Error("A valid Order ID is required.");
    }

    await loadOrderDetails(orderId.trim(), root);

  } catch (error) {
    console.error("Order details loading failed:", error);

    root.innerHTML = `
      <section class="order-details-page">

        <button
          type="button"
          id="back-to-orders"
          class="btn-secondary"
        >
          ← Back to Orders
        </button>

        <div class="order-detail-card">
          <h2>Unable to Load Order</h2>

          <p class="orders-error">
            ${escapeHTML(
              error.message ||
              "Something went wrong while loading this order."
            )}
          </p>
        </div>

      </section>
    `;

    attachBackButton(root);
  }
}
