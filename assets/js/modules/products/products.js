import {
  createProduct,
  getProduct,
  getProductsPage,
  getProductSummaryCounts,
  restoreProduct,
  setProductStatus,
  softDeleteProduct
} from "../../services/products.js";
import { getCategories, getCategoriesByIds } from "../../services/categories.js";
import { notify } from "../../services/notifications.js";
import { navigate } from "../../core/router.js";

let pageSequence = 0;

const STATUS_OPTIONS = ["All", "Published", "Draft", "Scheduled", "Inactive", "Deleted"];
const PAGE_SIZES = [10, 20, 50, 100];
const SORT_OPTIONS = [
  ["updatedAt", "Recently updated"],
  ["name", "Product name"],
  ["sellingPrice", "Price"]
];

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function safeImageUrl(value) {
  if (typeof value !== "string" || !value) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function formatMoney(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2
  }).format(value);
}

function formatDate(value) {
  const date = value?.toDate instanceof Function ? value.toDate() : value;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function statusClass(status, deleted) {
  if (deleted) return "danger";
  return ({
    Published: "success",
    Draft: "neutral",
    Scheduled: "info",
    Inactive: "warning"
  })[status] || "neutral";
}

function renderProductRow(product, categoryMap) {
  const imageUrl = safeImageUrl(product.mainImage);
  const deleted = product.deletedAt != null;
  const displayStatus = deleted ? "Deleted" : (product.status || "Unknown");
  const categories = Array.isArray(product.categoryIds) ? product.categoryIds : [];
  const categoryLabels = categories.map((categoryId) => {
    const category = categoryMap.get(categoryId);
    if (!category) return `Unavailable category (${categoryId})`;
    const inactive = category.status === "Inactive" ? " (Inactive)" : "";
    return `${category.name || "Unnamed category"}${category.nameHi ? ` (${category.nameHi})` : ""}${inactive}`;
  });
  const ageGroups = Array.isArray(product.ageGroups) ? product.ageGroups : [];

  return `
    <tr>
      <td>
        <div class="products-product-cell">
          ${imageUrl
            ? `<img src="${escapeHTML(imageUrl)}" alt="" loading="lazy">`
            : `<span class="products-product-placeholder" aria-hidden="true">▤</span>`}
          <span class="products-product-copy">
            <strong>${escapeHTML(product.name || "Untitled product")}</strong>
            <small>${escapeHTML(product.slug || "No slug")}</small>
          </span>
        </div>
      </td>
      <td>${formatMoney(product.sellingPrice)}</td>
      <td>${categoryLabels.length ? categoryLabels.map(escapeHTML).join(", ") : "—"}</td>
      <td>${ageGroups.length ? ageGroups.map(escapeHTML).join(", ") : "—"}</td>
      <td><span class="order-status-badge ${statusClass(product.status, deleted)}">${escapeHTML(displayStatus)}</span></td>
      <td>${escapeHTML(formatDate(product.updatedAt))}</td>
      <td>
        <button
          type="button"
          class="products-row-menu-trigger"
          data-product-menu-trigger
          data-product-id="${escapeHTML(product.productId)}"
          data-product-deleted="${deleted}"
          aria-label="Actions for ${escapeHTML(product.name || "product")}" aria-haspopup="menu"
          aria-expanded="false"
        >⋯</button>
      </td>
    </tr>
  `;
}

function resetPagination(state) {
  state.pageIndex = 0;
  state.cursors = [null];
  state.hasMore = false;
}

function isCurrentView(root, page, state) {
  return pageSequence === state.viewId && root.contains(page);
}

function syncSortControls(page, state) {
  const sortBy = page.querySelector("#products-sort");
  const direction = page.querySelector("#products-sort-direction");
  const note = page.querySelector("#products-sort-note");
  const locked = state.status === "Deleted" || Boolean(state.searchTerm);
  sortBy.disabled = locked;
  direction.disabled = locked;
  note.hidden = !locked;
  note.textContent = state.status === "Deleted"
    ? state.searchTerm
      ? "Deleted products are ordered by deletion date, then name."
      : "Deleted products are ordered by deletion date."
    : "Name prefix search is ordered by product name.";
}

async function loadProducts(root, page, state) {
  const requestId = ++state.listRequestId;
  closeRowMenu(page);
  const loading = page.querySelector("#products-loading");
  const error = page.querySelector("#products-error");
  const wrapper = page.querySelector("#products-table-wrapper");
  const body = page.querySelector("#products-table-body");
  const summary = page.querySelector("#products-result-count");

  loading.hidden = false;
  error.hidden = true;
  wrapper.hidden = true;
  body.replaceChildren();
  summary.textContent = "Loading products…";
  page.querySelector("#products-previous").disabled = true;
  page.querySelector("#products-next").disabled = true;

  try {
    const result = await getProductsPage({
      status: state.status,
      categoryId: state.categoryId,
      pageSize: state.pageSize,
      cursor: state.cursors[state.pageIndex] || null,
      searchTerm: state.searchTerm,
      sortBy: state.sortBy,
      sortDirection: state.sortDirection
    });
    if (requestId !== state.listRequestId || !isCurrentView(root, page, state)) return;

    let categoryMap = new Map();
    try {
      const ids = result.products.flatMap((product) => Array.isArray(product.categoryIds) ? product.categoryIds : []);
      categoryMap = await getCategoriesByIds(ids);
    } catch {
      // Product rows remain available with an unavailable-category fallback.
    }
    if (requestId !== state.listRequestId || !isCurrentView(root, page, state)) return;

    state.hasMore = result.hasMore;
    state.products = new Map(result.products.map((product) => [product.productId, product]));
    if (result.nextCursor) state.cursors[state.pageIndex + 1] = result.nextCursor;
    body.innerHTML = result.products.length
      ? result.products.map((product) => renderProductRow(product, categoryMap)).join("")
      : `<tr><td class="orders-empty" colspan="7">No products match these filters.</td></tr>`;

    loading.hidden = true;
    wrapper.hidden = false;
    page.querySelector("#products-page-number").textContent = `Page ${state.pageIndex + 1}`;
    page.querySelector("#products-previous").disabled = state.pageIndex === 0;
    page.querySelector("#products-next").disabled = !state.hasMore;
    page.querySelector("#products-page-size").value = String(state.pageSize);
    const more = state.hasMore ? " · more results available" : "";
    summary.textContent = `${result.products.length} products on this page${more}`;
  } catch (loadError) {
    if (requestId !== state.listRequestId || !isCurrentView(root, page, state)) return;
    loading.hidden = true;
    error.querySelector("span").textContent = loadError.message || "Unable to load products.";
    error.hidden = false;
    summary.textContent = "Products could not be loaded.";
  }
}

async function loadCategoryFilters(root, page, state) {
  const requestId = ++state.categoryRequestId;
  const select = page.querySelector("#products-category-filter");
  const error = page.querySelector("#products-category-error");
  error.hidden = true;
  select.disabled = true;
  try {
    const categories = await getCategories();
    if (requestId !== state.categoryRequestId || !isCurrentView(root, page, state)) return;
    const options = categories
      .slice()
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "en"))
      .map((category) => `<option value="${escapeHTML(category.categoryId)}">${escapeHTML(category.name || "Unnamed category")}${category.nameHi ? ` (${escapeHTML(category.nameHi)})` : ""}${category.status === "Inactive" ? " (Inactive)" : ""}</option>`)
      .join("");
    select.innerHTML = `<option value="All">All categories</option>${options}`;
    select.value = categories.some((item) => item.categoryId === state.categoryId) ? state.categoryId : "All";
    state.categoryId = select.value;
    select.disabled = false;
  } catch (loadError) {
    if (requestId !== state.categoryRequestId || !isCurrentView(root, page, state)) return;
    error.querySelector("span").textContent = loadError.message || "Categories could not be loaded.";
    error.hidden = false;
  }
}

