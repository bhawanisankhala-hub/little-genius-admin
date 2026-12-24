import { createCategory, deleteCategory, getCategories, getCategorySummaryCounts, setCategoryStatus, updateCategory } from "../../services/categories.js";
import { notify } from "../../services/notifications.js";

const PAGE_SIZE = 10;
let viewSequence = 0;
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function formatDate(value) {
  const date = value?.toDate instanceof Function ? value.toDate() : value;
  return date instanceof Date && !Number.isNaN(date.getTime()) ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(date) : "—";
}
function filtered(state) {
  const term = state.search.trim().toLocaleLowerCase();
  return state.categories.filter((item) => state.status === "All" || item.status === state.status)
    .filter((item) => !term || `${item.name || ""} ${item.nameHi || ""}`.toLocaleLowerCase().includes(term))
    .sort((a, b) => (state.sort === "name" ? String(a.name).localeCompare(String(b.name)) : Number(a.sortOrder) - Number(b.sortOrder)) * (state.direction === "asc" ? 1 : -1));
}
function draw(root, page, state) {
  const matches = filtered(state), pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  state.index = Math.min(state.index, pages - 1);
  const rows = matches.slice(state.index * PAGE_SIZE, (state.index + 1) * PAGE_SIZE);
  page.querySelector("[data-categories-body]").innerHTML = rows.length ? rows.map((item) => `<tr><td><strong>${esc(item.name)}</strong></td><td>${esc(item.nameHi || "—")}</td><td>${Number.isInteger(item.sortOrder) ? item.sortOrder : "—"}</td><td><span class="order-status-badge ${item.status === "Active" ? "success" : "warning"}">${esc(item.status)}</span></td><td>${esc(formatDate(item.updatedAt))}</td><td><div class="category-row-actions"><button class="btn-secondary" data-edit="${esc(item.categoryId)}">Edit</button><button class="btn-secondary" data-status="${esc(item.categoryId)}">${item.status === "Active" ? "Deactivate" : "Activate"}</button><button class="btn-secondary danger-text" data-delete="${esc(item.categoryId)}">Delete</button></div></td></tr>`).join("") : '<tr><td class="orders-empty" colspan="6">No categories match these filters.</td></tr>';
  page.querySelector("[data-categories-page]").textContent = `Page ${state.index + 1} of ${pages}`;
  page.querySelector("[data-categories-result-count]").textContent = `${matches.length} categories`;
  page.querySelector("[data-previous]").disabled = state.index === 0;
  page.querySelector("[data-next]").disabled = state.index >= pages - 1;
}
async function load(root, page, state) {
  const id = ++state.request;
  page.querySelector("[data-categories-loading]").hidden = false;
  page.querySelector("[data-categories-error]").hidden = true;
  page.querySelector("[data-categories-table-wrap]").hidden = true;
  try {
    const categories = await getCategories();
    const counts = await getCategorySummaryCounts(categories);
    if (id !== state.request || !root.contains(page)) return;
    state.categories = categories;
    for (const [key, value] of Object.entries(counts)) page.querySelector(`[data-category-count="${key}"]`).textContent = new Intl.NumberFormat("en-IN").format(value);
    page.querySelector("[data-categories-loading]").hidden = true;
    page.querySelector("[data-categories-table-wrap]").hidden = false;
    draw(root, page, state);
  } catch (error) {
    if (id !== state.request || !root.contains(page)) return;
    page.querySelector("[data-categories-loading]").hidden = true;
    page.querySelector("[data-categories-error] span").textContent = error.message || "Unable to load categories.";
    page.querySelector("[data-categories-error]").hidden = false;
  }
}
function openForm(page, state, category = null) {
  state.editingId = category?.categoryId || null;
  const form = page.querySelector("[data-form]");
  form.reset();
  form.elements.name.value = category?.name || "";
  form.elements.nameHi.value = category?.nameHi || "";
  form.elements.sortOrder.value = String(category?.sortOrder ?? 0);
  form.elements.status.value = category?.status || "Active";
  form.querySelector("[data-category-form-title]").textContent = category ? "Edit Category" : "Add Category";
  form.querySelector("[data-save]").textContent = category ? "Save Changes" : "Add Category";
  form.querySelector("[data-form-error]").hidden = true;
  form.hidden = false;
  form.elements.name.focus();
}
export async function renderCategories() {
  const root = document.getElementById("admin-page-content");
  if (!root) throw new Error("Admin page content container not found.");
  const state = { viewId: ++viewSequence, request: 0, categories: [], search: "", status: "All", sort: "sortOrder", direction: "asc", index: 0, editingId: null, saving: false };
  root.innerHTML = `<main class="categories-page"><header class="page-header categories-heading"><div><h1>Categories</h1><p>Manage the category catalog.</p></div><div class="lg-row"><button class="btn-primary" type="button" data-add>Add Category</button></div></header>
    <section class="stats-grid categories-summary" aria-label="Category summary"><article class="card stat-card"><div><p>Total Categories</p><h2 data-category-count="total">…</h2></div></article><article class="card stat-card"><div><p>Active</p><h2 data-category-count="active">…</h2></div></article><article class="card stat-card"><div><p>Inactive</p><h2 data-category-count="inactive">…</h2></div></article></section>
    <form class="category-edit-form" data-form hidden><div class="category-form-heading"><div><h2 data-category-form-title>Add Category</h2><p>Enter names, status and display order.</p></div><button class="btn-secondary" type="button" data-close>Close</button></div><div class="category-form-grid"><label>English Name <span>Required</span><input name="name" maxlength="100" required autocomplete="off"></label><label>Hindi Name <span>Optional</span><input name="nameHi" maxlength="100" lang="hi" autocomplete="off"></label><label>Sort Order<input name="sortOrder" type="number" min="0" step="1" value="0" required></label><label>Status<select name="status"><option>Active</option><option>Inactive</option></select></label></div><div class="category-form-error" data-form-error role="alert" hidden><span></span></div><div class="category-form-actions"><button type="submit" class="btn-primary" data-save>Add Category</button></div></form>
    <section class="categories-toolbar" aria-label="Category filters"><label class="category-search">Search categories<input type="search" maxlength="100" placeholder="English or Hindi name" data-search></label><label>Status<select data-filter><option>All</option><option>Active</option><option>Inactive</option></select></label><label>Sort<select data-sort><option value="sortOrder:asc">Sort order · low to high</option><option value="sortOrder:desc">Sort order · high to low</option><option value="name:asc">Name · A to Z</option><option value="name:desc">Name · Z to A</option></select></label></section>
    <div class="categories-loading" data-categories-loading role="status">Loading categories…</div><div class="categories-error" data-categories-error role="alert" hidden><span></span><button class="btn-secondary" type="button" data-retry>Retry</button></div>
    <div class="category-action-feedback" data-category-action-feedback role="status" aria-live="polite" hidden></div>
    <section class="orders-table-section categories-table-section" data-categories-table-wrap hidden><div class="orders-table-header"><div><h2>Category List</h2><p data-categories-result-count aria-live="polite">0 categories</p></div></div><div class="orders-table-wrapper categories-table-wrapper"><table class="orders-table categories-table"><thead><tr><th>Category</th><th>Hindi Name</th><th>Sort Order</th><th>Status</th><th>Updated</th><th>Actions</th></tr></thead><tbody data-categories-body></tbody></table></div><div class="orders-pagination"><span data-categories-page>Page 1 of 1</span><div class="orders-pagination-actions"><button class="btn-secondary" type="button" data-previous disabled>Previous</button><button class="btn-secondary" type="button" data-next disabled>Next</button></div></div></section></main>`;
  const page = root.querySelector(".categories-page"), form = page.querySelector("[data-form]");
  page.querySelector("[data-add]").onclick = () => openForm(page, state);
  page.querySelector("[data-close]").onclick = () => { form.hidden = true; };
  page.querySelector("[data-search]").oninput = (e) => { state.search = e.target.value; state.index = 0; draw(root, page, state); };
  page.querySelector("[data-filter]").onchange = (e) => { state.status = e.target.value; state.index = 0; draw(root, page, state); };
  page.querySelector("[data-sort]").onchange = (e) => { [state.sort, state.direction] = e.target.value.split(":"); state.index = 0; draw(root, page, state); };
  page.querySelector("[data-previous]").onclick = () => { state.index--; draw(root, page, state); };
  page.querySelector("[data-next]").onclick = () => { state.index++; draw(root, page, state); };
  page.querySelector("[data-retry]").onclick = () => load(root, page, state);
  page.querySelector("[data-categories-body]").onclick = async (e) => {
    const edit = e.target.closest("[data-edit]"), toggle = e.target.closest("[data-status]"), remove = e.target.closest("[data-delete]");
    const id = edit?.dataset.edit || toggle?.dataset.status || remove?.dataset.delete;
    const item = state.categories.find((category) => category.categoryId === id);
    if (!item) return;
    if (edit) { openForm(page, state, item); return; }
    if (remove) {
      if (!window.confirm(`Delete “${item.name}”? Coupon restrictions using this category will be cleared automatically. Reassign products before deleting it.`)) return;
      const feedback = page.querySelector("[data-category-action-feedback]");
      feedback.className = "category-action-feedback is-pending";
      feedback.textContent = `Deleting category “${item.name}”…`;
      feedback.hidden = false;
      remove.disabled = true;
      try {
        await deleteCategory(id);
        state.categories = state.categories.filter((category) => category.categoryId !== id);
        const counts = await getCategorySummaryCounts(state.categories);
        for (const [key, value] of Object.entries(counts)) page.querySelector(`[data-category-count="${key}"]`).textContent = new Intl.NumberFormat("en-IN").format(value);
        draw(root, page, state);
        feedback.className = "category-action-feedback is-success";
        feedback.textContent = `Category “${item.name}” deleted.`;
        notify.success("Category deleted", `“${item.name}” was deleted.`);
        await load(root, page, state);
      } catch (error) {
        const message = error.message === "Reassign products first."
          ? "This category still has assigned products. Reassign those products before deleting it."
          : error.message === "Remove coupon restrictions first."
            ? "This category is still used by coupon restrictions. Remove those restrictions before deleting it."
            : error.message || "Unable to delete category. Please try again.";
        feedback.className = "category-action-feedback is-error";
        feedback.textContent = message;
        feedback.hidden = false;
        notify.error("Unable to delete category", message);
        remove.disabled = false;
      }
      return;
    }
    const status = item.status === "Active" ? "Inactive" : "Active";
    if (status === "Inactive" && !window.confirm(`Deactivate “${item.name}”?`)) return;
    toggle.disabled = true;
    try { await setCategoryStatus(id, status); notify.success("Category status updated", `“${item.name}” is now ${status.toLowerCase()}.`); await load(root, page, state); }
    catch (error) { notify.error("Unable to update category", error.message || "Please try again."); toggle.disabled = false; }
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (state.saving) return;
    const name = form.elements.name.value.trim(), nameHi = form.elements.nameHi.value.trim(), raw = form.elements.sortOrder.value;
    const error = form.querySelector("[data-form-error]"); error.hidden = true;
    if (!name || name.length > 100 || nameHi.length > 100 || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) { error.querySelector("span").textContent = "Enter valid names and a non-negative whole-number sort order."; error.hidden = false; return; }
    state.saving = true; const button = form.querySelector("[data-save]"); button.disabled = true;
    try {
      const values = { name, nameHi, sortOrder: Number(raw), status: form.elements.status.value };
      if (state.editingId) await updateCategory(state.editingId, values); else await createCategory(values);
      form.hidden = true; notify.success(state.editingId ? "Category updated" : "Category added", `“${name}” was saved.`); await load(root, page, state);
    } catch (failure) { error.querySelector("span").textContent = failure.message || "Unable to save category."; error.hidden = false; }
    finally { state.saving = false; button.disabled = false; }
  };
  await load(root, page, state);
}
