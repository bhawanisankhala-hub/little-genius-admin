import {
  changeCouponStatus,
  createCoupon,
  deleteCoupon,
  duplicateCoupon,
  getCouponDetails,
  getCouponSummary,
  getCouponUsageHistory,
  listCoupons,
  updateCoupon
} from "../../services/coupons.js";
import { getProduct, getProductsPage } from "../../services/products.js";
import { getCategoriesByIds, getCategoriesPage } from "../../services/categories.js";
import { navigate } from "../../core/router.js";
import { notify } from "../../services/notifications.js";

const PAGE_SIZES = [10, 20, 50];
const STORED_STATUSES = ["Draft", "Active", "Inactive"];
const COUPON_STATUSES = ["All", "Draft", "Active", "Inactive", "Expired"];
const DISCOUNT_TYPES = ["Percentage", "Fixed Amount"];
const MAX_RESTRICTED_IDS = 50;
const IST_ZONE = "Asia/Kolkata";
let viewSequence = 0;

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function isCurrent(root, page, sequence) {
  return sequence === viewSequence && root.contains(page);
}

function couponRequestError(error, fallback) {
  const message = typeof error?.message === "string" ? error.message.trim() : "";
  if (message && !/^functions\/[a-z-]+$/i.test(message) && message.toLowerCase() !== "internal") {
    return message;
  }

  const code = String(error?.code || "").replace(/^functions\//i, "").toLowerCase();
  if (code === "unauthenticated" || code === "permission-denied") {
    return "Your admin session could not be verified. Sign in again and retry.";
  }
  if (code === "unavailable" || code === "deadline-exceeded") {
    return "The Coupons service is temporarily unavailable. Please retry.";
  }
  if (code === "internal" || message.toLowerCase() === "internal") {
    return `${fallback} The server could not complete the request. Please retry.`;
  }
  return fallback;
}

function formatInrPaise(value) {
  if (!Number.isSafeInteger(value) || value < 0) return "Not Available";
  const paise = BigInt(value);
  const rupees = paise / 100n;
  const remainder = String(paise % 100n).padStart(2, "0");
  return `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(rupees))}.${remainder}`;
}

function formatDiscount(coupon) {
  if (coupon.discountType === "Percentage" && Number.isSafeInteger(coupon.percentageBps)) {
    const whole = Math.floor(coupon.percentageBps / 100);
    const decimal = String(coupon.percentageBps % 100).padStart(2, "0").replace(/0+$/, "");
    return `${whole}${decimal ? `.${decimal}` : ""}%`;
  }
  if (coupon.discountType === "Fixed Amount") return formatInrPaise(coupon.fixedAmountPaise);
  return "Not Available";
}

function formatIstDate(value, includeTime = true) {
  if (!value) return "Not Available";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not Available";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit", month: "short", year: "numeric",
    ...(includeTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: IST_ZONE
  }).format(date);
}

function effectiveLabel(item) {
  if (item.availability === "Upcoming") return "Upcoming";
  if (item.effectiveStatus === "Expired" || item.availability === "Expired") return "Expired";
  return item.effectiveStatus || item.status || "Unknown";
}

function statusClass(status) {
  return ({
    Active: "success", Upcoming: "info", Expired: "danger",
    Draft: "neutral", Inactive: "warning"
  })[status] || "neutral";
}

function statusBadge(item) {
  const label = effectiveLabel(item);
  return `<span class="order-status-badge ${statusClass(label)}">${escapeHTML(label)}</span>`;
}

function pageShell(className, title, description, content) {
  const heading = title || description ? `
      <header class="page-header coupons-heading">
        <div><h1>${title}</h1><p>${description}</p></div>
      </header>` : "";
  return `
    <main class="coupons-page ${className}">
      ${heading}
      ${content}
    </main>`;
}

function addDialog(page, title, body, submitLabel, destructive = false) {
  const dialog = page.querySelector("[data-coupon-dialog]");
  dialog.innerHTML = `
    <form class="coupon-dialog-form">
      <header><h2 id="coupon-dialog-title">${title}</h2><button type="button" class="coupon-dialog-close" data-dialog-close aria-label="Close dialog">×</button></header>
      <div class="coupon-dialog-body">${body}</div>
      <div class="coupon-dialog-actions">
        <button type="button" class="btn-secondary" data-dialog-close>Cancel</button>
        <button type="submit" class="${destructive ? "btn-danger" : "btn-primary"}" data-dialog-submit>${submitLabel}</button>
      </div>
    </form>`;
  if (!dialog.open) dialog.showModal();
  return dialog;
}

function bindDialogClose(dialog) {
  dialog.querySelectorAll("[data-dialog-close]").forEach((button) =>
    button.addEventListener("click", () => dialog.close())
  );
}

function renderSummaryCards(summary) {
  const metrics = [
    ["Total Coupons", summary.total],
    ["Active", summary.active],
    ["Expired", summary.expired],
    ["Draft", summary.draft],
    ["Inactive", summary.inactive],
    ["Upcoming", "Included in Active"]
  ];
  return `${metrics.map(([label, value]) => `
    <article class="card coupon-stat-card"><p>${label}</p><strong>${Number.isSafeInteger(value) ? value : escapeHTML(value)}</strong></article>`).join("")}
    <p class="coupon-summary-note">Upcoming is a derived availability state and is included in Active. Deleted totals and discount-type breakdowns are not provided by the summary API.</p>`;
}

function renderCouponRow(coupon) {
  const couponId = encodeURIComponent(coupon.couponId);
  const code = escapeHTML(coupon.code);
  const used = Number(coupon.usageCount) || 0;
  const reserved = Number(coupon.reservedUsesCount) || 0;
  const usage = coupon.maxTotalUses === null
    ? `${used} used / Unlimited; ${reserved} pending`
    : `${used} used / ${coupon.maxTotalUses}; ${reserved} pending`;
  const validity = `${formatIstDate(coupon.startsAt)}<span class="coupon-secondary-value">to ${formatIstDate(coupon.expiresAt)}</span>`;
  const discount = coupon.discountType === "Percentage" && coupon.maxDiscountAmountPaise !== null
    ? `${escapeHTML(formatDiscount(coupon))}<span class="coupon-secondary-value">Cap ${escapeHTML(formatInrPaise(coupon.maxDiscountAmountPaise))}</span>`
    : escapeHTML(formatDiscount(coupon));
  return `
    <tr>
      <td><a class="coupon-code coupon-code-link" href="#/coupons/${couponId}" data-link>${code}</a></td>
      <td>${escapeHTML(coupon.discountType || "Not Available")}</td>
      <td>${discount}</td>
      <td class="coupon-validity-cell">${validity}</td>
      <td>${escapeHTML(usage)}</td>
      <td>${statusBadge(coupon)}</td>
      <td class="coupon-action-cell"><button type="button" class="coupon-row-menu-trigger" data-coupon-menu-trigger data-coupon-id="${escapeHTML(coupon.couponId)}" aria-label="Actions for coupon ${code}" aria-haspopup="menu" aria-expanded="false"><span aria-hidden="true">&#8942;</span></button></td>
    </tr>`;
}

