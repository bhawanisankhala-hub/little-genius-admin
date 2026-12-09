import {
  createProduct,
  getPrivateDriveFile,
  getProduct,
  getProductBySlug,
  setPrivateDriveFileId,
  updateProduct
} from "../../services/products.js";
import { getCategories } from "../../services/categories.js";
import { navigate } from "../../core/router.js";
import { notify } from "../../services/notifications.js";

const AGE_GROUP_OPTIONS = ["2-3", "3-4", "4-5"];
const MAX_PREVIEW_IMAGES = 5;

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function isRulesWhitespaceOnly(value) {
  return /^[\s\p{Z}\u0085\uFEFF]*$/u.test(value);
}

function slugify(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120)
    .replace(/-+$/g, "");
}

function isValidSlug(value) {
  return value.length >= 3 && value.length <= 120 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function normalizeHttpsUrl(value) {
  if (!value) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function setFieldError(page, field, message = "") {
  const error = page.querySelector(`[data-error-for="${field}"]`);
  if (error) {
    error.textContent = message;
    error.hidden = !message;
  }
  page.querySelectorAll(`[name="${field}"]`).forEach((control) => {
    if (message) control.setAttribute("aria-invalid", "true");
    else control.removeAttribute("aria-invalid");
  });
}

function setSlugStatus(page, message = "", type = "") {
  const status = page.querySelector("#product-slug-status");
  status.textContent = message;
  status.dataset.state = type;
}

function setFormError(page, message = "") {
  const error = page.querySelector("#product-form-error");
  error.textContent = message;
  error.hidden = !message;
}

function addPreviewRow(page, value = "") {
  const list = page.querySelector("#product-preview-url-list");
  if (list.children.length >= MAX_PREVIEW_IMAGES) return;

  const rowId = `preview-${crypto.randomUUID()}`;
  const row = document.createElement("div");
  row.className = "product-preview-url-row";
  row.dataset.previewRow = "";
  row.innerHTML = `
    <div class="product-form-field product-preview-url-field">
      <label for="${rowId}">Preview image URL</label>
      <input id="${rowId}" name="previewImageUrls" data-public-field type="url" maxlength="2048" inputmode="url" placeholder="https://example.com/preview.jpg" value="${escapeHTML(value)}" autocomplete="url">
      <div class="product-preview-image" data-preview-image hidden></div>
    </div>
    <button type="button" class="product-remove-preview" data-remove-preview aria-label="Remove preview image URL">Remove</button>
  `;
  list.append(row);
  refreshPreviewImage(row);
  page.querySelector("#product-add-preview").disabled = list.children.length >= MAX_PREVIEW_IMAGES;
}

function refreshPreviewImage(row) {
  const input = row.querySelector('input[name="previewImageUrls"]');
  const preview = row.querySelector("[data-preview-image]");
  const url = normalizeHttpsUrl(input.value.trim());
  preview.replaceChildren();
  preview.hidden = !url;
  if (!url) return;

  const image = document.createElement("img");
  image.src = url;
  image.alt = "Preview image";
  image.loading = "lazy";
  preview.append(image);
}

function refreshMainImagePreview(page) {
  const input = page.querySelector('[name="mainImage"]');
  const preview = page.querySelector("#product-main-image-preview");
  const url = normalizeHttpsUrl(input.value.trim());
  preview.replaceChildren();
  preview.hidden = !url;
  if (!url) return;

  const image = document.createElement("img");
  image.src = url;
  image.alt = "Main product image preview";
  image.loading = "lazy";
  preview.append(image);
}

function validateForm(page) {
  const name = page.querySelector('[name="name"]').value.trim();
  const nameHi = page.querySelector('[name="nameHi"]').value.trim();
  const slug = page.querySelector('[name="slug"]').value.trim();
  const description = page.querySelector('[name="description"]').value.trim();
  const descriptionHi = page.querySelector('[name="descriptionHi"]').value.trim();
  const priceText = page.querySelector('[name="sellingPrice"]').value.trim();
  const pageCountText = page.querySelector('[name="pageCount"]').value.trim();
  const mainImageText = page.querySelector('[name="mainImage"]').value.trim();
  const previewInputs = [...page.querySelectorAll('[name="previewImageUrls"]')];
  const previewValues = previewInputs.map((input) => input.value.trim()).filter(Boolean);
  const driveFileId = page.querySelector('[name="driveFileId"]').value.trim();
  let valid = true;

  const error = (field, message) => {
    setFieldError(page, field, message);
    if (message) valid = false;
  };

  error("name", isRulesWhitespaceOnly(page.querySelector('[name="name"]').value) ? "Enter the English product name." : name.length > 120 ? "Use 120 characters or fewer." : "");
  error("nameHi", nameHi.length > 120 ? "Use 120 characters or fewer." : "");
  error("slug", !isValidSlug(slug)
    ? "Use 3–120 lowercase letters, numbers, and single hyphens."
    : "");
  error("description", isRulesWhitespaceOnly(page.querySelector('[name="description"]').value) ? "Enter the English description." : description.length > 5000 ? "Use 5,000 characters or fewer." : "");
  error("descriptionHi", descriptionHi.length > 5000 ? "Use 5,000 characters or fewer." : "");

  const sellingPrice = priceText === "" ? NaN : Number(priceText);
  error("sellingPrice", !Number.isFinite(sellingPrice) || sellingPrice < 0
    ? "Enter a finite, non-negative price in INR."
    : "");

  const pageCount = pageCountText === "" ? NaN : Number(pageCountText);
  error("pageCount", !Number.isSafeInteger(pageCount) || pageCount < 1
    ? "Enter a positive whole number of pages."
    : "");

  const mainImage = normalizeHttpsUrl(mainImageText);
  error("mainImage", mainImage === null ? "Enter a valid HTTPS URL or leave this field empty." : "");

  const normalizedPreviews = previewValues.map(normalizeHttpsUrl);
  const invalidPreview = normalizedPreviews.some((url) => url === null);
  const duplicatePreview = new Set(normalizedPreviews).size !== normalizedPreviews.length;
  error("previewImageUrls", invalidPreview
    ? "Each preview must use a valid HTTPS URL."
    : duplicatePreview
      ? "Preview image URLs must be unique."
      : "");

  error("driveFileId", driveFileId.length > 256 || driveFileId.includes("/")
    ? "Enter a valid Google Drive File ID (up to 256 characters, without a slash)."
    : "");

  const ageGroups = [...page.querySelectorAll('[name="ageGroups"]:checked')]
    .map((checkbox) => checkbox.value);
  const categoryIds = [...new Set([
    ...[...page.querySelectorAll('[name="categoryIds"]:checked')].map((checkbox) => checkbox.value),
    ...(page.dataset.categoryLoadFailed === "true" ? page._preservedCategoryIds || [] : [])
  ])];
  error("categoryIds", categoryIds.length > 10 ? "Choose no more than 10 categories." : "");

  if (!valid) {
    page.querySelector('[aria-invalid="true"]')?.focus();
    return null;
  }

  return {
    product: {
      name,
      nameHi,
      slug,
      description,
      descriptionHi,
      mainImage,
      previewImageUrls: normalizedPreviews,
      sellingPrice,
      pageCount,
      fileFormat: "PDF",
      categoryIds,
      ageGroups
    },
    driveFileId
  };
}

async function loadProductCategories(page, state) {
  const requestId = ++state.categoryRequestId;
  const panel = page.querySelector("#product-category-options");
  if (!panel) return;
  const selected = new Set([...panel.querySelectorAll('[name="categoryIds"]:checked')].map((input) => input.value));
  panel.innerHTML = '<p class="product-category-loading" role="status">Loading Active categories…</p>';
  try {
    const allCategories = await getCategories();
    if (requestId !== state.categoryRequestId || !page.isConnected) return;
    page.dataset.categoryLoadFailed = "false";
    const selectedIds = new Set(state.initialCategoryIds || []);
    const categories = allCategories.filter((category) => category.status === "Active" || selectedIds.has(category.categoryId));
    const foundIds = new Set(categories.map((category) => category.categoryId));
    const missingIds = [...selectedIds].filter((id) => !foundIds.has(id));
    state.unresolvedCategoryIds = missingIds;
    state.categories = categories;
    if (!categories.length && !missingIds.length) {
      panel.innerHTML = '<div class="product-category-empty" role="status"><span class="product-category-empty-icon" aria-hidden="true">▧</span><div><strong>No Active categories</strong><p>You can still save this product as a Draft without categories.</p></div></div>';
      return;
    }
    panel.innerHTML = `<div class="product-category-options">${categories.map((category) => `
      <label class="product-checkbox-card"><input type="checkbox" name="categoryIds" data-public-field value="${escapeHTML(category.categoryId)}" ${selected.has(category.categoryId) || selectedIds.has(category.categoryId) ? "checked" : ""} ${category.status !== "Active" ? 'data-category-preserved="true" disabled' : ""}><span>${escapeHTML(category.name)}${category.nameHi ? ` <small lang="hi">${escapeHTML(category.nameHi)}</small>` : ""}${category.status !== "Active" ? " <small>(Inactive · preserved)</small>" : ""}</span></label>
    `).join("")}${missingIds.map((id) => `<label class="product-checkbox-card"><input type="checkbox" name="categoryIds" data-public-field data-category-preserved="true" value="${escapeHTML(id)}" checked disabled><span>Unavailable category (${escapeHTML(id)}) <small>(preserved)</small></span></label>`).join("")}</div>`;
    updateCategorySelectionState(page);
  } catch (error) {
    if (requestId !== state.categoryRequestId || !page.isConnected) return;
    page.dataset.categoryLoadFailed = "true";
    page._preservedCategoryIds = state.initialCategoryIds || [];
    panel.innerHTML = `<div class="product-category-empty" role="alert"><div><strong>Categories could not be loaded</strong><p>${escapeHTML(error.message || "Try loading the Active categories again.")}</p><button type="button" class="btn-secondary" id="product-category-retry">Retry</button></div></div>`;
    panel.querySelector("#product-category-retry")?.addEventListener("click", () => loadProductCategories(page, state));
  }
}

function updateCategorySelectionState(page) {
  const checkboxes = [...page.querySelectorAll('[name="categoryIds"]')];
  const selectedCount = checkboxes.filter((checkbox) => checkbox.checked).length;
  checkboxes.forEach((checkbox) => {
    checkbox.disabled = checkbox.dataset.categoryPreserved === "true" || (selectedCount >= 10 && !checkbox.checked);
  });
}

async function checkSlug(page, state) {
  const input = page.querySelector('[name="slug"]');
  const slug = input.value.trim();
  if (!isValidSlug(slug)) return false;
  if (state.checkedSlug === slug && state.slugAvailable === true) return true;
  if (state.checkedSlug === slug && state.slugAvailable === false) return false;

  const requestId = ++state.slugCheckId;
  state.checkedSlug = "";
  state.slugAvailable = null;
  setFieldError(page, "slug");
  setSlugStatus(page, "Checking slug availability…", "checking");

  try {
    const product = await getProductBySlug(slug);
    if (requestId !== state.slugCheckId || input.value.trim() !== slug) return false;
    state.checkedSlug = slug;
    state.slugAvailable = !product || product.productId === state.editingProductId;
    if (product && product.productId === state.editingProductId) {
      setSlugStatus(page, "This product keeps its current slug", "available");
      return true;
    }
    if (product) {
      setFieldError(page, "slug", "This slug is already in use. Choose another slug.");
      setSlugStatus(page, "Slug is already in use", "taken");
      return false;
    }
    setSlugStatus(page, "Slug is available", "available");
    return true;
  } catch {
    if (requestId !== state.slugCheckId || input.value.trim() !== slug) return false;
    setSlugStatus(page, "Availability will be confirmed when you save", "pending");
    return true;
  }
}

function setPublicFieldsDisabled(page, disabled) {
  const categoryInputs = [...page.querySelectorAll('[name="categoryIds"]')];
  const selectedCategories = categoryInputs.filter((field) => field.checked).length;
  page.querySelectorAll("[data-public-field]").forEach((field) => {
    const preserved = field.dataset.categoryPreserved === "true";
    const categoryLimit = field.name === "categoryIds" && selectedCategories >= 10 && !field.checked;
    field.disabled = disabled || preserved || categoryLimit;
  });
}

function setSaving(page, state, saving) {
  state.saving = saving;
  const submit = page.querySelector("#product-save-draft");
  submit.disabled = saving;
  const cancel = page.querySelector("#product-cancel");
  cancel.disabled = saving;
  cancel.textContent = state.createdProductId ? "Back to Products" : "Cancel";
  setPublicFieldsDisabled(page, saving || Boolean(state.createdProductId));
  page.querySelector('[name="driveFileId"]').disabled = saving;
  page.querySelector("#product-add-preview").disabled = saving || Boolean(state.createdProductId)
    || page.querySelector("#product-preview-url-list").children.length >= MAX_PREVIEW_IMAGES;
  page.querySelectorAll("[data-remove-preview]").forEach((button) => {
    button.disabled = saving || Boolean(state.createdProductId);
  });
  submit.textContent = saving
    ? (state.createdProductId ? "Saving private file…" : "Saving Draft…")
    : state.createdProductId
      ? "Retry private file save"
      : "Save as Draft";
  if (state.editingProductId) submit.textContent = saving ? "Saving changes..." : "Save Changes";
}

function explainSaveError(error) {
  if (error?.message?.includes("already in use")) {
    return { field: "slug", message: "This slug is already in use. Choose another slug." };
  }
  return { message: error?.message || "Unable to save the product. Your form values are still here; please try again." };
}

async function handleSubmit(event, page, state) {
  event.preventDefault();
  if (state.saving) return;
  setFormError(page);

  if (state.createdProductId) {
    const driveFileId = page.querySelector('[name="driveFileId"]').value.trim();
    if (!driveFileId) {
      notify.success("Draft saved", "The product is saved. No private Drive File ID was provided.");
      await navigate("/products");
      return;
    }
    setSaving(page, state, true);
    try {
      await setPrivateDriveFileId(state.createdProductId, driveFileId);
      notify.success("Draft saved", "The private Drive File ID was saved separately from public product data.");
      await navigate("/products");
    } catch (error) {
      setFormError(page, `Draft ${state.createdProductId} was created, but its private Drive File ID was not saved. Retry to save the private field; the public product will not be created again. ${error.message || ""}`);
    } finally {
      setSaving(page, state, false);
    }
    return;
  }

  const values = validateForm(page);
  if (!values) return;
  if (state.existingPrivateFileId && !values.driveFileId) {
    setFieldError(page, "driveFileId", "A saved private Drive File ID cannot be cleared here. Enter a replacement or keep the current value.");
    page.querySelector('[name="driveFileId"]').focus();
    return;
  }

  setSaving(page, state, true);
  try {
    const slugAvailable = await checkSlug(page, state);
    if (!slugAvailable) {
      page.querySelector('[name="slug"]').focus();
      return;
    }

    if (state.editingProductId) {
      await updateProduct(state.editingProductId, values.product);
      if (values.driveFileId && values.driveFileId !== state.existingPrivateFileId) {
        try {
          await setPrivateDriveFileId(state.editingProductId, values.driveFileId);
          state.existingPrivateFileId = values.driveFileId;
        } catch (error) {
          setFormError(page, `Product fields were saved, but the private Drive File ID was not updated. Retry Save Changes to save the private field. ${error.message || ""}`);
          return;
        }
      }
      notify.success("Product updated", `“${values.product.name}” was saved.`);
      await navigate("/products");
      return;
    }

    state.createdProductId = await createProduct(values.product);
    setPublicFieldsDisabled(page, true);

    if (values.driveFileId) {
      try {
        await setPrivateDriveFileId(state.createdProductId, values.driveFileId);
      } catch (error) {
        setFormError(page, `Draft ${state.createdProductId} was created, but its private Drive File ID was not saved. Retry to save the private field; the public product will not be created again. ${error.message || ""}`);
        return;
      }
    }

    notify.success("Product draft saved", "The product was created with Draft status.");
    await navigate("/products");
  } catch (error) {
    const issue = explainSaveError(error);
    if (issue.field) setFieldError(page, issue.field, issue.message);
    else setFormError(page, issue.message);
  } finally {
    setSaving(page, state, false);
  }
}

function attachEvents(page, state) {
  const nameInput = page.querySelector('[name="name"]');
  const slugInput = page.querySelector('[name="slug"]');

  nameInput.addEventListener("input", () => {
    setFieldError(page, "name");
    if (!state.slugTouched) {
      slugInput.value = slugify(nameInput.value);
      state.checkedSlug = "";
      state.slugAvailable = null;
      state.slugCheckId += 1;
      setFieldError(page, "slug");
      setSlugStatus(page, "Generated from the English name; you can edit it.");
    }
  });

  slugInput.addEventListener("input", () => {
    state.slugTouched = true;
    state.checkedSlug = "";
    state.slugAvailable = null;
    state.slugCheckId += 1;
    setFieldError(page, "slug");
    setSlugStatus(page, "Slug will be checked for uniqueness.");
  });

  slugInput.addEventListener("blur", async () => {
    slugInput.value = slugify(slugInput.value);
    if (!isValidSlug(slugInput.value)) {
      setFieldError(page, "slug", "Use 3–120 lowercase letters, numbers, and single hyphens.");
      setSlugStatus(page, "Enter a valid slug", "invalid");
      return;
    }
    await checkSlug(page, state);
  });

  page.querySelectorAll("[name]").forEach((control) => {
    if (!["name", "slug"].includes(control.name)) {
      control.addEventListener("input", () => setFieldError(page, control.name));
      control.addEventListener("change", () => setFieldError(page, control.name));
    }
  });

  page.querySelector("#product-category-options")?.addEventListener("change", (event) => {
    if (event.target.matches('[name="categoryIds"]')) {
      updateCategorySelectionState(page);
      setFieldError(page, "categoryIds");
    }
  });

  page.querySelector('[name="mainImage"]').addEventListener("input", () => refreshMainImagePreview(page));
  page.querySelector("#product-add-preview").addEventListener("click", () => addPreviewRow(page));
  page.querySelector("#product-preview-url-list").addEventListener("input", (event) => {
    const row = event.target.closest("[data-preview-row]");
    if (row) refreshPreviewImage(row);
  });
  page.querySelector("#product-preview-url-list").addEventListener("click", (event) => {
    const remove = event.target.closest("[data-remove-preview]");
    if (!remove) return;
    remove.closest("[data-preview-row]").remove();
    setFieldError(page, "previewImageUrls");
    page.querySelector("#product-add-preview").disabled = false;
  });

  page.querySelector("#product-create-form").addEventListener("submit", (event) => handleSubmit(event, page, state));
  page.querySelector("#product-cancel").addEventListener("click", () => navigate("/products"));
}

function populateProductForm(page, state, product, privateFile) {
  const form = page.querySelector("#product-create-form");
  for (const field of ["name", "nameHi", "slug", "description", "descriptionHi", "sellingPrice", "pageCount", "mainImage"]) {
    form.elements[field].value = product[field] ?? "";
  }
  form.elements.driveFileId.value = privateFile?.driveFileId || "";
  state.existingPrivateFileId = privateFile?.driveFileId || "";
  state.initialCategoryIds = Array.isArray(product.categoryIds) ? [...product.categoryIds] : [];
  state.product = product;
  state.slugTouched = true;
  for (const checkbox of page.querySelectorAll('[name="ageGroups"]')) {
    checkbox.checked = Array.isArray(product.ageGroups) && product.ageGroups.includes(checkbox.value);
  }
  const list = page.querySelector("#product-preview-url-list");
  list.replaceChildren();
  const previews = Array.isArray(product.previewImageUrls) ? product.previewImageUrls : [];
  if (previews.length) previews.forEach((url) => addPreviewRow(page, url));
  else addPreviewRow(page);
  refreshMainImagePreview(page);
  page.querySelector(".page-title").textContent = "Edit Product";
  page.querySelector(".page-description").textContent = "Update the product catalog details.";
  page.querySelector("#product-basic-heading").textContent = "Edit Product Information";
  page.querySelector("#product-save-draft").textContent = "Save Changes";
}

export async function renderAddProduct(productId = null) {
  const root = document.getElementById("admin-page-content");
  if (!root) throw new Error("Admin page content container not found.");

  const state = {
    saving: false,
    slugTouched: false,
    slugCheckId: 0,
    checkedSlug: "",
    slugAvailable: null,
    createdProductId: null,
    editingProductId: productId,
    initialCategoryIds: [],
    unresolvedCategoryIds: [],
    existingPrivateFileId: "",
    categoryRequestId: 0
  };

  root.innerHTML = `
    <main class="products-page product-form-page">
      <nav class="product-page-navigation" aria-label="Product navigation">
        <a class="btn btn-secondary product-back-button" href="#/products" data-link>
          <span class="product-back-arrow" aria-hidden="true">&#8592;</span>
          <span>Back to Products</span>
        </a>
      </nav>
      <header class="product-form-heading">
        <div>
          <h1 class="page-title">Add Product</h1>
          <p class="page-description">Create a product draft for your catalog.</p>
        </div>
      </header>

      <div id="product-form-error" class="product-form-alert" role="alert" aria-live="assertive" hidden></div>

      <form id="product-create-form" class="product-create-form" novalidate>
        <section class="product-form-card" aria-labelledby="product-basic-heading">
          <div class="product-form-section-heading">
            <div><h2 id="product-basic-heading">Basic Information</h2><p>Names, slug, and product description.</p></div>
          </div>
          <div class="product-form-grid">
            <div class="product-form-field">
              <label for="product-name">Product Name (English) <span class="product-required">Required</span></label>
              <input id="product-name" name="name" data-public-field type="text" maxlength="120" autocomplete="off" aria-describedby="product-name-error">
              <small class="product-field-error" data-error-for="name" id="product-name-error" hidden></small>
            </div>
            <div class="product-form-field">
              <label for="product-name-hi">Product Name (Hindi) <span class="product-optional">Optional</span></label>
              <input id="product-name-hi" name="nameHi" data-public-field type="text" maxlength="120" lang="hi" autocomplete="off" aria-describedby="product-name-hi-error">
              <small class="product-field-error" data-error-for="nameHi" id="product-name-hi-error" hidden></small>
            </div>
            <div class="product-form-field product-form-field-wide">
              <label for="product-slug">Slug <span class="product-required">Required</span></label>
              <input id="product-slug" name="slug" data-public-field type="text" maxlength="120" autocapitalize="none" spellcheck="false" autocomplete="off" aria-describedby="product-slug-help product-slug-status product-slug-error">
              <small class="product-field-help" id="product-slug-help">Generated from the English name. Lowercase letters, numbers, and hyphens only.</small>
              <small class="product-slug-status" id="product-slug-status" aria-live="polite">Generated from the English name; you can edit it.</small>
              <small class="product-field-error" data-error-for="slug" id="product-slug-error" hidden></small>
            </div>
            <div class="product-form-field product-form-field-wide">
              <label for="product-description">Description (English) <span class="product-required">Required</span></label>
              <textarea id="product-description" name="description" data-public-field rows="5" maxlength="5000" aria-describedby="product-description-error"></textarea>
              <small class="product-field-error" data-error-for="description" id="product-description-error" hidden></small>
            </div>
            <div class="product-form-field product-form-field-wide">
              <label for="product-description-hi">Description (Hindi) <span class="product-optional">Optional</span></label>
              <textarea id="product-description-hi" name="descriptionHi" data-public-field rows="4" maxlength="5000" lang="hi" aria-describedby="product-description-hi-error"></textarea>
              <small class="product-field-error" data-error-for="descriptionHi" id="product-description-hi-error" hidden></small>
            </div>
          </div>
        </section>

        <section class="product-form-card" aria-labelledby="product-details-heading">
          <div class="product-form-section-heading">
            <div><h2 id="product-details-heading">Product Details</h2><p>Pricing, format, categories, and intended age groups.</p></div>
          </div>
          <div class="product-form-grid product-form-grid-three">
            <div class="product-form-field">
              <label for="product-price">Selling Price (INR) <span class="product-required">Required</span></label>
              <div class="product-price-input"><span aria-hidden="true">₹</span><input id="product-price" name="sellingPrice" data-public-field type="number" min="0" step="any" inputmode="decimal" aria-describedby="product-price-error"></div>
              <small class="product-field-error" data-error-for="sellingPrice" id="product-price-error" hidden></small>
            </div>
            <div class="product-form-field">
              <label for="product-page-count">Page Count <span class="product-required">Required</span></label>
              <input id="product-page-count" name="pageCount" data-public-field type="number" min="1" step="1" inputmode="numeric" aria-describedby="product-page-count-error">
              <small class="product-field-error" data-error-for="pageCount" id="product-page-count-error" hidden></small>
            </div>
            <div class="product-form-field">
              <label for="product-file-format">File Format</label>
              <input id="product-file-format" class="product-readonly-field" type="text" value="PDF" readonly aria-readonly="true">
              <small class="product-field-help">PDF is the supported product format.</small>
            </div>
          </div>

          <div class="product-form-subsection">
            <div class="product-form-field">
              <span class="product-form-label">Categories <span class="product-optional">Optional for Drafts · up to 10</span></span>
              <div id="product-category-options" aria-live="polite"><p class="product-category-loading" role="status">Loading Active categories…</p></div>
              <small class="product-field-error" data-error-for="categoryIds" hidden></small>
            </div>
            <fieldset class="product-form-field product-age-groups" data-public-fieldset>
              <legend>Age Groups <span class="product-optional">Optional for Drafts</span></legend>
              <div class="product-checkbox-options">
                ${AGE_GROUP_OPTIONS.map((ageGroup) => `
                  <label class="product-checkbox-card"><input type="checkbox" name="ageGroups" data-public-field value="${ageGroup}"><span>${ageGroup} years</span></label>
                `).join("")}
              </div>
              <small class="product-field-help">Select all age groups this product is designed for.</small>
            </fieldset>
          </div>
        </section>

        <section class="product-form-card" aria-labelledby="product-images-heading">
          <div class="product-form-section-heading">
            <div><h2 id="product-images-heading">Product Images</h2><p>Use secure HTTPS image URLs. Images are previewed here when available.</p></div>
          </div>
          <div class="product-form-field">
            <label for="product-main-image">Main Image URL <span class="product-optional">Optional</span></label>
            <input id="product-main-image" name="mainImage" data-public-field type="url" maxlength="2048" inputmode="url" placeholder="https://example.com/product.jpg" aria-describedby="product-main-image-help product-main-image-error">
            <small class="product-field-help" id="product-main-image-help">Leave empty if a main image has not been selected.</small>
            <small class="product-field-error" data-error-for="mainImage" id="product-main-image-error" hidden></small>
            <div class="product-main-image-preview" id="product-main-image-preview" aria-label="Main image preview" hidden></div>
          </div>
          <div class="product-preview-section">
            <div class="product-preview-heading"><div><span class="product-form-label">Preview Image URLs <span class="product-optional">Optional · up to 5</span></span><small class="product-field-help">Duplicate URLs are not allowed.</small></div><button type="button" class="btn-secondary product-add-preview" id="product-add-preview">＋ Add Preview</button></div>
            <div id="product-preview-url-list" class="product-preview-url-list"></div>
            <small class="product-field-error" data-error-for="previewImageUrls" id="product-preview-error" hidden></small>
          </div>
        </section>

        <section class="product-form-card" aria-labelledby="product-private-heading">
          <div class="product-form-section-heading">
            <div><h2 id="product-private-heading">Private Digital File</h2><p>Store the private Google Drive reference separately from public product data.</p></div>
            <span class="product-private-badge">Admin only</span>
          </div>
          <div class="product-form-field">
            <label for="product-drive-file-id">Google Drive File ID <span class="product-optional">Optional</span></label>
            <input id="product-drive-file-id" name="driveFileId" type="text" maxlength="256" autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="product-drive-help product-drive-error">
            <small class="product-field-help" id="product-drive-help">This value is saved only in productPrivateFiles/{productId}. Drive access and PDF contents are not verified here.</small>
            <small class="product-field-error" data-error-for="driveFileId" id="product-drive-error" hidden></small>
          </div>
        </section>

        <div class="product-form-actions">
          <button type="button" id="product-cancel" class="btn-secondary">Cancel</button>
          <button type="submit" id="product-save-draft" class="btn-primary">Save as Draft</button>
        </div>
      </form>
    </main>
  `;

  const page = root.querySelector(".product-form-page");
  attachEvents(page, state);
  page.querySelector("#product-save-draft").disabled = Boolean(productId);
  if (productId) {
    setFormError(page, "Loading product and private file metadata…");
    try {
      const product = await getProduct(productId);
      if (!root.contains(page)) return;
      if (!product) throw new Error("Product not found.");
      if (product.deletedAt != null) {
        root.innerHTML = `
          <main class="products-page product-form-page">
            <nav class="product-page-navigation" aria-label="Product navigation">
              <a class="btn btn-secondary product-back-button" href="#/products" data-link>
                <span class="product-back-arrow" aria-hidden="true">&#8592;</span>
                <span>Back to Products</span>
              </a>
            </nav>
            <header class="product-form-heading">
              <div><h1 class="page-title">Product deleted</h1><p class="page-description">This product has been deleted and cannot be edited.</p></div>
            </header>
            <div class="product-form-alert" role="status">Restore this product from the Deleted products list before editing it.</div>
            <div class="product-form-actions">
              <a class="btn-primary" href="#/products/${encodeURIComponent(productId)}" data-link>View Product Details</a>
            </div>
          </main>`;
        return;
      }
      const privateFile = await getPrivateDriveFile(productId);
      if (!root.contains(page)) return;
      populateProductForm(page, state, product, privateFile);
      setFormError(page);
      page.querySelector("#product-save-draft").disabled = false;
    } catch (error) {
      if (!root.contains(page)) return;
      setFormError(page, error.message || "Unable to load product for editing.");
      page.querySelector("#product-save-draft").disabled = true;
      return;
    }
  } else {
    addPreviewRow(page);
  }
  await loadProductCategories(page, state);
  if (!root.contains(page)) return;
  page.querySelector('[name="name"]')?.focus();
}

export async function renderEditProduct(productId) {
  return renderAddProduct(productId);
}