async function loadSummary(root, page, state) {
  const requestId = ++state.summaryRequestId;
  const error = page.querySelector("#products-summary-error");
  error.hidden = true;
  page.querySelectorAll("[data-product-count]").forEach((node) => {
    node.textContent = "…";
  });

  try {
    const counts = await getProductSummaryCounts();
    if (requestId !== state.summaryRequestId || !isCurrentView(root, page, state)) return;
    for (const [key, value] of Object.entries(counts)) {
      const node = page.querySelector(`[data-product-count="${key}"]`);
      if (node) node.textContent = new Intl.NumberFormat("en-IN").format(value);
    }
  } catch (loadError) {
    if (requestId !== state.summaryRequestId || !isCurrentView(root, page, state)) return;
    error.querySelector("span").textContent = loadError.message || "Unable to load product counts.";
    error.hidden = false;
    page.querySelectorAll("[data-product-count]").forEach((node) => {
      node.textContent = "—";
    });
  }
}

function closeRowMenu(page) {
  const menu = page.querySelector("#products-row-menu");
  if (!menu) return;
  menu.hidden = true;
  page.querySelectorAll("[data-product-menu-trigger][aria-expanded='true']").forEach((button) => {
    button.setAttribute("aria-expanded", "false");
  });
}

function openRowMenu(page, trigger) {
  const menu = page.querySelector("#products-row-menu");
  const deleted = trigger.dataset.productDeleted === "true";
  menu.dataset.productId = trigger.dataset.productId;
  menu.innerHTML = `
    <button type="button" role="menuitem" data-menu-action="view">View</button>
    <button type="button" role="menuitem" data-menu-action="duplicate">Duplicate as Draft</button>
    ${deleted ? `<button type="button" role="menuitem" data-menu-action="restore">Restore</button>` : `
      <button type="button" role="menuitem" data-menu-action="edit">Edit</button>
      <button type="button" role="menuitem" data-menu-action="status">Change Status</button>
      <button type="button" role="menuitem" data-menu-action="delete">Delete</button>`}
  `;
  const rect = trigger.getBoundingClientRect();
  const menuWidth = 180;
  const menuHeight = deleted ? 140 : 210;
  menu.style.left = `${Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 8))}px`;
  menu.hidden = false;
  trigger.setAttribute("aria-expanded", "true");
  menu.querySelector("button")?.focus();
}

