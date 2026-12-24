/** Read-only customer views aggregated from the complete customer and order collections. */
import {
  collection,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

import { db } from "../core/firebase.js";

const CUSTOMERS_COLLECTION = "customers";
const ORDERS_COLLECTION = "orders";
const SCAN_PAGE_SIZE = 100;
const DATASET_CACHE_MS = 30_000;
let customerDatasetCache = { value: null, expiresAt: 0 };

function formatDate(value) {
  if (!value) return null;
  let date;
  if (typeof value.toDate === "function") date = value.toDate();
  else if (value instanceof Date) date = value;
  else if (typeof value === "object") {
    const seconds = value.seconds ?? value._seconds;
    const nanoseconds = value.nanoseconds ?? value._nanoseconds ?? 0;
    if (typeof seconds !== "number") return null;
    date = new Date(seconds * 1000 + nanoseconds / 1_000_000);
  } else date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function timestampMillis(value) {
  const formatted = formatDate(value);
  return formatted ? Date.parse(formatted) : null;
}

function normalizedEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function customerRecord(snapshot) {
  const data = snapshot.data();
  const customerId = nonEmptyString(data.customerId) || snapshot.id;
  return {
    customerId,
    sourceId: snapshot.id,
    name: nonEmptyString(data.name),
    email: normalizedEmail(data.email),
    phone: nonEmptyString(data.phone),
    createdAt: formatDate(data.createdAt),
    updatedAt: formatDate(data.updatedAt),
    lastOrderAt: formatDate(data.lastOrderAt),
    recordTime: timestampMillis(data.updatedAt) ?? timestampMillis(data.createdAt) ?? timestampMillis(data.lastOrderAt) ?? 0
  };
}

function orderRecord(snapshot) {
  const data = snapshot.data();
  const details = data.customerDetails && typeof data.customerDetails === "object" ? data.customerDetails : {};
  return {
    orderId: nonEmptyString(data.orderId) || snapshot.id,
    customerId: nonEmptyString(data.customerId),
    email: normalizedEmail(details.email ?? data.customerEmail ?? data.email),
    subtotal: Number.isFinite(Number(data.subtotal)) ? Number(data.subtotal) : 0,
    discountAmount: Number.isFinite(Number(data.discountAmount)) ? Number(data.discountAmount) : 0,
    totalAmount: Number.isFinite(Number(data.totalAmount)) ? Number(data.totalAmount) : null,
    totalPaise: Number.isSafeInteger(data.totalPaise) && data.totalPaise >= 0 ? data.totalPaise : null,
    currency: data.currency || "INR",
    orderStatus: data.orderStatus || "Pending",
    paymentStatus: data.paymentStatus || "Pending",
    refundStatus: data.refundStatus || "None",
    refundedTotalPaise: Number.isSafeInteger(data.refundedTotalPaise) ? data.refundedTotalPaise : 0,
    refundAmount: Number.isFinite(Number(data.refundAmount)) ? Number(data.refundAmount) : 0,
    paymentId: data.paymentId || null,
    downloadStatus: data.downloadStatus || "Not Available",
    createdAt: formatDate(data.createdAt),
    paidAt: formatDate(data.paidAt)
  };
}

function isQualifyingOrder(order) {
  const payment = String(order.paymentStatus).trim().toLowerCase();
  const status = String(order.orderStatus).trim().toLowerCase();
  const refund = String(order.refundStatus).trim().toLowerCase();
  return payment === "success"
    && (status === "confirmed" || status === "completed")
    && order.currency === "INR"
    && (refund === "none" || refund === "")
    && order.refundedTotalPaise <= 0
    && order.refundAmount <= 0;
}

function orderAmountPaise(order) {
  if (order.totalPaise !== null) return order.totalPaise;
  if (order.totalAmount !== null && order.totalAmount >= 0) return Math.round(order.totalAmount * 100);
  return null;
}

/** Full-collection aggregation; emailless records only join by their customerId. */
export function aggregateCustomerRecords(customerSnapshots, orderSnapshots) {
  const groupsByKey = new Map();
  const groupByCustomerId = new Map();

  for (const snapshot of customerSnapshots) {
    const record = customerRecord(snapshot);
    const key = record.email ? `email:${record.email}` : `id:${record.customerId}`;
    let group = groupsByKey.get(key);
    if (!group) {
      group = { key, email: record.email, records: [], customerIds: new Set(), ordersById: new Map() };
      groupsByKey.set(key, group);
    }
    group.records.push(record);
    group.customerIds.add(record.customerId);
    group.customerIds.add(record.sourceId);
    groupByCustomerId.set(record.customerId, group);
    groupByCustomerId.set(record.sourceId, group);
  }

  for (const snapshot of orderSnapshots) {
    const order = orderRecord(snapshot);
    const group = groupByCustomerId.get(order.customerId)
      || (order.email ? groupsByKey.get(`email:${order.email}`) : null);
    if (group) group.ordersById.set(order.orderId, order);
  }

  const groups = [...groupsByKey.values()].map((group) => {
    const latestRecord = [...group.records].sort((a, b) => b.recordTime - a.recordTime || b.sourceId.localeCompare(a.sourceId))[0];
    const latestName = [...group.records].filter((record) => record.name).sort((a, b) => b.recordTime - a.recordTime)[0];
    const latestPhone = [...group.records].filter((record) => record.phone).sort((a, b) => b.recordTime - a.recordTime)[0];
    const orders = [...group.ordersById.values()].sort((a, b) => (timestampMillis(b.createdAt) ?? 0) - (timestampMillis(a.createdAt) ?? 0));
    const qualifyingOrders = orders.filter(isQualifyingOrder);
    const paidPaise = qualifyingOrders.reduce((sum, order) => sum + (orderAmountPaise(order) ?? 0), 0);
    const dates = [
      ...group.records.map((record) => timestampMillis(record.createdAt)),
      ...orders.map((order) => timestampMillis(order.createdAt))
    ].filter((value) => value !== null);

    return {
      customerId: latestRecord.customerId,
      customerIds: [...group.customerIds],
      name: latestName?.name || "",
      email: group.email,
      phone: latestPhone?.phone || "",
      totalOrders: qualifyingOrders.length,
      totalSpent: paidPaise / 100,
      createdAt: dates.length ? new Date(Math.min(...dates)).toISOString() : null,
      updatedAt: latestRecord.updatedAt,
      lastOrderAt: orders[0]?.createdAt || latestRecord.lastOrderAt,
      orders
    };
  });

  groups.sort((a, b) => (timestampMillis(b.createdAt) ?? 0) - (timestampMillis(a.createdAt) ?? 0)
    || a.customerId.localeCompare(b.customerId));
  return groups;
}

async function scanCollection(collectionName) {
  const source = collection(db, collectionName);
  const records = [];
  let cursor = null;
  while (true) {
    const constraints = [orderBy(documentId(), "asc")];
    if (cursor) constraints.push(startAfter(cursor));
    constraints.push(limit(SCAN_PAGE_SIZE));
    const snapshot = await getDocs(query(source, ...constraints));
    records.push(...snapshot.docs);
    if (snapshot.size < SCAN_PAGE_SIZE) return records;
    cursor = snapshot.docs.at(-1);
  }
}

async function loadCustomerDataset(force = false) {
  if (!force && customerDatasetCache.value && customerDatasetCache.expiresAt > Date.now()) {
    return customerDatasetCache.value;
  }
  const [customerSnapshots, orderSnapshots] = await Promise.all([
    scanCollection(CUSTOMERS_COLLECTION),
    scanCollection(ORDERS_COLLECTION)
  ]);
  const groups = aggregateCustomerRecords(customerSnapshots, orderSnapshots);
  const byId = new Map();
  for (const group of groups) {
    byId.set(group.customerId, group);
    for (const id of group.customerIds) byId.set(id, group);
  }
  customerDatasetCache = { value: { groups, byId }, expiresAt: Date.now() + DATASET_CACHE_MS };
  return customerDatasetCache.value;
}

function customerSummary(group) {
  const { orders, customerIds, ...summary } = group;
  return summary;
}

function customerMatchesSearch(customer, term) {
  return [customer.customerId, customer.name, customer.email, customer.phone]
    .some((value) => String(value).toLowerCase().includes(term));
}

export async function getCustomers({ search = "", page = 1, pageSize = 20 } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number(pageSize) || 20));
  const normalizedSearch = String(search).trim().toLowerCase();
  const { groups } = await loadCustomerDataset();
  const matched = normalizedSearch ? groups.filter((group) => customerMatchesSearch(group, normalizedSearch)) : groups;
  const startIndex = (safePage - 1) * safePageSize;
  return {
    success: true,
    message: "Customers retrieved successfully.",
    data: {
      customers: matched.slice(startIndex, startIndex + safePageSize).map(customerSummary),
      statistics: { totalCustomers: groups.length },
      total: matched.length,
      page: safePage,
      pageSize: safePageSize,
      hasMore: startIndex + safePageSize < matched.length,
      searchComplete: true,
      searchScanned: 0
    },
    error: null,
    code: "CUSTOMERS_FETCHED"
  };
}

