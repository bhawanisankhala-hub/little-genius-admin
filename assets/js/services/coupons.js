import {
  Timestamp,
  collection,
  doc,
  documentId,
  deleteDoc,
  getCountFromServer,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  serverTimestamp,
  startAfter,
  where
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

import { auth, db } from "../core/firebase.js";

const COUPONS = "coupons";
const CODE_REGISTRY = "couponCodes";
const PUBLIC_COUPONS = "publicCoupons";
const PRODUCTS = "products";
const CATEGORIES = "categories";
const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const STORED_STATUSES = new Set(["Draft", "Active", "Inactive"]);
const LIST_STATUSES = new Set(["All", "Draft", "Active", "Inactive", "Expired"]);
const DISCOUNT_TYPES = new Set(["Percentage", "Fixed Amount"]);
const RESTRICTION_TYPES = new Set(["All Products", "Selected Products", "Selected Categories"]);
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function activeAdminUid() {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in with an active admin account to manage coupons.");
  return uid;
}

function couponRef(couponId) {
  if (typeof couponId !== "string" || !ID_PATTERN.test(couponId)) {
    throw new Error("A valid coupon ID is required.");
  }
  return doc(db, COUPONS, couponId);
}

function registryRef(code) {
  return doc(db, CODE_REGISTRY, normalizeCode(code));
}

function normalizeCode(value) {
  if (typeof value !== "string") throw new Error("Coupon code must be text.");
  const code = value.normalize("NFKC").trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) {
    throw new Error("Coupon code must contain 3 to 32 letters, numbers, underscores or hyphens.");
  }
  return code;
}

function safeInteger(value, label, { minimum = 0, nullable = false } = {}) {
  if (nullable && value === null) return null;
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`${label} must be a supported whole number.`);
  }
  return value;
}

function normalizeIds(value, label) {
  if (!Array.isArray(value) || value.length > 50) throw new Error(`${label} must contain no more than 50 IDs.`);
  const ids = value.map((id) => {
    if (typeof id !== "string" || !ID_PATTERN.test(id)) throw new Error(`${label} contains an invalid document ID.`);
    return id;
  });
  if (new Set(ids).size !== ids.length) throw new Error(`${label} cannot contain duplicates.`);
  return ids;
}

function parseTimestamp(value, label) {
  let result;
  if (value instanceof Timestamp) result = value;
  else if (value instanceof Date && Number.isFinite(value.getTime())) result = Timestamp.fromDate(value);
  else if (typeof value === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    const millis = Date.parse(value);
    if (Number.isFinite(millis)) result = Timestamp.fromMillis(millis);
  }
  if (!result) throw new Error(`${label} must be a valid date/time with an explicit timezone.`);
  return result;
}

