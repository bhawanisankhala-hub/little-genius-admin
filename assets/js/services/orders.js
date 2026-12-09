/**
 * Spark-compatible, read-only Firestore access for admin orders.
 */

import {
  Timestamp,
  collection,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

import { db } from "../core/firebase.js";

const ORDERS_COLLECTION = "orders";
const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 20;
const PAYMENT_PAGE_SIZES = new Set([10, 20, 50]);
const INDIA_OFFSET = "+05:30";

const ALLOWED_STATUSES = {
  orderStatus: new Set(["Pending", "Confirmed", "Completed", "Cancelled"]),
  paymentStatus: new Set(["Pending", "Success", "Failed"]),
  downloadStatus: new Set([
    "Not Available",
    "Available",
    "Partially Downloaded",
    "Fully Downloaded",
    "Expired"
  ])
};

const ALLOWED_SORT_FIELDS = new Set(["createdAt", "totalAmount", "orderId"]);
const PAYMENT_STATUSES = ["Pending", "Success", "Failed"];
const PAYMENT_SORT_FIELDS = new Set(["createdAt", "totalAmount", "orderId"]);

function validateDateKey(value) {
  if (!value) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("Enter valid start and end dates.");
  }

  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error("Enter valid start and end dates.");
  }

  return value;
}

function addCalendarDay(dateKey) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function makeDateBounds(filters) {
  const startDate = validateDateKey(filters.startDate);
  const endDate = validateDateKey(filters.endDate);

  if (startDate && endDate && startDate > endDate) {
    throw new Error("Start date cannot be after end date.");
  }

  return {
    startKey: startDate,
    endKeyExclusive: endDate ? addCalendarDay(endDate) : null,
    startAt: startDate
      ? Timestamp.fromDate(new Date(`${startDate}T00:00:00${INDIA_OFFSET}`))
      : null,
    endAt: endDate
      ? Timestamp.fromDate(
          new Date(`${addCalendarDay(endDate)}T00:00:00${INDIA_OFFSET}`)
        )
      : null
  };
}

function normalizeDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value.toDate === "function") {
    const date = value.toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeOrder(snapshot) {
  const data = snapshot.data();
  return {
    ...data,
    orderId: typeof data.orderId === "string" && data.orderId
      ? data.orderId
      : snapshot.id,
    createdAt: normalizeDate(data.createdAt),
    updatedAt: normalizeDate(data.updatedAt),
    paidAt: normalizeDate(data.paidAt)
  };
}

function validateFilters(filters = {}) {
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) {
    throw new Error("Invalid order filters.");
  }

  const supportedFields = new Set([
    ...Object.keys(ALLOWED_STATUSES),
    "productId",
    "startDate",
    "endDate"
  ]);
  if (Object.keys(filters).some((field) => !supportedFields.has(field))) {
    throw new Error("Unsupported order filter.");
  }

  for (const [field, allowedValues] of Object.entries(ALLOWED_STATUSES)) {
    if (filters[field] && !allowedValues.has(filters[field])) {
      throw new Error(`Invalid ${field} filter.`);
    }
  }

  if (filters.productId !== undefined && typeof filters.productId !== "string") {
    throw new Error("Invalid product ID filter.");
  }
  const productId = typeof filters.productId === "string"
    ? filters.productId.trim()
    : "";
  if (productId.length > 150) {
    throw new Error("Product ID is too long.");
  }

  const bounds = makeDateBounds(filters);
  return { bounds, productId };
}

function hasQueryFilters(filters, productId) {
  return Boolean(
    filters.orderStatus ||
    filters.paymentStatus ||
    filters.downloadStatus ||
    productId ||
    filters.startDate ||
    filters.endDate
  );
}

function buildConstraints(filters, productId, bounds) {
  const constraints = [];
  for (const field of ["orderStatus", "paymentStatus", "downloadStatus"]) {
    if (filters[field]) constraints.push(where(field, "==", filters[field]));
  }
  if (productId) constraints.push(where("productIds", "array-contains", productId));
  if (bounds.startAt) constraints.push(where("createdAt", ">=", bounds.startAt));
  if (bounds.endAt) constraints.push(where("createdAt", "<", bounds.endAt));
  return constraints;
}

function matchesExactOrder(order, filters, productId, bounds) {
  if (filters.orderStatus && order.orderStatus !== filters.orderStatus) return false;
  if (filters.paymentStatus && order.paymentStatus !== filters.paymentStatus) return false;
  if (filters.downloadStatus && order.downloadStatus !== filters.downloadStatus) return false;

  if (productId) {
    const ids = Array.isArray(order.productIds)
      ? order.productIds
      : (Array.isArray(order.products)
        ? order.products.filter((item) => item && typeof item === "object").map((item) => item.productId)
        : []);
    if (!ids.includes(productId)) return false;
  }

  if (bounds.startAt || bounds.endAt) {
    const createdAt = normalizeDate(order.createdAt);
    if (!createdAt) return false;
    if (bounds.startAt && createdAt < bounds.startAt.toDate()) return false;
    if (bounds.endAt && createdAt >= bounds.endAt.toDate()) return false;
  }

  return true;
}

/** Exact document-ID lookup; filter checks are applied to this one document only. */
export async function getOrderById(orderId, filters = {}) {
  if (
    typeof orderId !== "string" ||
    !orderId.trim() ||
    orderId.trim().length > 100 ||
    orderId.includes("/")
  ) {
    throw new Error("A valid Order ID is required.");
  }

  const { bounds, productId } = validateFilters(filters);
  const snapshot = await getDoc(doc(db, ORDERS_COLLECTION, orderId.trim()));
  if (!snapshot.exists()) return null;

  const order = normalizeOrder(snapshot);
  return matchesExactOrder(order, filters, productId, bounds) ? order : null;
}