function couponListMarkup() {
  return `
    <section class="coupon-summary-block" aria-label="Coupon summary">
      <div class="coupon-section-heading"><div><h2>Overview</h2><p>Upcoming coupons are included in Active and identified in the list.</p></div></div>
      <div class="coupon-summary-grid" data-coupon-summary><div class="coupon-summary-loading" role="status">Loading coupon summary…</div></div>
      <div class="coupon-summary-error" data-summary-error role="alert" hidden><span></span><button type="button" class="btn-secondary btn-sm" data-summary-retry>Retry</button></div>
    </section>
    <section class="coupon-list-card card" aria-label="Coupon listing">
      <div class="coupon-section-heading"><div><h2>Coupons</h2><p>Codes are searched exactly after normalization. Results follow the backend’s status-specific order.</p></div>
        <a href="#/coupons/new" class="btn-primary" data-link>Add Coupon</a></div>
      <form class="coupon-toolbar" data-coupon-filter-form>
        <label>Coupon code<input type="search" name="code" maxlength="32" placeholder="Exact code" autocomplete="off"></label>
        <label>Status<select name="status">${COUPON_STATUSES.map((status) => `<option value="${status}">${status === "All" ? "All statuses" : status}</option>`).join("")}</select></label>
        <label>Discount type<select name="discountType"><option value="">All types</option>${DISCOUNT_TYPES.map((type) => `<option>${type}</option>`).join("")}</select></label>
        <div class="coupon-toolbar-actions"><button type="submit" class="btn-primary">Search</button><button type="reset" class="btn-outline">Clear</button></div>
      </form>
      <div class="coupon-load-state" data-coupon-loading role="status" hidden>Loading coupons…</div>
      <div class="coupon-load-error" data-coupon-error role="alert" hidden><span></span><button type="button" class="btn-secondary btn-sm" data-coupon-retry>Retry</button></div>
      <div class="coupon-empty-state" data-coupon-empty hidden><strong>No coupons found</strong><p>Try a different code or filter, or create a coupon.</p></div>
      <div class="table-wrapper coupon-table-wrapper" data-coupon-table-wrap hidden>
        <table class="data-table coupon-table">
          <thead><tr><th>Coupon Code</th><th>Discount Type</th><th>Discount Value</th><th>Validity (IST)</th><th>Usage</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody data-coupon-rows></tbody>
        </table>
      </div>
      <footer class="coupon-pagination" data-coupon-pagination hidden>
        <label>Rows per page<select data-coupon-page-size>${PAGE_SIZES.map((size) => `<option value="${size}" ${size === 20 ? "selected" : ""}>${size}</option>`).join("")}</select></label>
        <span data-coupon-page-info>Page 1</span>
        <div><button type="button" class="btn-secondary" data-coupon-previous disabled>Previous</button><button type="button" class="btn-secondary" data-coupon-next disabled>Next</button></div>
      </footer>
    </section>
    <div class="coupon-row-menu" data-coupon-row-menu role="menu" aria-label="Coupon actions" hidden>
      <button type="button" role="menuitem" data-coupon-menu-action="edit"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg><span>Edit Coupon</span></button>
      <button type="button" role="menuitem" data-coupon-menu-action="duplicate"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg><span>Duplicate Coupon</span></button>
      <button type="button" role="menuitem" data-coupon-menu-action="status"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.6 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.4-3"/></svg><span>Change Status</span></button>
      <button type="button" role="menuitem" data-coupon-menu-action="delete"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6"/></svg><span>Delete Coupon</span></button>
    </div>
    <dialog class="coupon-dialog" data-coupon-dialog aria-labelledby="coupon-dialog-title"></dialog>`;
}

function closeCouponRowMenu(page, restoreFocus = false) {
  const menu = page.querySelector("[data-coupon-row-menu]");
  if (!menu || menu.hidden) return;
  const trigger = page.querySelector("[data-coupon-menu-trigger][aria-expanded='true']");
  menu.hidden = true;
  menu.removeAttribute("data-coupon-id");
  page.querySelectorAll("[data-coupon-menu-trigger][aria-expanded='true']").forEach((button) => button.setAttribute("aria-expanded", "false"));
  if (restoreFocus) trigger?.focus();
}

function openCouponRowMenu(page, trigger) {
  const menu = page.querySelector("[data-coupon-row-menu]");
  if (!menu) return;
  const couponId = trigger.dataset.couponId;
  if (!menu.hidden && menu.dataset.couponId === couponId) {
    closeCouponRowMenu(page);
    return;
  }
  closeCouponRowMenu(page);
  menu.dataset.couponId = couponId;
  menu.hidden = false;
  const rect = trigger.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const margin = 8;
  const left = Math.max(margin, Math.min(rect.right - menuRect.width, window.innerWidth - menuRect.width - margin));
  const below = window.innerHeight - rect.bottom - margin;
  const top = below >= menuRect.height + 6
    ? rect.bottom + 6
    : Math.max(margin, rect.top - menuRect.height - 6);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  trigger.setAttribute("aria-expanded", "true");
  menu.querySelector("[role='menuitem']")?.focus();
}

function updateCouponPagination(page, state) {
  const pager = page.querySelector("[data-coupon-pagination]");
  pager.hidden = !state.hasRows;
  page.querySelector("[data-coupon-page-info]").textContent = `Page ${state.pageIndex + 1}`;
  page.querySelector("[data-coupon-previous]").disabled = state.loading || state.pageIndex === 0;
  page.querySelector("[data-coupon-next]").disabled = state.loading || !state.hasMore || Boolean(state.pendingPage);
  page.querySelector("[data-coupon-page-size]").disabled = state.loading;
}

async function loadSummary(root, page, sequence) {
  const requestId = ++page._summaryRequestId;
  const errorBox = page.querySelector("[data-summary-error]");
  errorBox.hidden = true;
  try {
    const summary = await getCouponSummary();
    if (!isCurrent(root, page, sequence) || requestId !== page._summaryRequestId) return;
    page.querySelector("[data-coupon-summary]").innerHTML = renderSummaryCards(summary);
  } catch (error) {
    if (!isCurrent(root, page, sequence) || requestId !== page._summaryRequestId) return;
    page.querySelector("[data-coupon-summary]").innerHTML = '<div class="coupon-summary-loading" role="status">Coupon summary is unavailable.</div>';
    errorBox.querySelector("span").textContent = couponRequestError(error, "Coupon summary could not be loaded.");
    errorBox.hidden = false;
  }
}

async function loadCouponPage(root, page, state, sequence, requested = null) {
  const request = requested || state.pendingPage || { pageIndex: state.pageIndex, token: state.pageTokens[state.pageIndex] || null };
  const requestId = ++state.requestId;
  state.loading = true;
  page.querySelector("[data-coupon-loading]").hidden = false;
  page.querySelector("[data-coupon-error]").hidden = true;
  page.querySelector("[data-coupon-empty]").hidden = true;
  updateCouponPagination(page, state);
  try {
    const filters = {
      pageSize: state.pageSize,
      status: state.status,
      discountType: state.discountType || null,
      code: state.code || null,
      pageToken: state.code ? null : request.token
    };
    const result = await listCoupons(filters);
    if (!isCurrent(root, page, sequence) || requestId !== state.requestId) return;
    state.pageIndex = request.pageIndex;
    state.pendingPage = null;
    state.pageTokens[state.pageIndex] = request.token;
    if (result.nextPageToken && !state.code) state.pageTokens[state.pageIndex + 1] = result.nextPageToken;
    state.coupons = Array.isArray(result.coupons) ? result.coupons : [];
    state.hasMore = Boolean(result.nextPageToken) && !state.code;
    state.hasRows = state.coupons.length > 0;
    page.querySelector("[data-coupon-rows]").innerHTML = state.coupons.map(renderCouponRow).join("");
    page.querySelector("[data-coupon-table-wrap]").hidden = !state.hasRows;
    page.querySelector("[data-coupon-empty]").hidden = state.hasRows;
  } catch (error) {
    if (!isCurrent(root, page, sequence) || requestId !== state.requestId) return;
    state.pendingPage = request;
    const box = page.querySelector("[data-coupon-error]");
    box.querySelector("span").textContent = couponRequestError(error, "Coupons could not be loaded.");
    box.hidden = false;
  } finally {
    if (isCurrent(root, page, sequence) && requestId === state.requestId) {
      state.loading = false;
      page.querySelector("[data-coupon-loading]").hidden = true;
      updateCouponPagination(page, state);
    }
  }
}

async function duplicateFromList(root, page, state, sequence, couponId) {
  const item = state.coupons.find((coupon) => coupon.couponId === couponId);
  if (!item) return;
  const dialog = addDialog(page, "Duplicate coupon", `
    <div class="coupon-dialog-intro"><span class="coupon-dialog-kicker">New Draft</span><p>A new Draft will be created from <strong>${escapeHTML(item.code)}</strong>. Usage history and counters are not copied.</p></div>
    <section class="coupon-dialog-section"><div><h3>New coupon details</h3><p>Choose a unique code for the copied configuration.</p></div>
      <label class="coupon-field">New coupon code<input name="newCode" minlength="3" maxlength="32" pattern="[A-Za-z0-9_-]{3,32}" required autocomplete="off" placeholder="e.g. SUMMER20"><small>3–32 letters, numbers, hyphens or underscores.</small></label>
    </section>
    <p class="coupon-dialog-error" data-dialog-error role="alert" hidden></p>
    <a class="coupon-reload-conflict" data-duplicate-resume hidden data-link>Resume the new Draft</a>
    <a class="coupon-reload-conflict" data-duplicate-resume hidden data-link>Resume the new Draft</a>
  `, "Duplicate Coupon");
  dialog.classList.add("coupon-duplicate-dialog");
  bindDialogClose(dialog);
  dialog.querySelector('[name="newCode"]').addEventListener("input", (event) => {
    event.target.value = event.target.value.normalize("NFKC").toUpperCase();
  });
  dialog.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = dialog.querySelector("[data-dialog-submit]");
    const code = dialog.querySelector('[name="newCode"]').value.trim().toUpperCase();
    button.disabled = true;
    try {
      const result = await duplicateCoupon(couponId, code);
      if (!isCurrent(root, page, sequence)) return;
      dialog.close();
      notify.success("Coupon duplicated", `${result.coupon.code} was created as Draft.`);
      await loadSummary(root, page, sequence);
      await navigate(`/coupons/${encodeURIComponent(result.couponId)}`);
    } catch (error) {
      if (!isCurrent(root, page, sequence)) return;
      dialog.querySelector("[data-dialog-error]").textContent = error.message || "Coupon could not be duplicated.";
      dialog.querySelector("[data-dialog-error]").hidden = false;
    } finally {
      button.disabled = false;
    }
  });
  dialog.querySelector('[name="newCode"]').focus();
}