function normalizeConfig(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Coupon configuration is required.");
  const allowed = new Set([
    "code", "discountType", "percentageBps", "fixedAmountPaise", "maxDiscountAmountPaise",
    "minimumPurchaseAmountPaise", "restrictionType", "productIds", "categoryIds", "startsAt",
    "expiresAt", "maxTotalUses", "maxUsesPerCustomer"
  ]);
  if (Object.keys(input).some((key) => !allowed.has(key))) throw new Error("Coupon configuration contains unsupported fields.");

  const code = normalizeCode(input.code);
  const discountType = input.discountType;
  if (!DISCOUNT_TYPES.has(discountType)) throw new Error("Choose Percentage or Fixed Amount.");
  const percentageBps = input.percentageBps ?? null;
  const fixedAmountPaise = input.fixedAmountPaise ?? null;
  const maxDiscountAmountPaise = input.maxDiscountAmountPaise ?? null;
  const minimumPurchaseAmountPaise = input.minimumPurchaseAmountPaise ?? null;
  if (discountType === "Percentage") {
    if (fixedAmountPaise !== null || minimumPurchaseAmountPaise !== null) throw new Error("Fixed Amount fields must be empty for Percentage coupons.");
    safeInteger(percentageBps, "Percentage basis points", { minimum: 1 });
    if (percentageBps > 10000) throw new Error("Percentage cannot exceed 100%.");
    if (maxDiscountAmountPaise !== null) safeInteger(maxDiscountAmountPaise, "Maximum discount in paise", { minimum: 1 });
  } else {
    if (percentageBps !== null || maxDiscountAmountPaise !== null) throw new Error("Percentage fields must be empty for Fixed Amount coupons.");
    safeInteger(fixedAmountPaise, "Fixed discount in paise", { minimum: 1 });
    if (minimumPurchaseAmountPaise !== null) safeInteger(minimumPurchaseAmountPaise, "Minimum purchase in paise");
  }

  const restrictionType = input.restrictionType;
  if (!RESTRICTION_TYPES.has(restrictionType)) throw new Error("Choose a valid product restriction.");
  const productIds = normalizeIds(input.productIds, "Product IDs");
  const categoryIds = normalizeIds(input.categoryIds, "Category IDs");
  if (restrictionType === "All Products" && (productIds.length || categoryIds.length)) throw new Error("All Products coupons cannot contain selected IDs.");
  if (restrictionType === "Selected Products" && (!productIds.length || categoryIds.length)) throw new Error("Selected Products requires product IDs only.");
  if (restrictionType === "Selected Categories" && (!categoryIds.length || productIds.length)) throw new Error("Selected Categories requires category IDs only.");
  const startsAt = parseTimestamp(input.startsAt, "Start date");
  const expiresAt = parseTimestamp(input.expiresAt, "Expiry date");
  if (startsAt.toMillis() >= expiresAt.toMillis()) throw new Error("Expiry must be after the start date and time.");
  const normalizeLimit = (value, label) => value == null ? null : safeInteger(value, label, { minimum: 1 });

  return {
    code, discountType,
    percentageBps: discountType === "Percentage" ? percentageBps : null,
    fixedAmountPaise: discountType === "Fixed Amount" ? fixedAmountPaise : null,
    maxDiscountAmountPaise: discountType === "Percentage" ? maxDiscountAmountPaise : null,
    minimumPurchaseAmountPaise: discountType === "Fixed Amount" ? minimumPurchaseAmountPaise : null,
    restrictionType, productIds, categoryIds, startsAt, expiresAt,
    maxTotalUses: normalizeLimit(input.maxTotalUses, "Total usage limit"),
    maxUsesPerCustomer: normalizeLimit(input.maxUsesPerCustomer, "Per-customer usage limit")
  };
}