function localDateTimeValue(value) {
  const date = value?.toDate instanceof Function ? value.toDate() : value;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function statusChoices(product) {
  const transitions = {
    Draft: ["Published", "Scheduled", "Inactive"],
    Scheduled: ["Published", "Scheduled", "Draft", "Inactive"],
    Published: ["Draft", "Inactive"],
    Inactive: ["Published", "Draft", "Scheduled"]
  };
  return transitions[product.status] || [];
}

function openStatusDialog(page, state, product) {
  closeRowMenu(page);
  const hasCouponRestrictions = (Number(product.couponRestrictionCount) || 0) > 0;
  const dialog = page.querySelector("#product-status-dialog");
  const select = dialog.querySelector("[name=\"nextStatus\"]");
  const dateInput = dialog.querySelector("[name=\"scheduledPublishAt\"]");
  const scheduleField = dialog.querySelector("[data-schedule-field]");
  const error = dialog.querySelector("[data-status-error]");
  select.innerHTML = statusChoices(product).map((status) => `<option value="${status}">${status === "Scheduled" && product.status === "Scheduled" ? "Reschedule" : status}</option>`).join("");
  dateInput.value = product.status === "Scheduled" ? localDateTimeValue(product.scheduledPublishAt) : "";
  scheduleField.hidden = select.value !== "Scheduled";
  dateInput.required = select.value === "Scheduled";
  error.textContent = hasCouponRestrictions
    ? `This product is assigned to ${product.couponRestrictionCount} coupon(s). Remove those coupon selections before changing its status.`
    : "";
  error.hidden = !hasCouponRestrictions;
  state.statusProduct = product;
  dialog.querySelector("[data-status-context]").textContent = `“${product.name}” is currently ${product.status}. Confirm the selected status change below.`;
  if (!dialog.open) dialog.showModal();
}

async function refreshAfterMutation(root, page, state) {
  if (!isCurrentView(root, page, state)) return;
  resetPagination(state);
  await Promise.all([loadProducts(root, page, state), loadSummary(root, page, state)]);
}

function duplicateSlug(base, index) {
  const suffix = index === 1 ? "-copy" : `-copy-${index}`;
  return `${base.slice(0, 120 - suffix.length).replace(/-+$/g, "")}${suffix}`;
}

async function duplicateProduct(root, page, state, product) {
  const source = await getProduct(product.productId);
  if (!source) throw new Error("Product no longer exists.");
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const slug = duplicateSlug(source.slug, attempt);
    try {
      const id = await createProduct({
        name: `${source.name.slice(0, 113)} (Copy)`,
        nameHi: source.nameHi || "",
        slug,
        description: source.description,
        descriptionHi: source.descriptionHi || "",
        mainImage: source.mainImage || "",
        previewImageUrls: Array.isArray(source.previewImageUrls) ? source.previewImageUrls : [],
        sellingPrice: source.sellingPrice,
        pageCount: source.pageCount,
        fileFormat: source.fileFormat,
        categoryIds: Array.isArray(source.categoryIds) ? source.categoryIds : [],
        ageGroups: Array.isArray(source.ageGroups) ? source.ageGroups : []
      });
      notify.success("Product duplicated", `Created a Draft copy (${id}). Its private Drive file reference was not copied.`);
      await refreshAfterMutation(root, page, state);
      return;
    } catch (error) {
      if (!/slug.*already in use/i.test(error.message || "") || attempt === 10) throw error;
    }
  }
}