function editFromList(couponId) {
  return navigate(`/coupons/${encodeURIComponent(couponId)}/edit`);
}

function bindCouponList(root, page, state, sequence) {
  const form = page.querySelector("[data-coupon-filter-form]");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    state.code = form.elements.code.value.trim().toUpperCase();
    state.status = form.elements.status.value;
    state.discountType = form.elements.discountType.value;
    state.pageIndex = 0;
    state.pageTokens = [null];
    state.pendingPage = null;
    state.hasMore = false;
    loadCouponPage(root, page, state, sequence, { pageIndex: 0, token: null });
  });
  form.addEventListener("reset", () => queueMicrotask(() => {
    state.code = "";
    state.status = "All";
    state.discountType = "";
    state.pageIndex = 0;
    state.pageTokens = [null];
    state.pendingPage = null;
    state.hasMore = false;
    loadCouponPage(root, page, state, sequence, { pageIndex: 0, token: null });
  }));
  page.querySelector("[data-coupon-page-size]").addEventListener("change", (event) => {
    state.pageSize = Number(event.target.value);
    state.pageIndex = 0;
    state.pageTokens = [null];
    state.pendingPage = null;
    loadCouponPage(root, page, state, sequence, { pageIndex: 0, token: null });
  });
  page.querySelector("[data-coupon-previous]").addEventListener("click", () => {
    if (state.pageIndex === 0 || state.loading) return;
    loadCouponPage(root, page, state, sequence, { pageIndex: state.pageIndex - 1, token: state.pageTokens[state.pageIndex - 1] || null });
  });
  page.querySelector("[data-coupon-next]").addEventListener("click", () => {
    if (!state.hasMore || state.loading) return;
    const nextPage = state.pageIndex + 1;
    loadCouponPage(root, page, state, sequence, { pageIndex: nextPage, token: state.pageTokens[nextPage] });
  });
  page.querySelector("[data-coupon-retry]").addEventListener("click", () => loadCouponPage(root, page, state, sequence));
  page.querySelector("[data-summary-retry]").addEventListener("click", () => loadSummary(root, page, sequence));
  page.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-coupon-menu-trigger]");
    if (trigger) {
      openCouponRowMenu(page, trigger);
      return;
    }
    const menu = page.querySelector("[data-coupon-row-menu]");
    const action = event.target.closest("[data-coupon-menu-action]");
    if (action && menu && !menu.hidden) {
      const coupon = state.coupons.find((item) => item.couponId === menu.dataset.couponId);
      const actionName = action.dataset.couponMenuAction;
      closeCouponRowMenu(page);
      if (!coupon) return;
      if (actionName === "edit") editFromList(coupon.couponId);
      if (actionName === "status") openStatusDialog(root, page, sequence, coupon, async () => {
        await Promise.all([
          loadCouponPage(root, page, state, sequence),
          loadSummary(root, page, sequence)
        ]);
      });
      if (actionName === "duplicate") duplicateFromList(root, page, state, sequence, coupon.couponId);
      if (actionName === "delete") openDeleteDialog(root, page, sequence, coupon, async () => {
        await Promise.all([
          loadCouponPage(root, page, state, sequence),
          loadSummary(root, page, sequence)
        ]);
      });
      return;
    }
    if (!event.target.closest("[data-coupon-row-menu]")) closeCouponRowMenu(page);
  });
  page.addEventListener("keydown", (event) => {
    const menu = page.querySelector("[data-coupon-row-menu]");
    if (!menu || menu.hidden) return;
    const items = [...menu.querySelectorAll("[role='menuitem']")];
    const index = items.indexOf(document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      closeCouponRowMenu(page, true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
        : (index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
      items[next]?.focus();
    }
  });
  page.addEventListener("scroll", () => closeCouponRowMenu(page), true);
}

export async function renderCoupons() {
  const root = document.getElementById("admin-page-content");
  const sequence = ++viewSequence;
  root.innerHTML = pageShell("coupon-list-page", "Coupons", "Create and manage discount codes, restrictions and validity.", couponListMarkup());
  const page = root.querySelector(".coupons-page");
  const state = {
    pageSize: 20, pageIndex: 0, pageTokens: [null], pendingPage: null,
    status: "All", discountType: "", code: "", coupons: [], hasMore: false,
    hasRows: false, loading: false, requestId: 0
  };
  bindCouponList(root, page, state, sequence);
  updateCouponPagination(page, state);
  await Promise.all([
    loadSummary(root, page, sequence),
    loadCouponPage(root, page, state, sequence, { pageIndex: 0, token: null })
  ]);
}

function parseInrPaise(value, label, { required = false, minimum = 0 } = {}) {
  const text = String(value ?? "").trim();
  if (!text) {
    if (required) throw new Error(`${label} is required.`);
    return null;
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) throw new Error(`${label} must be a non-negative INR amount with up to two decimal places.`);
  const [rupees, fraction = ""] = text.split(".");
  const paise = BigInt(rupees) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (paise > BigInt(Number.MAX_SAFE_INTEGER) || paise < BigInt(minimum)) throw new Error(`${label} is outside the supported amount range.`);
  return Number(paise);
}

function paiseToInput(value) {
  if (!Number.isSafeInteger(value)) return "";
  const amount = BigInt(value);
  const rupees = String(amount / 100n);
  const paise = String(amount % 100n).padStart(2, "0");
  return paise === "00" ? rupees : `${rupees}.${paise}`;
}

function parsePercentageBps(value) {
  const text = String(value ?? "").trim();
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(text)) throw new Error("Enter a percentage from 0.01% to 100% with up to two decimal places.");
  const [whole, fraction = ""] = text.split(".");
  const bps = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(bps) || bps < 1 || bps > 10000) throw new Error("Percentage must be between 0.01% and 100%.");
  return bps;
}

function bpsToInput(value) {
  if (!Number.isSafeInteger(value)) return "";
  const whole = Math.floor(value / 100);
  const fraction = String(value % 100).padStart(2, "0");
  return fraction === "00" ? String(whole) : `${whole}.${fraction}`;
}

function istInputToIso(value, label) {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})$/.exec(value);
  if (!match) throw new Error(`${label} is required as an IST date and time.`);
  const [, y, m, d, h, minute] = match.map((item, index) => index ? Number(item) : item);
  const date = new Date(Date.UTC(y, m - 1, d, h, minute));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d || h > 23 || minute > 59) {
    throw new Error(`${label} is not a valid date and time.`);
  }
  return `${value}:00+05:30`;
}