function toIso(value) {
  if (!value) return null;
  const date = value instanceof Timestamp ? value.toDate() : value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isDeleted(coupon) {
  return coupon.deletedAt != null;
}

function pendingReservationCount(coupon) {
  const value = coupon.reservedUsesCount === undefined ? 0 : coupon.reservedUsesCount;
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Coupon reservation count is invalid. Review the coupon before continuing.");
  return value;
}

function statusInfo(coupon, nowMillis = Date.now()) {
  const expired = coupon.status === "Active" && coupon.expiresAt?.toMillis?.() <= nowMillis;
  const upcoming = coupon.status === "Active" && coupon.startsAt?.toMillis?.() > nowMillis && !expired;
  return {
    effectiveStatus: expired ? "Expired" : coupon.status,
    availability: coupon.status !== "Active" ? "Unavailable" : expired ? "Expired" : upcoming ? "Upcoming" : "Available"
  };
}

function couponView(snapshot, nowMillis = Date.now()) {
  const coupon = snapshot.data();
  const reservedUsesCount = pendingReservationCount(coupon);
  const view = {
    ...coupon,
    couponId: snapshot.id,
    reservedUsesCount,
    startsAt: toIso(coupon.startsAt), expiresAt: toIso(coupon.expiresAt),
    createdAt: toIso(coupon.createdAt), updatedAt: toIso(coupon.updatedAt), deletedAt: toIso(coupon.deletedAt),
    isDeleted: isDeleted(coupon)
  };
  return { coupon: view, ...statusInfo(coupon, nowMillis) };
}

function listItem(snapshot, nowMillis) {
  const result = couponView(snapshot, nowMillis);
  return { ...result.coupon, effectiveStatus: result.effectiveStatus, availability: result.availability };
}

function createCouponData(couponId, config, uid) {
  return {
    couponId, ...config, usageCount: 0, reservedUsesCount: 0, reservationMutation: null, status: "Draft", deletedAt: null, deletedBy: null,
    createdAt: serverTimestamp(), createdBy: uid, updatedAt: serverTimestamp(), updatedBy: uid,
    revision: 1, schemaVersion: 1, restrictionCount: 0, restrictionMutation: null
  };
}

function registryData(code, couponId) {
  return { normalizedCode: code, couponId, createdAt: serverTimestamp() };
}

function publicCouponData(coupon) {
  return {
    code: coupon.code, status: coupon.status, startsAt: coupon.startsAt, expiresAt: coupon.expiresAt,
    discountType: coupon.discountType, percentageBps: coupon.percentageBps ?? null,
    fixedAmountPaise: coupon.fixedAmountPaise ?? null, maxDiscountAmountPaise: coupon.maxDiscountAmountPaise ?? null,
    minimumPurchaseAmountPaise: coupon.minimumPurchaseAmountPaise ?? null,
    restrictionType: coupon.restrictionType, productIds: coupon.productIds || [], categoryIds: coupon.categoryIds || []
  };
}

async function syncPublicCouponProjection(coupon) {
  try {
    await setDoc(doc(db, PUBLIC_COUPONS, coupon.code), publicCouponData(coupon));
  } catch (error) {
    console.warn("Coupon preview projection is not synchronized. Check the publicCoupons Firestore Rules.", error?.code || "");
  }
}

export async function createCoupon(input, onProgress) {
  const uid = activeAdminUid();
  const config = normalizeConfig(input);
  const desired = { restrictionType: config.restrictionType, productIds: config.productIds, categoryIds: config.categoryIds };
  const ref = doc(collection(db, COUPONS));
  const codeRef = registryRef(config.code);
  await runTransaction(db, async (transaction) => {
    const existing = await transaction.get(codeRef);
    const target = await transaction.get(ref);
    if (existing.exists()) throw new Error("That coupon code is already reserved and cannot be reused.");
    if (target.exists()) throw new Error("The generated coupon ID is already in use. Please retry.");
    transaction.set(codeRef, registryData(config.code, ref.id));
    transaction.set(ref, createCouponData(ref.id, config, uid));
  });
  try {
    await syncCouponRestrictions(ref.id, desired, onProgress);
  } catch (error) {
    error.couponId = ref.id;
    throw error;
  }
  const snapshot = await getDoc(ref);
  await syncPublicCouponProjection(snapshot.data());
  return { couponId: ref.id, coupon: couponView(snapshot).coupon };
}

function mappingCollection(couponId, kind) {
  return collection(db, COUPONS, couponId, kind === "product" ? "selectedProducts" : "selectedCategories");
}

function catalogRef(kind, itemId) {
  return doc(db, kind === "product" ? PRODUCTS : CATEGORIES, itemId);
}

function expectedMappingIds(config, kind) {
  return kind === "product" && config.restrictionType === "Selected Products" ? config.productIds
    : kind === "category" && config.restrictionType === "Selected Categories" ? config.categoryIds
      : [];
}

async function readRestrictionMappings(couponId, serverOnly = false) {
  const readDocs = serverOnly ? getDocsFromServer : getDocs;
  const [products, categories] = await Promise.all([
    readDocs(query(mappingCollection(couponId, "product"), limit(51))),
    readDocs(query(mappingCollection(couponId, "category"), limit(51)))
  ]);
  if (products.size > 50 || categories.size > 50) {
    throw new Error("This coupon has more than 50 stored restriction mappings. It must be repaired before editing.");
  }
  if (products.size + categories.size > 50) {
    throw new Error("This coupon has mappings in both restriction collections. Clear the inconsistent data before editing.");
  }
  return { productIds: products.docs.map((item) => item.id), categoryIds: categories.docs.map((item) => item.id) };
}

function sameIdSet(left = [], right = []) {
  return left.length === right.length && left.every((id) => right.includes(id));
}

async function mutateRestrictionMapping(couponId, kind, itemId, operation, onProgress) {
  const uid = activeAdminUid();
  const couponDocument = couponRef(couponId);
  const mapping = doc(mappingCollection(couponId, kind), itemId);
  const catalog = catalogRef(kind, itemId);
  await runTransaction(db, async (transaction) => {
    const [couponSnapshot, mappingSnapshot, catalogSnapshot] = await Promise.all([
      transaction.get(couponDocument), transaction.get(mapping), transaction.get(catalog)
    ]);
    if (!couponSnapshot.exists()) throw new Error("Coupon not found while saving its restrictions.");
    if (!catalogSnapshot.exists()) throw new Error(`Selected ${kind} ${itemId} no longer exists.`);
    const coupon = couponSnapshot.data();
    const item = catalogSnapshot.data();
    if (coupon.deletedAt != null || coupon.status !== "Draft") {
      throw new Error("Restrictions can only be changed while the coupon is Draft.");
    }
    const selected = kind === "product" ? coupon.restrictionType === "Selected Products" && coupon.productIds.includes(itemId)
      : coupon.restrictionType === "Selected Categories" && coupon.categoryIds.includes(itemId);
    if (operation === "add") {
      if (mappingSnapshot.exists()) return;
      if (!selected) throw new Error(`The selected ${kind} ID is not in the coupon configuration.`);
      if (kind === "product" && (item.status !== "Published" || item.deletedAt != null)) {
        throw new Error("Only active, Published products can be assigned to a coupon.");
      }
      if (kind === "category" && item.status !== "Active") {
        throw new Error("Only Active categories can be assigned to a coupon.");
      }
      if (coupon.restrictionCount >= 50) throw new Error("A coupon may have at most 50 selected items.");
      transaction.set(mapping, { couponId, itemId, createdAt: serverTimestamp(), createdBy: uid });
    } else {
      if (!mappingSnapshot.exists()) return;
      transaction.delete(mapping);
    }
    const delta = operation === "add" ? 1 : -1;
    const marker = { operation, kind, itemId };
    transaction.update(couponDocument, {
      restrictionCount: coupon.restrictionCount + delta,
      restrictionMutation: marker,
      updatedAt: serverTimestamp(), updatedBy: uid, revision: coupon.revision + 1
    });
    transaction.update(catalog, {
      couponRestrictionCount: (Number(item.couponRestrictionCount) || 0) + delta,
      couponRestrictionMutation: { couponId, operation, itemId },
      updatedAt: serverTimestamp(), updatedBy: uid
    });
  });
  onProgress?.();
}

async function clearRestrictionMappings(couponId, mappings, onProgress) {
  const entries = [
    ...mappings.productIds.map((id) => ["product", id]),
    ...mappings.categoryIds.map((id) => ["category", id])
  ];
  let complete = 0;
  for (const [kind, itemId] of entries) {
    await mutateRestrictionMapping(couponId, kind, itemId, "remove", () => {
      complete += 1;
      onProgress?.({ phase: "Removing old selections", complete, total: entries.length });
    });
  }
}

async function setCouponRestrictionConfig(couponId, config) {
  const uid = activeAdminUid();
  const ref = couponRef(couponId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("Coupon not found.");
    const coupon = snapshot.data();
    if (coupon.status !== "Draft" || coupon.deletedAt != null || coupon.restrictionCount !== 0) {
      throw new Error("The coupon must be an empty Draft before selected restrictions can be configured.");
    }
    transaction.update(ref, {
      restrictionType: config.restrictionType,
      productIds: config.productIds,
      categoryIds: config.categoryIds,
      updatedAt: serverTimestamp(), updatedBy: uid, revision: coupon.revision + 1
    });
  });
}

