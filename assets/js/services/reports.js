/**
 * Read-only reporting data from the existing orders and customers records.
 * All order scans are cursor-paged and scoped to the selected event date.
 */
import {
  collection,
  documentId,
  getCountFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import { db } from "../core/firebase.js";
import { getDashboardDateBounds } from "./dashboard.js";

const PAGE_SIZE = 300;
const CACHE_LIMIT = 3;
const caches = new Map();
const reportQueryErrors = new WeakMap();
const PAYMENT_METHODS = new Set(["UPI", "Card", "Netbanking"]);

export function getReportsQueryErrorDetails(error) {
  return error && typeof error === "object" ? reportQueryErrors.get(error) || null : null;
}

export function getReportsBounds(range, customDates) {
  return getDashboardDateBounds(range, customDates);
}

export function getPreviousReportsBounds(bounds) {
  if (!bounds?.startDay || !bounds?.endDayExclusive) return null;
  const duration = Math.round((utcDay(bounds.endDayExclusive) - utcDay(bounds.startDay)) / 86400000);
  if (!Number.isInteger(duration) || duration < 1) return null;
  const previousStart = shiftDate(bounds.startDay, -duration);
  const previousEnd = shiftDate(bounds.startDay, -1);
  return getDashboardDateBounds("custom", { start: previousStart, end: previousEnd });
}

export async function getReportsDataset(bounds, { refresh = false } = {}) {
  const previous = getPreviousReportsBounds(bounds);
  const key = `${bounds.key}|${previous?.key || "no-previous"}`;
  if (refresh) caches.delete(key);
  if (caches.has(key)) return caches.get(key);

  const pending = (async () => {
    const currentPromise = readPeriod(bounds);
    const previousPromise = previous ? readPeriod(previous) : Promise.resolve(null);
    const [current, prior, totalCustomers, latestCustomers] = await Promise.all([
      currentPromise,
      previousPromise,
      readCustomerCount(),
      readLatestCustomers()
    ]);
    return {
      current,
      previous: prior,
      totalCustomers,
      latestCustomers
    };
  })();

  caches.set(key, pending);
  while (caches.size > CACHE_LIMIT) caches.delete(caches.keys().next().value);
  try {
    return await pending;
  } catch (error) {
    if (caches.get(key) === pending) caches.delete(key);
    throw error;
  }
}

async function readPeriod(bounds) {
  const ordersPromise = scanOrders("createdAt", bounds);
  const paidOrdersPromise = bounds.startAt || bounds.endAt
    ? scanOrders("paidAt", bounds)
    : ordersPromise;
  const [orders, paidOrders, customers] = await Promise.all([
    ordersPromise,
    paidOrdersPromise,
    scanCustomers(bounds)
  ]);
  return { orders, paidOrders, customers, newCustomers: customers.length, bounds };
}

async function scanOrders(dateField, bounds) {
  const source = collection(db, "orders");
  const constraints = [];
  const filters = [];
  if (bounds.startAt) {
    constraints.push(where(dateField, ">=", bounds.startAt));
    filters.push({ field: dateField, operator: ">=", value: formatQueryBound(bounds.startAt) });
  }
  if (bounds.endAt) {
    constraints.push(where(dateField, "<", bounds.endAt));
    filters.push({ field: dateField, operator: "<", value: formatQueryBound(bounds.endAt) });
  }
  const orderingField = bounds.startAt || bounds.endAt ? dateField : "__name__";
  constraints.push(orderBy(orderingField === "__name__" ? documentId() : orderingField, "desc"));

  const result = new Map();
  let cursor = null;
  let page = 0;
  while (true) {
    page++;
    const pageConstraints = [...constraints];
    if (cursor) pageConstraints.push(startAfter(cursor));
    pageConstraints.push(limit(PAGE_SIZE));
    const snapshot = await runReportQuery({
      name: `reports.orders.${dateField}.${bounds.key}.page-${page}`,
      collection: "orders",
      filters,
      orderBy: [{ field: orderingField, direction: "desc" }],
      limit: PAGE_SIZE,
      cursor: page > 1 ? "startAfter previous page" : null
    }, () => getDocs(query(source, ...pageConstraints)));
    if (!snapshot.docs.length) break;
    for (const docSnapshot of snapshot.docs) {
      // orders/_system stores order counters, not an order.
      if (docSnapshot.id !== "_system") result.set(docSnapshot.id, normalizeOrder(docSnapshot));
    }
    if (snapshot.docs.length < PAGE_SIZE) break;
    cursor = snapshot.docs[snapshot.docs.length - 1];
  }
  return [...result.values()];
}

async function readCustomerCount() {
  const result = await runReportQuery({
    name: "reports.customers.total-count",
    collection: "customers",
    filters: [],
    orderBy: [],
    aggregation: "count"
  }, () => getCountFromServer(collection(db, "customers")));
  return result.data().count;
}

async function scanCustomers(bounds) {
  const source = collection(db, "customers");
  const constraints = [];
  const filters = [];
  if (bounds.startAt) {
    constraints.push(where("createdAt", ">=", bounds.startAt));
    filters.push({ field: "createdAt", operator: ">=", value: formatQueryBound(bounds.startAt) });
  }
  if (bounds.endAt) {
    constraints.push(where("createdAt", "<", bounds.endAt));
    filters.push({ field: "createdAt", operator: "<", value: formatQueryBound(bounds.endAt) });
  }
  const hasDateBounds = Boolean(bounds.startAt || bounds.endAt);
  const orderingField = hasDateBounds ? "createdAt" : null;
  if (orderingField) constraints.push(orderBy(orderingField, "desc"));
  const result = [];
  let cursor = null;
  let page = 0;
  while (true) {
    page++;
    const pageConstraints = [...constraints];
    if (cursor) pageConstraints.push(startAfter(cursor));
    pageConstraints.push(limit(PAGE_SIZE));
    const snapshot = await runReportQuery({
      name: `reports.customers.records.${bounds.key}.page-${page}`,
      collection: "customers",
      filters,
      orderBy: orderingField ? [{ field: orderingField, direction: "desc" }] : [],
      implicitOrdering: orderingField ? null : "__name__ ASC (Firestore default)",
      limit: PAGE_SIZE,
      cursor: page > 1 ? "startAfter previous page" : null
    }, () => getDocs(query(source, ...pageConstraints)));
    if (!snapshot.docs.length) break;
    for (const docSnapshot of snapshot.docs) {
      const data = docSnapshot.data();
      result.push({
        id: docSnapshot.id,
        name: text(data.name),
        email: text(data.email),
        createdAt: asDate(data.createdAt),
        totalOrders: finiteNumber(data.totalOrders),
        totalSpent: finiteNumber(data.totalSpent)
      });
    }
    if (snapshot.docs.length < PAGE_SIZE) break;
    cursor = snapshot.docs[snapshot.docs.length - 1];
  }
  return result;
}

async function readLatestCustomers() {
  const snapshot = await runReportQuery({
    name: "reports.customers.latest-records",
    collection: "customers",
    filters: [],
    orderBy: [{ field: "createdAt", direction: "desc" }],
    limit: 5
  }, () => getDocs(query(
    collection(db, "customers"),
    orderBy("createdAt", "desc"),
    limit(5)
  )));
  return snapshot.docs.map((item) => {
    const data = item.data();
    return {
      id: item.id,
      name: text(data.name),
      email: text(data.email),
      createdAt: asDate(data.createdAt)
    };
  });
}

async function runReportQuery(details, request) {
  try {
    return await request();
  } catch (error) {
    const queryDetails = { ...details };
    if (error && typeof error === "object") reportQueryErrors.set(error, queryDetails);
    console.error("Reports Firestore request failed", {
      ...queryDetails,
      code: typeof error?.code === "string" ? error.code : "unknown-error",
      message: typeof error?.message === "string" ? error.message : "No Firebase error message was provided."
    });
    throw error;
  }
}

function formatQueryBound(value) {
  const date = value instanceof Date ? value : value?.toDate?.();
  return date instanceof Date && Number.isFinite(date.getTime()) ? date.toISOString() : String(value);
}

function normalizeOrder(snapshot) {
  const data = snapshot.data();
  const customer = data.customerDetails && typeof data.customerDetails === "object"
    ? data.customerDetails
    : {};
  return {
    id: snapshot.id,
    orderId: text(data.orderId) || snapshot.id,
    paymentId: text(data.paymentId),
    customerId: text(data.customerId),
    customerName: text(customer.name),
    customerEmail: text(customer.email),
    orderDate: asDate(data.createdAt),
    paidAt: asDate(data.paidAt),
    orderStatus: text(data.orderStatus) || "Unknown",
    paymentStatus: text(data.paymentStatus) || "Unknown",
    paymentMethod: PAYMENT_METHODS.has(data.paymentMethod) ? data.paymentMethod : "",
    amount: finiteNumber(data.totalAmount),
    currency: text(data.currency),
    items: Array.isArray(data.products) ? data.products.map((item) => ({
      productId: text(item?.productId),
      name: text(item?.name),
      quantity: finiteNumber(item?.quantity),
      sellingPrice: finiteNumber(item?.sellingPrice),
      totalPrice: finiteNumber(item?.totalPrice)
    })) : null
  };
}

function asDate(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (value && typeof value.toDate === "function") {
    const date = value.toDate();
    return date instanceof Date && Number.isFinite(date.getTime()) ? date : null;
  }
  return null;
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value) {
  return typeof value === "string" ? value : "";
}

function utcDay(dateKey) {
  return new Date(`${dateKey}T00:00:00Z`).getTime();
}

function shiftDate(dateKey, amount) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}