async function runRowAction(root, page, state, action, product) {
  if (state.busyProducts.has(product.productId)) return;
  state.busyProducts.add(product.productId);
  closeRowMenu(page);
  try {
    if (action === "duplicate") {
      if (!window.confirm(`Create a Draft copy of “${product.name}”? The private Drive file reference will not be copied.`)) return;
      await duplicateProduct(root, page, state, product);
      return;
    }
    if (action === "delete") {
      if ((Number(product.couponRestrictionCount) || 0) > 0) {
        notify.warning("Product cannot be deleted", "Remove this product from its coupon selections before deleting it.");
        return;
      }
      if (!window.confirm(`Move “${product.name}” to Deleted? It can be restored later; no permanent deletion will occur.`)) return;
      await softDeleteProduct(product.productId);
      notify.success("Product moved to Deleted", `“${product.name}” can be restored later.`);
      await refreshAfterMutation(root, page, state);
      return;
    }
    if (action === "restore") {
      if (!window.confirm(`Restore “${product.name}” as a Draft?`)) return;
      await restoreProduct(product.productId);
      notify.success("Product restored", `“${product.name}” was restored as a Draft.`);
      await refreshAfterMutation(root, page, state);
    }
  } catch (error) {
    notify.error(`Unable to ${action} product`, error.message || "Please try again.");
  } finally {
    state.busyProducts.delete(product.productId);
  }
}

function attachStatusDialog(root, page, state) {
  const dialog = page.querySelector("#product-status-dialog");
  const form = dialog.querySelector("form");
  const select = form.elements.nextStatus;
  const dateInput = form.elements.scheduledPublishAt;
  const scheduleField = form.querySelector("[data-schedule-field]");
  const error = form.querySelector("[data-status-error]");
  const updateScheduleVisibility = () => {
    scheduleField.hidden = select.value !== "Scheduled";
    dateInput.required = select.value === "Scheduled";
  };
  select.addEventListener("change", updateScheduleVisibility);
  form.querySelector("[data-status-cancel]").addEventListener("click", () => dialog.close());
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (state.statusSaving || !state.statusProduct) return;
    const product = state.statusProduct;
    const nextStatus = select.value;
    let scheduledAt = null;
    if (nextStatus === "Scheduled") {
      scheduledAt = dateInput.value ? new Date(dateInput.value) : null;
      if (!scheduledAt || Number.isNaN(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) {
        error.textContent = "Choose a valid future date and time.";
        error.hidden = false;
        dateInput.focus();
        return;
      }
    }
    state.statusSaving = true;
    error.hidden = true;
    form.querySelector("[type=\"submit\"]").disabled = true;
    try {
      await setProductStatus(product.productId, nextStatus, scheduledAt);
      dialog.close();
      notify.success("Product status updated", `“${product.name}” is now ${nextStatus.toLowerCase()}.`);
      await refreshAfterMutation(root, page, state);
    } catch (statusError) {
      error.textContent = statusError.message || "Unable to change product status.";
      error.hidden = false;
      notify.error("Unable to change product status", statusError.message || "Please try again.");
    } finally {
      state.statusSaving = false;
      form.querySelector("[type=\"submit\"]").disabled = false;
    }
  });
}