async function syncCouponRestrictions(couponId, desired, onProgress) {
  let coupon = (await getDoc(couponRef(couponId))).data();
  if (!coupon) throw new Error("Coupon not found.");
  let mappings = await readRestrictionMappings(couponId);
  if (coupon.restrictionCount !== mappings.productIds.length + mappings.categoryIds.length) {
    throw new Error("Coupon restriction count does not match its mapping documents. A reviewed data migration is required before editing.");
  }
  const desiredProducts = expectedMappingIds(desired, "product");
  const desiredCategories = expectedMappingIds(desired, "category");
  const hasUnexpected = mappings.productIds.some((id) => !desiredProducts.includes(id)) ||
    mappings.categoryIds.some((id) => !desiredCategories.includes(id));
  const configurationDiffers = coupon.restrictionType !== desired.restrictionType ||
    !sameIdSet(coupon.productIds || [], desired.productIds || []) ||
    !sameIdSet(coupon.categoryIds || [], desired.categoryIds || []);

  if (configurationDiffers || hasUnexpected) {
    if (coupon.status !== "Draft") throw new Error("Change the coupon to Draft before changing its product or category selections.");
    const uid = activeAdminUid();
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(couponRef(couponId));
      if (!snapshot.exists()) throw new Error("Coupon not found.");
      const current = snapshot.data();
      if (current.status !== "Draft" || current.deletedAt != null) throw new Error("Only a live Draft coupon can change restrictions.");
      transaction.update(couponRef(couponId), {
        restrictionType: "All Products", productIds: [], categoryIds: [],
        updatedAt: serverTimestamp(), updatedBy: uid, revision: current.revision + 1
      });
    });
    await clearRestrictionMappings(couponId, mappings, onProgress);
    coupon = (await getDoc(couponRef(couponId))).data();
    if (desired.restrictionType !== "All Products") {
      await setCouponRestrictionConfig(couponId, desired);
      coupon = (await getDoc(couponRef(couponId))).data();
    }
    mappings = { productIds: [], categoryIds: [] };
  }

  if (coupon.status !== "Draft" && (
    mappings.productIds.length !== desiredProducts.length || mappings.categoryIds.length !== desiredCategories.length
  )) throw new Error("Change the coupon to Draft before repairing its incomplete restriction mappings.");

  const additions = [
    ...desiredProducts.filter((id) => !mappings.productIds.includes(id)).map((id) => ["product", id]),
    ...desiredCategories.filter((id) => !mappings.categoryIds.includes(id)).map((id) => ["category", id])
  ];
  let complete = 0;
  for (const [kind, itemId] of additions) {
    await mutateRestrictionMapping(couponId, kind, itemId, "add", () => {
      complete += 1;
      onProgress?.({ phase: "Saving selected items", complete, total: additions.length });
    });
  }
}

