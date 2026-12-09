import {
  createCategory,
  getAssignedProductCount,
  getAssignedProductsPage,
  getCategories,
  getCategorySummaryCounts,
  setCategoryStatus,
  updateCategory
} from "../../services/categories.js";
import { notify } from "../../services/notifications.js";

const PAGE_SIZE = 10;
let viewSequence = 0;

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function formatDate(value) {
  const date = value?.toDate instanceof Function ? value.toDate() : value;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short"
  }).format(date);
}

function isCurrent(root, page, state) {
  return state.viewId === viewSequence && root.contains(page);
}

function filteredCategories(state) {
  const term = state.searchTerm.trim().toLocaleLowerCase();
  return state.categories
    .filter((category) => state.status === "All" || category.status === state.status)
    .filter((category) => !term || `${category.name || ""} ${category.nameHi || ""}`.toLocaleLowerCase().includes(term))
    .sort((left, right) => {
      const a = state.sortBy === "sortOrder" ? Number(left.sortOrder) : String(left.name || "").toLocaleLowerCase();
      const b = state.sortBy === "sortOrder" ? Number(right.sortOrder) : String(right.name || "").toLocaleLowerCase();
      const order = typeof a === "number" ? a - b : a.localeCompare(b);
      return (order || left.categoryId.localeCompare(right.categoryId)) * (state.sortDirection === "asc" ? 1 : -1);
    });
}

function renderRows(categories, state) {
  if (!categories.length) return '<tr><td class="orders-empty" colspan="7">No categories match these filters.</td></tr>';
  return categories.map((category) => {
    const count = state.assignedCounts.get(category.categoryId) ?? 0;
    return `
      <tr>
        <td><strong>${escapeHTML(category.name || "Unnamed category")}</strong></td>
        <td>${escapeHTML(category.nameHi || "—")}</td>
        <td><button type="button" class="category-count-link" data-category-action="view" data-category-id="${escapeHTML(category.categoryId)}">${count}</button></td>
        <td>${Number.isInteger(category.sortOrder) ? category.sortOrder : "—"}</td>
        <td><span class="order-status-badge ${category.status === "Active" ? "success" : "warning"}">${escapeHTML(category.status || "Unknown")}</span></td>
        <td>${escapeHTML(formatDate(category.updatedAt))}</td>
        <td><div class="category-row-actions">
          <button type="button" class="btn-secondary" data-category-action="view" data-category-id="${escapeHTML(category.categoryId)}">View products</button>
          <button type="button" class="btn-secondary" data-category-action="edit" data-category-id="${escapeHTML(category.categoryId)}">Edit</button>
          <button type="button" class="btn-secondary" data-category-action="status" data-category-id="${escapeHTML(category.categoryId)}">${category.status === "Active" ? "Deactivate" : "Activate"}</button>
        </div></td>
      </tr>`;
  }).join("");
}

function renderAssignedProducts(panel, state) {
  const category = state.categories.find((item) => item.categoryId === state.assignedCategoryId);
  if (!category) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  panel.querySelector("[data-assigned-title]").textContent = `Products assigned to ${category.name}`;
  const body = panel.querySelector("[data-assigned-body]");
  if (state.assignedLoading) {
    body.innerHTML = '<tr><td colspan="4" class="orders-empty">Loading assigned products…</td></tr>';
  } else if (state.assignedError) {
    body.innerHTML = `<tr><td colspan="4" class="orders-empty">${escapeHTML(state.assignedError)} <button type="button" class="btn-secondary" data-assigned-retry>Retry</button></td></tr>`;
  } else if (!state.assignedProducts.length) {
    body.innerHTML = '<tr><td colspan="4" class="orders-empty">No products are assigned to this category.</td></tr>';
  } else {
    body.innerHTML = state.assignedProducts.map((product) => `
      <tr>
        <td>${escapeHTML(product.name || "Untitled product")}</td>
        <td>${escapeHTML(product.status || "Unknown")}${product.deletedAt != null ? " (Deleted)" : ""}</td>
        <td>${escapeHTML(formatDate(product.updatedAt))}</td>
        <td><code>${escapeHTML(product.productId)}</code></td>
      </tr>`).join("");
  }
  panel.querySelector("[data-assigned-previous]").disabled = state.assignedPageIndex === 0 || state.assignedLoading;
  panel.querySelector("[data-assigned-next]").disabled = !state.assignedHasMore || state.assignedLoading;
  panel.querySelector("[data-assigned-page]").textContent = `Page ${state.assignedPageIndex + 1}`;
}

