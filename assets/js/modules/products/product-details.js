import { getCategoriesByIds } from "../../services/categories.js";
import { getPrivateDriveFile, getProduct } from "../../services/products.js";
import { navigate } from "../../core/router.js";

let detailsSequence = 0;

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

function display(value) {
  return value === null || value === undefined || value === "" ? "—" : escapeHTML(value);
}

function formatDate(value) {
  const date = value?.toDate instanceof Function ? value.toDate() : value;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short"
  }).format(date);
}

function statusClass(status, deleted) {
  if (deleted) return "danger";
  return ({ Published: "success", Draft: "neutral", Scheduled: "info", Inactive: "warning" })[status] || "neutral";
}

function renderImages(product) {
  const mainImage = safeImageUrl(product.mainImage);
  const previews = (Array.isArray(product.previewImageUrls) ? product.previewImageUrls : [])
    .map(safeImageUrl).filter(Boolean);
  if (!mainImage && !previews.length) return '<p class="product-detail-muted">No product images.</p>';
  return `
    <div class="product-detail-images">
      ${mainImage ? `<figure><img src="${escapeHTML(mainImage)}" alt="Main image for ${escapeHTML(product.name)}" loading="lazy"><figcaption>Main image</figcaption></figure>` : ""}
      ${previews.map((url, index) => `<figure><img src="${escapeHTML(url)}" alt="Preview ${index + 1} for ${escapeHTML(product.name)}" loading="lazy"><figcaption>Preview ${index + 1}</figcaption></figure>`).join("")}
    </div>`;
}

function renderField(label, value) {
  return `<div class="product-detail-field"><dt>${escapeHTML(label)}</dt><dd>${value}</dd></div>`;
}

function renderProduct(page, product, categoryMap) {
  const deleted = product.deletedAt != null;
  const categoryIds = Array.isArray(product.categoryIds) ? product.categoryIds : [];
  const categories = categoryIds.length
    ? categoryIds.map((id) => {
      const category = categoryMap.get(id);
      if (!category) return `<span class="product-detail-category is-unavailable">Unavailable category <small>${escapeHTML(id)}</small></span>`;
      const inactive = category.status === "Inactive" ? '<small class="product-detail-category-status">Inactive</small>' : "";
      return `<span class="product-detail-category"><span>${escapeHTML(category.name || "Unnamed category")}${category.nameHi ? ` <small lang="hi">${escapeHTML(category.nameHi)}</small>` : ""}</span>${inactive}</span>`;
    }).join("")
    : '<p class="product-detail-muted">No categories assigned.</p>';
  const ageGroups = Array.isArray(product.ageGroups) ? product.ageGroups : [];
  const publishedAt = formatDate(product.publishedAt);
  const scheduledAt = formatDate(product.scheduledPublishAt);
  const price = typeof product.sellingPrice === "number"
    ? new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(product.sellingPrice)
    : "—";
  const driveFileId = page.dataset.privateDriveFileId || "";
  const privateFileReadFailed = page.dataset.privateFileReadFailed === "true";

  page.querySelector("[data-product-details-content]").innerHTML = `
    <nav class="product-page-navigation" aria-label="Product navigation">
      <a class="btn btn-secondary product-back-button" href="#/products" data-link>
        <span class="product-back-arrow" aria-hidden="true">&#8592;</span>
        <span>Back to Products</span>
      </a>
    </nav>

    <header class="product-detail-hero product-form-card">
      <div class="product-detail-hero-copy">
        <p class="product-detail-eyebrow">Product details</p>
        <h1 class="page-title">${escapeHTML(product.name || "Untitled product")}</h1>
        ${product.nameHi ? `<p class="product-detail-name-hi" lang="hi">${escapeHTML(product.nameHi)}</p>` : ""}
        <p class="product-detail-slug">${escapeHTML(product.slug || "")}</p>
      </div>
      <div class="product-detail-hero-actions">
        <span class="order-status-badge product-detail-status ${statusClass(product.status, deleted)}">${deleted ? "Deleted" : escapeHTML(product.status || "Unknown")}</span>
        ${deleted ? "" : `<button type="button" class="btn-primary" data-product-edit>Edit Product</button>`}
      </div>
    </header>

    <section class="product-detail-metrics" aria-label="Product overview">
      <article class="product-detail-metric product-form-card"><span>Price</span><strong>${escapeHTML(price)}</strong></article>
      <article class="product-detail-metric product-form-card"><span>Pages</span><strong>${display(product.pageCount)}</strong></article>
      <article class="product-detail-metric product-form-card"><span>Format</span><strong>${display(product.fileFormat)}</strong></article>
      <article class="product-detail-metric product-form-card"><span>Age groups</span><strong>${ageGroups.length ? ageGroups.map(escapeHTML).join(", ") : "—"}</strong></article>
    </section>

    <section class="product-form-card product-detail-card" aria-labelledby="product-detail-categories">
      <div class="product-detail-section-heading"><div><p class="product-detail-eyebrow">Catalog</p><h2 id="product-detail-categories">Assigned categories</h2></div></div>
      <div class="product-detail-category-list">${categories}</div>
    </section>

    <section class="product-detail-description-grid" aria-label="Product descriptions">
      <article class="product-form-card product-detail-card">
        <div class="product-detail-section-heading"><div><p class="product-detail-eyebrow">English</p><h2>Description</h2></div></div>
        <p class="product-detail-description">${display(product.description)}</p>
      </article>
      <article class="product-form-card product-detail-card" lang="hi">
        <div class="product-detail-section-heading"><div><p class="product-detail-eyebrow">Hindi</p><h2>Description</h2></div></div>
        <p class="product-detail-description">${display(product.descriptionHi)}</p>
      </article>
    </section>

    <section class="product-form-card product-detail-card" aria-labelledby="product-detail-images">
      <div class="product-detail-section-heading"><div><p class="product-detail-eyebrow">Gallery</p><h2 id="product-detail-images">Product images</h2></div></div>
      ${renderImages(product)}
    </section>

    <section class="product-form-card product-detail-card" aria-labelledby="product-detail-publication">
      <div class="product-detail-section-heading"><div><p class="product-detail-eyebrow">Lifecycle</p><h2 id="product-detail-publication">Publication</h2></div></div>
      <dl class="product-detail-grid">
        ${renderField("Scheduled for", product.status === "Scheduled" ? escapeHTML(scheduledAt) : "—")}
        ${renderField("Published at", escapeHTML(publishedAt))}
        ${renderField("Published by", display(product.publishedBy))}
        ${renderField("Deleted at", deleted ? escapeHTML(formatDate(product.deletedAt)) : "—")}
        ${renderField("Deleted by", deleted ? display(product.deletedBy) : "—")}
      </dl>
    </section>

    <section class="product-form-card product-detail-card" aria-labelledby="product-detail-record">
      <div class="product-detail-section-heading"><div><p class="product-detail-eyebrow">Audit trail</p><h2 id="product-detail-record">Record metadata</h2></div></div>
      <dl class="product-detail-grid">
        ${renderField("Product ID", `<code>${display(product.productId)}</code>`)}
        ${renderField("Created", escapeHTML(formatDate(product.createdAt)))}
        ${renderField("Created by", display(product.createdBy))}
        ${renderField("Last updated", escapeHTML(formatDate(product.updatedAt)))}
        ${renderField("Updated by", display(product.updatedBy))}
        ${renderField("Schema version", display(product.schemaVersion))}
      </dl>
    </section>

    <section class="product-form-card product-detail-card product-detail-private" aria-labelledby="product-detail-private-file">
      <div class="product-detail-section-heading"><div><p class="product-detail-eyebrow">Admin only</p><h2 id="product-detail-private-file">Private Google Drive file</h2></div></div>
      <p class="product-detail-private-value">${privateFileReadFailed ? "Private Drive metadata could not be loaded." : driveFileId ? `<code>${escapeHTML(driveFileId)}</code>` : "No private Drive File ID saved."}</p>
      <p class="product-detail-muted">Stored separately from the public product projection.</p>
    </section>`;

  page.querySelector("[data-product-edit]")?.addEventListener("click", () => navigate(`/products/${encodeURIComponent(product.productId)}/edit`));
}