function filterKey(filters) {
  return JSON.stringify({ status: filters.status, discountType: filters.discountType || null });
}

function encodePageToken(snapshot, filters, dated) {
  const data = snapshot.data();
  const token = {
    id: snapshot.id, code: data.code,
    expiresAt: dated ? { seconds: data.expiresAt.seconds, nanoseconds: data.expiresAt.nanoseconds } : null,
    filterKey: filterKey(filters)
  };
  return btoa(JSON.stringify(token)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodePageToken(token, filters, dated) {
  try {
    if (typeof token !== "string" || token.length > 2048) throw new Error();
    const base64 = token.replace(/-/g, "+").replace(/_/g, "/");
    const parsed = JSON.parse(atob(base64));
    const validTimestamp = parsed?.expiresAt && Number.isSafeInteger(parsed.expiresAt.seconds) &&
      Number.isInteger(parsed.expiresAt.nanoseconds) && parsed.expiresAt.nanoseconds >= 0 && parsed.expiresAt.nanoseconds < 1e9;
    if (!parsed || !ID_PATTERN.test(parsed.id) || typeof parsed.code !== "string" || parsed.filterKey !== filterKey(filters) ||
        (dated ? !validTimestamp : parsed.expiresAt !== null)) throw new Error();
    return parsed;
  } catch {
    throw new Error("Coupon page token is invalid or does not match the current filters. Refresh the list.");
  }
}

function validateListOptions(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) throw new Error("Coupon list options must be an object.");
  const allowed = new Set(["pageSize", "pageToken", "status", "discountType", "code"]);
  if (Object.keys(options).some((key) => !allowed.has(key))) throw new Error("Coupon list options contain unsupported fields.");
  const pageSize = options.pageSize ?? PAGE_SIZE;
  const status = options.status ?? "All";
  const discountType = options.discountType || null;
  const code = options.code ? normalizeCode(options.code) : null;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) throw new Error("Page size must be between 1 and 50.");
  if (!LIST_STATUSES.has(status)) throw new Error("Unsupported coupon status filter.");
  if (discountType && !DISCOUNT_TYPES.has(discountType)) throw new Error("Unsupported discount type filter.");
  return { pageSize, status, discountType, code };
}

export async function listCoupons(options = {}) {
  activeAdminUid();
  const filters = validateListOptions(options);
  const now = Timestamp.now();
  const nowMillis = now.toMillis();
  if (filters.code) {
    const registry = await getDoc(registryRef(filters.code));
    if (!registry.exists()) return { coupons: [], nextPageToken: null };
    const couponSnapshot = await getDoc(couponRef(registry.data().couponId));
    if (!couponSnapshot.exists() || isDeleted(couponSnapshot.data()) || couponSnapshot.data().code !== filters.code) {
      return { coupons: [], nextPageToken: null };
    }
    const coupon = couponSnapshot.data();
    const info = statusInfo(coupon, nowMillis);
    if ((filters.status !== "All" && info.effectiveStatus !== filters.status) ||
        (filters.discountType && coupon.discountType !== filters.discountType)) return { coupons: [], nextPageToken: null };
    if (coupon.status === "Active" && !isDeleted(coupon)) await syncPublicCouponProjection(coupon);
    return { coupons: [listItem(couponSnapshot, nowMillis)], nextPageToken: null };
  }

  const source = collection(db, COUPONS);
  const constraints = [where("deletedAt", "==", null)];
  if (filters.discountType) constraints.push(where("discountType", "==", filters.discountType));
  if (filters.status === "Draft" || filters.status === "Inactive") constraints.push(where("status", "==", filters.status));
  if (filters.status === "Active") constraints.push(where("status", "==", "Active"), where("expiresAt", ">", now));
  if (filters.status === "Expired") constraints.push(where("status", "==", "Active"), where("expiresAt", "<=", now));
  const dated = filters.status === "Active" || filters.status === "Expired";
  if (dated) constraints.push(orderBy("expiresAt", "asc"), orderBy("code", "asc"), orderBy(documentId(), "asc"));
  else constraints.push(orderBy("code", "asc"), orderBy(documentId(), "asc"));
  if (options.pageToken) {
    const cursor = decodePageToken(options.pageToken, filters, dated);
    if (dated) constraints.push(startAfter(new Timestamp(cursor.expiresAt.seconds, cursor.expiresAt.nanoseconds), cursor.code, cursor.id));
    else constraints.push(startAfter(cursor.code, cursor.id));
  }
  constraints.push(limit(filters.pageSize + 1));
  const snapshot = await getDocs(query(source, ...constraints));
  const docs = snapshot.docs.slice(0, filters.pageSize);
  const coupons = docs.map((item) => listItem(item, nowMillis));
  // The list view serializes timestamps as ISO strings. Public projection writes
  // must use the original Firestore values so Rules can validate timestamp types.
  await Promise.all(docs.map((item) => syncPublicCouponProjection(item.data())));
  return {
    coupons,
    nextPageToken: snapshot.docs.length > filters.pageSize ? encodePageToken(docs[docs.length - 1], filters, dated) : null
  };
}