function renderTable(root, page, state) {
  const matches = filteredCategories(state);
  const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  state.pageIndex = Math.min(state.pageIndex, pageCount - 1);
  const current = matches.slice(state.pageIndex * PAGE_SIZE, (state.pageIndex + 1) * PAGE_SIZE);
  page.querySelector("[data-categories-body]").innerHTML = renderRows(current, state);
  page.querySelector("[data-categories-page]").textContent = `Page ${state.pageIndex + 1} of ${pageCount}`;
  page.querySelector("[data-categories-previous]").disabled = state.pageIndex === 0;
  page.querySelector("[data-categories-next]").disabled = state.pageIndex >= pageCount - 1;
  page.querySelector("[data-categories-result-count]").textContent = `${matches.length} categories`;
  renderAssignedProducts(page.querySelector("[data-assigned-panel]"), state);
}

async function loadAssignedProducts(root, page, state, categoryId, pageIndex = 0) {
  const requestId = ++state.assignedRequestId;
  state.assignedCategoryId = categoryId;
  state.assignedPageIndex = pageIndex;
  state.assignedLoading = true;
  state.assignedError = "";
  state.assignedProducts = [];
  renderAssignedProducts(page.querySelector("[data-assigned-panel]"), state);
  try {
    const cursor = state.assignedCursors[pageIndex] || null;
    const result = await getAssignedProductsPage(categoryId, { cursor, pageSize: PAGE_SIZE });
    if (requestId !== state.assignedRequestId || !isCurrent(root, page, state)) return;
    state.assignedProducts = result.products;
    state.assignedHasMore = result.hasMore;
    if (result.nextCursor) state.assignedCursors[pageIndex + 1] = result.nextCursor;
  } catch (error) {
    if (requestId !== state.assignedRequestId || !isCurrent(root, page, state)) return;
    state.assignedError = error.message || "Unable to load assigned products.";
  } finally {
    if (requestId === state.assignedRequestId && isCurrent(root, page, state)) {
      state.assignedLoading = false;
      renderAssignedProducts(page.querySelector("[data-assigned-panel]"), state);
    }
  }
}

async function loadData(root, page, state) {
  const requestId = ++state.listRequestId;
  page.querySelector("[data-categories-loading]").hidden = false;
  page.querySelector("[data-categories-error]").hidden = true;
  page.querySelector("[data-categories-table-wrap]").hidden = true;
  page.querySelector("[data-categories-result-count]").textContent = "Loading categories…";
  try {
    const [categories, counts] = await Promise.all([getCategories(), getCategorySummaryCounts()]);
    if (requestId !== state.listRequestId || !isCurrent(root, page, state)) return;
    const assignedCounts = new Map(await Promise.all(categories.map(async (category) => [
      category.categoryId, await getAssignedProductCount(category.categoryId)
    ])));
    if (requestId !== state.listRequestId || !isCurrent(root, page, state)) return;
    state.categories = categories;
    state.assignedCounts = assignedCounts;
    for (const [key, value] of Object.entries(counts)) {
      page.querySelector(`[data-category-count="${key}"]`).textContent = new Intl.NumberFormat("en-IN").format(value);
    }
    page.querySelector("[data-categories-loading]").hidden = true;
    page.querySelector("[data-categories-table-wrap]").hidden = false;
    renderTable(root, page, state);
  } catch (error) {
    if (requestId !== state.listRequestId || !isCurrent(root, page, state)) return;
    page.querySelector("[data-categories-loading]").hidden = true;
    page.querySelector("[data-categories-error] span").textContent = error.message || "Unable to load categories.";
    page.querySelector("[data-categories-error]").hidden = false;
    page.querySelector("[data-categories-table-wrap]").hidden = true;
  }
}