function attachEvents(root, page, state) {
  const searchForm = page.querySelector("#products-search-form");
  searchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    state.searchTerm = page.querySelector("#products-search-input").value.trim();
    resetPagination(state);
    syncSortControls(page, state);
    loadProducts(root, page, state);
  });
  page.querySelectorAll("[data-product-status]").forEach((button) => {
    button.addEventListener("click", () => {
      state.status = button.dataset.productStatus;
      page.querySelectorAll("[data-product-status]").forEach((chip) => {
        const selected = chip === button;
        chip.classList.toggle("is-selected", selected);
        chip.setAttribute("aria-pressed", String(selected));
      });
      resetPagination(state);
      syncSortControls(page, state);
      loadProducts(root, page, state);
    });
  });
  page.querySelector("#products-sort").addEventListener("change", (event) => {
    state.sortBy = event.target.value;
    resetPagination(state);
    loadProducts(root, page, state);
  });
  page.querySelector("#products-sort-direction").addEventListener("change", (event) => {
    state.sortDirection = event.target.value;
    resetPagination(state);
    loadProducts(root, page, state);
  });
  page.querySelector("#products-page-size").addEventListener("change", (event) => {
    state.pageSize = Number(event.target.value);
    resetPagination(state);
    loadProducts(root, page, state);
  });
  page.querySelector("#products-refresh").addEventListener("click", () => {
    resetPagination(state);
    loadProducts(root, page, state);
    loadSummary(root, page, state);
  });
  page.querySelector("#products-retry").addEventListener("click", () => loadProducts(root, page, state));
  page.querySelector("#products-summary-retry").addEventListener("click", () => loadSummary(root, page, state));
  page.querySelector("#products-category-retry").addEventListener("click", () => loadCategoryFilters(root, page, state));
  page.querySelector("#products-category-filter").addEventListener("change", (event) => {
    state.categoryId = event.target.value;
    resetPagination(state);
    loadProducts(root, page, state);
  });
  page.querySelector("#products-add").addEventListener("click", () => navigate("/products/new"));
  page.querySelector("#products-previous").addEventListener("click", () => {
    if (state.pageIndex === 0) return;
    state.pageIndex -= 1;
    loadProducts(root, page, state);
  });
  page.querySelector("#products-next").addEventListener("click", () => {
    if (!state.hasMore || !state.cursors[state.pageIndex + 1]) return;
    state.pageIndex += 1;
    loadProducts(root, page, state);
  });

  page.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-product-menu-trigger]");
    if (trigger) {
      const menu = page.querySelector("#products-row-menu");
      if (!menu.hidden && menu.dataset.productId === trigger.dataset.productId) closeRowMenu(page);
      else {
        closeRowMenu(page);
        openRowMenu(page, trigger);
      }
      return;
    }

    const menuAction = event.target.closest("[data-menu-action]");
    if (menuAction) {
      const productId = page.querySelector("#products-row-menu").dataset.productId;
      const product = state.products.get(productId);
      const action = menuAction.dataset.menuAction;
      if (!product) {
        closeRowMenu(page);
        notify.error("Product unavailable", "Refresh the list and try again.");
        return;
      }
      if (action === "view") {
        closeRowMenu(page);
        navigate(`/products/${encodeURIComponent(productId)}`);
      } else if (action === "edit") {
        closeRowMenu(page);
        navigate(`/products/${encodeURIComponent(productId)}/edit`);
      } else if (action === "status") {
        openStatusDialog(page, state, product);
      } else {
        void runRowAction(root, page, state, action, product);
      }
      return;
    }

    if (!event.target.closest("#products-row-menu")) closeRowMenu(page);
  });

  page.addEventListener("keydown", (event) => {
    const menu = page.querySelector("#products-row-menu");
    if (event.key === "Escape" && menu && !menu.hidden) {
      const productId = menu.dataset.productId;
      const trigger = [...page.querySelectorAll("[data-product-menu-trigger]")]
        .find((button) => button.dataset.productId === productId);
      closeRowMenu(page);
      trigger?.focus();
      return;
    }
    if (!menu || menu.hidden || !event.target.closest("#products-row-menu")) return;
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    const index = items.indexOf(event.target.closest('[role="menuitem"]'));
    if (index < 0 || !items.length) return;
    let nextIndex = null;
    if (event.key === "ArrowDown") nextIndex = (index + 1) % items.length;
    if (event.key === "ArrowUp") nextIndex = (index - 1 + items.length) % items.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = items.length - 1;
    if (nextIndex !== null) {
      event.preventDefault();
      items[nextIndex].focus();
    }
  });
  attachStatusDialog(root, page, state);
}