export async function getCouponDetails(couponId) {
  activeAdminUid();
  const snapshot = await getDoc(couponRef(couponId));
  if (!snapshot.exists()) throw new Error("Coupon not found.");
  const result = couponView(snapshot);
  const coupon = result.coupon;
  const reserved = pendingReservationCount(coupon);
  if (!isDeleted(coupon)) await syncPublicCouponProjection(snapshot.data());
  return {
    ...result,
    usageSummary: {
      used: coupon.usageCount,
      reserved,
      totalLimit: coupon.maxTotalUses,
      remaining: coupon.maxTotalUses === null ? null : Math.max(0, coupon.maxTotalUses - coupon.usageCount - reserved)
    }
  };
}

export async function updateCoupon(couponId, expectedRevision, changes, onProgress) {
  const uid = activeAdminUid();
  const ref = couponRef(couponId);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new Error("A valid coupon revision is required.");
  const config = normalizeConfig(changes);
  let previousCode = null;
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("Coupon not found.");
    const current = snapshot.data();
    const reservedUses = pendingReservationCount(current);
    if (!Number.isSafeInteger(current.usageCount) || current.usageCount < 0 ||
        (config.maxTotalUses !== null && current.usageCount + reservedUses > config.maxTotalUses)) {
      throw new Error("The new total usage limit cannot be lower than coupon uses plus pending reservations.");
    }
    previousCode = current.code;
    if (isDeleted(current)) throw new Error("Deleted coupons cannot be edited.");
    if (current.revision !== expectedRevision) throw new Error("Coupon changed since it was loaded. Refresh and try again.");
    if (current.status === "Active" && config.expiresAt.toMillis() <= Date.now()) {
      throw new Error("An expired Active coupon cannot be saved. Change its validity dates first.");
    }
    const restrictionChanged = current.restrictionType !== config.restrictionType ||
      !sameIdSet(current.productIds || [], config.productIds) ||
      !sameIdSet(current.categoryIds || [], config.categoryIds);
    if (restrictionChanged && current.status !== "Draft") {
      throw new Error("Change the coupon to Draft before changing selected products or categories.");
    }
    const oldCodeRef = registryRef(current.code);
    const newCodeRef = registryRef(config.code);
    const [oldCode, newCode] = await Promise.all([
      transaction.get(oldCodeRef),
      config.code === current.code ? Promise.resolve(null) : transaction.get(newCodeRef)
    ]);
    if (!oldCode.exists() || oldCode.data().couponId !== ref.id) throw new Error("Coupon code registry ownership is inconsistent.");
    if (newCode?.exists()) throw new Error("That coupon code is already reserved and cannot be reused.");
    const nextRestriction = restrictionChanged
      ? { restrictionType: "All Products", productIds: [], categoryIds: [] }
      : {
        restrictionType: current.restrictionType,
        productIds: current.productIds || [],
        categoryIds: current.categoryIds || []
      };
    transaction.update(ref, {
      ...config, ...nextRestriction,
      updatedAt: serverTimestamp(), updatedBy: uid, revision: current.revision + 1
    });
    if (config.code !== current.code) transaction.set(newCodeRef, registryData(config.code, ref.id));
  });
  try {
    await syncCouponRestrictions(ref.id, config, onProgress);
  } catch (error) {
    const latest = await getDoc(ref).catch(() => null);
    if (latest?.exists()) error.latestRevision = latest.data().revision;
    throw error;
  }
  const latest = await getDoc(ref);
  if (previousCode && previousCode !== config.code) { try { await deleteDoc(doc(db, PUBLIC_COUPONS, previousCode)); } catch (error) { console.warn("Old coupon preview projection could not be removed.", error?.code || ""); } }
  if (latest.exists()) await syncPublicCouponProjection(latest.data());
  return { coupon: (await getCouponDetails(ref.id)).coupon };
}