export async function renderProductDetails(productId) {
  const root = document.getElementById("admin-page-content");
  if (!root) throw new Error("Admin page content container not found.");
  detailsSequence += 1;
  root.innerHTML = `
    <main class="products-page product-detail-page">
      <div class="orders-loading" data-product-detail-loading role="status">Loading product details…</div>
      <div class="orders-error product-detail-error" data-product-detail-error role="alert" hidden>
        <span></span>
        <div class="product-detail-error-actions">
          <a class="btn btn-secondary product-back-button" href="#/products" data-link><span class="product-back-arrow" aria-hidden="true">&#8592;</span><span>Back to Products</span></a>
          <button type="button" class="btn-secondary" data-product-detail-retry>Retry</button>
        </div>
      </div>
      <div data-product-details-content></div>
    </main>`;
  const page = root.querySelector(".product-detail-page");
  const load = async () => {
    const requestId = ++detailsSequence;
    const loading = page.querySelector("[data-product-detail-loading]");
    const error = page.querySelector("[data-product-detail-error]");
    loading.hidden = false;
    error.hidden = true;
    try {
      const product = await getProduct(productId);
      if (!root.contains(page) || requestId !== detailsSequence) return;
      if (!product) throw new Error("Product not found.");
      const [categoryResult, privateFileResult] = await Promise.allSettled([
        getCategoriesByIds(Array.isArray(product.categoryIds) ? product.categoryIds : []),
        getPrivateDriveFile(productId)
      ]);
      const categoryMap = categoryResult.status === "fulfilled" ? categoryResult.value : new Map();
      page.dataset.privateDriveFileId = privateFileResult.status === "fulfilled"
        ? privateFileResult.value?.driveFileId || ""
        : "";
      page.dataset.privateFileReadFailed = String(privateFileResult.status === "rejected");
      if (!root.contains(page) || requestId !== detailsSequence) return;
      renderProduct(page, product, categoryMap);
      loading.hidden = true;
    } catch (loadError) {
      if (!root.contains(page) || requestId !== detailsSequence) return;
      loading.hidden = true;
      error.querySelector("span").textContent = loadError.message || "Unable to load product details.";
      error.hidden = false;
    }
  };
  page.querySelector("[data-product-detail-retry]").addEventListener("click", load);
  await load();
}