function isoToIstInput(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(date).reduce((result, part) => {
    result[part.type] = part.value;
    return result;
  }, {});
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function couponFormMarkup(coupon) {
  return `
    <form class="card coupon-form" data-coupon-form novalidate>
      <div class="coupon-section-heading"><div><h2>Coupon configuration</h2><p>All schedule fields use Asia/Kolkata (IST). Amounts are entered in INR.</p></div></div>
      <div class="coupon-form-sections">
        <section class="coupon-form-section">
          <div class="coupon-form-section-heading"><h3>Coupon code</h3><p>Choose the code customers will enter at checkout.</p></div>
          <div class="coupon-form-section-grid">
            <label class="coupon-field">Coupon code <span>Required</span><input name="code" minlength="3" maxlength="32" pattern="[A-Za-z0-9_-]{3,32}" required autocomplete="off" placeholder="SAVE10"></label>
          </div>
        </section>
        <section class="coupon-form-section">
          <div class="coupon-form-section-heading"><h3>Discount configuration</h3><p>Amounts are stored in paise and entered here in INR.</p></div>
          <div class="coupon-form-section-grid">
            <label class="coupon-field">Discount type <span>Required</span><select name="discountType" required><option value="Percentage">Percentage (%)</option><option value="Fixed Amount">Fixed amount (₹)</option></select></label>
            <label class="coupon-field" data-percent-field>Percentage <span>Required</span><input name="percentage" type="number" min="0.01" max="100" step="0.01" inputmode="decimal" placeholder="10" data-percent-required><small>0.01% precision; maximum 100%.</small></label>
            <label class="coupon-field" data-fixed-field>Fixed discount (INR) <span>Required</span><input name="fixedAmount" type="text" inputmode="decimal" placeholder="100.00" data-fixed-required><small>Capped at the eligible subtotal when redeemed.</small></label>
            <label class="coupon-field" data-max-discount-field>Maximum discount (INR)<span>Optional</span><input name="maxDiscount" type="text" inputmode="decimal" placeholder="No cap"></label>
            <label class="coupon-field" data-min-purchase-field>Minimum purchase (INR)<span>Optional</span><input name="minimumPurchase" type="text" inputmode="decimal" placeholder="No minimum"></label>
          </div>
        </section>
        <section class="coupon-form-section">
          <div class="coupon-form-section-heading"><h3>Product restrictions</h3><p>Choose up to 50 Products or Categories. Changing selections requires the coupon to be Draft.</p></div>
          <div class="coupon-form-section-grid">
            <label class="coupon-field">Product restriction <span>Required</span><select name="restrictionType" required><option>All Products</option><option>Selected Products</option><option>Selected Categories</option></select></label>
            <fieldset class="coupon-field coupon-reference-picker" data-product-picker hidden><legend>Choose products <span>Up to 50</span></legend><label class="coupon-picker-search">Search loaded products<input type="search" data-product-search placeholder="Product name or ID"></label><div class="coupon-picker-list" data-product-options></div><div class="coupon-picker-footer"><span data-product-selection-count>0 selected</span><button type="button" class="btn-secondary btn-sm" data-load-products hidden>Load more products</button></div><small data-product-picker-help>Browse in bounded batches. Selected IDs are document IDs.</small></fieldset>
            <fieldset class="coupon-field coupon-reference-picker" data-category-picker hidden><legend>Choose categories <span>Up to 50</span></legend><label class="coupon-picker-search">Search loaded categories<input type="search" data-category-search placeholder="Category name or ID"></label><div class="coupon-picker-list" data-category-options></div><div class="coupon-picker-footer"><span data-category-selection-count>0 selected</span><button type="button" class="btn-secondary btn-sm" data-load-categories hidden>Load more categories</button></div><small>Only Active categories can be newly assigned. Assigned categories must remain Active.</small></fieldset>
          </div>
        </section>
        <section class="coupon-form-section">
          <div class="coupon-form-section-heading"><h3>Validity and usage limits</h3><p>Schedule dates use Asia/Kolkata (IST). Leave usage limits blank for unlimited use.</p></div>
          <div class="coupon-form-section-grid">
            <label class="coupon-field">Starts at (IST)<span>Required</span><input name="startsAt" type="datetime-local" required></label>
            <label class="coupon-field">Expires at (IST)<span>Required</span><input name="expiresAt" type="datetime-local" required></label>
            <label class="coupon-field">Total usage limit<span>Optional</span><input name="maxTotalUses" type="number" min="1" step="1" placeholder="Unlimited"></label>
            <label class="coupon-field">Per-customer usage limit<span>Optional</span><input name="maxUsesPerCustomer" type="number" min="1" step="1" placeholder="Unlimited"></label>
          </div>
        </section>
      </div>
      <p class="coupon-warning-note">Selected assignments are saved one at a time with Rules-verified catalog references. Assigned products must remain Published and assigned categories must remain Active. Clear coupon assignments before changing those catalog statuses.</p>
      <p class="coupon-draft-note" data-restriction-progress role="status" aria-live="polite" hidden></p>
      <a class="coupon-reload-conflict" data-coupon-resume hidden data-link>Resume this Draft</a>
      <p class="coupon-draft-note">New coupons are always saved as Draft. Activate them after reviewing the configuration.</p>
      <p class="coupon-form-error" data-coupon-form-error role="alert" hidden></p>
      <div class="coupon-form-actions"><a href="#/coupons" class="btn-outline" data-link>Cancel</a><button type="submit" class="btn-primary" data-coupon-save>${coupon ? "Save changes" : "Save Draft"}</button></div>
      <button type="button" class="btn-outline coupon-reload-conflict" data-reload-coupon hidden>Reload latest version</button>
    </form>`;
}

function buildCouponConfig(form, state) {
  const value = (name) => form.elements[name].value.trim();
  const code = value("code").toUpperCase();
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) throw new Error("Coupon code must be 3–32 letters, numbers, underscores or hyphens.");
  const discountType = value("discountType");
  const percentageBps = discountType === "Percentage" ? parsePercentageBps(value("percentage")) : null;
  const fixedAmountPaise = discountType === "Fixed Amount" ? parseInrPaise(value("fixedAmount"), "Fixed discount", { required: true, minimum: 1 }) : null;
  const maxDiscountAmountPaise = discountType === "Percentage" ? parseInrPaise(value("maxDiscount"), "Maximum discount", { minimum: 1 }) : null;
  const minimumPurchaseAmountPaise = discountType === "Fixed Amount" ? parseInrPaise(value("minimumPurchase"), "Minimum purchase") : null;
  const restrictionType = value("restrictionType");
  const productIds = restrictionType === "Selected Products" ? [...state.selectedProductIds] : [];
  const categoryIds = restrictionType === "Selected Categories" ? [...state.selectedCategoryIds] : [];
  if (productIds.length > MAX_RESTRICTED_IDS || categoryIds.length > MAX_RESTRICTED_IDS) throw new Error("Choose no more than 50 products or categories.");
  if (restrictionType === "Selected Products" && !productIds.length) throw new Error("Choose at least one product.");
  if (restrictionType === "Selected Categories" && !categoryIds.length) throw new Error("Choose at least one category.");
  const startsAt = istInputToIso(value("startsAt"), "Start date");
  const expiresAt = istInputToIso(value("expiresAt"), "Expiry date");
  if (startsAt >= expiresAt) throw new Error("Expiry must be after the start date and time.");
  const parseLimit = (input, label) => {
    if (!input) return null;
    const number = Number(input);
    if (!Number.isSafeInteger(number) || number < 1) throw new Error(`${label} must be a positive whole number or left blank for unlimited.`);
    return number;
  };
  return {
    code, discountType, percentageBps, fixedAmountPaise, maxDiscountAmountPaise,
    minimumPurchaseAmountPaise, restrictionType, productIds, categoryIds, startsAt, expiresAt,
    maxTotalUses: parseLimit(value("maxTotalUses"), "Total usage limit"),
    maxUsesPerCustomer: parseLimit(value("maxUsesPerCustomer"), "Per-customer usage limit")
  };
}

function renderProductOptions(page, state) {
  const term = page.querySelector("[data-product-search]").value.trim().toLocaleLowerCase();
  const products = [...state.productOptions.values()];
  for (const id of state.selectedProductIds) {
    if (!state.productOptions.has(id)) products.push({ productId: id, name: "Unavailable selected product", unavailable: true });
  }
  const filteredProducts = products.filter((product) =>
    !term || `${product.name || ""} ${product.productId}`.toLocaleLowerCase().includes(term)
  );
  page.querySelector("[data-product-options]").innerHTML = filteredProducts.length
    ? filteredProducts.map((product) => `
      <label class="coupon-picker-option"><input type="checkbox" data-product-id="${escapeHTML(product.productId)}" ${state.selectedProductIds.has(product.productId) ? "checked" : ""} ${!state.selectedProductIds.has(product.productId) && (product.unavailable || product.status !== "Published" || product.deletedAt != null) ? "disabled" : ""}><span><strong>${escapeHTML(product.name || "Untitled product")}</strong><small>${escapeHTML(product.productId)}${product.unavailable ? " · Missing; remove this reference" : product.deletedAt != null ? " · Deleted" : product.status ? ` · ${escapeHTML(product.status)}` : ""}</small></span></label>`).join("")
    : '<p class="coupon-picker-empty">No loaded products match. Use Load more products to browse further.</p>';
  page.querySelector("[data-product-selection-count]").textContent = `${state.selectedProductIds.size} of ${MAX_RESTRICTED_IDS} selected`;
  const more = page.querySelector("[data-load-products]");
  more.hidden = !state.productHasMore;
  more.disabled = state.productLoading;
  more.textContent = state.productLoading ? "Loading…" : "Load more products";
}

function renderCategoryOptions(page, state) {
  const term = page.querySelector("[data-category-search]").value.trim().toLocaleLowerCase();
  const categories = [...state.categories];
  for (const id of state.selectedCategoryIds) {
    if (!state.categories.some((item) => item.categoryId === id)) {
      categories.push({ categoryId: id, name: "Unavailable selected category", status: "Unavailable", unavailable: true });
    }
  }
  const filteredCategories = categories.filter((category) =>
    (category.status === "Active" || state.selectedCategoryIds.has(category.categoryId)) &&
    (!term || `${category.name || ""} ${category.nameHi || ""} ${category.categoryId}`.toLocaleLowerCase().includes(term))
  );
  page.querySelector("[data-category-options]").innerHTML = filteredCategories.length
    ? filteredCategories.map((category) => `
      <label class="coupon-picker-option"><input type="checkbox" data-category-id="${escapeHTML(category.categoryId)}" ${state.selectedCategoryIds.has(category.categoryId) ? "checked" : ""} ${!state.selectedCategoryIds.has(category.categoryId) && category.status !== "Active" ? "disabled" : ""}><span><strong>${escapeHTML(category.name || "Unnamed category")}</strong><small>${escapeHTML(category.categoryId)}${category.unavailable ? " · Missing; remove this reference" : category.status === "Inactive" ? " · Inactive (already selected)" : ""}</small></span></label>`).join("")
    : '<p class="coupon-picker-empty">No matching active categories.</p>';
  page.querySelector("[data-category-selection-count]").textContent = `${state.selectedCategoryIds.size} of ${MAX_RESTRICTED_IDS} selected`;
  const more = page.querySelector("[data-load-categories]");
  more.hidden = !state.categoryHasMore;
  more.disabled = state.categoryLoading;
  more.textContent = state.categoryLoading ? "Loading…" : "Load more categories";
}