function openForm(page, state, category = null) {
  state.editingId = category?.categoryId || null;
  const form = page.querySelector("[data-category-form]");
  form.reset();
  form.elements.name.value = category?.name || "";
  form.elements.nameHi.value = category?.nameHi || "";
  form.elements.sortOrder.value = String(category?.sortOrder ?? 0);
  form.elements.status.value = category?.status || "Active";
  form.querySelector("[data-category-form-title]").textContent = category ? "Edit Category" : "Add Category";
  form.querySelector("[data-category-save]").textContent = category ? "Save Changes" : "Add Category";
  form.querySelector("[data-category-form-error]").hidden = true;
  form.hidden = false;
  form.querySelector('[name="name"]').focus();
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function closeForm(page) {
  const form = page.querySelector("[data-category-form]");
  form.hidden = true;
}

async function submitForm(event, root, page, state) {
  event.preventDefault();
  const form = event.currentTarget;
  if (state.saving) return;
  const name = form.elements.name.value.trim();
  const nameHi = form.elements.nameHi.value.trim();
  const sortOrder = form.elements.sortOrder.value;
  const status = form.elements.status.value;
  const error = form.querySelector("[data-category-form-error]");
  error.hidden = true;
  if (!name || name.length > 100 || nameHi.length > 100 || !/^\d+$/.test(sortOrder) || !Number.isSafeInteger(Number(sortOrder))) {
    error.querySelector("span").textContent = "Enter a valid English name, optional Hindi name, and non-negative whole-number sort order.";
    error.hidden = false;
    return;
  }
  const current = state.categories.find((item) => item.categoryId === state.editingId);
  if (current?.status === "Active" && status === "Inactive") {
    const assigned = state.assignedCounts.get(current.categoryId) ?? 0;
    if (!window.confirm(`Deactivate “${current.name}”? ${assigned} product(s) remain assigned. They will not be reassigned.`)) return;
  }

  state.saving = true;
  const save = form.querySelector("[data-category-save]");
  save.disabled = true;
  save.textContent = "Saving…";
  try {
    const fields = { name, nameHi, sortOrder: Number(sortOrder), status };
    if (state.editingId) await updateCategory(state.editingId, fields);
    else await createCategory(fields);
    closeForm(page);
    notify.success(state.editingId ? "Category updated" : "Category added", `“${name}” was saved.`);
    state.pageIndex = 0;
    await loadData(root, page, state);
  } catch (saveError) {
    error.querySelector("span").textContent = saveError.message || "Unable to save category. Your entered values are still here.";
    error.hidden = false;
  } finally {
    state.saving = false;
    save.disabled = false;
    save.textContent = state.editingId ? "Save Changes" : "Add Category";
  }
}

function attachEvents(root, page, state) {
  page.querySelector("[data-category-add]").addEventListener("click", () => openForm(page, state));
  page.querySelector("[data-category-form-close]").addEventListener("click", () => closeForm(page));
  page.querySelector("[data-category-form]").addEventListener("submit", (event) => submitForm(event, root, page, state));
  page.querySelector("[data-category-search]").addEventListener("input", (event) => {
    state.searchTerm = event.target.value;
    state.pageIndex = 0;
    renderTable(root, page, state);
  });
  page.querySelector("[data-category-status-filter]").addEventListener("change", (event) => {
    state.status = event.target.value;
    state.pageIndex = 0;
    renderTable(root, page, state);
  });
  page.querySelector("[data-category-sort]").addEventListener("change", (event) => {
    [state.sortBy, state.sortDirection] = event.target.value.split(":");
    state.pageIndex = 0;
    renderTable(root, page, state);
  });
  page.querySelector("[data-categories-previous]").addEventListener("click", () => {
    state.pageIndex = Math.max(0, state.pageIndex - 1);
    renderTable(root, page, state);
  });
  page.querySelector("[data-categories-next]").addEventListener("click", () => {
    state.pageIndex += 1;
    renderTable(root, page, state);
  });
  page.querySelector("[data-categories-retry]").addEventListener("click", () => loadData(root, page, state));
  page.querySelector("[data-assigned-close]").addEventListener("click", () => {
    state.assignedRequestId += 1;
    state.assignedCategoryId = null;
    renderAssignedProducts(page.querySelector("[data-assigned-panel]"), state);
  });
  page.querySelector("[data-assigned-body]").addEventListener("click", (event) => {
    if (event.target.closest("[data-assigned-retry]") && state.assignedCategoryId) {
      loadAssignedProducts(root, page, state, state.assignedCategoryId, state.assignedPageIndex);
    }
  });
  page.querySelector("[data-assigned-previous]").addEventListener("click", () =>
    loadAssignedProducts(root, page, state, state.assignedCategoryId, state.assignedPageIndex - 1));
  page.querySelector("[data-assigned-next]").addEventListener("click", () =>
    loadAssignedProducts(root, page, state, state.assignedCategoryId, state.assignedPageIndex + 1));
  page.querySelector("[data-categories-body]").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-category-action]");
    if (!button) return;
    const category = state.categories.find((item) => item.categoryId === button.dataset.categoryId);
    if (!category) return;
    if (button.dataset.categoryAction === "edit") {
      openForm(page, state, category);
      return;
    }
    if (button.dataset.categoryAction === "view") {
      state.assignedCursors = [null];
      state.assignedHasMore = false;
      await loadAssignedProducts(root, page, state, category.categoryId, 0);
      page.querySelector("[data-assigned-panel]").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const nextStatus = category.status === "Active" ? "Inactive" : "Active";
    if (nextStatus === "Inactive") {
      const couponCount = Number(category.couponRestrictionCount) || 0;
      if (couponCount > 0) {
        notify.warning("Category must remain Active", `This category is assigned to ${couponCount} coupon(s). Remove those coupon selections before deactivating it.`);
        return;
      }
      const assigned = state.assignedCounts.get(category.categoryId) ?? 0;
      if (!window.confirm(`Deactivate “${category.name}”? ${assigned} product(s) remain assigned. They will not be reassigned.`)) return;
    }
    button.disabled = true;
    try {
      await setCategoryStatus(category.categoryId, nextStatus);
      notify.success("Category status updated", `“${category.name}” is now ${nextStatus.toLowerCase()}.`);
      await loadData(root, page, state);
    } catch (error) {
      notify.error("Unable to update category", error.message || "Please try again.");
      button.disabled = false;
    }
  });
}

