import { navigate } from "../../core/router.js";
import { notify } from "../../services/notifications.js";
import { getCategories } from "../../services/categories.js";
import {
  checkSlugAvailability, createHiddenProduct, deleteProduct, duplicateProduct,
  getProduct, getProductCounts, hideProduct, listProducts, publishProduct,
  verifyProductAdminAccess,
  updateProduct
} from "../../services/products.js";
import { AGE_GROUPS, PRODUCT_LIMITS, ProductValidationError, isValidDriveFileId } from "../../services/product-validation.js";
import { apiAt } from "../../services/worker-api.js";

const PAGE_SIZES = [10, 20, 50, 100];
const DRIVE_ACCESS_WORKER = "https://little-genius-delivery-production.bhawanisankhala346.workers.dev";
const SORT_OPTIONS = [
  ["updated", "Recently Updated"], ["created", "Recently Created"],
  ["name", "Product Name"], ["price", "Price"], ["category", "Category"], ["status", "Status"]
];
let requestSequence = 0;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function dateText(value) {
  if (!value) return "—";
  const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function money(value, currency = "INR") {
  if (value === null || value === undefined) return "Not set";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(value);
}

function imageMarkup(url, name, className = "product-image") {
  return url
    ? `<img class="${className}" src="${esc(url)}" alt="${esc(name)}" loading="lazy" data-product-image>`
    : `<span class="${className} product-image-empty" aria-label="No image">No image</span>`;
}

function categoryName(categories, id) {
  return categories.find((category) => category.categoryId === id)?.name || (id ? `Unavailable category (${id})` : "Not selected");
}

function categorySortSnapshot(categories) {
  return categories
    .map((category) => ({ id: category.categoryId, name: String(category.name || "").normalize("NFKC").trim().toLocaleLowerCase("und") }))
    .sort((left, right) => left.name.localeCompare(right.name, "und") || left.id.localeCompare(right.id))
    .map((category) => JSON.stringify(category))
    .join("|");
}

function readFailure(error, fallbackOperation) {
  const operation = error?.productOperation || fallbackOperation;
  const code = error?.code || "";
  if (code === "products/auth-unavailable") {
    return { title: "Authentication unavailable", message: error.message };
  }
  if (code === "products/admin-authorization" || operation === "admin authorization profile read") {
    return { title: "Admin authorization failed", message: error.message || "The active admin profile could not be verified." };
  }
  if (["unavailable", "deadline-exceeded", "network-request-failed"].includes(code)) {
    return { title: "Network error", message: `${operation} could not reach Firestore. Check the connection and retry.` };
  }
  if (code === "permission-denied") {
    if (operation?.includes("count")) return { title: "Product counts permission denied", message: `Firestore denied the ${operation} read at ${error.productPath || "products"}. Check the active admin session and deployed Firestore Rules.` };
    if (operation?.includes("category")) return { title: "Category loading permission denied", message: "Firestore denied the categories read. Check the active admin session and deployed Firestore Rules." };
    if (operation?.includes("list")) return { title: "Product list permission denied", message: "Firestore denied the product list query. Check the active admin session and deployed Firestore Rules." };
    return { title: "Admin authorization failed", message: "Firestore denied the admin profile read. Sign in with an active admin account." };
  }
  return { title: "Products could not be loaded", message: error?.message || `${operation} failed.` };
}

function finishLoadFailure(page, state, requestId, error, fallbackOperation) {
  if (!page.isConnected || requestId !== requestSequence) return;
  const failure = readFailure(error, fallbackOperation);
  state.errorTitle = failure.title;
  state.error = failure.message;
  state.products = [];
  state.hasMore = false;
  state.loading = false;
  page.innerHTML = listTemplate(state);
}

function statusBadge(status) {
  return `<span class="product-status-badge ${status === "Published" ? "is-published" : "is-hidden"}">${esc(status)}</span>`;
}

function renderDriveAccessResults(page, data) {
  const dialog = page.querySelector("[data-drive-dialog]");
  if (!dialog) return;
  dialog.replaceChildren();
  const content = document.createElement("section");
  content.className = "drive-access-dialog-content";
  const heading = document.createElement("h2");
  heading.textContent = "PDF access check";
  content.append(heading);
  const item = data.results?.[0];
  if (!item) {
    const error = document.createElement("p");
    error.className = "drive-access-error";
    error.setAttribute("role", "alert");
    error.textContent = "No access result was returned for this product.";
    content.append(error);
  } else {
  const table = document.createElement("table");
  const head = document.createElement("thead");
  const headerRow = document.createElement("tr");
  for (const label of ["Product", "Drive file name", "Exists", "PDF", "Can download"]) {
    const cell = document.createElement("th");
    cell.textContent = label;
    headerRow.append(cell);
  }
  head.append(headerRow);
  const body = document.createElement("tbody");
  const row = document.createElement("tr");
    const values = [typeof item.product === "string" ? item.product : "Selected product", typeof item.fileName === "string" && item.fileName ? item.fileName : "Unavailable", item.exists === true ? "Yes" : "No", item.isPdf === true ? "Yes" : "No", item.canDownload === true ? "Yes" : "No"];
    for (const value of values) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    body.append(row);
  table.append(head, body);
  const scroll = document.createElement("div");
  scroll.className = "drive-access-table-scroll";
  scroll.append(table);
  content.append(scroll);
  }
  const actions = document.createElement("div");
  actions.className = "drive-access-dialog-actions";
  const close = document.createElement("button");
  close.className = "btn-secondary";
  close.type = "button";
  close.textContent = "Close";
  close.addEventListener("click", () => dialog.close());
  actions.append(close);
  content.append(actions);
  dialog.append(content);
  if (!dialog.open) dialog.showModal();
}

function listTemplate(state) {
  const activeTab = state.status;
  const rows = state.products.map((product) => `
    <tr>
      <td>${imageMarkup(product.mainImage, product.name || "Product")}</td>
      <td><strong>${esc(product.name || "Untitled product")}</strong>${product.shortDescription ? `<small class="product-row-description">${esc(product.shortDescription)}</small>` : ""}<small class="product-slug">${esc(product.slug || "No slug")}</small></td>
      <td><code>${esc(product.slug || "—")}</code></td>
      <td><strong class="product-price-value">${esc(money(product.price, product.currency))}</strong></td>
      <td><span class="product-table-chip">${esc(categoryName(state.categories, product.categoryId))}</span></td>
      <td>${esc((product.ageGroups || []).join(", ") || "—")}</td>
      <td>${statusBadge(product.status)}</td>
      <td>${esc(dateText(product.updatedAt))}</td>
      <td><details class="product-row-menu"><summary aria-label="Actions for ${esc(product.name || "product")}">•••</summary><div role="menu">
        <button type="button" role="menuitem" data-action="view" data-id="${esc(product.productId)}">View</button>
        <button type="button" role="menuitem" data-action="drive-access-check" data-id="${esc(product.productId)}">Check PDF Access</button>
        <button type="button" role="menuitem" data-action="edit" data-id="${esc(product.productId)}">Edit</button>
        <button type="button" role="menuitem" data-action="delete" data-id="${esc(product.productId)}">Delete</button>
        <button type="button" role="menuitem" data-action="duplicate" data-id="${esc(product.productId)}">Duplicate</button>
      </div></details></td>
    </tr>`).join("");
  const error = state.error ? `<section class="product-state-card is-error" role="alert"><strong>${esc(state.errorTitle || "Products could not be loaded")}</strong><p>${esc(state.error)}</p><button type="button" class="btn-secondary" data-action="retry">Retry</button></section>` : "";
  const body = state.loading
    ? `<div class="product-loading-state" role="status" aria-label="Loading products">${Array.from({ length: 5 }, () => '<div class="product-loading-row"><span></span><div><i></i><i></i></div><i></i><i></i><i></i></div>').join("")}</div>`
    : error || (!state.products.length
      ? `<div class="product-state-card"><strong>No products found</strong><p>${state.search || state.categoryId !== "All" || state.ageGroup !== "All" || state.status !== "All" ? "Adjust the filters or search and try again." : "Add a product to begin building the catalog."}</p>${state.status === "All" && state.categoryId === "All" && state.ageGroup === "All" && !state.search ? '<a class="btn-primary" href="#/products/new" data-link>Add New Product</a>' : ""}</div>`
      : `<div class="product-table-scroll"><table class="product-table"><thead><tr><th>Image</th><th>Product</th><th>Slug</th><th>Price</th><th>Category</th><th>Age groups</th><th>Status</th><th>Updated</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div>`);
  return `<main class="products-page">
     <header class="page-header products-page-header"><div><p class="products-eyebrow">CATALOG MANAGEMENT</p><h1 class="page-title">Products</h1><p class="page-description">Create, review, and manage your published catalog.</p></div><div class="products-header-actions"><a class="btn-primary" href="#/products/new" data-link>Add Product</a></div></header>
    <section class="product-summary-grid" aria-label="Product summary">
      <article class="product-summary-card"><span>Total Products</span><strong data-count="total">${state.counts?.total ?? "—"}</strong></article>
      <article class="product-summary-card"><span>Published</span><strong data-count="published">${state.counts?.published ?? "—"}</strong></article>
      <article class="product-summary-card"><span>Hidden</span><strong data-count="hidden">${state.counts?.hidden ?? "—"}</strong></article>
    </section>
    <section class="product-filter-card"><form data-search-form>
      <div class="product-search-row"><label class="product-search-field"><span>Search products</span><input type="search" name="search" maxlength="80" value="${esc(state.search)}" placeholder="Search a word in name, slug, or short description"><small>Search matches complete normalized Unicode words.</small></label><button class="btn-primary product-search-button" type="submit" aria-label="Search products"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><span>Search</span></button></div>
      <input type="hidden" name="status" value="${esc(state.status)}">
      <nav class="product-tabs" aria-label="Product status filter">${["All", "Published", "Hidden"].map((status) => `<button type="button" data-tab="${status}" aria-pressed="${activeTab === status}">${status}<span>${state.counts ? status === "All" ? state.counts.total : state.counts[status.toLowerCase()] : "-"}</span></button>`).join("")}</nav>
      <div class="product-filter-secondary">
        <label><span>Category</span><select name="categoryId"><option value="All">All categories</option>${state.categories.map((category) => `<option value="${esc(category.categoryId)}" ${state.categoryId === category.categoryId ? "selected" : ""}>${esc(category.name)}${category.status !== "Active" ? " (Inactive)" : ""}</option>`).join("")}</select></label>
        <label><span>Age group</span><select name="ageGroup"><option value="All">All age groups</option>${AGE_GROUPS.map((value) => `<option value="${esc(value)}" ${state.ageGroup === value ? "selected" : ""}>${esc(value)}</option>`).join("")}</select></label>
        <label><span>Sort by</span><select name="sortBy">${SORT_OPTIONS.map(([value, label]) => `<option value="${value}" ${state.sortBy === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>
        <label><span>Direction</span><select name="direction"><option value="desc" ${state.direction === "desc" ? "selected" : ""}>Descending</option><option value="asc" ${state.direction === "asc" ? "selected" : ""}>Ascending</option></select></label>
        <label><span>Rows per page</span><select name="pageSize">${PAGE_SIZES.map((value) => `<option value="${value}" ${state.pageSize === value ? "selected" : ""}>${value}</option>`).join("")}</select></label>
        <button class="btn-secondary product-refresh-button" type="button" data-action="refresh" aria-label="Refresh products" title="Refresh products"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.8 5a7 7 0 0 0 11.6-2"/></svg><span>Refresh</span></button>
        <button class="btn-secondary product-reset-button" type="button" data-action="reset-filters">Reset Filters</button>
      </div>
    </form></section>
    <section class="product-list-card"><div class="product-list-heading"><div><h2>Catalog</h2><p data-result-count aria-live="polite">${state.loading ? "Loading products…" : `${state.products.length} products on this page`}</p></div></div>
      <div data-product-list>${body}</div>
      <footer class="product-pagination"><span data-page-label>Page ${state.pageIndex + 1}${state.hasMore ? " · more results" : " · end"}</span><div><button class="btn-secondary" type="button" data-action="previous" ${state.pageIndex === 0 || state.loading ? "disabled" : ""}>Previous</button><button class="btn-secondary" type="button" data-action="next" ${!state.hasMore || state.loading ? "disabled" : ""}>Next</button></div></footer>
    </section><dialog class="product-confirm-dialog drive-access-dialog" data-drive-dialog aria-label="PDF access check"></dialog><dialog class="product-confirm-dialog" data-confirm-dialog></dialog>
  </main>`;
}

function showConfirm(page, { title, message, confirmLabel, danger = false }) {
  const dialog = page.querySelector("[data-confirm-dialog]");
  dialog.innerHTML = `<form method="dialog" class="product-confirm-form${danger ? " is-danger" : ""}"><h2>${esc(title)}</h2><p>${esc(message)}</p><div><button type="button" class="btn-secondary" data-cancel>Cancel</button><button type="button" class="${danger ? "btn-danger" : "btn-primary"}" data-confirm>${esc(confirmLabel)}</button></div></form>`;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (confirmed) => {
      if (settled) return;
      settled = true;
      dialog.removeEventListener("cancel", handleCancel);
      if (dialog.open) dialog.close();
      resolve(confirmed);
    };
    const handleCancel = () => finish(false);
    dialog.querySelector("[data-cancel]").onclick = () => finish(false);
    dialog.querySelector("[data-confirm]").onclick = () => finish(true);
    dialog.addEventListener("cancel", handleCancel, { once: true });
    dialog.showModal();
  });
}

async function fetchPage(page, state, { refreshAuxiliary = false } = {}) {
  const requestId = ++requestSequence;
  const previousCategorySort = categorySortSnapshot(state.categories);
  state.loading = true;
  state.error = "";
  state.errorTitle = "";
  page.innerHTML = listTemplate(state);
  try {
    await verifyProductAdminAccess();
  } catch (error) {
    finishLoadFailure(page, state, requestId, error, "admin authorization profile read");
    return;
  }

  let categories = state.categories;
  if (refreshAuxiliary || !state.categoriesLoaded) {
    try {
      categories = await getCategories();
      state.categories = categories;
      state.categoriesLoaded = true;
    } catch (error) {
      finishLoadFailure(page, state, requestId, error, "category list query");
      return;
    }
  }

  if (refreshAuxiliary || !state.counts) {
    try {
      state.counts = await getProductCounts();
    } catch (error) {
      state.counts = null;
      finishLoadFailure(page, state, requestId, error, "product count query");
      return;
    }
  }

  if (refreshAuxiliary && state.sortBy === "category" && previousCategorySort !== categorySortSnapshot(categories)) resetPages(state);
  state.categories = categories;
  try {
    const result = await listProducts({
      status: state.status, categoryId: state.categoryId, ageGroup: state.ageGroup, search: state.search,
      sortBy: state.sortBy, direction: state.direction, pageSize: state.pageSize,
      cursor: state.cursors[state.pageIndex] || null, categories
    });
    if (!page.isConnected || requestId !== requestSequence) return;
    state.products = result.products;
    state.hasMore = result.hasMore;
    state.cursors[state.pageIndex + 1] = result.nextCursor;
  } catch (error) {
    finishLoadFailure(page, state, requestId, error, "product list query");
    return;
  }
  if (!page.isConnected || requestId !== requestSequence) return;
  state.loading = false;
  page.innerHTML = listTemplate(state);
  page.querySelectorAll("[data-product-image]").forEach((image) => image.addEventListener("error", () => {
    image.replaceWith(Object.assign(document.createElement("span"), { className: `${image.className} product-image-broken`, textContent: "Image unavailable" }));
  }, { once: true }));
}

function resetPages(state) { state.cursors = [null]; state.pageIndex = 0; state.hasMore = false; }

function attachListEvents(page, state) {
  page.addEventListener("submit", async (event) => {
    if (!event.target.matches("[data-search-form]")) return;
    event.preventDefault();
    const form = event.target;
    state.search = form.elements.search.value.trim();
    state.categoryId = form.elements.categoryId.value;
    state.ageGroup = form.elements.ageGroup.value;
    state.status = form.elements.status.value;
    state.sortBy = form.elements.sortBy.value;
    state.direction = form.elements.direction.value;
    state.pageSize = Number(form.elements.pageSize.value);
    clearTimeout(searchTimer);
    resetPages(state);
    await fetchPage(page, state);
  });
  let searchTimer = null;
  page.addEventListener("input", (event) => {
    if (!event.target.matches('[name="search"]')) return;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = event.target.value.trim();
      resetPages(state);
      fetchPage(page, state);
    }, 350);
  });
  page.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action],button[data-tab]");
    if (!button || !page.contains(button)) return;
    if (button.hasAttribute("data-tab")) {
      state.status = button.dataset.tab;
      const selected = page.querySelector('[name="status"]');
      if (selected) selected.value = state.status;
      resetPages(state);
      await fetchPage(page, state);
      return;
    }
    const action = button.dataset.action;
    if (action === "drive-access-check") {
      const productId = button.dataset.id;
      if (!productId) return;
      const dialog = page.querySelector("[data-drive-dialog]");
      dialog.innerHTML = '<section class="drive-access-dialog-content"><h2>PDF access check</h2><p class="drive-access-loading" role="status">Checking this product’s PDF access…</p><div class="drive-access-dialog-actions"><button class="btn-secondary" type="button" data-drive-close>Close</button></div></section>';
      dialog.showModal();
      dialog.querySelector("[data-drive-close]").onclick = () => dialog.close();
      button.disabled = true;
      try {
        const query = `?productId=${encodeURIComponent(productId)}`;
        const result = await apiAt(DRIVE_ACCESS_WORKER, `/admin/drive-access-check${query}`);
        if (!dialog.open) return;
        if (result.checked !== 1 || !Array.isArray(result.results) || result.results.length !== 1) {
          throw new Error("The Drive access check returned an invalid response.");
        }
        renderDriveAccessResults(page, result);
      } catch (error) {
        if (!dialog.open) return;
        dialog.innerHTML = '<section class="drive-access-dialog-content"><h2>PDF access check failed</h2><p class="drive-access-error" role="alert"></p><div class="drive-access-dialog-actions"><button class="btn-secondary" type="button" data-drive-close>Close</button></div></section>';
        dialog.querySelector("[role=alert]").textContent = error.message || "Drive access check failed. Please try again.";
        dialog.querySelector("[data-drive-close]").onclick = () => dialog.close();
        if (!dialog.open) dialog.showModal();
      } finally {
        if (button.isConnected) button.disabled = false;
      }
      return;
    }
    if (action === "reset-filters") {
      clearTimeout(searchTimer);
      state.search = ""; state.categoryId = "All"; state.ageGroup = "All"; state.status = "All";
      state.sortBy = "updated"; state.direction = "desc"; state.pageSize = 20;
      resetPages(state);
      await fetchPage(page, state);
      return;
    }
    if (action === "retry" || action === "refresh") {
      await fetchPage(page, state, { refreshAuxiliary: true });
      return;
    }
    if (action === "previous" && state.pageIndex > 0) {
      state.pageIndex -= 1;
      await fetchPage(page, state);
      return;
    }
    if (action === "next" && state.hasMore) {
      state.pageIndex += 1;
      await fetchPage(page, state);
      return;
    }
    const id = button.dataset.id;
    if (!id) return;
    if (["view", "edit"].includes(action)) {
      await navigate(action === "view" ? `/products/${encodeURIComponent(id)}` : `/products/${encodeURIComponent(id)}/edit`);
      return;
    }
    const product = state.products.find((item) => item.productId === id);
    if (!product) return;
    if (action === "delete") {
      button.disabled = true;
      const confirmed = await showConfirm(page, {
        title: "Permanently delete product?",
        message: `“${product.name || "Untitled product"}” and its public record, owned slug, and private PDF metadata will be permanently deleted. Historical Orders and Customers will not be changed.`,
        confirmLabel: "Delete Product", danger: true
      });
      if (!confirmed) { button.disabled = false; return; }
      try { await deleteProduct(id); notify.success("Product deleted", "The product and owned supporting records were removed."); resetPages(state); await fetchPage(page, state, { refreshAuxiliary: true }); }
      catch (error) { notify.error("Product was not deleted", error.message); button.disabled = false; }
      return;
    }
    if (action === "duplicate") {
      button.disabled = true;
      try {
        const duplicateId = await duplicateProduct(id);
        notify.success("Hidden copy created", "Choose a new unique slug before publishing. The private PDF was not copied.");
        await navigate(`/products/${encodeURIComponent(duplicateId)}/edit`);
      } catch (error) { notify.error("Product could not be duplicated", error.message); button.disabled = false; }
    }
  });
}

export async function renderProducts() {
  const root = document.getElementById("admin-page-content");
  if (!root) throw new Error("Admin page content container not found.");
  const state = {
    products: [], categories: [], categoriesLoaded: false, counts: null, loading: true, error: "", errorTitle: "",
    status: "All", categoryId: "All", ageGroup: "All", search: "", sortBy: "updated", direction: "desc",
    pageSize: 20, pageIndex: 0, cursors: [null], hasMore: false
  };
  root.innerHTML = listTemplate(state);
  attachListEvents(root, state);
  await fetchPage(root, state, { refreshAuxiliary: true });
}

function listRows(items, field, label) {
  const rows = items.length ? items : [""];
  return `<div class="product-dynamic-list" data-list="${field}">${rows.map((value) => `<div class="product-dynamic-row"><input type="text" maxlength="${PRODUCT_LIMITS.listItem}" data-list-item="${field}" value="${esc(value)}" aria-label="${label}"><button type="button" class="btn-tertiary" data-move="up" aria-label="Move up">↑</button><button type="button" class="btn-tertiary" data-move="down" aria-label="Move down">↓</button><button type="button" class="btn-tertiary" data-remove-item aria-label="Remove item">×</button></div>`).join("")}<button type="button" class="btn-secondary btn-sm" data-add-item="${field}">Add ${label}</button></div>`;
}

function previewImageContent(url) {
  return url
    ? imageMarkup(url, "Preview image", "product-preview-image")
    : '<span class="product-preview-placeholder">Enter an HTTPS image URL to preview it</span>';
}

function previewMoveButton(direction, index, count) {
  const label = direction === "up" ? "Move image up" : "Move image down";
  const disabled = direction === "up" ? index === 0 : index === count - 1;
  const icon = direction === "up" ? "↑" : "↓";
  return `<button type="button" class="btn-tertiary" data-preview-move="${direction}" aria-label="${label}" title="${label}" ${disabled ? "disabled" : ""}>${icon}</button>`;
}

function previewRow(value, index, count) {
  return `<div class="product-preview-row" data-preview-row><div class="product-preview-controls"><input type="url" maxlength="2048" data-preview-url value="${esc(value)}" placeholder="https://example.com/preview.jpg" aria-label="Preview image URL"><div class="product-preview-actions">${previewMoveButton("up", index, count)}${previewMoveButton("down", index, count)}<button type="button" class="btn-tertiary product-preview-remove" data-preview-remove aria-label="Remove preview image" title="Remove preview image"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m3 0-.9 14H5.9L5 6m4 4v6m6-6v6"/></svg></button></div></div><div class="preview-image-wrap" role="group" aria-label="Preview image">${previewImageContent(value)}</div></div>`;
}

function previewRows(items) {
  const rows = items.length ? items : [""];
  return `<div class="product-preview-list" data-preview-list>${rows.map((value, index) => previewRow(value, index, rows.length)).join("")}<button type="button" class="btn-secondary btn-sm" data-preview-add>Add Preview Image</button></div>`;
}

function syncPreviewMoveButtons(page) {
  const rows = [...page.querySelectorAll("[data-preview-row]")];
  rows.forEach((row, index) => {
    const up = row.querySelector('[data-preview-move="up"]');
    const down = row.querySelector('[data-preview-move="down"]');
    if (up) up.disabled = index === 0;
    if (down) down.disabled = index === rows.length - 1;
  });
}

function fieldError(errors, key) { return `<small class="product-field-error" data-error="${key}" ${errors[key] ? "" : "hidden"}>${esc(errors[key] || "")}</small>`; }

function productFormTemplate(state) {
  const product = state.product || {};
  const errors = state.errors || {};
  const editing = Boolean(state.productId);
  const categories = state.categories;
  const canPublish = !editing || product.status === "Hidden";
  const driveFileId = typeof product.driveFileId === "string" ? product.driveFileId.trim() : "";
  const driveFileStatus = !driveFileId ? "File ID missing" : isValidDriveFileId(driveFileId) ? "File ID configured" : "Invalid File ID";
  const previewImage = product.mainImage ? imageMarkup(product.mainImage, product.name || "Main image", "product-main-preview") : `<div class="product-image-placeholder">Main image preview appears here</div>`;
  const inactiveCurrent = product.categoryId && !categories.some((item) => item.categoryId === product.categoryId)
    ? `<option value="${esc(product.categoryId)}" selected>Unavailable category (${esc(product.categoryId)})</option>` : "";
  return `<main class="products-page product-form-page">
    <nav class="product-breadcrumb"><a href="#/products" data-link>Products</a><span aria-hidden="true">/</span><span>${editing ? "Edit Product" : "Add New Product"}</span></nav>
    <header class="page-header products-page-header"><div><p class="products-eyebrow">CATALOG MANAGEMENT</p><h1 class="page-title">${editing ? "Edit Product" : "Add New Product"}</h1><p class="page-description">Enter product content in the language that works for your audience.</p></div>${editing ? statusBadge(product.status) : ""}</header>
    <div class="product-form-error" data-form-error role="alert" ${state.formError ? "" : "hidden"}><strong>Product was not saved</strong><p>${esc(state.formError || "")}</p><button type="button" class="btn-secondary btn-sm" data-reload ${state.conflict ? "" : "hidden"}>Reload current product</button></div>
    <form class="product-form" data-product-form novalidate>
      <section class="product-form-section product-section-basic"><header><span>01</span><div><h2>Basic Information</h2><p>Use any language. The storefront displays your content as entered.</p></div></header>
        <label class="product-form-field"><span>Product Name</span><input name="name" maxlength="${PRODUCT_LIMITS.name}" value="${esc(product.name)}" data-field="name"><small class="product-character-count" data-count-for="name">${String(product.name || "").length}/${PRODUCT_LIMITS.name}</small>${fieldError(errors, "name")}</label>
        <label class="product-form-field"><span>Slug <b>Required to publish</b></span><div class="product-slug-input"><input name="slug" maxlength="${PRODUCT_LIMITS.slug}" value="${esc(product.slug)}" placeholder="your-product-slug" data-field="slug"><button type="button" class="btn-secondary btn-sm" data-check-slug>Check availability</button></div><small>Enter lowercase letters, numbers, and hyphens. The slug is reserved when saved.</small>${fieldError(errors, "slug")}<small data-slug-result role="status"></small></label>
        <label class="product-form-field"><span>Short Description</span><textarea name="shortDescription" maxlength="${PRODUCT_LIMITS.shortDescription}" rows="3" data-field="shortDescription">${esc(product.shortDescription)}</textarea><small class="product-character-count" data-count-for="shortDescription">${String(product.shortDescription || "").length}/${PRODUCT_LIMITS.shortDescription}</small>${fieldError(errors, "shortDescription")}</label>
        <label class="product-form-field"><span>Full Description</span><textarea name="description" maxlength="${PRODUCT_LIMITS.description}" rows="7" data-field="description">${esc(product.description)}</textarea><small class="product-character-count" data-count-for="description">${String(product.description || "").length}/${PRODUCT_LIMITS.description}</small>${fieldError(errors, "description")}</label>
      </section>
      <section class="product-form-section product-section-images"><header><span>02</span><div><h2>Product Images</h2><p>Main image is required to publish. Images must use HTTPS URLs.</p></div></header>
        <label class="product-form-field"><span>Main Image URL <b>Required to publish</b></span><input type="url" name="mainImage" maxlength="2048" value="${esc(product.mainImage)}" placeholder="https://example.com/image.jpg" data-field="mainImage">${fieldError(errors, "mainImage")}</label>
        <div class="product-main-image-preview" data-main-preview>${previewImage}</div>
        <label class="product-form-field"><span>Preview Images <small>Optional · up to five</small></span>${previewRows(product.previewImageUrls || [])}${fieldError(errors, "previewImageUrls")}</label>
      </section>
      <section class="product-form-section product-section-pricing"><header><span>03</span><div><h2>Pricing</h2><p>One fixed price in Indian rupees.</p></div></header>
        <label class="product-form-field"><span>Price (INR)</span><div class="product-price-input"><span aria-hidden="true">₹</span><input type="number" name="price" min="0" max="100000000" step="0.01" value="${product.price ?? ""}" placeholder="Leave blank for Hidden save" data-field="price"></div>${fieldError(errors, "price")}</label>
      </section>
      <section class="product-form-section product-section-audience"><header><span>04</span><div><h2>Category and Age Groups</h2><p>Choose from the existing Categories module.</p></div></header>
        <label class="product-form-field"><span>Category <b>Required to publish</b></span><select name="categoryId" data-field="categoryId"><option value="">Select a category</option>${inactiveCurrent}${categories.map((item) => `<option value="${esc(item.categoryId)}" ${product.categoryId === item.categoryId ? "selected" : ""} ${item.status !== "Active" && product.categoryId !== item.categoryId ? "disabled" : ""}>${esc(item.name)}${item.status !== "Active" ? " (Inactive)" : ""}</option>`).join("")}</select>${fieldError(errors, "categoryId")}</label>
        <fieldset class="product-age-groups"><legend>Age Groups <b>Required to publish</b></legend>${AGE_GROUPS.map((age) => `<label><input type="checkbox" name="ageGroups" value="${esc(age)}" ${(product.ageGroups || []).includes(age) ? "checked" : ""}><span>${esc(age)}</span></label>`).join("")}${fieldError(errors, "ageGroups")}</fieldset>
      </section>
      <section class="product-form-section product-section-objectives"><header><span>05</span><div><h2>Learning Objectives</h2><p>Add one objective per row.</p></div></header>${listRows(product.learningObjectives || [], "learningObjectives", "objective")}${fieldError(errors, "learningObjectives")}</section>
      <section class="product-form-section product-section-included"><header><span>06</span><div><h2>Included Content</h2><p>List what the customer receives.</p></div></header>${listRows(product.includedContent || [], "includedContent", "included item")}${fieldError(errors, "includedContent")}</section>
      <section class="product-form-section product-section-seo"><header><span>07</span><div><h2>Search and SEO</h2><p>Optional metadata for a public storefront.</p></div></header>
        <label class="product-form-field"><span>SEO Title</span><input name="seoTitle" maxlength="${PRODUCT_LIMITS.seoTitle}" value="${esc(product.seoTitle)}" data-field="seoTitle"><small class="product-character-count" data-count-for="seoTitle">${String(product.seoTitle || "").length}/${PRODUCT_LIMITS.seoTitle}</small>${fieldError(errors, "seoTitle")}</label>
        <label class="product-form-field"><span>SEO Description</span><textarea name="seoDescription" maxlength="${PRODUCT_LIMITS.seoDescription}" rows="3" data-field="seoDescription">${esc(product.seoDescription)}</textarea><small class="product-character-count" data-count-for="seoDescription">${String(product.seoDescription || "").length}/${PRODUCT_LIMITS.seoDescription}</small>${fieldError(errors, "seoDescription")}</label>
      </section>
      <section class="product-form-section product-section-pdf"><header><span>08</span><div><h2>Optional PDF</h2><p>Stored in an admin-only Firestore document.</p></div></header>
        <label class="product-form-field"><span>Google Drive File ID</span><input type="text" name="driveFileId" maxlength="256" value="${esc(product.driveFileId || "")}" placeholder="1AbCdefGhIJkLmNopQRsTuvWxyz123456" data-field="driveFileId" autocomplete="off">${fieldError(errors, "driveFileId")}<small>Open the file’s sharing link and copy the ID between <code>/d/</code> and the next <code>/</code>, or after <code>id=</code>. Paste only the ID, not the full link.</small></label>
        <div class="product-private-file-note"><strong>${driveFileStatus}</strong><p>Delivery is not activated. Drive permissions are not checked by this form.</p><p>Saving an ID does not make the file public or create a download link. Grant access only through your approved private delivery process.</p>${editing ? `<p>${product.hasLegacyPdfUrl ? "Legacy PDF URL detected and retained; it is not converted automatically." : product.driveFileId ? "Drive File ID is stored in the admin-only private file record." : "No file ID is set."} Private metadata is never included in the public product record.</p>` : ""}</div>
      </section>
      <footer class="product-form-actions"><a class="btn-secondary" href="#/products" data-link>Cancel</a><div><button class="${editing ? "btn-primary" : "btn-secondary"}" type="button" data-save-hidden ${state.saving ? "disabled" : ""}>${state.saving ? "Saving…" : editing ? "Save Changes" : "Save as Hidden"}</button>${canPublish ? `<button class="btn-primary" type="button" data-publish ${state.saving ? "disabled" : ""}>${state.saving ? "Publishing…" : "Publish"}</button>` : ""}</div></footer>
    </form><dialog class="product-confirm-dialog" data-confirm-dialog></dialog>
  </main>`;
}

function readForm(form) {
  return {
    name: form.elements.name.value,
    slug: form.elements.slug.value,
    shortDescription: form.elements.shortDescription.value,
    description: form.elements.description.value,
    price: form.elements.price.value,
    mainImage: form.elements.mainImage.value,
    previewImageUrls: [...form.querySelectorAll("[data-preview-url]")].map((input) => input.value),
    categoryId: form.elements.categoryId.value,
    ageGroups: [...form.querySelectorAll('[name="ageGroups"]:checked')].map((input) => input.value),
    learningObjectives: [...form.querySelectorAll('[data-list-item="learningObjectives"]')].map((input) => input.value),
    includedContent: [...form.querySelectorAll('[data-list-item="includedContent"]')].map((input) => input.value),
    seoTitle: form.elements.seoTitle.value,
    seoDescription: form.elements.seoDescription.value,
    driveFileId: form.elements.driveFileId.value
  };
}

function setFormError(page, message, errors = {}, conflict = false) {
  const alert = page.querySelector("[data-form-error]");
  alert.querySelector("p").textContent = message || "Review the highlighted fields.";
  alert.hidden = false;
  page.querySelector("[data-reload]").hidden = !conflict;
  page.querySelectorAll("[data-error]").forEach((element) => {
    element.textContent = errors[element.dataset.error] || "";
    element.hidden = !errors[element.dataset.error];
  });
}

function currentFormData(page) { return readForm(page.querySelector("[data-product-form]")); }

async function handleFormSave(page, state, publish) {
  if (state.saving) return;
  state.saving = true;
  const raw = currentFormData(page);
  const form = page.querySelector("[data-product-form]");
  form.querySelectorAll("button").forEach((button) => { button.disabled = true; });
  page.querySelector("[data-form-error]").hidden = true;
  try {
    if (!state.productId && publish) {
      const id = await publishProduct(null, raw);
      notify.success("Product published", "The product and public catalog record were saved.");
      await navigate(`/products/${encodeURIComponent(id)}`);
    } else if (!state.productId) {
      const id = await createHiddenProduct(raw);
      notify.success("Product saved", "The product was saved as Hidden.");
      await navigate(`/products/${encodeURIComponent(id)}`);
    } else if (publish) {
      await publishProduct(state.productId, raw, state.product.updatedAt);
      notify.success("Product published", "The product and public catalog record were saved.");
      await navigate(`/products/${encodeURIComponent(state.productId)}`);
    } else {
      await updateProduct(state.productId, raw, state.product.updatedAt);
      notify.success("Changes saved", state.product.status === "Published" ? "The published product and its public record were updated." : "The product remains Hidden.");
      await navigate(`/products/${encodeURIComponent(state.productId)}`);
    }
  } catch (error) {
    const fieldErrors = error instanceof ProductValidationError ? error.fieldErrors : error.fieldErrors || {};
    const conflict = error.code === "product/concurrent-update";
    setFormError(page, error.message || "The product could not be saved.", fieldErrors, conflict);
    notify.error("Product was not saved", error.message || "Please review the product fields.");
    form.querySelectorAll("button").forEach((button) => { button.disabled = false; });
  } finally {
    state.saving = false;
  }
}

function attachFormEvents(page, state) {
  const form = page.querySelector("[data-product-form]");
  page.addEventListener("input", (event) => {
    const field = event.target.dataset.field;
    if (field) {
      const counter = page.querySelector(`[data-count-for="${field}"]`);
      if (counter) counter.textContent = `${event.target.value.length}/${event.target.maxLength}`;
      const error = page.querySelector(`[data-error="${field}"]`);
      if (error) { error.hidden = true; error.textContent = ""; }
    }
    if (event.target.name === "mainImage") {
      const preview = page.querySelector("[data-main-preview]");
      preview.innerHTML = event.target.value.trim() ? imageMarkup(event.target.value.trim(), form.elements.name.value || "Main image", "product-main-preview") : '<div class="product-image-placeholder">Main image preview appears here</div>';
    }
    if (event.target.matches("[data-preview-url]")) {
      const holder = event.target.closest("[data-preview-row]").querySelector(".preview-image-wrap");
      holder.innerHTML = previewImageContent(event.target.value.trim());
    }
  });
  page.addEventListener("click", async (event) => {
    const button = event.target.closest("button");
    if (!button || !page.contains(button)) return;
    if (button.hasAttribute("data-save-hidden")) { await handleFormSave(page, state, false); return; }
    if (button.hasAttribute("data-publish")) { await handleFormSave(page, state, true); return; }
    if (button.hasAttribute("data-reload") && state.productId) { await renderProductForm(state.productId); return; }
    if (button.hasAttribute("data-check-slug")) {
      const slug = form.elements.slug.value.trim();
      const resultNode = page.querySelector("[data-slug-result]");
      try {
        const result = await checkSlugAvailability(slug, state.productId);
        resultNode.textContent = !result.valid ? "Enter a valid slug to check." : result.available ? "Slug is available." : "Slug is already in use.";
        resultNode.className = result.available ? "is-success" : "is-error";
      } catch (error) { resultNode.textContent = error.message; resultNode.className = "is-error"; }
      return;
    }
    if (button.hasAttribute("data-add-item")) {
      const list = page.querySelector(`[data-list="${button.dataset.addItem}"]`);
      button.insertAdjacentHTML("beforebegin", `<div class="product-dynamic-row"><input type="text" maxlength="${PRODUCT_LIMITS.listItem}" data-list-item="${button.dataset.addItem}" aria-label="List item"><button type="button" class="btn-tertiary" data-move="up" aria-label="Move up">↑</button><button type="button" class="btn-tertiary" data-move="down" aria-label="Move down">↓</button><button type="button" class="btn-tertiary" data-remove-item aria-label="Remove item">×</button></div>`);
      list.querySelector(".product-dynamic-row:last-of-type input")?.focus();
      return;
    }
    if (button.hasAttribute("data-remove-item")) {
      const rows = button.closest("[data-list]").querySelectorAll(".product-dynamic-row");
      const row = button.closest(".product-dynamic-row");
      if (rows.length === 1) row.querySelector("input").value = "";
      else row.remove();
      return;
    }
    if (button.dataset.move) {
      const row = button.closest(".product-dynamic-row");
      const rows = [...row.parentElement.querySelectorAll(".product-dynamic-row")];
      const index = rows.indexOf(row);
      if (button.dataset.move === "up" && index > 0) row.parentElement.insertBefore(row, rows[index - 1]);
      if (button.dataset.move === "down" && index < rows.length - 1) row.parentElement.insertBefore(rows[index + 1], row);
      return;
    }
    if (button.hasAttribute("data-preview-add")) {
      const count = page.querySelectorAll("[data-preview-url]").length;
      if (count >= PRODUCT_LIMITS.previewImages) { notify.warning("Preview limit reached", "A product may have up to five preview images."); return; }
      button.insertAdjacentHTML("beforebegin", previewRow("", count, count + 1));
      syncPreviewMoveButtons(page);
      page.querySelector("[data-preview-row]:last-of-type [data-preview-url]")?.focus();
      return;
    }
    if (button.hasAttribute("data-preview-remove")) {
      const rows = page.querySelectorAll("[data-preview-row]");
      const row = button.closest("[data-preview-row]");
      if (rows.length === 1) {
        row.querySelector("[data-preview-url]").value = "";
        row.querySelector(".preview-image-wrap").innerHTML = previewImageContent("");
      } else row.remove();
      syncPreviewMoveButtons(page);
      return;
    }
    if (button.dataset.previewMove) {
      const row = button.closest("[data-preview-row]");
      const rows = [...page.querySelectorAll("[data-preview-row]")];
      const index = rows.indexOf(row);
      if (button.dataset.previewMove === "up" && index > 0) row.parentElement.insertBefore(row, rows[index - 1]);
      if (button.dataset.previewMove === "down" && index < rows.length - 1) row.parentElement.insertBefore(rows[index + 1], row);
      syncPreviewMoveButtons(page);
    }
  });
  page.addEventListener("error", (event) => {
    if (event.target.matches("[data-product-image]")) event.target.replaceWith(Object.assign(document.createElement("span"), { className: `${event.target.className} product-image-broken`, textContent: "Image unavailable" }));
  }, true);
}

export async function renderProductForm(productId = null) {
  const root = document.getElementById("admin-page-content");
  if (!root) throw new Error("Admin page content container not found.");
  const state = { productId, product: null, categories: [], errors: {}, saving: false, formError: "", conflict: false };
  root.innerHTML = '<main class="products-page"><div class="product-state-card" role="status">Loading product form…</div></main>';
  try {
    const [categories, product] = await Promise.all([getCategories(), productId ? getProduct(productId) : null]);
    if (productId && !product) {
      root.innerHTML = `<main class="products-page"><section class="product-state-card is-error"><h1>Product not found</h1><p>This product may have been deleted.</p><a class="btn-secondary" href="#/products" data-link>Back to Products</a></section></main>`;
      return;
    }
    state.categories = categories;
    state.product = product || {
      name: "", slug: "", shortDescription: "", description: "", price: null, mainImage: "", previewImageUrls: [],
      categoryId: "", ageGroups: [], learningObjectives: [], includedContent: [], seoTitle: "", seoDescription: "", driveFileId: "", status: "Hidden"
    };
    root.innerHTML = productFormTemplate(state);
    attachFormEvents(root, state);
  } catch (error) {
    root.innerHTML = `<main class="products-page"><section class="product-state-card is-error" role="alert"><h1>Product form unavailable</h1><p>${esc(error.message)}</p><button type="button" class="btn-secondary" data-retry-form>Retry</button><a class="btn-outline" href="#/products" data-link>Back to Products</a></section></main>`;
    root.querySelector("[data-retry-form]").onclick = () => renderProductForm(productId);
  }
}

function detailsTemplate(product, categories) {
  const previews = (product.previewImageUrls || []).filter(Boolean);
  const driveFileId = typeof product.driveFileId === "string" ? product.driveFileId.trim() : "";
  const driveFileStatus = !driveFileId ? "File ID missing" : isValidDriveFileId(driveFileId) ? "File ID configured" : "Invalid File ID";
  const listSection = (title, items) => items?.length ? `<section class="product-detail-card"><h2>${title}</h2><ul>${items.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></section>` : "";
  return `<main class="products-page product-details-page"><nav class="product-breadcrumb"><a href="#/products" data-link>Products</a><span>/</span><span>Product Details</span></nav>
    <header class="product-detail-header"><div class="product-detail-hero-image">${imageMarkup(product.mainImage, product.name || "Product", "product-detail-image-main")}</div><div class="product-detail-hero-content"><p class="products-eyebrow">PRODUCT DETAILS</p><div class="product-detail-title-row"><h1>${esc(product.name || "Untitled product")}</h1>${statusBadge(product.status)}</div><p class="product-detail-short-description">${esc(product.shortDescription || "No short description")}</p><div class="product-detail-price">${esc(money(product.price, product.currency))}</div><div class="product-detail-actions"><a class="btn-primary" href="#/products/${encodeURIComponent(product.productId)}/edit" data-link>Edit Product</a><a class="btn-secondary" href="#/products" data-link>Back to Products</a>${product.status === "Published" ? '<button type="button" class="btn-secondary" data-detail-action="hide">Hide</button>' : '<button type="button" class="btn-secondary" data-detail-action="publish">Publish</button>'}<button type="button" class="btn-danger" data-detail-action="delete">Delete</button></div></div></header>
    <div class="product-details-grid">${previews.length ? `<section class="product-detail-card product-detail-gallery"><h2>Preview Images</h2><div class="product-detail-images">${previews.map((url, index) => imageMarkup(url, `${product.name || "Product"} preview ${index + 1}`, "product-detail-image")).join("")}</div></section>` : ""}
      <section class="product-detail-card"><h2>Product Information</h2><dl><div><dt>Slug</dt><dd><code>${esc(product.slug || "Not set")}</code></dd></div><div><dt>Price</dt><dd>${esc(money(product.price, product.currency))}</dd></div><div><dt>Category</dt><dd>${esc(categoryName(categories, product.categoryId))}</dd></div><div><dt>Age Groups</dt><dd>${esc((product.ageGroups || []).join(", ") || "Not set")}</dd></div><div><dt>PDF file status</dt><dd><strong>${driveFileStatus}</strong>${driveFileId ? ` <code>${esc(driveFileId)}</code>` : ""}</dd></div><div><dt>Legacy PDF URL</dt><dd>${product.hasLegacyPdfUrl ? "Detected and retained; not converted" : "Not detected"}</dd></div><div><dt>Delivery</dt><dd>Not activated</dd></div></dl></section>
      <section class="product-detail-card"><h2>Short Description</h2><p>${esc(product.shortDescription || "Not provided")}</p></section>
      ${product.description ? `<section class="product-detail-card"><h2>Description</h2><p class="product-long-description">${esc(product.description)}</p></section>` : ""}
      ${listSection("Learning Objectives", product.learningObjectives)}${listSection("Included Content", product.includedContent)}
      ${(product.seoTitle || product.seoDescription) ? `<section class="product-detail-card"><h2>SEO</h2>${product.seoTitle ? `<p><strong>Title:</strong> ${esc(product.seoTitle)}</p>` : ""}${product.seoDescription ? `<p>${esc(product.seoDescription)}</p>` : ""}</section>` : ""}
      <section class="product-detail-card"><h2>Record History</h2><dl><div><dt>Created</dt><dd>${esc(dateText(product.createdAt))}</dd></div><div><dt>Updated</dt><dd>${esc(dateText(product.updatedAt))}</dd></div><div><dt>Published</dt><dd>${esc(dateText(product.publishedAt))}</dd></div></dl></section>
    </div><dialog class="product-confirm-dialog" data-confirm-dialog></dialog>
  </main>`;
}

export async function renderProductDetails(productId) {
  const root = document.getElementById("admin-page-content");
  if (!root) throw new Error("Admin page content container not found.");
  root.innerHTML = '<main class="products-page"><div class="product-state-card" role="status">Loading product…</div></main>';
  try {
    const [product, categories] = await Promise.all([getProduct(productId), getCategories()]);
    if (!product) {
      root.innerHTML = `<main class="products-page"><section class="product-state-card is-error"><h1>Product not found</h1><p>This product may have been deleted.</p><a class="btn-secondary" href="#/products" data-link>Back to Products</a></section></main>`;
      return;
    }
    root.innerHTML = detailsTemplate(product, categories);
    const page = root.querySelector(".product-details-page");
    let detailActionRunning = false;
    page.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-detail-action]");
      if (!button || detailActionRunning || button.disabled) return;
      const action = button.dataset.detailAction;
      detailActionRunning = true;
      button.disabled = true;
      const messages = {
        hide: { title: "Hide this product?", message: `“${product.name || "Untitled product"}” will be removed from the public catalog.`, confirmLabel: "Hide Product" },
        publish: { title: "Publish this product?", message: "The validated product will become visible in the public catalog.", confirmLabel: "Publish Product" },
        delete: { title: "Permanently delete product?", message: `“${product.name || "Untitled product"}”, its public record, owned slug, and private PDF metadata will be permanently deleted. Historical Orders and Customers will not change.`, confirmLabel: "Delete Product", danger: true }
      };
      const confirmed = await showConfirm(page, messages[action]);
      if (!confirmed) { button.disabled = false; detailActionRunning = false; return; }
      try {
        if (action === "hide") await hideProduct(product.productId);
        if (action === "publish") await publishProduct(product.productId, product, product.updatedAt);
        if (action === "delete") await deleteProduct(product.productId);
        notify.success(action === "delete" ? "Product deleted" : action === "hide" ? "Product hidden" : "Product published", action === "hide" ? "The public product record was removed." : action === "publish" ? "The public product record is available." : "Owned supporting records were removed.");
        await navigate(action === "delete" ? "/products" : `/products/${encodeURIComponent(product.productId)}`, { replace: true });
      } catch (error) { notify.error("Product was not changed", error.message); button.disabled = false; detailActionRunning = false; }
    });
  } catch (error) {
    root.innerHTML = `<main class="products-page"><section class="product-state-card is-error" role="alert"><h1>Product could not be loaded</h1><p>${esc(error.message)}</p><button type="button" class="btn-secondary" data-retry-details>Retry</button><a class="btn-outline" href="#/products" data-link>Back to Products</a></section></main>`;
    root.querySelector("[data-retry-details]").onclick = () => renderProductDetails(productId);
  }
}