function showCouponFormError(page, message, conflict = false) {
  const error = page.querySelector("[data-coupon-form-error]");
  error.textContent = message;
  error.hidden = !message;
  page.querySelector("[data-reload-coupon]").hidden = !conflict;
}

function populateCouponForm(page, coupon) {
  const form = page.querySelector("[data-coupon-form]");
  form.elements.code.value = coupon?.code || "";
  form.elements.discountType.value = coupon?.discountType || "Percentage";
  form.elements.percentage.value = bpsToInput(coupon?.percentageBps);
  form.elements.fixedAmount.value = coupon ? paiseToInput(coupon.fixedAmountPaise) : "";
  form.elements.maxDiscount.value = coupon ? paiseToInput(coupon.maxDiscountAmountPaise) : "";
  form.elements.minimumPurchase.value = coupon ? paiseToInput(coupon.minimumPurchaseAmountPaise) : "";
  form.elements.restrictionType.value = coupon?.restrictionType || "All Products";
  form.elements.startsAt.value = isoToIstInput(coupon?.startsAt);
  form.elements.expiresAt.value = isoToIstInput(coupon?.expiresAt);
  form.elements.maxTotalUses.value = coupon?.maxTotalUses ?? "";
  form.elements.maxUsesPerCustomer.value = coupon?.maxUsesPerCustomer ?? "";
}

function updateCouponFormVisibility(page, state) {
  const form = page.querySelector("[data-coupon-form]");
  const discountType = form.elements.discountType.value;
  const restrictionType = form.elements.restrictionType.value;
  page.querySelector("[data-percent-field]").hidden = discountType !== "Percentage";
  page.querySelector("[data-fixed-field]").hidden = discountType !== "Fixed Amount";
  page.querySelector("[data-max-discount-field]").hidden = discountType !== "Percentage";
  page.querySelector("[data-min-purchase-field]").hidden = discountType !== "Fixed Amount";
  form.elements.percentage.required = discountType === "Percentage";
  form.elements.fixedAmount.required = discountType === "Fixed Amount";
  form.elements.restrictionType.disabled = state.restrictionsLocked;
  page.querySelector("[data-product-picker]").hidden = restrictionType !== "Selected Products";
  page.querySelector("[data-category-picker]").hidden = restrictionType !== "Selected Categories";
  page.querySelector("[data-product-picker]").disabled = state.restrictionsLocked;
  page.querySelector("[data-category-picker]").disabled = state.restrictionsLocked;
  renderProductOptions(page, state);
  renderCategoryOptions(page, state);
}

async function loadProductOptions(page, state, selectedIds = []) {
  const result = await getProductsPage({ status: "Published", pageSize: 50, sortBy: "name", sortDirection: "asc", cursor: null });
  state.productOptions = new Map(result.products.map((item) => [item.productId, item]));
  state.productCursor = result.nextCursor;
  state.productHasMore = result.hasMore;
  state.productsLoaded = true;
  const missingIds = selectedIds.filter((id) => !state.productOptions.has(id));
  if (missingIds.length) {
    const existing = await Promise.all(missingIds.map((id) => getProduct(id).catch(() => null)));
    existing.filter(Boolean).forEach((product) => state.productOptions.set(product.productId, product));
  }
  renderProductOptions(page, state);
}

async function loadMoreProducts(page, state) {
  if (state.productLoading || !state.productHasMore) return;
  state.productLoading = true;
  renderProductOptions(page, state);
  try {
    const result = await getProductsPage({ status: "Published", pageSize: 50, sortBy: "name", sortDirection: "asc", cursor: state.productCursor });
    result.products.forEach((product) => state.productOptions.set(product.productId, product));
    state.productCursor = result.nextCursor;
    state.productHasMore = result.hasMore;
  } catch (error) {
    notify.error("Products could not be loaded", error.message || "Retry the product list.");
  } finally {
    state.productLoading = false;
    renderProductOptions(page, state);
  }
}

async function loadMoreCategories(page, state) {
  if (state.categoryLoading || !state.categoryHasMore) return;
  state.categoryLoading = true;
  renderCategoryOptions(page, state);
  try {
    const result = await getCategoriesPage({ cursor: state.categoryCursor, pageSize: 50 });
    result.categories.forEach((category) => {
      state.categories = [...state.categories.filter((item) => item.categoryId !== category.categoryId), category];
    });
    state.categoryCursor = result.nextCursor;
    state.categoryHasMore = result.hasMore;
  } catch (error) {
    notify.error("Categories could not be loaded", error.message || "Retry the category list.");
  } finally {
    state.categoryLoading = false;
    renderCategoryOptions(page, state);
  }
}

async function handleCouponFormSubmit(root, page, state, sequence, coupon) {
  const form = page.querySelector("[data-coupon-form]");
  const button = page.querySelector("[data-coupon-save]");
  if (state.submitting) return;
  state.submitting = true;
  button.disabled = true;
  showCouponFormError(page, "");
  const progress = page.querySelector("[data-restriction-progress]");
  const resume = page.querySelector("[data-coupon-resume]");
  progress.hidden = true;
  resume.hidden = true;
  try {
    const config = buildCouponConfig(form, state);
    if (!form.reportValidity()) return;
    if (coupon) {
      await updateCoupon(coupon.couponId, state.formRevision ?? coupon.revision, config, (step) => {
        progress.textContent = `${step.phase}: ${step.complete} of ${step.total}`;
        progress.hidden = false;
      });
      notify.success("Coupon updated", `${config.code} was updated.`);
      await navigate(`/coupons/${encodeURIComponent(coupon.couponId)}`);
    } else {
      const result = await createCoupon(config, (step) => {
        progress.textContent = `${step.phase}: ${step.complete} of ${step.total}`;
        progress.hidden = false;
      });
      notify.success("Draft saved", `${result.coupon.code} is ready for review.`);
      await navigate(`/coupons/${encodeURIComponent(result.couponId)}`);
    }
  } catch (error) {
    if (!isCurrent(root, page, sequence)) return;
    const conflict = /changed since it was loaded|revision|refresh and try again/i.test(error.message || "");
    if (Number.isSafeInteger(error.latestRevision)) state.formRevision = error.latestRevision;
    showCouponFormError(page, error.message || "Coupon could not be saved. Your form values are still available.", conflict);
    if (error.couponId) {
      resume.href = `#/coupons/${encodeURIComponent(error.couponId)}/edit`;
      resume.hidden = false;
      resume.textContent = "Resume the saved Draft and finish its selections";
    }
  } finally {
    state.submitting = false;
    if (isCurrent(root, page, sequence)) button.disabled = false;
  }
}

function bindCouponForm(root, page, state, sequence, coupon) {
  const form = page.querySelector("[data-coupon-form]");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    handleCouponFormSubmit(root, page, state, sequence, coupon);
  });
  form.addEventListener("change", (event) => {
    const input = event.target;
    if (input.name === "discountType" || input.name === "restrictionType") updateCouponFormVisibility(page, state);
    if (input.name === "restrictionType" && input.value === "Selected Products" && !state.productsLoaded) {
      loadProductOptions(page, state, [...state.selectedProductIds]).catch((error) =>
        notify.error("Products could not be loaded", error.message || "Retry the product list.")
      );
    }
    if (input.matches("[data-product-id]")) {
      if (input.checked && state.selectedProductIds.size >= MAX_RESTRICTED_IDS) {
        input.checked = false;
        notify.warning("Selection limit reached", "Choose no more than 50 products.");
      } else if (input.checked) state.selectedProductIds.add(input.dataset.productId);
      else state.selectedProductIds.delete(input.dataset.productId);
      renderProductOptions(page, state);
    }
    if (input.matches("[data-category-id]")) {
      if (input.checked && state.selectedCategoryIds.size >= MAX_RESTRICTED_IDS) {
        input.checked = false;
        notify.warning("Selection limit reached", "Choose no more than 50 categories.");
      } else if (input.checked) state.selectedCategoryIds.add(input.dataset.categoryId);
      else state.selectedCategoryIds.delete(input.dataset.categoryId);
      renderCategoryOptions(page, state);
    }
  });
  page.querySelector("[data-product-search]").addEventListener("input", () => renderProductOptions(page, state));
  page.querySelector("[data-category-search]").addEventListener("input", () => renderCategoryOptions(page, state));
  page.querySelector("[data-load-products]").addEventListener("click", () => loadMoreProducts(page, state));
  page.querySelector("[data-load-categories]").addEventListener("click", () => loadMoreCategories(page, state));
  page.querySelector("[data-reload-coupon]").addEventListener("click", () => loadCouponForm(root, page, state, sequence, coupon.couponId));
  form.elements.code.addEventListener("input", (event) => {
    const cursor = event.target.selectionStart;
    event.target.value = event.target.value.normalize("NFKC").toUpperCase();
    event.target.setSelectionRange(cursor, cursor);
  });
}