export async function duplicateCoupon(couponId, newCode) {
  const uid = activeAdminUid();
  const sourceRef = couponRef(couponId);
  const code = normalizeCode(newCode);
  const targetRef = doc(collection(db, COUPONS));
  const codeRef = registryRef(code);
  let desired;
  await runTransaction(db, async (transaction) => {
    const source = await transaction.get(sourceRef);
    if (!source.exists()) throw new Error("Coupon not found.");
    if (isDeleted(source.data())) throw new Error("Deleted coupons cannot be duplicated.");
    const sourceCoupon = source.data();
    const registry = await transaction.get(codeRef);
    const target = await transaction.get(targetRef);
    if (registry.exists()) throw new Error("That coupon code is already reserved and cannot be reused.");
    if (target.exists()) throw new Error("The generated coupon ID is already in use. Please retry.");
    const config = normalizeConfig({
      code, discountType: sourceCoupon.discountType, percentageBps: sourceCoupon.percentageBps,
      fixedAmountPaise: sourceCoupon.fixedAmountPaise, maxDiscountAmountPaise: sourceCoupon.maxDiscountAmountPaise,
      minimumPurchaseAmountPaise: sourceCoupon.minimumPurchaseAmountPaise,
      restrictionType: sourceCoupon.restrictionType,
      productIds: sourceCoupon.productIds || [], categoryIds: sourceCoupon.categoryIds || [],
      startsAt: sourceCoupon.startsAt, expiresAt: sourceCoupon.expiresAt,
      maxTotalUses: sourceCoupon.maxTotalUses, maxUsesPerCustomer: sourceCoupon.maxUsesPerCustomer
    });
    desired = { restrictionType: config.restrictionType, productIds: config.productIds, categoryIds: config.categoryIds };
    transaction.set(codeRef, registryData(code, targetRef.id));
    transaction.set(targetRef, createCouponData(targetRef.id, config, uid));
  });
  try {
    await syncCouponRestrictions(targetRef.id, desired);
  } catch (error) {
    error.couponId = targetRef.id;
    throw error;
  }
  const latest = await getDoc(targetRef);
  if (latest.exists()) await syncPublicCouponProjection(latest.data());
  return { couponId: targetRef.id, coupon: (await getCouponDetails(targetRef.id)).coupon };
}

export async function changeCouponStatus(couponId, expectedRevision, status) {
  const uid = activeAdminUid();
  const ref = couponRef(couponId);
  if (!STORED_STATUSES.has(status)) throw new Error("Choose Draft, Active, or Inactive.");
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new Error("A valid coupon revision is required.");
  const mappings = status === "Active" ? await readRestrictionMappings(ref.id, true) : null;
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("Coupon not found.");
    const coupon = snapshot.data();
    if (isDeleted(coupon)) throw new Error("Deleted coupons cannot change status.");
    if (coupon.revision !== expectedRevision) throw new Error("Coupon changed since it was loaded. Refresh and try again.");
    if (status === "Active") {
      const expectedProducts = coupon.restrictionType === "Selected Products" ? coupon.productIds : [];
      const expectedCategories = coupon.restrictionType === "Selected Categories" ? coupon.categoryIds : [];
      const exactProducts = sameIdSet(mappings.productIds, expectedProducts);
      const exactCategories = sameIdSet(mappings.categoryIds, expectedCategories);
      if (!exactProducts || !exactCategories || coupon.restrictionCount !== mappings.productIds.length + mappings.categoryIds.length) {
        throw new Error("Selected product/category mappings do not match this coupon. Finish or repair restriction synchronization before activating it.");
      }
    }
    if (status === "Active" && (coupon.expiresAt?.toMillis?.() <= Date.now() || coupon.startsAt?.toMillis?.() >= coupon.expiresAt?.toMillis?.())) {
      throw new Error("An expired coupon or invalid date range cannot be activated.");
    }
    transaction.update(ref, { status, updatedAt: serverTimestamp(), updatedBy: uid, revision: coupon.revision + 1 });
  });
  const latest = await getDoc(ref);
  if (latest.exists()) await syncPublicCouponProjection(latest.data());
  const details = await getCouponDetails(ref.id);
  return { coupon: details.coupon, effectiveStatus: details.effectiveStatus, availability: details.availability };
}

