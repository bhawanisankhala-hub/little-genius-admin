/**
 * Spark-compatible, Rules-authorized Firestore access for products.
 * Private Drive file IDs are kept in productPrivateFiles and are never
 * returned by the public product read methods in this service.
 */

import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  startAfter,
  where
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

import { auth, db } from "../core/firebase.js";

const PRODUCTS = "products";
const SLUGS = "productSlugs";
const PRIVATE_FILES = "productPrivateFiles";
const PUBLIC_PRODUCTS = "publicProducts";
const PRODUCT_STATUSES = new Set(["Published", "Draft", "Scheduled", "Inactive"]);
const PRODUCT_SORT_FIELDS = new Set(["updatedAt", "name", "sellingPrice"]);
const AGE_GROUPS = new Set(["2-3", "3-4", "4-5"]);
const RULES_HTTPS_IMAGE_URL = /^https:\/\/[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?([.][A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*(:[0-9]{1,5})?([/?#][A-Za-z0-9._~!$&()*+,;=:@%/?#-]*)?$/;
const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const PRODUCT_INPUT_FIELDS = new Set([
  "name",
  "nameHi",
  "slug",
  "description",
  "descriptionHi",
  "mainImage",
  "previewImageUrls",
  "sellingPrice",
  "pageCount",
  "fileFormat",
  "categoryIds",
  "ageGroups"
]);

function currentAdminUid() {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("An authenticated admin session is required.");
  return uid;
}

const PUBLISH_DIAGNOSTIC_PRODUCT_FIELDS = [
  "name", "nameHi", "slug", "description", "descriptionHi", "mainImage",
  "previewImageUrls", "sellingPrice", "pageCount", "fileFormat", "categoryIds",
  "ageGroups", "status", "scheduledPublishAt", "publishedAt", "publishedBy",
  "deletedAt", "deletedBy", "createdAt", "createdBy", "updatedAt", "updatedBy",
  "schemaVersion", "couponRestrictionCount", "couponRestrictionMutation"
];

function publishDiagnosticsEnabled() {
  try {
    const location = globalThis.location;
    const searches = [location?.search || ""];
    const hashQueryIndex = (location?.hash || "").indexOf("?");
    if (hashQueryIndex >= 0) searches.push(location.hash.slice(hashQueryIndex));
    return searches.some((search) => new URLSearchParams(search).get("debugPublish") === "1");
  } catch {
    return false;
  }
}

function sanitizeDiagnosticString(value) {
  return value
    .replace(/\bBearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\b(idToken|accessToken|refreshToken|appCheckToken|password|secret|credential|apiKey)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .replace(/([?&](?:token|access_token|auth|key|secret|signature|sig)=)[^&#\s]+/gi, "$1[REDACTED]")
    .replace(/\b[A-Za-z0-9_-]{25,}\b/g, "[REDACTED_ID]");
}

function diagnosticValue(value) {
  if (value == null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return sanitizeDiagnosticString(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "[invalid date]" : value.toISOString();
  if (typeof value?.toDate === "function") {
    const date = value.toDate();
    return date instanceof Date && !Number.isNaN(date.getTime()) ? date.toISOString() : "[invalid timestamp]";
  }
  if (Array.isArray(value)) return value.map(diagnosticValue);
  if (typeof value === "object") {
    const entries = Object.entries(value);
    if (!entries.length) return "[Firestore transform]";
    return Object.fromEntries(entries.map(([key, nested]) => [key, diagnosticValue(nested)]));
  }
  return String(value);
}

function sanitizeProductForPublishDiagnostic(product, serverTimestampFields = []) {
  if (!product || typeof product !== "object" || Array.isArray(product)) return null;
  const sanitized = {};
  for (const field of PUBLISH_DIAGNOSTIC_PRODUCT_FIELDS) {
    if (!Object.hasOwn(product, field)) continue;
    sanitized[field] = serverTimestampFields.includes(field)
      ? "[serverTimestamp() -> request.time]"
      : diagnosticValue(product[field]);
  }
  return sanitized;
}

function sanitizePublicProjectionForPublishDiagnostic(projection, serverTimestampFields = []) {
  if (!projection || typeof projection !== "object" || Array.isArray(projection)) return null;
  const allowedFields = [
    "productId", "name", "nameHi", "slug", "description", "descriptionHi", "sellingPrice",
    "mainImage", "previewImageUrls", "pageCount", "fileFormat", "categoryIds", "ageGroups", "publishedAt"
  ];
  const sanitized = {};
  for (const field of allowedFields) {
    if (Object.hasOwn(projection, field)) {
      sanitized[field] = serverTimestampFields.includes(field)
        ? "[serverTimestamp() -> request.time]"
        : diagnosticValue(projection[field]);
    }
  }
  return sanitized;
}

function sanitizeDiagnosticErrorMessage(message) {
  return sanitizeDiagnosticString(String(message || "Unknown Firestore error"));
}

async function reportPublishTransactionFailure(error, uid, productId, diagnostic) {
  if (!publishDiagnosticsEnabled()) return;

  const adminPath = `adminUsers/${uid}`;
  const publicPath = `${PUBLIC_PRODUCTS}/${productId}`;
  let adminDocument = { status: null, role: null, readErrorCode: null };
  let publicProjectionExists = null;
  let publicProjectionReadErrorCode = null;

  const [adminResult, projectionResult] = await Promise.allSettled([
    getDoc(doc(db, "adminUsers", uid)),
    getDoc(doc(db, PUBLIC_PRODUCTS, productId))
  ]);
  if (adminResult.status === "fulfilled") {
    const data = adminResult.value.exists() ? adminResult.value.data() : null;
    adminDocument = {
      status: typeof data?.status === "string" ? data.status : null,
      role: typeof data?.role === "string" ? data.role : null,
      readErrorCode: null
    };
  } else {
    adminDocument.readErrorCode = adminResult.reason?.code || "unknown";
  }
  if (projectionResult.status === "fulfilled") {
    publicProjectionExists = projectionResult.value.exists();
  } else {
    publicProjectionReadErrorCode = projectionResult.reason?.code || "unknown";
  }

  const errorMessage = sanitizeDiagnosticErrorMessage(error?.message);
  globalThis.console?.error("[Little Genius Publish Diagnostic]", {
    operation: "Firestore runTransaction commit",
    error: { code: error?.code || "unknown", message: errorMessage },
    authUid: uid,
    adminDocument,
    productId,
    productPath: `${PRODUCTS}/${productId}`,
    canonicalProductBefore: sanitizeProductForPublishDiagnostic(diagnostic.productBefore),
    canonicalProductAfter: sanitizeProductForPublishDiagnostic(
      diagnostic.productAfter,
      diagnostic.productAfterServerTimestampFields
    ),
    slugPath: diagnostic.slugPath,
    slugDocument: diagnostic.slugDocument
      ? {
        productId: diagnostic.slugDocument.productId ?? null,
        createdAt: diagnosticValue(diagnostic.slugDocument.createdAt ?? null)
      }
      : null,
    publicProjectionPath: publicPath,
    publicProjectionExists,
    publicProjectionReadErrorCode,
    proposedPublicProjection: sanitizePublicProjectionForPublishDiagnostic(
      diagnostic.proposedPublicProjection,
      diagnostic.publicProjectionServerTimestampFields
    ),
    transactionReadPaths: diagnostic.readPaths,
    attemptedWritePaths: diagnostic.writePaths,
    diagnosticReadPaths: [adminPath, publicPath]
  });
}

function reportPublishTransactionSuccess(uid, productId, diagnostic) {
  if (!publishDiagnosticsEnabled()) return;
  globalThis.console?.info?.("[Little Genius Publish Diagnostic]", {
    operation: "Firestore runTransaction commit",
    result: "success",
    authUid: uid,
    productId,
    productPath: `${PRODUCTS}/${productId}`,
    canonicalProductBefore: sanitizeProductForPublishDiagnostic(diagnostic.productBefore),
    canonicalProductAfter: sanitizeProductForPublishDiagnostic(
      diagnostic.productAfter,
      diagnostic.productAfterServerTimestampFields
    ),
    slugPath: diagnostic.slugPath,
    slugDocument: diagnostic.slugDocument
      ? {
        productId: diagnostic.slugDocument.productId ?? null,
        createdAt: diagnosticValue(diagnostic.slugDocument.createdAt ?? null)
      }
      : null,
    proposedPublicProjection: sanitizePublicProjectionForPublishDiagnostic(
      diagnostic.proposedPublicProjection,
      diagnostic.publicProjectionServerTimestampFields
    ),
    transactionReadPaths: diagnostic.readPaths,
    attemptedWritePaths: diagnostic.writePaths
  });
}

function reportDiagnosticStage(report, stage, result, readPaths, writePaths, error = null) {
  const entry = {
    stage,
    result,
    readPaths: [...readPaths],
    writePaths: [...writePaths]
  };
  if (error) {
    entry.error = {
      code: error.code || "unknown",
      message: sanitizeDiagnosticErrorMessage(error.message)
    };
  }
  report.stages.push(entry);
  const logger = result === "success" ? globalThis.console?.info : globalThis.console?.error;
  logger?.call(globalThis.console, "[Little Genius Publish Test]", entry);
}

function validateProductId(productId) {
  if (typeof productId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(productId)) {
    throw new Error("A valid product ID is required.");
  }
  return productId;
}

function validateSlug(slug) {
  if (
    typeof slug !== "string" ||
    slug.length < 3 ||
    slug.length > 120 ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
  ) {
    throw new Error("Slug must be 3–120 lowercase letters, numbers, or hyphen-separated words.");
  }
  return slug;
}

function validateHttpsUrl(value, label, allowEmpty = false) {
  if (allowEmpty && value === "") return "";
  if (typeof value !== "string" || value.length > 2048) {
    throw new Error(`${label} must be an HTTPS URL.`);
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} must be an HTTPS URL.`);
  }
  if (url.protocol !== "https:") throw new Error(`${label} must use HTTPS.`);
  const normalized = url.href;
  if (!RULES_HTTPS_IMAGE_URL.test(normalized)) {
    throw new Error(`${label} must use a URL format accepted by Firestore Rules.`);
  }
  return normalized;
}

function isRulesWhitespaceOnly(value) {
  return /^[\s\p{Z}\u0085\uFEFF]*$/u.test(value);
}

function validateStringList(value, label, maximum, itemMaximum) {
  if (!Array.isArray(value) || value.length > maximum) {
    throw new Error(`${label} must be a list with no more than ${maximum} items.`);
  }
  const normalized = value.map((item) => {
    if (typeof item !== "string" || !item.trim() || item.trim().length > itemMaximum || item.includes("/")
      || /^[\s\p{Z}\u0085\uFEFF]|[\s\p{Z}\u0085\uFEFF]$/u.test(item)) {
      throw new Error(`${label} contains an invalid value.`);
    }
    return item.trim();
  });
  if (new Set(normalized).size !== normalized.length) {
    throw new Error(`${label} cannot contain duplicates.`);
  }
  return normalized;
}

function validateCanonicalStringList(value, label, maximum, itemMaximum) {
  const normalized = validateStringList(value, label, maximum, itemMaximum);
  if (normalized.some((item, index) => item !== value[index])) {
    throw new Error(`${label} must already use its canonical normalized values.`);
  }
  return normalized;
}

function normalizeProductInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Product data is required.");
  }
  if (Object.keys(input).some((key) => !PRODUCT_INPUT_FIELDS.has(key))) {
    throw new Error("Product data contains unsupported fields.");
  }

  const textFields = [
    ["name", 120, true],
    ["nameHi", 120, false],
    ["description", 5000, true],
    ["descriptionHi", 5000, false]
  ];
  const normalized = {};
  for (const [field, maximum, required] of textFields) {
    const value = input[field] ?? "";
    if (
      typeof value !== "string" ||
      (required && isRulesWhitespaceOnly(value)) ||
      value.trim().length > maximum
    ) {
      throw new Error(`${field} ${required ? "is required and " : ""}must be no more than ${maximum} characters.`);
    }
    normalized[field] = value.trim();
  }

  normalized.slug = validateSlug(input.slug);
  normalized.mainImage = validateHttpsUrl(input.mainImage, "Main image", true);

  if (!Array.isArray(input.previewImageUrls) || input.previewImageUrls.length > 5) {
    throw new Error("Preview images must be a list with no more than five URLs.");
  }
  normalized.previewImageUrls = input.previewImageUrls.map((url, index) =>
    validateHttpsUrl(url, `Preview image ${index + 1}`)
  );
  if (new Set(normalized.previewImageUrls).size !== normalized.previewImageUrls.length) {
    throw new Error("Preview image URLs cannot contain duplicates.");
  }

  if (typeof input.sellingPrice !== "number" || !Number.isFinite(input.sellingPrice) || input.sellingPrice < 0) {
    throw new Error("Selling price must be a finite, nonnegative number in INR.");
  }
  normalized.sellingPrice = input.sellingPrice;

  if (!Number.isSafeInteger(input.pageCount) || input.pageCount < 1) {
    throw new Error("Page count must be a positive integer.");
  }
  normalized.pageCount = input.pageCount;

  if (input.fileFormat !== "PDF") throw new Error("File format must be PDF.");
  normalized.fileFormat = "PDF";

  normalized.categoryIds = validateStringList(input.categoryIds, "Category IDs", 10, 150);
  normalized.ageGroups = validateStringList(input.ageGroups, "Age groups", 3, 10);
  if (normalized.ageGroups.some((ageGroup) => !AGE_GROUPS.has(ageGroup))) {
    throw new Error("Age groups must use the supported values: 2-3, 3-4, or 4-5.");
  }

  return normalized;
}

function productRef(productId) {
  return doc(db, PRODUCTS, validateProductId(productId));
}

function slugRef(slug) {
  return doc(db, SLUGS, validateSlug(slug));
}

function formatProduct(snapshot) {
  return { productId: snapshot.id, ...snapshot.data() };
}

function isFirestoreTimestamp(value) {
  return value instanceof Date || typeof value?.toDate === "function";
}

/** Build the strict public catalog shape; never copy canonical fields wholesale. */
export function toPublicProductProjection(productId, product, { allowServerTimestamp = false } = {}) {
  validateProductId(productId);
  if (!product || typeof product !== "object" || Array.isArray(product)) {
    throw new Error("Product data is required for its public projection.");
  }
  if (typeof product.name !== "string" || isRulesWhitespaceOnly(product.name) || product.name.length > 120) {
    throw new Error("Public product name is invalid.");
  }
  if (Object.hasOwn(product, "nameHi") && (typeof product.nameHi !== "string" || product.nameHi.length > 120)) {
    throw new Error("Public Hindi product name is invalid.");
  }
  if (typeof product.description !== "string" || isRulesWhitespaceOnly(product.description) || product.description.length > 5000) {
    throw new Error("Public product description is invalid.");
  }
  if (typeof product.descriptionHi !== "string" || product.descriptionHi.length > 5000) {
    throw new Error("Public Hindi product description is invalid.");
  }

  const slug = validateSlug(product.slug);
  if (typeof product.mainImage !== "string" || product.mainImage.length > 2048) {
    throw new Error("Public product main image is invalid.");
  }
  if (product.mainImage) {
    if (validateHttpsUrl(product.mainImage, "Main image") !== product.mainImage) {
      throw new Error("Public product main image must already be normalized.");
    }
  }
  if (!Array.isArray(product.previewImageUrls) || product.previewImageUrls.length > 5) {
    throw new Error("Public product preview images are invalid.");
  }
  product.previewImageUrls.forEach((url, index) => {
    if (validateHttpsUrl(url, `Preview image ${index + 1}`) !== url) {
      throw new Error("Public product preview images must already be normalized.");
    }
  });
  const previewImageUrls = [...product.previewImageUrls];
  if (new Set(previewImageUrls).size !== previewImageUrls.length) {
    throw new Error("Public product preview images cannot contain duplicates.");
  }
  if (typeof product.sellingPrice !== "number" || !Number.isFinite(product.sellingPrice)
    || product.sellingPrice < 0 || product.sellingPrice > 10000000) {
    throw new Error("Public product price is invalid.");
  }
  if (!Number.isSafeInteger(product.pageCount) || product.pageCount < 1 || product.pageCount > 10000) {
    throw new Error("Public product page count is invalid.");
  }
  if (product.fileFormat !== "PDF") throw new Error("Public product file format is invalid.");

  const categoryIds = validateCanonicalStringList(product.categoryIds, "Category IDs", 10, 150);
  if (!categoryIds.length) throw new Error("Public products require at least one category.");
  const ageGroups = validateCanonicalStringList(product.ageGroups, "Age groups", 3, 10);
  if (!ageGroups.length || ageGroups.some((ageGroup) => !AGE_GROUPS.has(ageGroup))) {
    throw new Error("Public product age groups are invalid.");
  }
  const publishedAt = product.publishedAt;
  if ((!allowServerTimestamp && !isFirestoreTimestamp(publishedAt))
    || (allowServerTimestamp && (!publishedAt || typeof publishedAt !== "object"))) {
    throw new Error("Public product publication time is invalid.");
  }

  const optionalNameHi = Object.prototype.hasOwnProperty.call(product, "nameHi")
    ? { nameHi: product.nameHi }
    : {};
  const projection = {
    productId,
    name: product.name,
    slug,
    description: product.description,
    descriptionHi: product.descriptionHi,
    sellingPrice: product.sellingPrice,
    mainImage: product.mainImage,
    previewImageUrls,
    pageCount: product.pageCount,
    fileFormat: product.fileFormat,
    categoryIds,
    ageGroups,
    publishedAt,
    ...optionalNameHi
  };
  return projection;
}

function publicProjectionMatches(current, expected) {
  if (current === expected) return true;
  if (current && typeof current.isEqual === "function") return current.isEqual(expected);
  if (Array.isArray(expected)) {
    return Array.isArray(current) && current.length === expected.length
      && expected.every((value, index) => publicProjectionMatches(current[index], value));
  }
  if (expected && typeof expected === "object") {
    if (!current || typeof current !== "object" || Array.isArray(current)) return false;
    const keys = Object.keys(expected);
    return Object.keys(current).length === keys.length
      && keys.every((key) => Object.hasOwn(current, key)
        && publicProjectionMatches(current[key], expected[key]));
  }
  return false;
}

function validatePageSize(pageSize) {
  const size = pageSize ?? PAGE_SIZE;
  if (!Number.isInteger(size) || size < 1 || size > MAX_PAGE_SIZE) {
    throw new Error(`Page size must be between 1 and ${MAX_PAGE_SIZE}.`);
  }
  return size;
}

/** Read an admin product page using bounded Firestore queries and snapshot cursors. */
export async function getProductsPage({
  status = "All",
  pageSize,
  cursor = null,
  searchTerm = "",
  sortBy = "updatedAt",
  sortDirection = "desc"
} = {}) {
  const size = validatePageSize(pageSize);
  if (status !== "All" && status !== "Deleted" && !PRODUCT_STATUSES.has(status)) {
    throw new Error("Unsupported product status filter.");
  }
  if (!PRODUCT_SORT_FIELDS.has(sortBy)) throw new Error("Unsupported product sort field.");
  if (sortDirection !== "asc" && sortDirection !== "desc") throw new Error("Unsupported product sort direction.");
  if (cursor && cursor.ref?.parent?.path !== PRODUCTS) {
    throw new Error("Product pagination cursor is invalid.");
  }

  const normalizedSearch = typeof searchTerm === "string" ? searchTerm.trim() : "";
  if (normalizedSearch.length > 120) throw new Error("Product search must be 120 characters or fewer.");
  const hasSearch = normalizedSearch.length > 0;
  const constraints = [];
  if (status === "Deleted") {
    constraints.push(where("deletedAt", ">", null));
    if (hasSearch) {
      constraints.push(where("name", ">=", normalizedSearch));
      constraints.push(where("name", "<=", `${normalizedSearch}\uf8ff`));
      constraints.push(orderBy("name", "asc"));
      constraints.push(orderBy("deletedAt", "desc"));
      constraints.push(orderBy(documentId(), "desc"));
    } else {
      constraints.push(orderBy("deletedAt", "desc"));
      constraints.push(orderBy(documentId(), "desc"));
    }
  } else {
    // Do not filter deletedAt == null here: that excludes legacy products
    // where the field is absent, although counts correctly treat them as live.
    if (status !== "All") constraints.push(where("status", "==", status));
    if (hasSearch) {
      constraints.push(where("name", ">=", normalizedSearch));
      constraints.push(where("name", "<=", `${normalizedSearch}\uf8ff`));
      constraints.push(orderBy("name", "asc"));
      constraints.push(orderBy(documentId(), "asc"));
    } else {
      constraints.push(orderBy(sortBy, sortDirection));
      constraints.push(orderBy(documentId(), sortDirection));
    }
  }
  const pageDocs = [];
  let scanCursor = cursor;
  let nextCursor = null;
  let exhausted = false;
  const scanSize = Math.min(size + 1, MAX_PAGE_SIZE + 1);

  // Soft-deleted rows are included in the ordered stream, then skipped. Keep
  // scanning until this page has one lookahead live row or the stream ends.
  while (pageDocs.length <= size && !exhausted) {
    const scanConstraints = [...constraints];
    if (scanCursor) scanConstraints.push(startAfter(scanCursor));
    scanConstraints.push(limit(scanSize));
    const snapshot = await getDocs(query(collection(db, PRODUCTS), ...scanConstraints));
    if (!snapshot.docs.length) {
      exhausted = true;
      break;
    }

    for (const productSnapshot of snapshot.docs) {
      const previousCursor = scanCursor;
      scanCursor = productSnapshot;
      const product = productSnapshot.data();
      if (status !== "Deleted" && product.deletedAt != null) continue;
      pageDocs.push(productSnapshot);
      if (pageDocs.length > size) {
        nextCursor = previousCursor;
        break;
      }
    }

    if (pageDocs.length > size) break;
    if (snapshot.docs.length < scanSize) exhausted = true;
  }

  const hasMore = pageDocs.length > size;
  return {
    products: pageDocs.slice(0, size).map(formatProduct),
    hasMore,
    nextCursor: hasMore ? nextCursor : null
  };
}

/** Count canonical catalog records with the same non-deleted definition as the list. */
export async function getProductSummaryCounts() {
  const products = collection(db, PRODUCTS);
  const counts = { total: 0, deleted: 0, published: 0, draft: 0, scheduled: 0, inactive: 0 };
  let cursor = null;
  let hasMore = true;

  // A documentId scan includes legacy records even when sortable or lifecycle
  // fields are absent. Avoid range comparisons against null for timestamps.
  while (hasMore) {
    const constraints = [orderBy(documentId(), "asc")];
    if (cursor) constraints.push(startAfter(cursor));
    constraints.push(limit(MAX_PAGE_SIZE));
    const snapshot = await getDocs(query(products, ...constraints));
    for (const productSnapshot of snapshot.docs) {
      const product = productSnapshot.data();
      if (product.deletedAt != null) {
        counts.deleted += 1;
        continue;
      }
      counts.total += 1;
      const statusCountKey = String(product.status || "").toLowerCase();
      if (Object.hasOwn(counts, statusCountKey) && statusCountKey !== "total" && statusCountKey !== "deleted") {
        counts[statusCountKey] += 1;
      }
    }
    hasMore = snapshot.docs.length === MAX_PAGE_SIZE;
    cursor = snapshot.docs.at(-1) || null;
  }
  return counts;
}

/** Read a product document only; private Drive metadata is never included. */
export async function getProduct(productId) {
  const snapshot = await getDoc(productRef(productId));
  return snapshot.exists() ? formatProduct(snapshot) : null;
}

/** Resolve an admin-visible product by its unique registry slug. */
export async function getProductBySlug(slug) {
  const registry = await getDoc(slugRef(slug));
  if (!registry.exists()) return null;
  const product = await getProduct(registry.data().productId);
  return product?.slug === slug ? product : null;
}

/** Create a Draft product and its unique slug registry entry atomically. */
export async function createProduct(input) {
  const uid = currentAdminUid();
  const fields = normalizeProductInput(input);

  const newProductRef = doc(collection(db, PRODUCTS));
  const newSlugRef = slugRef(fields.slug);
  const data = {
    ...fields,
    status: "Draft",
    scheduledPublishAt: null,
    publishedAt: null,
    publishedBy: null,
    deletedAt: null,
    deletedBy: null,
    createdAt: serverTimestamp(),
    createdBy: uid,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
    schemaVersion: 1,
    couponRestrictionCount: 0,
    couponRestrictionMutation: null
  };

  await runTransaction(db, async (transaction) => {
    const productSnapshot = await transaction.get(newProductRef);
    const registry = await transaction.get(newSlugRef);
    if (productSnapshot.exists()) throw new Error("The generated product ID is already in use.");
    if (registry.exists()) throw new Error("That product slug is already in use.");

    transaction.set(newProductRef, data);
    transaction.set(newSlugRef, {
      productId: newProductRef.id,
      createdAt: serverTimestamp(),
      createdBy: uid
    });
  });

  return newProductRef.id;
}

/** Update editable catalog fields; slug changes atomically replace registry ownership. */
export async function updateProduct(productId, input) {
  const uid = currentAdminUid();
  const normalizedId = validateProductId(productId);
  const fields = normalizeProductInput(input);
  const targetRef = productRef(normalizedId);
  const updatedSlugRef = slugRef(fields.slug);

  await runTransaction(db, async (transaction) => {
    const currentSnapshot = await transaction.get(targetRef);
    if (!currentSnapshot.exists()) throw new Error("Product not found.");

    const current = currentSnapshot.data();
    if (current.deletedAt != null) throw new Error("Restore the product before editing it.");
    if (current.couponRestrictionCount > 0 && current.status !== "Published") {
      throw new Error("This product is assigned to one or more coupons and must remain Published until those coupon selections are removed.");
    }
    if (current.status === "Published" && (!fields.categoryIds.length || !fields.ageGroups.length)) {
      throw new Error("Published products require at least one category and one age group.");
    }

    const currentSlugRef = slugRef(current.slug);
    const slugChanged = current.slug !== fields.slug;
    const currentRegistrySnapshot = await transaction.get(currentSlugRef);
    const updatedRegistrySnapshot = slugChanged
      ? await transaction.get(updatedSlugRef)
      : currentRegistrySnapshot;
    const publicRef = doc(db, PUBLIC_PRODUCTS, normalizedId);
    // Rules require every non-Published product to have no public projection.
    // Read before any writes so a stale projection can be removed atomically.
    const publicSnapshot = await transaction.get(publicRef);

    if (!currentRegistrySnapshot.exists() || currentRegistrySnapshot.data().productId !== normalizedId) {
      throw new Error("The product slug registry is missing or inconsistent; repair it before editing.");
    }
    if (slugChanged && updatedRegistrySnapshot.exists()) {
      throw new Error("That product slug is already in use.");
    }

    transaction.update(targetRef, {
      ...fields,
      updatedAt: serverTimestamp(),
      updatedBy: uid
    });
    if (current.status === "Published") {
      transaction.set(publicRef, toPublicProductProjection(normalizedId, { ...current, ...fields }));
    } else if (publicSnapshot.exists()) {
      transaction.delete(publicRef);
    }

    if (slugChanged) {
      transaction.set(updatedSlugRef, {
        productId: normalizedId,
        createdAt: serverTimestamp(),
        createdBy: uid
      });
      transaction.delete(currentSlugRef);
    }
  });
}

/** Change publication state; Scheduled products require manual publishing after their time. */
export async function setProductStatus(productId, nextStatus, scheduledPublishAt = null) {
  const uid = currentAdminUid();
  const normalizedId = validateProductId(productId);
  if (!PRODUCT_STATUSES.has(nextStatus)) throw new Error("Unsupported product status.");

  const targetRef = productRef(normalizedId);
  const diagnostic = { readPaths: [], writePaths: [] };
  await runTransaction(db, async (transaction) => {
    diagnostic.readPaths = [];
    diagnostic.writePaths = [];
    diagnostic.productBefore = null;
    diagnostic.productAfter = null;
    diagnostic.productAfterServerTimestampFields = [];
    diagnostic.slugPath = null;
    diagnostic.slugDocument = null;
    diagnostic.proposedPublicProjection = null;
    diagnostic.publicProjectionServerTimestampFields = [];
    diagnostic.readPaths.push(targetRef.path);
    const snapshot = await transaction.get(targetRef);
    if (!snapshot.exists()) throw new Error("Product not found.");
    const current = snapshot.data();
    diagnostic.productBefore = current;
    if (current.deletedAt != null) throw new Error("Restore the product before changing its status.");
    if (current.couponRestrictionCount > 0
      && nextStatus !== "Published"
      && nextStatus !== current.status) {
      throw new Error("This product is assigned to one or more coupons and must remain Published until those coupon selections are removed.");
    }

    const registryRef = slugRef(current.slug);
    diagnostic.readPaths.push(registryRef.path);
    const registry = await transaction.get(registryRef);
    diagnostic.slugPath = registryRef.path;
    diagnostic.slugDocument = registry.exists() ? registry.data() : null;
    if (!registry.exists() || registry.data().productId !== normalizedId) {
      throw new Error("The product slug registry is missing or inconsistent; repair it before changing status.");
    }

    const transitions = {
      Draft: new Set(["Published", "Scheduled", "Inactive"]),
      Scheduled: new Set(["Published", "Draft", "Inactive"]),
      Published: new Set(["Inactive"]),
      Inactive: new Set(["Published", "Draft", "Scheduled"])
    };
    if (nextStatus !== current.status && !transitions[current.status]?.has(nextStatus)) {
      throw new Error(`Cannot change product status from ${current.status} to ${nextStatus}.`);
    }
    const publicRef = doc(db, PUBLIC_PRODUCTS, normalizedId);
    if (nextStatus === current.status && nextStatus !== "Scheduled") {
      diagnostic.readPaths.push(publicRef.path);
      const projectionSnapshot = await transaction.get(publicRef);
      if (nextStatus === "Published") {
        const expectedProjection = toPublicProductProjection(normalizedId, current);
        if (!projectionSnapshot.exists()
          || !publicProjectionMatches(projectionSnapshot.data(), expectedProjection)) {
          diagnostic.writePaths.push(`${publicRef.path} (set)`);
          transaction.set(publicRef, expectedProjection);
        }
      } else if (projectionSnapshot.exists()) {
        diagnostic.writePaths.push(`${publicRef.path} (delete)`);
        transaction.delete(publicRef);
      }
      return;
    }

    let projectionSnapshot = null;
    if (nextStatus !== "Published") {
      diagnostic.readPaths.push(publicRef.path);
      projectionSnapshot = await transaction.get(publicRef);
    }

    const update = {
      status: nextStatus,
      scheduledPublishAt: null,
      updatedAt: serverTimestamp(),
      updatedBy: uid
    };
    diagnostic.productAfterServerTimestampFields = ["updatedAt"];

    if (nextStatus === "Scheduled") {
      const date = scheduledPublishAt instanceof Date
        ? scheduledPublishAt
        : scheduledPublishAt?.toDate?.();
      if (!date || Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) {
        throw new Error("Choose a future time to schedule this product.");
      }
      update.scheduledPublishAt = scheduledPublishAt?.toDate
        ? scheduledPublishAt
        : scheduledPublishAt;
    } else if (nextStatus === "Published") {
      if (!current.categoryIds?.length || !current.ageGroups?.length) {
        throw new Error("A category and age group are required before publishing.");
      }
      if (
        current.status === "Scheduled" &&
        current.scheduledPublishAt?.toDate?.().getTime() > Date.now()
      ) {
        throw new Error("This product cannot be published before its scheduled time.");
      }
      update.publishedAt = serverTimestamp();
      update.publishedBy = uid;
      diagnostic.productAfterServerTimestampFields.push("publishedAt");
    }

    diagnostic.writePaths.push(`${targetRef.path} (update)`);
    diagnostic.productAfter = { ...current, ...update };
    transaction.update(targetRef, update);
    if (nextStatus === "Published") {
      diagnostic.writePaths.push(`${publicRef.path} (set)`);
      diagnostic.proposedPublicProjection = toPublicProductProjection(
        normalizedId,
        { ...current, ...update },
        { allowServerTimestamp: true }
      );
      diagnostic.publicProjectionServerTimestampFields = ["publishedAt"];
      transaction.set(publicRef, diagnostic.proposedPublicProjection);
    } else if (projectionSnapshot?.exists()) {
      diagnostic.writePaths.push(`${publicRef.path} (delete)`);
      transaction.delete(publicRef);
    }
  }).catch(async (error) => {
    try {
      await reportPublishTransactionFailure(error, uid, normalizedId, diagnostic);
    } catch {
      // Diagnostics must never replace the original transaction failure.
    }
    throw error;
  });
  reportPublishTransactionSuccess(uid, normalizedId, diagnostic);
}

/**
 * Run a Rules-authorized, isolated Draft-to-Published transaction from the
 * signed-in admin client. This is deliberately opt-in and leaves only a
 * soft-deleted product plus its reserved diagnostic slug, as product hard
 * deletion and ordinary slug release are forbidden by the deployed Rules.
 */
export async function runPublishPermissionDiagnostic() {
  if (!publishDiagnosticsEnabled()) {
    throw new Error("Open the Admin Panel with ?debugPublish=1 before running this diagnostic.");
  }

  const uid = currentAdminUid();
  const report = { authUid: uid, productId: null, slug: null, stages: [], publishSucceeded: false };
  const suffix = globalThis.crypto?.randomUUID?.().replaceAll("-", "");
  if (!suffix) {
    throw new Error("This browser does not provide crypto.randomUUID(); no diagnostic records were created.");
  }

  const productId = `publish_diag_${Date.now()}_${suffix.slice(0, 20)}`;
  const slug = `publish-diag-${Date.now()}-${suffix.slice(0, 20)}`;
  report.productId = productId;
  report.slug = slug;
  const productDocument = doc(db, PRODUCTS, productId);
  const slugDocument = slugRef(slug);
  const publicDocument = doc(db, PUBLIC_PRODUCTS, productId);
  const resultPaths = [productDocument.path, slugDocument.path, publicDocument.path];
  const categoryId = "hKl4tvYHFZtXodF0nUEb";

  const preflightPaths = [
    `adminUsers/${uid}`,
    productDocument.path,
    slugDocument.path,
    publicDocument.path,
    `categories/${categoryId}`
  ];
  let created = false;
  try {
    const [adminSnapshot, productSnapshot, slugSnapshot, publicSnapshot, categorySnapshot] = await Promise.all([
      getDoc(doc(db, "adminUsers", uid)),
      getDoc(productDocument),
      getDoc(slugDocument),
      getDoc(publicDocument),
      getDoc(doc(db, "categories", categoryId))
    ]);
    const adminData = adminSnapshot.exists() ? adminSnapshot.data() : null;
    if (!adminSnapshot.exists() || adminData.status !== "active" || adminData.role !== "admin") {
      reportDiagnosticStage(report, "preflight", "blocked", preflightPaths, [], null);
      report.preflight = { adminStatus: adminData?.status ?? null, adminRole: adminData?.role ?? null };
      return report;
    }
    if (productSnapshot.exists() || slugSnapshot.exists() || publicSnapshot.exists()) {
      report.preflight = {
        adminStatus: adminData.status,
        adminRole: adminData.role,
        collision: {
          productExists: productSnapshot.exists(),
          slugExists: slugSnapshot.exists(),
          publicProjectionExists: publicSnapshot.exists()
        }
      };
      reportDiagnosticStage(report, "preflight-collision-check", "blocked", preflightPaths, []);
      return report;
    }
    if (!categorySnapshot.exists() || categorySnapshot.data().status !== "Active") {
      report.preflight = {
        adminStatus: adminData.status,
        adminRole: adminData.role,
        categoryExists: categorySnapshot.exists(),
        categoryStatus: categorySnapshot.exists() ? categorySnapshot.data().status ?? null : null
      };
      reportDiagnosticStage(report, "preflight-category-check", "blocked", preflightPaths, []);
      return report;
    }
    report.preflight = { adminStatus: adminData.status, adminRole: adminData.role, categoryStatus: "Active" };
    reportDiagnosticStage(report, "preflight", "success", preflightPaths, []);

    const draft = {
      name: `Publish diagnostic ${suffix.slice(0, 8)}`,
      nameHi: "",
      slug,
      description: "Temporary Rules-authorized Publish diagnostic product.",
      descriptionHi: "",
      mainImage: "",
      previewImageUrls: [],
      sellingPrice: 1,
      pageCount: 1,
      fileFormat: "PDF",
      categoryIds: [categoryId],
      ageGroups: ["2-3"],
      status: "Draft",
      scheduledPublishAt: null,
      publishedAt: null,
      publishedBy: null,
      deletedAt: null,
      deletedBy: null,
      createdAt: serverTimestamp(),
      createdBy: uid,
      updatedAt: serverTimestamp(),
      updatedBy: uid,
      schemaVersion: 1,
      couponRestrictionCount: 0,
      couponRestrictionMutation: null
    };
    const createReads = [productDocument.path, slugDocument.path, publicDocument.path];
    const createWrites = [`${productDocument.path} (set)`, `${slugDocument.path} (set)`];
    try {
      await runTransaction(db, async (transaction) => {
        const productBefore = await transaction.get(productDocument);
        const slugBefore = await transaction.get(slugDocument);
        const publicBefore = await transaction.get(publicDocument);
        if (productBefore.exists() || slugBefore.exists() || publicBefore.exists()) {
          throw new Error("A diagnostic path became occupied after preflight; no diagnostic writes were made.");
        }
        transaction.set(productDocument, draft);
        transaction.set(slugDocument, {
          productId,
          createdAt: serverTimestamp(),
          createdBy: uid
        });
      });
      created = true;
      reportDiagnosticStage(report, "create-draft-and-slug", "success", createReads, createWrites);
    } catch (error) {
      reportDiagnosticStage(report, "create-draft-and-slug", "failure", createReads, createWrites, error);
      return report;
    }

    try {
      await setProductStatus(productId, "Published");
      report.publishSucceeded = true;
      reportDiagnosticStage(
        report,
        "draft-to-published",
        "success",
        [productDocument.path, slugDocument.path],
        [`${productDocument.path} (update)`, `${publicDocument.path} (set)`]
      );
    } catch (error) {
      reportDiagnosticStage(
        report,
        "draft-to-published",
        "failure",
        [productDocument.path, slugDocument.path],
        [`${productDocument.path} (update)`, `${publicDocument.path} (set)`],
        error
      );
    }

    try {
      const [publishedProduct, publishedSlug, publishedProjection] = await Promise.all([
        getDoc(productDocument), getDoc(slugDocument), getDoc(publicDocument)
      ]);
      const liveProduct = publishedProduct.exists() ? publishedProduct.data() : null;
      report.publishState = {
        status: liveProduct?.status ?? null,
        deleted: liveProduct?.deletedAt != null,
        slugOwner: publishedSlug.exists() ? publishedSlug.data().productId ?? null : null,
        publicProjectionExists: publishedProjection.exists()
      };
      reportDiagnosticStage(report, "verify-publish-state", "success", resultPaths, []);
    } catch (error) {
      reportDiagnosticStage(report, "verify-publish-state", "failure", resultPaths, [], error);
    }
  } catch (error) {
    reportDiagnosticStage(report, "preflight", "failure", preflightPaths, [], error);
    return report;
  } finally {
    if (created) {
      try {
        await setProductStatus(productId, "Inactive");
        reportDiagnosticStage(
          report,
          "cleanup-set-inactive",
          "success",
          [productDocument.path, slugDocument.path, publicDocument.path],
          [`${productDocument.path} (update)`, `${publicDocument.path} (delete if present)`]
        );
      } catch (error) {
        reportDiagnosticStage(
          report,
          "cleanup-set-inactive",
          "failure",
          [productDocument.path, slugDocument.path, publicDocument.path],
          [`${productDocument.path} (update)`, `${publicDocument.path} (delete if present)`],
          error
        );
      }
      try {
        await softDeleteProduct(productId);
        reportDiagnosticStage(
          report,
          "cleanup-soft-delete",
          "success",
          [productDocument.path, slugDocument.path, publicDocument.path],
          [`${productDocument.path} (update)`, `${publicDocument.path} (delete if present)`]
        );
      } catch (error) {
        reportDiagnosticStage(
          report,
          "cleanup-soft-delete",
          "failure",
          [productDocument.path, slugDocument.path, publicDocument.path],
          [`${productDocument.path} (update)`, `${publicDocument.path} (delete if present)`],
          error
        );
      }
      try {
        const [finalProduct, finalSlug, finalProjection] = await Promise.all([
          getDoc(productDocument), getDoc(slugDocument), getDoc(publicDocument)
        ]);
        const finalData = finalProduct.exists() ? finalProduct.data() : null;
        report.cleanupState = {
          productExists: Boolean(finalData),
          productStatus: finalData?.status ?? null,
          softDeleted: finalData?.deletedAt != null,
          slugExists: finalSlug.exists(),
          slugOwner: finalSlug.exists() ? finalSlug.data().productId ?? null : null,
          publicProjectionExists: finalProjection.exists(),
          persistentRecords: [
            finalData ? `${productDocument.path} (soft-deleted)` : null,
            finalSlug.exists() ? `${slugDocument.path} (reserved)` : null
          ].filter(Boolean)
        };
        reportDiagnosticStage(report, "verify-cleanup-state", "success", resultPaths, []);
      } catch (error) {
        reportDiagnosticStage(report, "verify-cleanup-state", "failure", resultPaths, [], error);
      }
    }
  }

  return report;
}

/** Soft delete only; the slug remains reserved for a possible restore. */
export async function softDeleteProduct(productId) {
  const uid = currentAdminUid();
  const normalizedId = validateProductId(productId);
  const targetRef = productRef(normalizedId);

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(targetRef);
    if (!snapshot.exists()) throw new Error("Product not found.");
    const product = snapshot.data();
    const publicRef = doc(db, PUBLIC_PRODUCTS, normalizedId);
    if (product.deletedAt != null) {
      const projectionSnapshot = await transaction.get(publicRef);
      if (projectionSnapshot.exists()) transaction.delete(publicRef);
      return;
    }
    if (product.couponRestrictionCount > 0) {
      throw new Error("This product is assigned to one or more coupons. Remove those coupon selections before deleting it.");
    }

    const registryRef = slugRef(product.slug);
    const registry = await transaction.get(registryRef);
    if (!registry.exists() || registry.data().productId !== normalizedId) {
      throw new Error("The product slug registry is missing or inconsistent; repair it before deleting.");
    }

    const projectionSnapshot = await transaction.get(publicRef);

    transaction.update(targetRef, {
      deletedAt: serverTimestamp(),
      deletedBy: uid,
      updatedAt: serverTimestamp(),
      updatedBy: uid
    });
    if (projectionSnapshot.exists()) transaction.delete(publicRef);
  });
}

/** Restore only into Draft so deleted products cannot silently become purchasable. */
export async function restoreProduct(productId) {
  const uid = currentAdminUid();
  const normalizedId = validateProductId(productId);
  const targetRef = productRef(normalizedId);

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(targetRef);
    if (!snapshot.exists()) throw new Error("Product not found.");
    const product = snapshot.data();
    if (product.deletedAt == null) throw new Error("Product is not deleted.");

    const registryRef = slugRef(product.slug);
    const registry = await transaction.get(registryRef);
    if (!registry.exists() || registry.data().productId !== normalizedId) {
      throw new Error("The product slug registry is missing or inconsistent; repair it before restoring.");
    }

    const publicRef = doc(db, PUBLIC_PRODUCTS, normalizedId);
    const projectionSnapshot = await transaction.get(publicRef);

    transaction.update(targetRef, {
      status: "Draft",
      scheduledPublishAt: null,
      deletedAt: null,
      deletedBy: null,
      updatedAt: serverTimestamp(),
      updatedBy: uid
    });
    if (projectionSnapshot.exists()) transaction.delete(publicRef);
  });
}

/** Read private Drive metadata through the separate admin-only document. */
export async function getPrivateDriveFile(productId) {
  const snapshot = await getDoc(doc(db, PRIVATE_FILES, validateProductId(productId)));
  return snapshot.exists() ? snapshot.data() : null;
}

/** Save private Drive metadata; Rules verify active admin access and product existence. */
export async function setPrivateDriveFileId(productId, driveFileId) {
  const uid = currentAdminUid();
  const normalizedId = validateProductId(productId);
  if (typeof driveFileId !== "string" || !driveFileId.trim() || driveFileId.trim().length > 256 || driveFileId.includes("/")) {
    throw new Error("A valid private Drive file ID is required.");
  }

  const privateRef = doc(db, PRIVATE_FILES, normalizedId);
  const targetRef = productRef(normalizedId);
  await runTransaction(db, async (transaction) => {
    const [productSnapshot, privateSnapshot] = await Promise.all([
      transaction.get(targetRef),
      transaction.get(privateRef)
    ]);
    if (!productSnapshot.exists()) throw new Error("Product not found.");

    const old = privateSnapshot.exists() ? privateSnapshot.data() : null;
    transaction.set(privateRef, {
      driveFileId: driveFileId.trim(),
      createdAt: old?.createdAt || serverTimestamp(),
      createdBy: old?.createdBy || uid,
      updatedAt: serverTimestamp(),
      updatedBy: uid
    });
  });
}