export function resetCustomerListCache() {
  customerDatasetCache = { value: null, expiresAt: 0 };
}

export async function getCustomerDetails(customerId) {
  if (typeof customerId !== "string" || !customerId.trim() || customerId.trim().length > 100) {
    throw new Error("A valid Customer ID is required.");
  }
  const { byId } = await loadCustomerDataset();
  const customer = byId.get(customerId.trim());
  if (!customer) throw new Error("Customer not found.");
  return {
    success: true,
    message: "Customer details retrieved successfully.",
    data: { customer: customerSummary(customer) },
    error: null,
    code: "CUSTOMER_DETAILS_FETCHED"
  };
}

export async function getCustomerPurchaseHistory(customerId, page = 1, pageSize = 10) {
  if (typeof customerId !== "string" || !customerId.trim() || customerId.trim().length > 100) {
    throw new Error("A valid Customer ID is required.");
  }
  const safePage = Math.max(1, Number(page) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number(pageSize) || 10));
  const { byId } = await loadCustomerDataset();
  const customer = byId.get(customerId.trim());
  if (!customer) throw new Error("Customer not found.");
  const startIndex = (safePage - 1) * safePageSize;
  const orders = customer.orders.slice(startIndex, startIndex + safePageSize);
  return {
    success: true,
    message: "Customer purchase history retrieved successfully.",
    data: {
      orders,
      total: customer.orders.length,
      page: safePage,
      pageSize: safePageSize,
      hasMore: startIndex + safePageSize < customer.orders.length
    },
    error: null,
    code: "CUSTOMER_PURCHASE_HISTORY_FETCHED"
  };
}
