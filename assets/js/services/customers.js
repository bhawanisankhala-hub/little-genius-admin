/**
 * Spark-compatible, read-only Firestore access for admin customers.
 */

import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  getCountFromServer,
  limit,
  orderBy,
  query,
  startAfter,
  where
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

import { db } from "../core/firebase.js";

const CUSTOMERS_COLLECTION = "customers";
const ORDERS_COLLECTION = "orders";
const CUSTOMER_SCAN_PAGE_SIZE = 100;
const MAX_CUSTOMER_SEARCH_SCAN = 5000;
const customerPageCursors = new Map([[1, null]]);
const customerSearchCache = new Map();
let customerCountCache = { value: null, expiresAt: 0 };
const purchaseHistoryCursors = new Map();

function formatDate(value) {
  if (!value) return null;

  let date;
  if (typeof value.toDate === "function") {
    date = value.toDate();
  } else if (value instanceof Date) {
    date = value;
  } else if (typeof value === "object") {
    const seconds = value.seconds ?? value._seconds;
    const nanoseconds = value.nanoseconds ?? value._nanoseconds ?? 0;
    if (typeof seconds !== "number") return null;
    date = new Date(seconds * 1000 + nanoseconds / 1000000);
  } else {
    date = new Date(value);
  }

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function formatCustomer(snapshot) {
  const data = snapshot.data();

  return {
    customerId: data.customerId || snapshot.id,
    name: data.name || "",
    email: data.email || "",
    phone: data.phone || "",
    totalOrders: Number(data.totalOrders || 0),
    totalSpent: Number(data.totalSpent || 0),
    createdAt: formatDate(data.createdAt),
    updatedAt: formatDate(data.updatedAt),
    lastOrderAt: formatDate(data.lastOrderAt)
  };
}

function formatPurchaseOrder(snapshot) {
  const data = snapshot.data();

  return {
    orderId: data.orderId || snapshot.id,
    customerId: data.customerId || null,
    products: Array.isArray(data.products) ? data.products : [],
    subtotal: Number(data.subtotal || 0),
    discountAmount: Number(data.discountAmount || 0),
    totalAmount: Number(data.totalAmount || 0),
    currency: data.currency || "INR",
    orderStatus: data.orderStatus || "Pending",
    paymentStatus: data.paymentStatus || "Pending",
    paymentId: data.paymentId || null,
    downloadStatus: data.downloadStatus || "Not Available",
    createdAt: formatDate(data.createdAt),
    paidAt: formatDate(data.paidAt)
  };
}

async function getCustomerTotal() {
  if (customerCountCache.value !== null && customerCountCache.expiresAt > Date.now()) {
    return customerCountCache.value;
  }
  const result = await getCountFromServer(collection(db, CUSTOMERS_COLLECTION));
  customerCountCache = { value: result.data().count, expiresAt: Date.now() + 30000 };
  return customerCountCache.value;
}

function customerMatchesSearch(customer, term) {
  return [customer.customerId, customer.name, customer.email, customer.phone]
    .some((value) => String(value).toLowerCase().includes(term));
}

function getOrCreateSearchCache(term) {
  if (!customerSearchCache.has(term)) {
    customerSearchCache.set(term, {
      matches: [], scanned: 0, cursor: null, complete: false, totalCustomers: null
    });
    while (customerSearchCache.size > 5) {
      customerSearchCache.delete(customerSearchCache.keys().next().value);
    }
  }
  return customerSearchCache.get(term);
}

async function fillSearchCache(cache, term, targetMatches) {
  if (cache.totalCustomers === null) cache.totalCustomers = await getCustomerTotal();
  while (!cache.complete && cache.scanned < MAX_CUSTOMER_SEARCH_SCAN
    && cache.matches.length < targetMatches) {
    const constraints = [
      orderBy("createdAt", "desc"), orderBy(documentId(), "desc")
    ];
    if (cache.cursor) constraints.push(startAfter(cache.cursor));
    constraints.push(limit(Math.min(CUSTOMER_SCAN_PAGE_SIZE, MAX_CUSTOMER_SEARCH_SCAN - cache.scanned)));
    const snapshot = await getDocs(query(collection(db, CUSTOMERS_COLLECTION), ...constraints));
    const scanLimit = Math.min(CUSTOMER_SCAN_PAGE_SIZE, MAX_CUSTOMER_SEARCH_SCAN - cache.scanned);
    for (const item of snapshot.docs) {
      cache.scanned += 1;
      const customer = formatCustomer(item);
      if (customerMatchesSearch(customer, term)) cache.matches.push(customer);
    }
    cache.cursor = snapshot.docs.at(-1) || cache.cursor;
    if (cache.scanned >= cache.totalCustomers || snapshot.size < scanLimit) {
      cache.complete = true;
    }
  }
}

/** Cursor-paged customer listing; substring search scans in bounded batches and reports its cap. */
export async function getCustomers({
  search = "",
  page = 1,
  pageSize = 20
} = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number(pageSize) || 20));
  const normalizedSearch = String(search).trim().toLowerCase();
  const startIndex = (safePage - 1) * safePageSize;
  const totalCustomers = await getCustomerTotal();

  if (normalizedSearch) {
    const cache = getOrCreateSearchCache(normalizedSearch);
    await fillSearchCache(cache, normalizedSearch, startIndex + safePageSize + 1);
    const customers = cache.matches.slice(startIndex, startIndex + safePageSize);
    return {
      success: true, message: "Customers retrieved successfully.",
      data: {
        customers,
        statistics: { totalCustomers },
        total: cache.complete ? cache.matches.length : null,
        page: safePage, pageSize: safePageSize,
        hasMore: cache.matches.length > startIndex + safePageSize,
        searchComplete: cache.complete,
        searchScanned: cache.scanned
      },
      error: null, code: "CUSTOMERS_FETCHED"
    };
  }

  if (!customerPageCursors.has(safePage)) {
    throw new Error("Load customer pages in order before jumping to a later page.");
  }
  const constraints = [orderBy("createdAt", "desc"), orderBy(documentId(), "desc")];
  const cursor = customerPageCursors.get(safePage);
  if (cursor) constraints.push(startAfter(cursor));
  constraints.push(limit(safePageSize + 1));
  const snapshot = await getDocs(query(collection(db, CUSTOMERS_COLLECTION), ...constraints));
  const hasMore = snapshot.docs.length > safePageSize;
  const pageDocs = snapshot.docs.slice(0, safePageSize);
  if (hasMore) customerPageCursors.set(safePage + 1, pageDocs.at(-1));
  else {
    for (const pageNumber of customerPageCursors.keys()) {
      if (pageNumber > safePage) customerPageCursors.delete(pageNumber);
    }
  }

  return {
    success: true,
    message: "Customers retrieved successfully.",
    data: {
      customers: pageDocs.map(formatCustomer),
      statistics: { totalCustomers },
      total: totalCustomers,
      page: safePage,
      pageSize: safePageSize,
      hasMore,
      searchComplete: true,
      searchScanned: 0
    },
    error: null,
    code: "CUSTOMERS_FETCHED"
  };
}