async function loadCouponForm(root, page, state, sequence, couponId = null) {
  const message = page.querySelector("[data-coupon-form-loading]");
  const error = page.querySelector("[data-coupon-form-load-error]");
  message.hidden = false;
  error.hidden = true;
  try {
    const [details, categoryPage] = await Promise.all([
      couponId ? getCouponDetails(couponId) : Promise.resolve(null),
      getCategoriesPage({ pageSize: 50 })
    ]);
    if (!isCurrent(root, page, sequence)) return;
    if (details?.coupon?.isDeleted) {
      page.querySelector("[data-coupon-form-content]").innerHTML = `<section class="coupon-error-card"><h2>This coupon has been deleted</h2><p>Deleted coupons cannot be edited. Its code remains reserved.</p><a href="#/coupons/${encodeURIComponent(couponId)}" class="btn-secondary" data-link>View Coupon Details</a><a href="#/coupons" class="btn-outline" data-link>Back to Coupons</a></section>`;
      message.hidden = true;
      return;
    }
    if (couponId && !details?.coupon) throw new Error("Coupon not found.");
    const coupon = details?.coupon || null;
    state.categories = categoryPage.categories;
    state.categoryCursor = categoryPage.nextCursor;
    state.categoryHasMore = categoryPage.hasMore;
    state.restrictionsLocked = Boolean(coupon && coupon.status !== "Draft");
    state.selectedProductIds = new Set(coupon?.restrictionType === "Selected Products" ? coupon.productIds || [] : []);
    state.selectedCategoryIds = new Set(coupon?.restrictionType === "Selected Categories" ? coupon.categoryIds || [] : []);
    state.formRevision = coupon?.revision;
    page.querySelector("[data-coupon-form-content]").innerHTML = couponFormMarkup(coupon);
    populateCouponForm(page, coupon);
    bindCouponForm(root, page, state, sequence, coupon);
    updateCouponFormVisibility(page, state);
    message.hidden = true;
    if (state.selectedProductIds.size || coupon?.restrictionType === "Selected Products") {
      await loadProductOptions(page, state, [...state.selectedProductIds]);
    }
    const missingCategoryIds = [...state.selectedCategoryIds].filter((id) =>
      !state.categories.some((category) => category.categoryId === id)
    );
    if (missingCategoryIds.length) {
      const selectedCategories = await getCategoriesByIds(missingCategoryIds);
      selectedCategories.forEach((category, id) => {
        state.categories.push({ ...category, categoryId: id });
      });
      renderCategoryOptions(page, state);
    }
  } catch (loadError) {
    if (!isCurrent(root, page, sequence)) return;
    message.hidden = true;
    error.querySelector("span").textContent = loadError.message || "Coupon form data could not be loaded.";
    error.hidden = false;
  }
}

export async function renderCouponForm(couponId = null) {
  const root = document.getElementById("admin-page-content");
  const sequence = ++viewSequence;
  const editing = Boolean(couponId);
  const title = editing ? "Edit Coupon" : "Add Coupon";
  const pageMarkup = `
    <div class="coupon-subpage-header"><a href="#/coupons" class="btn-outline" data-link>← Back to Coupons</a><div><h1>${title}</h1><p>${editing ? "Update coupon configuration. Stored status and audit fields are protected." : "Configure a discount and save it as a Draft."}</p></div></div>
    <div class="coupon-form-loading" data-coupon-form-loading role="status">Loading coupon configuration…</div>
    <div class="coupon-load-error" data-coupon-form-load-error role="alert" hidden><span></span><button type="button" class="btn-secondary" data-form-load-retry>Retry</button></div>
    <div data-coupon-form-content></div>`;
  root.innerHTML = pageShell("coupon-form-page", "", "", pageMarkup);
  const page = root.querySelector(".coupons-page");
  const state = {
    categories: [], productOptions: new Map(), productCursor: null, productHasMore: false,
    productLoading: false, productsLoaded: false, restrictionsLocked: false,
    categoryCursor: null, categoryHasMore: false, categoryLoading: false,
    selectedProductIds: new Set(), selectedCategoryIds: new Set(), submitting: false
  };
  page.querySelector("[data-form-load-retry]").addEventListener("click", () => loadCouponForm(root, page, state, sequence, couponId));
  await loadCouponForm(root, page, state, sequence, couponId);
}

function restrictionMarkup(coupon, labels) {
  if (coupon.restrictionType === "All Products") return '<span class="coupon-restriction-all">All products and categories</span>';
  const ids = coupon.restrictionType === "Selected Products" ? coupon.productIds || [] : coupon.categoryIds || [];
  const itemType = coupon.restrictionType === "Selected Products" ? "product" : "category";
  if (!ids.length) return `<p class="coupon-restriction-empty">No ${itemType}s selected.</p>`;
  return `<p class="coupon-restriction-mode">${escapeHTML(coupon.restrictionType)}</p><ul class="coupon-restriction-list">${ids.map((id) => {
    const name = labels.get(id);
    return `<li><span>${escapeHTML(name || `${itemType[0].toUpperCase()}${itemType.slice(1)} unavailable`)}</span><code title="${escapeHTML(id)}">${escapeHTML(id)}</code></li>`;
  }).join("")}</ul>`;
}

const COUPON_DETAIL_ICONS = {
  discount: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.25"/></svg>',
  validity: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18M8 14h3M8 17h7"/></svg>',
  restriction: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/></svg>',
  usage: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19V5m0 14h17M8 15l3-4 3 2 5-7"/></svg>',
  metadata: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l5 5v13H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M14 3v6h5M9 13h6M9 17h6"/></svg>'
};

function couponInfoCard(title, rows, icon, className = "") {
  return `<section class="coupon-info-card ${className}" aria-label="${escapeHTML(title)}"><header class="coupon-info-card-heading"><span class="coupon-info-icon">${COUPON_DETAIL_ICONS[icon]}</span><div><p>Coupon details</p><h2>${escapeHTML(title)}</h2></div></header><dl>${rows.map(([label, value]) => `<div><dt>${escapeHTML(label)}</dt><dd>${value}</dd></div>`).join("")}</dl></section>`;
}

function couponUsageCard(coupon, usageSummary) {
  const used = String(Number(coupon.usageCount) || 0);
  const reserved = String(Number(usageSummary?.reserved ?? coupon.reservedUsesCount) || 0);
  const total = coupon.maxTotalUses === null ? "Unlimited" : String(coupon.maxTotalUses);
  const remaining = usageSummary?.remaining === null ? "Unlimited" : String(usageSummary?.remaining ?? "Not Available");
  const perCustomer = coupon.maxUsesPerCustomer === null ? "Unlimited" : String(coupon.maxUsesPerCustomer);
  return `<section class="coupon-info-card coupon-info-card--usage" aria-label="Usage information"><header class="coupon-info-card-heading"><span class="coupon-info-icon">${COUPON_DETAIL_ICONS.usage}</span><div><p>Redemption limits</p><h2>Usage Information</h2></div></header><div class="coupon-usage-metrics"><div><span>Redeemed</span><strong>${escapeHTML(used)}</strong></div><div><span>Pending reservations</span><strong>${escapeHTML(reserved)}</strong></div><div><span>Total limit</span><strong>${escapeHTML(total)}</strong></div><div><span>Remaining</span><strong>${escapeHTML(remaining)}</strong></div></div><p class="coupon-usage-per-customer"><span>Per-customer limit</span><strong>${escapeHTML(perCustomer)}</strong></p><a class="coupon-usage-history-link" href="#/coupons/${encodeURIComponent(coupon.couponId)}/usages" data-link>View usage history <span aria-hidden="true">→</span></a></section>`;
}