export async function renderProducts() {
  const root = document.getElementById("admin-page-content");
  if (!root) throw new Error("Admin page content container not found.");

  const state = {
    viewId: ++pageSequence,
    status: "All",
    categoryId: "All",
    pageSize: 20,
    pageIndex: 0,
    cursors: [null],
    hasMore: false,
    searchTerm: "",
    sortBy: "updatedAt",
    sortDirection: "desc",
    listRequestId: 0,
    summaryRequestId: 0,
    categoryRequestId: 0,
    products: new Map(),
    busyProducts: new Set(),
    statusProduct: null,
    statusSaving: false
  };

  root.innerHTML = `
    <section class="orders-page products-page">
      <div class="page-header">
        <div>
          <h1 class="page-title">Products</h1>
          <p class="page-description">Manage your product catalog and publication status.</p>
        </div>
        <button type="button" id="products-add" class="btn-primary">＋ Add Product</button>
      </div>

      <section class="stats-grid products-summary-grid" aria-label="Product summary">
        <article class="card stat-card"><span class="stat-icon">▤</span><div><p>Total Products</p><h2 data-product-count="total">…</h2><span>Not deleted</span></div></article>
        <article class="card stat-card"><span class="stat-icon">✓</span><div><p>Published</p><h2 data-product-count="published">…</h2><span>Available status</span></div></article>
        <article class="card stat-card"><span class="stat-icon">✎</span><div><p>Draft</p><h2 data-product-count="draft">…</h2><span>Unpublished</span></div></article>
        <article class="card stat-card"><span class="stat-icon">◷</span><div><p>Scheduled</p><h2 data-product-count="scheduled">…</h2><span>Manual publishing</span></div></article>
        <article class="card stat-card"><span class="stat-icon">◌</span><div><p>Inactive</p><h2 data-product-count="inactive">…</h2><span>Not currently listed</span></div></article>
        <article class="card stat-card"><span class="stat-icon">⌫</span><div><p>Deleted</p><h2 data-product-count="deleted">…</h2><span>Soft-deleted</span></div></article>
      </section>
      <div id="products-summary-error" class="customers-error" role="alert" hidden>
        <span></span> <button type="button" id="products-summary-retry" class="btn-secondary">Retry counts</button>
      </div>

      <section class="orders-toolbar products-toolbar" aria-label="Product filters">
        <form id="products-search-form" class="orders-search-form products-search-form">
          <label class="products-search-input-wrap">
            <svg class="products-search-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <circle cx="10.8" cy="10.8" r="6.8"></circle>
              <path d="m16 16 4.2 4.2"></path>
            </svg>
            <input id="products-search-input" type="search" maxlength="120" placeholder="Search products by name..." aria-label="Search products by name">
          </label>
          <button type="submit" class="btn-primary">Search</button>
        </form>
        <div class="products-status-filters" role="group" aria-label="Filter products by status">
          ${STATUS_OPTIONS.map((status) => `
            <button
              type="button"
              class="products-status-chip${status === "All" ? " is-selected" : ""}"
              data-product-status="${status}"
              aria-pressed="${status === "All"}"
            >${status}</button>
          `).join("")}
        </div>
        <div class="products-toolbar-controls">
          <label class="products-category-control">Category
            <select id="products-category-filter" aria-label="Filter products by category" disabled>
              <option value="All">Loading categories…</option>
            </select>
          </label>
          <div class="orders-sorting products-sort-controls">
          <label>Sort by
            <select id="products-sort">
              ${SORT_OPTIONS.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
            </select>
          </label>
          <label>Direction
            <select id="products-sort-direction">
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </label>
          <button type="button" id="products-refresh" class="btn-secondary">↻ Refresh</button>
          </div>
        </div>
        <div id="products-category-error" class="customers-error products-category-error" role="alert" hidden>
          <span></span> <button type="button" id="products-category-retry" class="btn-secondary">Retry categories</button>
        </div>
        <p id="products-sort-note" class="orders-sort-note" hidden></p>
        <p class="products-search-note">Name search is case-sensitive and matches product-name prefixes.</p>
      </section>

      <section class="orders-table-section">
        <div class="orders-table-header">
          <div><h2>Product Catalog</h2><p id="products-result-count" aria-live="polite">Loading products…</p></div>
        </div>
        <div id="products-loading" class="orders-loading" role="status" aria-live="polite">Loading products…</div>
        <div id="products-error" class="orders-error" role="alert" hidden>
          <span></span><button type="button" id="products-retry" class="btn-secondary">Retry</button>
        </div>
        <div class="orders-table-wrapper" id="products-table-wrapper" hidden>
          <table class="orders-table products-table">
            <thead><tr><th>Product</th><th>Price</th><th>Categories</th><th>Age Groups</th><th>Status</th><th>Updated</th><th>Actions</th></tr></thead>
            <tbody id="products-table-body"></tbody>
          </table>
        </div>
        <div class="orders-pagination products-pagination">
          <label>Rows per page
            <select id="products-page-size">${PAGE_SIZES.map((size) => `<option value="${size}" ${size === 20 ? "selected" : ""}>${size}</option>`).join("")}</select>
          </label>
          <span id="products-page-number">Page 1</span>
          <div class="orders-pagination-actions">
            <button type="button" id="products-previous" class="btn-secondary" disabled>Previous</button>
            <button type="button" id="products-next" class="btn-secondary" disabled>Next</button>
          </div>
        </div>
      </section>
      <div id="products-row-menu" class="products-row-menu" role="menu" aria-label="Product actions" hidden></div>
      <dialog id="product-status-dialog" class="products-status-dialog" aria-labelledby="product-status-title">
        <form>
          <div class="product-status-dialog-heading"><div><h2 id="product-status-title">Change Product Status</h2><p>Publishing and scheduling are manual actions.</p></div></div>
          <p class="product-status-dialog-context" data-status-context></p>
          <label class="product-status-dialog-field">New status<select name="nextStatus" required></select></label>
          <label class="product-status-dialog-field" data-schedule-field hidden>Publish date and time<input type="datetime-local" name="scheduledPublishAt"></label>
          <p class="product-status-dialog-error" data-status-error role="alert" hidden></p>
          <div class="product-status-dialog-actions"><button type="button" class="btn-secondary" data-status-cancel>Cancel</button><button type="submit" class="btn-primary">Confirm Status Change</button></div>
        </form>
      </dialog>
    </section>
  `;

  const page = root.querySelector(".products-page");
  attachEvents(root, page, state);
  syncSortControls(page, state);
  await Promise.all([
    loadProducts(root, page, state),
    loadSummary(root, page, state),
    loadCategoryFilters(root, page, state)
  ]);
}