export function resetCustomerListCache() {
  customerPageCursors.clear();
  customerPageCursors.set(1, null);
  customerSearchCache.clear();
  purchaseHistoryCursors.clear();
  customerCountCache = { value: null, expiresAt: 0 };
}

/** Read one customer profile; Firestore Rules enforce admin authorization. */
export async function getCustomerDetails(customerId) {
  if (typeof customerId !== "string" || !customerId.trim() || customerId.trim().length > 100) {
    throw new Error("A valid Customer ID is required.");
  }

  const normalizedId = customerId.trim();
  const snapshot = await getDoc(doc(db, CUSTOMERS_COLLECTION, normalizedId));
  if (!snapshot.exists()) throw new Error("Customer not found.");

  return {
    success: true,
    message: "Customer details retrieved successfully.",
    data: { customer: formatCustomer(snapshot) },
    error: null,
    code: "CUSTOMER_DETAILS_FETCHED"
  };
}

/** Preserve successful-purchase filtering and the existing page response. */
export async function getCustomerPurchaseHistory(
  customerId,
  page = 1,
  pageSize = 10
) {
  if (typeof customerId !== "string" || !customerId.trim() || customerId.trim().length > 100) {
    throw new Error("A valid Customer ID is required.");
  }

  const normalizedId = customerId.trim();
  const safePage = Math.max(1, Number(page) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number(pageSize) || 10));

  const customerSnapshot = await getDoc(doc(db, CUSTOMERS_COLLECTION, normalizedId));
  if (!customerSnapshot.exists()) throw new Error("Customer not found.");

  let customerCursors = purchaseHistoryCursors.get(normalizedId);
  if (!customerCursors) {
    customerCursors = new Map([[1, null]]);
    purchaseHistoryCursors.set(normalizedId, customerCursors);
  }
  if (!customerCursors.has(safePage)) {
    throw new Error("Load purchase-history pages in order before jumping to a later page.");
  }

  const baseQuery = query(
    collection(db, ORDERS_COLLECTION),
    where("customerId", "==", normalizedId),
    where("paymentStatus", "==", "Success")
  );
  const [countSnapshot, ordersSnapshot] = await Promise.all([
    getCountFromServer(baseQuery),
    getDocs(query(
      collection(db, ORDERS_COLLECTION),
      where("customerId", "==", normalizedId),
      where("paymentStatus", "==", "Success"),
      orderBy("createdAt", "desc"),
      orderBy(documentId(), "desc"),
      ...(customerCursors.get(safePage) ? [startAfter(customerCursors.get(safePage))] : []),
      limit(safePageSize + 1)
    ))
  ]);
  const hasMore = ordersSnapshot.docs.length > safePageSize;
  const pageDocs = ordersSnapshot.docs.slice(0, safePageSize);
  if (hasMore) customerCursors.set(safePage + 1, pageDocs.at(-1));
  else {
    for (const pageNumber of customerCursors.keys()) {
      if (pageNumber > safePage) customerCursors.delete(pageNumber);
    }
  }

  return {
    success: true,
    message: "Customer purchase history retrieved successfully.",
    data: {
      orders: pageDocs.map(formatPurchaseOrder),
      total: countSnapshot.data().count,
      page: safePage,
      pageSize: safePageSize,
      hasMore
    },
    error: null,
    code: "CUSTOMER_PURCHASE_HISTORY_FETCHED"
  };
}