function renderCouponDetailContent(details, labels) {
  const coupon = details.coupon;
  const deleted = coupon.isDeleted;
  const amount = formatDiscount(coupon);
  const cap = coupon.discountType === "Percentage"
    ? coupon.maxDiscountAmountPaise !== null ? `Maximum discount ${formatInrPaise(coupon.maxDiscountAmountPaise)}` : "No maximum discount cap"
    : "Fixed discount amount";
  const availability = { ...coupon, effectiveStatus: details.effectiveStatus, availability: details.availability };
  return `
    <section class="coupon-overview-card">
      <div class="coupon-overview-main">
        <div class="coupon-overview-identity"><p class="coupon-overline">Coupon overview</p><span class="coupon-code-label">Coupon code</span><h2>${escapeHTML(coupon.code)}</h2><span class="coupon-discount-kind">${escapeHTML(coupon.discountType)} discount</span></div>
        <div class="coupon-overview-value"><span>Discount value</span><strong>${escapeHTML(amount)}</strong><p>${escapeHTML(cap)}</p></div>
      </div>
      <div class="coupon-overview-facts">
        <div><span class="coupon-overview-fact-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span><div><span>Valid from</span><strong>${escapeHTML(formatIstDate(coupon.startsAt))}</strong></div></div>
        <div><span class="coupon-overview-fact-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span><div><span>Expires</span><strong>${escapeHTML(formatIstDate(coupon.expiresAt))}</strong></div></div>
        <div class="coupon-overview-status"><span>Effective status</span>${statusBadge(availability)}<small>Stored as ${escapeHTML(coupon.status)}</small></div>
      </div>
      ${deleted ? '<div class="coupon-deleted-notice" role="status">This coupon is soft-deleted. Its code remains reserved and it cannot be edited or activated.</div>' : ""}
    </section>
    <div class="coupon-detail-grid">
      ${couponInfoCard("Discount configuration", [
        ["Discount type", escapeHTML(coupon.discountType)], ["Discount value", amount],
        ["Minimum purchase", coupon.minimumPurchaseAmountPaise === null ? "No minimum" : escapeHTML(formatInrPaise(coupon.minimumPurchaseAmountPaise))],
        ["Currency", "INR"]
      ], "discount")}
      ${couponInfoCard("Validity and status", [
        ["Stored status", escapeHTML(coupon.status)], ["Effective status", statusBadge(availability)],
        ["Starts (IST)", escapeHTML(formatIstDate(coupon.startsAt))], ["Expires (IST)", escapeHTML(formatIstDate(coupon.expiresAt))]
      ], "validity")}
      ${couponInfoCard("Product Restrictions", [["Applies to", restrictionMarkup(coupon, labels)]], "restriction", "coupon-info-card--restrictions")}
      ${couponUsageCard(coupon, details.usageSummary)}
      ${couponInfoCard("Record metadata", [
        ["Coupon ID", `<code>${escapeHTML(coupon.couponId)}</code>`],
        ["Created", escapeHTML(formatIstDate(coupon.createdAt))], ["Created by", escapeHTML(coupon.createdBy || "Not Available")],
        ["Updated", escapeHTML(formatIstDate(coupon.updatedAt))], ["Updated by", escapeHTML(coupon.updatedBy || "Not Available")],
        ["Revision", String(coupon.revision ?? "Not Available")]
      ], "metadata", "coupon-info-card--metadata")}
    </div>`;
}

async function resolveRestrictionLabels(coupon) {
  const ids = coupon.restrictionType === "Selected Products" ? coupon.productIds || []
    : coupon.restrictionType === "Selected Categories" ? coupon.categoryIds || [] : [];
  const labels = new Map();
  if (!ids.length) return labels;
  if (coupon.restrictionType === "Selected Categories") {
    try {
      const categories = await getCategoriesByIds(ids);
      categories.forEach((category, id) => labels.set(id, category.name || id));
    } catch { /* Document IDs remain available as a safe fallback. */ }
  } else {
    const products = await Promise.all(ids.map((id) => getProduct(id).catch(() => null)));
    products.filter(Boolean).forEach((product) => labels.set(product.productId, product.name || product.productId));
  }
  return labels;
}

async function loadCouponDetail(root, page, sequence, couponId) {
  const loading = page.querySelector("[data-detail-loading]");
  const error = page.querySelector("[data-detail-error]");
  loading.hidden = false;
  error.hidden = true;
  try {
    const details = await getCouponDetails(couponId);
    if (!isCurrent(root, page, sequence)) return;
    const labels = await resolveRestrictionLabels(details.coupon);
    if (!isCurrent(root, page, sequence)) return;
    page.querySelector("[data-detail-content]").innerHTML = renderCouponDetailContent(details, labels);
    loading.hidden = true;
    page.querySelector("[data-detail-retry]").addEventListener("click", () => loadCouponDetail(root, page, sequence, details.coupon.couponId));
  } catch (loadError) {
    if (!isCurrent(root, page, sequence)) return;
    loading.hidden = true;
    error.querySelector("span").textContent = loadError.message || "Coupon details could not be loaded.";
    error.hidden = false;
  }
}

async function reloadCouponDetail(root, page, sequence, couponId) {
  await loadCouponDetail(root, page, sequence, couponId);
}

function openDuplicateDialog(root, page, sequence, coupon) {
  const dialog = addDialog(page, "Duplicate coupon", `
    <p>A new Draft will copy the configuration for <strong>${escapeHTML(coupon.code)}</strong>. Usage history and counters will not be copied.</p>
    <label class="coupon-field">New coupon code<input name="newCode" minlength="3" maxlength="32" pattern="[A-Za-z0-9_-]{3,32}" required autocomplete="off"></label>
    <p class="coupon-dialog-error" data-dialog-error role="alert" hidden></p>
  `, "Duplicate Coupon");
  dialog.classList.add("coupon-duplicate-dialog");
  bindDialogClose(dialog);
  dialog.querySelector('[name="newCode"]').addEventListener("input", (event) => {
    event.target.value = event.target.value.normalize("NFKC").toUpperCase();
  });
  dialog.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = dialog.querySelector("[data-dialog-submit]");
    submit.disabled = true;
    try {
      const result = await duplicateCoupon(coupon.couponId, dialog.querySelector('[name="newCode"]').value.trim().toUpperCase());
      if (!isCurrent(root, page, sequence)) return;
      dialog.close();
      notify.success("Coupon duplicated", `${result.coupon.code} was created as Draft.`);
      await navigate(`/coupons/${encodeURIComponent(result.couponId)}`);
    } catch (error) {
      dialog.querySelector("[data-dialog-error]").textContent = error.message || "Coupon could not be duplicated.";
      dialog.querySelector("[data-dialog-error]").hidden = false;
      if (error.couponId) {
        const resume = dialog.querySelector("[data-duplicate-resume]");
        resume.href = `#/coupons/${encodeURIComponent(error.couponId)}/edit`;
        resume.hidden = false;
      }
      if (error.couponId) {
        const resume = dialog.querySelector("[data-duplicate-resume]");
        resume.href = `#/coupons/${encodeURIComponent(error.couponId)}/edit`;
        resume.hidden = false;
      }
    } finally { submit.disabled = false; }
  });
  dialog.querySelector('[name="newCode"]').focus();
}

function openStatusDialog(root, page, sequence, coupon, afterUpdate = () => reloadCouponDetail(root, page, sequence, coupon.couponId)) {
  const dialog = addDialog(page, "Change coupon status", `
    <p>Choose the stored status for <strong>${escapeHTML(coupon.code)}</strong>. Upcoming and Expired are calculated states, not stored statuses.</p>
    <label class="coupon-field">Stored status<select name="status">${STORED_STATUSES.map((status) => `<option ${coupon.status === status ? "selected" : ""}>${status}</option>`).join("")}</select></label>
    <p class="coupon-dialog-error" data-dialog-error role="alert" hidden></p>
  `, "Update Status");
  dialog.classList.add("coupon-status-dialog");
  const statusSelect = dialog.querySelector('[name="status"]');
  const currentStatus = document.createElement("div");
  currentStatus.className = "coupon-status-current";
  currentStatus.innerHTML = `<span>Current status</span>${statusBadge(coupon)}`;
  statusSelect.closest(".coupon-field").before(currentStatus);
  const updateStatusChoiceStyle = () => { statusSelect.dataset.status = statusSelect.value; };
  statusSelect.addEventListener("change", updateStatusChoiceStyle);
  updateStatusChoiceStyle();
  bindDialogClose(dialog);
  dialog.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = dialog.querySelector("[data-dialog-submit]");
    submit.disabled = true;
    try {
      const status = dialog.querySelector('[name="status"]').value;
      await changeCouponStatus(coupon.couponId, coupon.revision, status);
      if (!isCurrent(root, page, sequence)) return;
      dialog.close();
      notify.success("Status updated", `${coupon.code} is now ${status}.`);
      await afterUpdate();
    } catch (error) {
      dialog.querySelector("[data-dialog-error]").textContent = error.message || "Status could not be changed.";
      dialog.querySelector("[data-dialog-error]").hidden = false;
    } finally { submit.disabled = false; }
  });
}