export async function renderCategories() {
  const root = document.getElementById("admin-page-content");
  if (!root) throw new Error("Admin page content container not found.");
  const state = {
    viewId: ++viewSequence,
    listRequestId: 0,
    assignedRequestId: 0,
    categories: [],
    assignedCounts: new Map(),
    searchTerm: "",
    status: "All",
    sortBy: "sortOrder",
    sortDirection: "asc",
    pageIndex: 0,
    editingId: null,
    saving: false,
    assignedCategoryId: null,
    assignedProducts: [],
    assignedCursors: [null],
    assignedPageIndex: 0,
    assignedHasMore: false,
    assignedLoading: false,
    assignedError: ""
  };

  root.innerHTML = `
    <main class="categories-page">
      <header class="page-header categories-heading">
        <div><h1>Categories</h1><p>Manage product categories and review assigned products.</p></div>
        <button type="button" class="btn-primary" data-category-add>Add Category</button>
      </header>

      <section class="stats-grid categories-summary" aria-label="Category summary">
        <article class="card stat-card"><div><p>Total Categories</p><h2 data-category-count="total">…</h2></div></article>
        <article class="card stat-card"><div><p>Active</p><h2 data-category-count="active">…</h2></div></article>
        <article class="card stat-card"><div><p>Inactive</p><h2 data-category-count="inactive">…</h2></div></article>
      </section>

      <form class="category-edit-form" data-category-form hidden>
        <div class="category-form-heading"><div><h2 data-category-form-title>Add Category</h2><p>Enter names, status and display order.</p></div>
          <button type="button" class="btn-secondary" data-category-form-close>Close</button></div>
        <div class="category-form-grid">
          <label>English Name <span>Required</span><input name="name" maxlength="100" required autocomplete="off"></label>
          <label>Hindi Name <span>Optional</span><input name="nameHi" maxlength="100" lang="hi" autocomplete="off"></label>
          <label>Sort Order<input name="sortOrder" type="number" min="0" step="1" value="0" required></label>
          <label>Status<select name="status"><option>Active</option><option>Inactive</option></select></label>
        </div>
        <div class="category-form-error" data-category-form-error role="alert" hidden><span></span></div>
        <div class="category-form-actions"><button type="submit" class="btn-primary" data-category-save>Add Category</button></div>
      </form>

      <section class="categories-toolbar" aria-label="Category filters">
        <label class="category-search">Search categories<input type="search" maxlength="100" placeholder="English or Hindi name" data-category-search></label>
        <label>Status<select data-category-status-filter><option value="All">All statuses</option><option>Active</option><option>Inactive</option></select></label>
        <label>Sort<select data-category-sort><option value="sortOrder:asc">Sort order · low to high</option><option value="sortOrder:desc">Sort order · high to low</option><option value="name:asc">Name · A to Z</option><option value="name:desc">Name · Z to A</option></select></label>
      </section>

      <div class="categories-loading" data-categories-loading role="status">Loading categories…</div>
      <div class="categories-error" data-categories-error role="alert" hidden><span></span><button type="button" class="btn-secondary" data-categories-retry>Retry</button></div>

      <section class="orders-table-section categories-table-section" data-categories-table-wrap hidden>
        <div class="orders-table-header"><div><h2>Category List</h2><p data-categories-result-count aria-live="polite">0 categories</p></div></div>
        <div class="orders-table-wrapper categories-table-wrapper"><table class="orders-table categories-table">
          <thead><tr><th>Category</th><th>Hindi Name</th><th>Assigned Products</th><th>Sort Order</th><th>Status</th><th>Updated</th><th>Actions</th></tr></thead>
          <tbody data-categories-body></tbody>
        </table></div>
        <div class="orders-pagination"><span data-categories-page>Page 1 of 1</span><div class="orders-pagination-actions"><button type="button" class="btn-secondary" data-categories-previous disabled>Previous</button><button type="button" class="btn-secondary" data-categories-next disabled>Next</button></div></div>
      </section>

      <section class="orders-table-section category-assigned-panel" data-assigned-panel hidden>
        <div class="orders-table-header"><div><h2 data-assigned-title>Assigned Products</h2><p>Assignments include inactive and soft-deleted products.</p></div><button type="button" class="btn-secondary" data-assigned-close>Close</button></div>
        <div class="orders-table-wrapper"><table class="orders-table"><thead><tr><th>Product</th><th>Status</th><th>Updated</th><th>Product ID</th></tr></thead><tbody data-assigned-body></tbody></table></div>
        <div class="orders-pagination"><span data-assigned-page>Page 1</span><div class="orders-pagination-actions"><button type="button" class="btn-secondary" data-assigned-previous disabled>Previous</button><button type="button" class="btn-secondary" data-assigned-next disabled>Next</button></div></div>
      </section>
    </main>`;

  const page = root.querySelector(".categories-page");
  attachEvents(root, page, state);
  await loadData(root, page, state);
}