export async function deleteCoupon(couponId, expectedRevision) {
  const uid = activeAdminUid();
  const ref = couponRef(couponId);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new Error("A valid coupon revision is required.");

  let snapshot = await getDoc(ref);
  if (!snapshot.exists()) throw new Error("Coupon not found.");
  let coupon = snapshot.data();
  if (isDeleted(coupon)) throw new Error("Coupon is already deleted.");
  if (coupon.revision !== expectedRevision) throw new Error("Coupon changed since it was loaded. Refresh and try again.");

  const mappings = await readRestrictionMappings(ref.id, true);
  const mappingCount = mappings.productIds.length + mappings.categoryIds.length;
  if (coupon.restrictionCount !== mappingCount) {
    throw new Error("Coupon restriction count does not match its mapping documents. Resolve the inconsistency before deleting this coupon.");
  }
  const needsCleanup = mappingCount > 0 || coupon.restrictionType !== "All Products" ||
    (coupon.productIds || []).length > 0 || (coupon.categoryIds || []).length > 0;

  if (needsCleanup) {
    if (coupon.status !== "Draft") {
      await runTransaction(db, async (transaction) => {
        const currentSnapshot = await transaction.get(ref);
        if (!currentSnapshot.exists()) throw new Error("Coupon not found.");
        const current = currentSnapshot.data();
        if (isDeleted(current) || current.revision !== coupon.revision) {
          throw new Error("Coupon changed before restriction cleanup. Refresh and try again.");
        }
        transaction.update(ref, {
          status: "Draft", updatedAt: serverTimestamp(), updatedBy: uid, revision: current.revision + 1
        });
      });
    }

    await syncCouponRestrictions(ref.id, { restrictionType: "All Products", productIds: [], categoryIds: [] });
    snapshot = await getDoc(ref);
    if (!snapshot.exists()) throw new Error("Coupon not found after restriction cleanup.");
    coupon = snapshot.data();
    const remainingMappings = await readRestrictionMappings(ref.id, true);
    if (coupon.restrictionCount !== 0 || coupon.restrictionType !== "All Products" ||
        (coupon.productIds || []).length !== 0 || (coupon.categoryIds || []).length !== 0 ||
        remainingMappings.productIds.length !== 0 || remainingMappings.categoryIds.length !== 0) {
      throw new Error("Coupon restriction cleanup is incomplete. The coupon was not deleted; retry cleanup after reviewing the remaining mappings.");
    }
  }

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("Coupon not found.");
    const current = snapshot.data();
    if (isDeleted(current)) throw new Error("Coupon is already deleted.");
    if (current.revision !== coupon.revision) throw new Error("Coupon changed during deletion cleanup. Refresh and try again.");
    if (current.restrictionCount !== 0 || current.restrictionType !== "All Products" ||
        (current.productIds || []).length !== 0 || (current.categoryIds || []).length !== 0) {
      throw new Error("Clear all product/category assignments before deleting this coupon.");
    }
    transaction.update(ref, {
      status: "Inactive", deletedAt: serverTimestamp(), deletedBy: uid,
      updatedAt: serverTimestamp(), updatedBy: uid, revision: current.revision + 1
    });
  });
  const latest = await getDoc(ref);
  if (latest.exists()) await syncPublicCouponProjection(latest.data());
  return { couponId: ref.id, deletedAt: toIso((await getDoc(ref)).data().deletedAt) };
}

// Usage records contain customerKey, which Firestore Rules cannot redact by field.
// Keep this view intentionally empty until a trusted server reader is available.
export async function getCouponUsageHistory(couponId) {
  activeAdminUid();
  const snapshot = await getDoc(couponRef(couponId));
  if (!snapshot.exists()) throw new Error("Coupon not found.");
  return { usages: [], nextPageToken: null };
}

async function count(source) {
  return (await getCountFromServer(source)).data().count;
}

export async function getCouponSummary() {
  activeAdminUid();
  const now = Timestamp.now();
  const live = query(collection(db, COUPONS), where("deletedAt", "==", null));
  const [total, draft, active, inactive, expired] = await Promise.all([
    count(live),
    count(query(live, where("status", "==", "Draft"))),
    count(query(live, where("status", "==", "Active"), where("expiresAt", ">", now))),
    count(query(live, where("status", "==", "Inactive"))),
    count(query(live, where("status", "==", "Active"), where("expiresAt", "<=", now)))
  ]);
  return { total, draft, active, inactive, expired };
}
