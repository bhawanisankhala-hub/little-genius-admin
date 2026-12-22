export const PRODUCT_STATUSES = Object.freeze(["Published", "Hidden"]);
export const AGE_GROUPS = Object.freeze(["2–3 Years", "3–4 Years", "4–5 Years"]);
export const PRODUCT_LIMITS = Object.freeze({
  name: 160,
  slug: 120,
  shortDescription: 500,
  description: 12000,
  imageUrl: 2048,
  previewImages: 5,
  learningObjectives: 20,
  includedContent: 30,
  listItem: 300,
  seoTitle: 70,
  seoDescription: 300,
  driveFileId: 256
});

export class ProductValidationError extends Error {
  constructor(fieldErrors) {
    super("Review the highlighted product fields.");
    this.name = "ProductValidationError";
    this.fieldErrors = fieldErrors;
  }
}

const URL_RULE_PATTERN = /^https:\/\/[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?([.][A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*(:[0-9]{1,5})?([/?#][A-Za-z0-9._~!$&()*+,;=:@%/?#-]*)?$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TOKEN_PATTERN = /[\p{L}\p{M}\p{N}]+/gu;

function text(value, maximum) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

export function normalizeHttpsUrl(value, { allowEmpty = true, pdf = false } = {}) {
  if (typeof value !== "string") return allowEmpty ? "" : null;
  const input = value.trim();
  if (!input) return allowEmpty ? "" : null;
  if (input.length > PRODUCT_LIMITS.imageUrl || /[^\x21-\x7e]/.test(input)) return null;
  let url;
  try { url = new URL(input); } catch { return null; }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
  const normalized = url.href;
  if (!URL_RULE_PATTERN.test(normalized)) return null;
  if (pdf && !url.pathname.toLowerCase().endsWith(".pdf")) return null;
  return normalized;
}

export function normalizeSlug(value, { allowEmpty = true } = {}) {
  if (typeof value !== "string") return allowEmpty ? "" : null;
  const slug = value.trim();
  if (!slug && allowEmpty) return "";
  return slug.length <= PRODUCT_LIMITS.slug && SLUG_PATTERN.test(slug) ? slug : null;
}

export function isValidDriveFileId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{10,256}$/.test(value.trim());
}

function normalizeList(value, maximumItems, fieldErrors, field) {
  const source = Array.isArray(value)
    ? value
    : typeof value === "string" ? value.split(/\r?\n/) : [];
  const values = source.map((item) => typeof item === "string" ? item.trim() : "").filter(Boolean);
  if (values.length > maximumItems) fieldErrors[field] = `Use no more than ${maximumItems} items.`;
  if (values.some((item) => item.length > PRODUCT_LIMITS.listItem)) {
    fieldErrors[field] = `Each item must be ${PRODUCT_LIMITS.listItem} characters or fewer.`;
  }
  if (new Set(values).size !== values.length) fieldErrors[field] = "Remove duplicate entries.";
  if (values.some((item) => item.includes("|"))) fieldErrors[field] = "The vertical bar character is not supported in list items.";
  return values.slice(0, maximumItems);
}

/** Normalize editable form data; field errors are stable keys consumed by the form. */
export function normalizeProductInput(input = {}) {
  const errors = {};
  const name = text(input.name, PRODUCT_LIMITS.name);
  const slug = normalizeSlug(input.slug);
  if (slug === null) errors.slug = "Use lowercase letters, numbers, and single hyphens only (up to 120 characters).";
  const mainImage = normalizeHttpsUrl(input.mainImage);
  if (mainImage === null) errors.mainImage = "Use a valid HTTPS image URL.";

  const previewSource = Array.isArray(input.previewImageUrls)
    ? input.previewImageUrls
    : typeof input.previewImageUrls === "string" ? input.previewImageUrls.split(/\r?\n/) : [];
  const previewImageUrls = previewSource.map((value) => normalizeHttpsUrl(value))
    .filter((value) => value !== "");
  if (previewImageUrls.some((value) => value === null)) errors.previewImageUrls = "Every preview image must use a valid HTTPS URL.";
  if (previewImageUrls.length > PRODUCT_LIMITS.previewImages) errors.previewImageUrls = "Use no more than five preview images.";
  if (new Set(previewImageUrls).size !== previewImageUrls.length) errors.previewImageUrls = "Remove duplicate preview image URLs.";

  let price = input.price === "" || input.price === null || input.price === undefined ? null : Number(input.price);
  if (price !== null && (!Number.isFinite(price) || price < 0 || price > 100000000)) {
    errors.price = "Enter a valid non-negative INR price.";
    price = null;
  }
  const ageGroups = Array.isArray(input.ageGroups) ? [...new Set(input.ageGroups)] : [];
  if (ageGroups.some((value) => !AGE_GROUPS.includes(value))) errors.ageGroups = "Choose valid age groups.";
  const categoryId = text(input.categoryId, 128);
  if (categoryId && !/^[A-Za-z0-9_-]{1,128}$/.test(categoryId)) errors.categoryId = "Choose a valid category.";

  const learningObjectives = normalizeList(input.learningObjectives, PRODUCT_LIMITS.learningObjectives, errors, "learningObjectives");
  const includedContent = normalizeList(input.includedContent, PRODUCT_LIMITS.includedContent, errors, "includedContent");
  const driveFileId = typeof input.driveFileId === "string" ? input.driveFileId.trim() : "";
  if (driveFileId && !isValidDriveFileId(driveFileId)) {
    errors.driveFileId = "Enter a valid Google Drive File ID (10–256 letters, numbers, underscores, or hyphens).";
  }

  const result = {
    name,
    slug: slug || "",
    shortDescription: text(input.shortDescription, PRODUCT_LIMITS.shortDescription),
    description: text(input.description, PRODUCT_LIMITS.description),
    price,
    currency: "INR",
    mainImage: mainImage || "",
    previewImageUrls: previewImageUrls.filter(Boolean).slice(0, PRODUCT_LIMITS.previewImages),
    categoryId,
    ageGroups,
    learningObjectives,
    includedContent,
    seoTitle: text(input.seoTitle, PRODUCT_LIMITS.seoTitle),
    seoDescription: text(input.seoDescription, PRODUCT_LIMITS.seoDescription),
    searchTokens: createSearchTokens(name, slug || "", text(input.shortDescription, PRODUCT_LIMITS.shortDescription)),
    driveFileId
  };
  if (typeof input.name === "string" && input.name.trim().length > PRODUCT_LIMITS.name) errors.name = `Use ${PRODUCT_LIMITS.name} characters or fewer.`;
  if (typeof input.shortDescription === "string" && input.shortDescription.trim().length > PRODUCT_LIMITS.shortDescription) errors.shortDescription = `Use ${PRODUCT_LIMITS.shortDescription} characters or fewer.`;
  if (typeof input.description === "string" && input.description.trim().length > PRODUCT_LIMITS.description) errors.description = `Use ${PRODUCT_LIMITS.description} characters or fewer.`;
  if (typeof input.seoTitle === "string" && input.seoTitle.trim().length > PRODUCT_LIMITS.seoTitle) errors.seoTitle = `Use ${PRODUCT_LIMITS.seoTitle} characters or fewer.`;
  if (typeof input.seoDescription === "string" && input.seoDescription.trim().length > PRODUCT_LIMITS.seoDescription) errors.seoDescription = `Use ${PRODUCT_LIMITS.seoDescription} characters or fewer.`;
  if (Object.keys(errors).length) throw new ProductValidationError(errors);
  return result;
}

export function validateForPublish(product, categories = []) {
  const errors = {};
  if (!product.name) errors.name = "Product name is required to publish.";
  if (!product.slug) errors.slug = "Enter a unique slug to publish.";
  if (product.price === null || !Number.isFinite(product.price) || product.price <= 0) errors.price = "Enter a positive INR price.";
  if (!product.categoryId) errors.categoryId = "Choose an active category.";
  else if (categories.length && !categories.some((category) => category.categoryId === product.categoryId && category.status === "Active")) {
    errors.categoryId = "Choose an active category.";
  }
  if (!product.ageGroups?.length) errors.ageGroups = "Choose at least one age group.";
  if (!product.mainImage) errors.mainImage = "A valid HTTPS main image is required to publish.";
  if (Object.keys(errors).length) throw new ProductValidationError(errors);
  return product;
}

export function createSearchTokens(...values) {
  return [...new Set(values.join(" ").normalize("NFKC").toLocaleLowerCase("und").match(TOKEN_PATTERN) || [])].slice(0, 500);
}

export function normalizeProductSearchTerm(value) {
  const term = typeof value === "string" ? value.normalize("NFKC").toLocaleLowerCase("und").trim() : "";
  if (!term) return "";
  if (!/^[\p{L}\p{M}\p{N}]+$/u.test(term) || term.length > 80) {
    throw new Error("Search one complete word (up to 80 characters). Search matches normalized words in name, slug, and short description.");
  }
  return term;
}