/** Retrieve one order using its Firestore document ID. */
export async function getOrderDetails(orderId) {
  return getOrderById(orderId);
}

/**
 * Read one bounded page of orders. Alternate sorts are limited to unfiltered
 * collection views; filtered views use createdAt as the required first order.
 */
export async function getOrdersPage({
  search = "",
  filters = {},
  sortBy = "createdAt",
  sortDirection = "desc",
  pageSize = PAGE_SIZE,
  cursor = null
} = {}) {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw new Error(`Page size must be between 1 and ${MAX_PAGE_SIZE}.`);
  }
  if (!ALLOWED_SORT_FIELDS.has(sortBy)) throw new Error("Unsupported sorting field.");
  if (!["asc", "desc"].includes(sortDirection)) throw new Error("Invalid sort direction.");

  if (typeof search !== "string") throw new Error("Order ID search must be text.");
  const normalizedSearch = search.trim();
  if (normalizedSearch.length > 100 || normalizedSearch.includes("/")) {
    throw new Error("Enter a valid exact Order ID.");
  }

  const { bounds, productId } = validateFilters(filters);
  if (normalizedSearch) {
    const order = await getOrderById(normalizedSearch, filters);
    return { orders: order ? [order] : [], hasMore: false, nextCursor: null };
  }

  const filtered = hasQueryFilters(filters, productId);
  if (filtered && sortBy !== "createdAt") {
    throw new Error("Filtered orders must be sorted by order date.");
  }

  const constraints = buildConstraints(filters, productId, bounds);
  if (sortBy === "orderId") {
    // The source schema uses the document ID as its Order ID. This also safely
    // orders legacy documents whose optional orderId field is absent.
    constraints.push(orderBy(documentId(), sortDirection));
  } else {
    constraints.push(orderBy(sortBy, sortDirection));
  }
  if (cursor) constraints.push(startAfter(cursor));
  constraints.push(limit(pageSize + 1));

  const snapshot = await getDocs(query(collection(db, ORDERS_COLLECTION), ...constraints));
  const pageDocuments = snapshot.docs.slice(0, pageSize);
  return {
    orders: pageDocuments.map(normalizeOrder),
    hasMore: snapshot.docs.length > pageSize,
    nextCursor: snapshot.docs.length > pageSize
      ? pageDocuments[pageDocuments.length - 1]
      : null
  };
}

/** Read one bounded payment-focused page from the existing order documents. */
export async function getPaymentOrdersPage({
  search = "",
  status = "All",
  sortBy = "createdAt",
  sortDirection = "desc",
  pageSize = PAGE_SIZE,
  cursor = null
} = {}) {
  if (!PAYMENT_PAGE_SIZES.has(pageSize)) {
    throw new Error("Payment page size must be 10, 20 or 50.");
  }
  if (status !== "All" && !PAYMENT_STATUSES.includes(status)) {
    throw new Error("Unsupported payment status filter.");
  }
  if (!PAYMENT_SORT_FIELDS.has(sortBy)) throw new Error("Unsupported payment sort field.");
  if (sortDirection !== "asc" && sortDirection !== "desc") {
    throw new Error("Invalid payment sort direction.");
  }
  if (cursor && cursor.ref?.parent?.path !== ORDERS_COLLECTION) {
    throw new Error("Payment pagination cursor is invalid.");
  }
  if (typeof search !== "string" || search.trim().length > 100 || search.includes("/")) {
    throw new Error("Enter a valid exact Order ID.");
  }

  const normalizedSearch = search.trim();
  if (normalizedSearch) {
    const order = await getOrderById(normalizedSearch);
    const matchesStatus = status === "All" || order?.paymentStatus === status;
    return {
      orders: order && PAYMENT_STATUSES.includes(order.paymentStatus) && matchesStatus ? [order] : [],
      hasMore: false,
      nextCursor: null
    };
  }

  const constraints = status === "All"
    ? [where("paymentStatus", "in", PAYMENT_STATUSES)]
    : [where("paymentStatus", "==", status)];
  constraints.push(orderBy(sortBy === "orderId" ? documentId() : sortBy, sortDirection));
  if (cursor) constraints.push(startAfter(cursor));
  constraints.push(limit(pageSize + 1));

  const snapshot = await getDocs(query(collection(db, ORDERS_COLLECTION), ...constraints));
  const pageDocuments = snapshot.docs.slice(0, pageSize);
  return {
    orders: pageDocuments.map(normalizeOrder),
    hasMore: snapshot.docs.length > pageSize,
    nextCursor: snapshot.docs.length > pageSize
      ? pageDocuments[pageDocuments.length - 1]
      : null
  };
}

/** Aggregate payment counts from current order status fields, without downloading orders. */
export async function getPaymentSummaryCounts() {
  const orders = collection(db, ORDERS_COLLECTION);
  const counts = await Promise.all(PAYMENT_STATUSES.map(async (status) => {
    const snapshot = await getCountFromServer(query(orders, where("paymentStatus", "==", status)));
    return snapshot.data().count;
  }));

  return {
    total: counts.reduce((sum, count) => sum + count, 0),
    pending: counts[0],
    success: counts[1],
    failed: counts[2]
  };
}