function openDeleteDialog(root, page, sequence, coupon, afterDelete = () => navigate("/coupons")) {
  const dialog = addDialog(page, "Soft-delete coupon", `
    <p>Move <strong>${escapeHTML(coupon.code)}</strong> to deleted. The coupon will become inactive and will no longer appear in the normal listing.</p>
    ${coupon.restrictionCount > 0 ? `<p class="coupon-warning-note">This coupon still has ${Number(coupon.restrictionCount)} selected catalog assignment(s). Change it to Draft and clear the selections before deleting it.</p>` : ""}
    <p class="coupon-warning-note">Its code remains permanently reserved and cannot be reused. This does not permanently erase the coupon record.</p>
    <p class="coupon-dialog-error" data-dialog-error role="alert" hidden></p>
  `, "Delete Coupon", true);
  bindDialogClose(dialog);
  dialog.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = dialog.querySelector("[data-dialog-submit]");
    submit.disabled = true;
    try {
      await deleteCoupon(coupon.couponId, coupon.revision);
      if (!isCurrent(root, page, sequence)) return;
      dialog.close();
      notify.success("Coupon deleted", `${coupon.code} was soft-deleted; its code remains reserved.`);
      await afterDelete();
    } catch (error) {
      dialog.querySelector("[data-dialog-error]").textContent = error.message || "Coupon could not be deleted.";
      dialog.querySelector("[data-dialog-error]").hidden = false;
    } finally { submit.disabled = false; }
  });
}

export async function renderCouponDetails(couponId) {
  const root = document.getElementById("admin-page-content");
  const sequence = ++viewSequence;
  const markup = `
    <header class="coupon-page-heading coupon-details-heading"><a href="#/coupons" class="coupon-back-link" data-link><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6M9 12h12"/></svg><span>Back to Coupons</span></a><div><p class="coupon-page-eyebrow">Coupon Management</p><h1>Coupon Details</h1><p>Review discount settings, eligibility, usage limits and record history.</p></div></header>
    <div class="coupon-detail-loading" data-detail-loading role="status">Loading coupon details…</div>
    <div class="coupon-load-error" data-detail-error role="alert" hidden><span></span><button type="button" class="btn-secondary" data-detail-retry>Retry</button><a href="#/coupons" class="btn-outline" data-link>Back to Coupons</a></div>
    <div data-detail-content></div>`;
  root.innerHTML = pageShell("coupon-detail-page", "", "", markup);
  const page = root.querySelector(".coupons-page");
  await loadCouponDetail(root, page, sequence, couponId);
}

function usageAmount(usage) {
  return `<span class="coupon-secondary-value">Subtotal ${escapeHTML(formatInrPaise(usage.subtotalPaise))}</span>${escapeHTML(formatInrPaise(usage.discountPaise))} discount<span class="coupon-secondary-value">${escapeHTML(formatInrPaise(usage.finalAmountPaise))} payable</span>`;
}

function renderUsageRow(usage) {
  return `<tr>
    <td><a class="coupon-code" href="#/orders/${encodeURIComponent(usage.orderId || "")}" data-link>${escapeHTML(usage.orderId || usage.usageId || "Not Available")}</a></td>
    <td>${escapeHTML(usage.customerEmailNormalized || "Not Available")}</td>
    <td>${usageAmount(usage)}</td>
    <td>${escapeHTML(formatIstDate(usage.redeemedAt))}</td>
    <td class="coupon-reference-value">${escapeHTML(usage.verifiedPaymentReference || "Not Available")}</td>
  </tr>`;
}

async function loadUsagePage(root, page, state, sequence, request = null) {
  const target = request || state.pending || { pageIndex: state.pageIndex, token: state.tokens[state.pageIndex] || null };
  const requestId = ++state.requestId;
  state.loading = true;
  page.querySelector("[data-usage-loading]").hidden = false;
  page.querySelector("[data-usage-error]").hidden = true;
  page.querySelector("[data-usage-empty]").hidden = true;
  updateUsagePager(page, state);
  try {
    const result = await getCouponUsageHistory(state.couponId, { pageSize: state.pageSize, pageToken: target.token });
    if (!isCurrent(root, page, sequence) || requestId !== state.requestId) return;
    state.pageIndex = target.pageIndex;
    state.pending = null;
    state.tokens[state.pageIndex] = target.token;
    if (result.nextPageToken) state.tokens[state.pageIndex + 1] = result.nextPageToken;
    state.usages = Array.isArray(result.usages) ? result.usages : [];
    state.hasMore = Boolean(result.nextPageToken);
    state.hasRows = state.usages.length > 0 || state.hasMore || state.pageIndex > 0;
    page.querySelector("[data-usage-rows]").innerHTML = state.usages.map(renderUsageRow).join("");
    page.querySelector("[data-usage-table]").hidden = !state.usages.length;
    page.querySelector("[data-usage-empty]").hidden = state.usages.length > 0;
  } catch (error) {
    if (!isCurrent(root, page, sequence) || requestId !== state.requestId) return;
    state.pending = target;
    const box = page.querySelector("[data-usage-error]");
    box.querySelector("span").textContent = error.message || "Usage history could not be loaded.";
    box.hidden = false;
  } finally {
    if (isCurrent(root, page, sequence) && requestId === state.requestId) {
      state.loading = false;
      page.querySelector("[data-usage-loading]").hidden = true;
      updateUsagePager(page, state);
    }
  }
}

function updateUsagePager(page, state) {
  const pager = page.querySelector("[data-usage-pagination]");
  pager.hidden = !state.hasRows;
  page.querySelector("[data-usage-page-info]").textContent = `Page ${state.pageIndex + 1}`;
  page.querySelector("[data-usage-previous]").disabled = state.loading || state.pageIndex === 0;
  page.querySelector("[data-usage-next]").disabled = state.loading || !state.hasMore || Boolean(state.pending);
  page.querySelector("[data-usage-page-size]").disabled = state.loading;
}

export async function renderCouponUsageHistory(couponId) {
  const root = document.getElementById("admin-page-content");
  const sequence = ++viewSequence;
  const markup = `
    <header class="coupon-page-heading coupon-usage-heading"><a href="#/coupons/${encodeURIComponent(couponId)}" class="coupon-back-link" data-link><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6M9 12h12"/></svg><span>Back to Coupon Details</span></a><div><p class="coupon-page-eyebrow">Coupon Management</p><h1>Usage History</h1><p>Review recorded redemptions for this coupon.</p></div></header>
    <section class="card coupon-usage-card">
      <div class="coupon-load-state" data-usage-loading role="status" hidden>Loading usage history…</div>
      <div class="coupon-load-error" data-usage-error role="alert" hidden><span></span><button type="button" class="btn-secondary btn-sm" data-usage-retry>Retry</button></div>
      <div class="coupon-usage-empty" data-usage-empty hidden><div class="coupon-usage-empty-art" aria-hidden="true"><svg viewBox="0 0 64 64"><rect x="13" y="10" width="38" height="44" rx="8"/><path d="M23 23h18M23 32h18M23 41h10"/><circle cx="45" cy="45" r="10"/><path d="M45 40v10M42 43h6"/></svg></div><p class="coupon-page-eyebrow">Usage History</p><h2>Usage records aren’t available yet</h2><p>They can be shown once a trusted server-side redemption reader is implemented.</p></div>
      <div class="table-wrapper coupon-table-wrapper" data-usage-table hidden><table class="data-table coupon-table coupon-usage-table"><thead><tr><th>Order</th><th>Customer email</th><th>Discount / payable</th><th>Redeemed (IST)</th><th>Payment reference</th></tr></thead><tbody data-usage-rows></tbody></table></div>
      <footer class="coupon-pagination" data-usage-pagination hidden><label>Rows per page<select data-usage-page-size>${PAGE_SIZES.map((size) => `<option value="${size}" ${size === 20 ? "selected" : ""}>${size}</option>`).join("")}</select></label><span data-usage-page-info>Page 1</span><div><button type="button" class="btn-secondary" data-usage-previous disabled>Previous</button><button type="button" class="btn-secondary" data-usage-next disabled>Next</button></div></footer>
    </section>`;
  root.innerHTML = pageShell("coupon-usage-page", "", "", markup);
  const page = root.querySelector(".coupons-page");
  const state = { couponId, pageSize: 20, pageIndex: 0, tokens: [null], pending: null, usages: [], hasMore: false, hasRows: false, loading: false, requestId: 0 };
  page.querySelector("[data-usage-previous]").addEventListener("click", () => {
    if (state.pageIndex > 0 && !state.loading) loadUsagePage(root, page, state, sequence, { pageIndex: state.pageIndex - 1, token: state.tokens[state.pageIndex - 1] || null });
  });
  page.querySelector("[data-usage-next]").addEventListener("click", () => {
    if (state.hasMore && !state.loading) loadUsagePage(root, page, state, sequence, { pageIndex: state.pageIndex + 1, token: state.tokens[state.pageIndex + 1] });
  });
  page.querySelector("[data-usage-page-size]").addEventListener("change", (event) => {
    state.pageSize = Number(event.target.value);
    state.pageIndex = 0;
    state.tokens = [null];
    state.pending = null;
    loadUsagePage(root, page, state, sequence, { pageIndex: 0, token: null });
  });
  page.querySelector("[data-usage-retry]").addEventListener("click", () => loadUsagePage(root, page, state, sequence));
  await loadUsagePage(root, page, state, sequence, { pageIndex: 0, token: null });
}
