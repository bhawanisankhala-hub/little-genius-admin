/**
 * LITTLE GENIUS ADMIN PANEL
 * DASHBOARD DATA SERVICE
 */

import {
  collection,
  count,
  getAggregateFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  sum,
  where
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

import { db } from "../core/firebase.js";

const INDIA_TIME_ZONE = "Asia/Kolkata";
const MAX_TREND_DOCUMENTS = 5000;
const MAX_COUNT_PROBE = MAX_TREND_DOCUMENTS + 1;
const TREND_DAYS = 90;

let successfulOrderCache = null;
let trendOrderCache = null;

/** Resolve preset/custom dates as Asia/Kolkata calendar boundaries. */
export function getDashboardDateBounds(range, customDates = null) {
  const today = getIndiaDateKey(new Date());
  let startDay = null;
  let endDayExclusive = null;

  switch (range) {
    case "today":
      startDay = today;
      endDayExclusive = shiftDateKey(today, 1);
      break;
    case "yesterday":
      startDay = shiftDateKey(today, -1);
      endDayExclusive = today;
      break;
    case "7days":
      startDay = shiftDateKey(today, -6);
      endDayExclusive = shiftDateKey(today, 1);
      break;
    case "30days":
      startDay = shiftDateKey(today, -29);
      endDayExclusive = shiftDateKey(today, 1);
      break;
    case "thisMonth":
      startDay = `${today.slice(0, 7)}-01`;
      endDayExclusive = shiftDateKey(today, 1);
      break;
    case "lastMonth": {
      const currentMonthStart = `${today.slice(0, 7)}-01`;
      startDay = shiftDateKey(currentMonthStart, -1);
      endDayExclusive = currentMonthStart;
      break;
    }
    case "thisYear":
      startDay = `${today.slice(0, 4)}-01-01`;
      endDayExclusive = shiftDateKey(today, 1);
      break;
    case "allTime":
      break;
    case "custom":
      if (!isDateKey(customDates?.start) || !isDateKey(customDates?.end)) {
        throw new Error("Choose a valid start and end date.");
      }
      if (customDates.start > customDates.end) {
        throw new Error("Start date cannot be later than end date.");
      }
      startDay = customDates.start;
      endDayExclusive = shiftDateKey(customDates.end, 1);
      break;
    default:
      throw new Error("Choose a valid date range.");
  }

  return {
    startDay,
    endDayExclusive,
    startAt: startDay ? indiaMidnight(startDay) : null,
    endAt: endDayExclusive ? indiaMidnight(endDayExclusive) : null,
    key: `${startDay || "beginning"}:${endDayExclusive || "future"}`
  };
}

/** Date-filtered revenue, order, and payment metrics. */
export async function getDashboardDateMetrics(bounds) {
  const orderCollection = collection(db, "orders");
  const revenueQuery = makeWindowQuery(
    orderCollection,
    "paidAt",
    bounds,
    [where("paymentStatus", "==", "Success")]
  );
  const successfulPaymentQuery = makeWindowQuery(
    orderCollection,
    "paidAt",
    bounds,
    [where("paymentStatus", "==", "Success")]
  );
  const totalOrdersQuery = makeWindowQuery(orderCollection, "createdAt", bounds);
  const pendingQuery = makeWindowQuery(
    orderCollection,
    "createdAt",
    bounds,
    [where("paymentStatus", "==", "Pending")]
  );
  const failedQuery = makeWindowQuery(
    orderCollection,
    "createdAt",
    bounds,
    [where("paymentStatus", "==", "Failed")]
  );

  const [revenue, successfulPayments, totalOrders, pendingPayments, failedPayments] =
    await Promise.all([
      readSum(revenueQuery, "totalAmount"),
      readCount(successfulPaymentQuery),
      readCount(totalOrdersQuery),
      readCount(pendingQuery),
      readCount(failedQuery)
    ]);

  return {
    totalRevenue: revenue,
    successfulPayments,
    totalOrders,
    pendingPayments,
    failedPayments
  };
}

/** Revenue for the current Asia/Kolkata calendar day, independent of filters. */
export async function getDashboardTodayRevenue() {
  const bounds = getDashboardDateBounds("today");
  const todayRevenueQuery = makeWindowQuery(
    collection(db, "orders"),
    "paidAt",
    bounds,
    [where("paymentStatus", "==", "Success")]
  );

  return readSum(todayRevenueQuery, "totalAmount");
}

/** Overall customer count. */
export async function getDashboardCustomerCount() {
  return readCount(collection(db, "customers"));
}

/**
 * Overall product counts without relying on deletedAt being present or null.
 * Existing order logic treats any present, non-null deletedAt as deleted.
 */
export async function getDashboardProductCounts() {
  const products = collection(db, "products");
  const deletedProducts = query(products, where("deletedAt", ">", null));
  const publishedProducts = query(
    products,
    where("status", "==", "Published")
  );
  const deletedPublishedProducts = query(
    products,
    where("status", "==", "Published"),
    where("deletedAt", ">", null)
  );

  const [allCount, deletedCount, publishedCount, deletedPublishedCount] =
    await Promise.all([
      readCount(products),
      readCount(deletedProducts),
      readCount(publishedProducts),
      readCount(deletedPublishedProducts)
    ]);

  const totalProducts = Math.max(0, allCount - deletedCount);
  const activeProducts = Math.max(0, publishedCount - deletedPublishedCount);

  return {
    totalProducts,
    activeProducts,
    inactiveProducts: Math.max(0, totalProducts - activeProducts)
  };
}

/** Daily trend series for the selected period, with each document query capped. */
export async function getDashboardChartData(bounds) {
  const chartBounds = getTrendBounds(bounds);
  const successfulOrdersPromise = getCappedOrderSnapshots(
    "success",
    chartBounds,
    "paidAt"
  );
  const allOrdersPromise = getCappedOrderSnapshots(
    "all",
    chartBounds,
    "createdAt"
  );

  const [successfulResult, allResult] = await Promise.all([
    successfulOrdersPromise,
    allOrdersPromise
  ]);

  if (successfulResult.tooMany || allResult.tooMany) {
    return {
      tooMany: true,
      startDay: chartBounds.startDay,
      endDayExclusive: chartBounds.endDayExclusive
    };
  }

  const successOrders = successfulResult.orders;
  const allOrders = allResult.orders;

  if (successOrders.some((order) => !order.paidAt || !Number.isFinite(order.totalAmount))) {
    return { invalidData: true };
  }
  if (allOrders.some((order) => !order.createdAt)) {
    return { invalidData: true };
  }

  const days = listDateKeys(chartBounds.startDay, chartBounds.endDayExclusive);
  const revenueByDay = new Map(days.map((day) => [day, 0]));
  const ordersByDay = new Map(days.map((day) => [day, 0]));

  successOrders.forEach((order) => {
    const day = getIndiaDateKey(order.paidAt);
    if (revenueByDay.has(day)) {
      revenueByDay.set(day, revenueByDay.get(day) + order.totalAmount);
    }
  });

  allOrders.forEach((order) => {
    const day = getIndiaDateKey(order.createdAt);
    if (ordersByDay.has(day)) {
      ordersByDay.set(day, ordersByDay.get(day) + 1);
    }
  });

  return {
    tooMany: false,
    empty: successOrders.length === 0 && allOrders.length === 0,
    startDay: chartBounds.startDay,
    endDayExclusive: chartBounds.endDayExclusive,
    days: days.map((day) => ({
      day,
      revenue: revenueByDay.get(day),
      orders: ordersByDay.get(day)
    }))
  };
}

/** Top products ranked from successful order product snapshots in the range. */
export async function getDashboardTopProducts(bounds) {
  const result = await getCappedOrderSnapshots("success", bounds, "paidAt");
  if (result.tooMany) return { tooMany: true, products: [] };

  if (result.orders.length === 0) {
    return { empty: true, products: [] };
  }

  const totals = new Map();

  for (const order of result.orders) {
    if (!Array.isArray(order.products) || order.products.length === 0) {
      return { invalidData: true, products: [] };
    }

    for (const item of order.products) {
      if (
        typeof item.productId !== "string" ||
        !item.productId.trim() ||
        typeof item.quantity !== "number" ||
        !Number.isFinite(item.quantity) ||
        item.quantity <= 0 ||
        typeof item.totalPrice !== "number" ||
        !Number.isFinite(item.totalPrice)
      ) {
        return { invalidData: true, products: [] };
      }

      const productId = item.productId;
      const current = totals.get(productId) || {
        productId,
        name: item.name || productId,
        quantity: 0,
        revenue: 0
      };
      current.quantity += item.quantity;
      current.revenue += item.totalPrice;
      totals.set(productId, current);
    }
  }

  const products = [...totals.values()]
    .sort((a, b) => b.revenue - a.revenue || b.quantity - a.quantity)
    .slice(0, 5);

  return { empty: products.length === 0, products };
}

/** Latest five orders. Only fields required by the two Dashboard lists escape this service. */
export async function getDashboardLatestOrders() {
  const latestQuery = query(
    collection(db, "orders"),
    orderBy("createdAt", "desc"),
    limit(5)
  );
  const snapshot = await getDocs(latestQuery);

  return snapshot.docs.map((document) => {
    const data = document.data();
    const customer = data.customerDetails || {};

    return {
      orderId: data.orderId || document.id,
      customerName: typeof customer.name === "string" ? customer.name : "",
      products: Array.isArray(data.products)
        ? data.products.map((item) => ({
            name: typeof item.name === "string" ? item.name : "",
            quantity: Number(item.quantity) || 0
          }))
        : [],
      totalAmount: Number(data.totalAmount) || 0,
      currency: data.currency || "INR",
      paymentStatus: data.paymentStatus || "Pending",
      createdAt: asDate(data.createdAt)
    };
  });
}

async function getCappedOrderSnapshots(kind, bounds, dateField) {
  const cache = kind === "success" ? successfulOrderCache : trendOrderCache;
  const cacheKey = `${kind}:${bounds.key}:${dateField}`;
  if (cache?.key === cacheKey) return cache.promise;

  const constraints = [];
  if (kind === "success") {
    constraints.push(where("paymentStatus", "==", "Success"));
  }
  if (bounds.startAt) constraints.push(where(dateField, ">=", bounds.startAt));
  if (bounds.endAt) constraints.push(where(dateField, "<", bounds.endAt));

  const orders = collection(db, "orders");
  const probeQuery = query(orders, ...constraints, limit(MAX_COUNT_PROBE));
  const promise = readCount(probeQuery).then(async (matchingCount) => {
    if (matchingCount > MAX_TREND_DOCUMENTS) {
      return { tooMany: true, orders: [] };
    }

    const dataQuery = query(orders, ...constraints, limit(MAX_TREND_DOCUMENTS));
    const snapshot = await getDocs(dataQuery);
    return {
      tooMany: false,
      orders: snapshot.docs.map((document) => {
        const data = document.data();
        return {
          totalAmount: data.totalAmount,
          paidAt: asDate(data.paidAt),
          createdAt: asDate(data.createdAt),
          products: Array.isArray(data.products) ? data.products : null
        };
      })
    };
  });

  const entry = { key: cacheKey, promise };
  if (kind === "success") successfulOrderCache = entry;
  else trendOrderCache = entry;

  promise.then(
    () => clearSnapshotCache(kind, entry),
    () => clearSnapshotCache(kind, entry)
  );

  return promise;
}

function clearSnapshotCache(kind, entry) {
  if (kind === "success" && successfulOrderCache === entry) {
    successfulOrderCache = null;
  }
  if (kind !== "success" && trendOrderCache === entry) {
    trendOrderCache = null;
  }
}

function makeWindowQuery(reference, dateField, bounds, extraConstraints = []) {
  const constraints = [...extraConstraints];
  if (bounds.startAt) constraints.push(where(dateField, ">=", bounds.startAt));
  if (bounds.endAt) constraints.push(where(dateField, "<", bounds.endAt));
  return query(reference, ...constraints);
}

async function readCount(queryOrCollection) {
  const result = await getAggregateFromServer(queryOrCollection, {
    value: count()
  });
  return result.data().value || 0;
}

async function readSum(queryOrCollection, field) {
  const result = await getAggregateFromServer(queryOrCollection, {
    value: sum(field)
  });
  return result.data().value || 0;
}

function getTrendBounds(selectedBounds) {
  const today = getIndiaDateKey(new Date());
  const endDayExclusive = selectedBounds.endDayExclusive || shiftDateKey(today, 1);
  const latestStart = shiftDateKey(endDayExclusive, -TREND_DAYS);
  const startDay = selectedBounds.startDay && selectedBounds.startDay > latestStart
    ? selectedBounds.startDay
    : latestStart;

  return {
    startDay,
    endDayExclusive,
    startAt: indiaMidnight(startDay),
    endAt: indiaMidnight(endDayExclusive),
    key: `${startDay}:${endDayExclusive}`
  };
}

function listDateKeys(startDay, endDayExclusive) {
  const dates = [];
  for (let day = startDay; day < endDayExclusive; day = shiftDateKey(day, 1)) {
    dates.push(day);
  }
  return dates;
}

function getIndiaDateKey(value) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: INDIA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function indiaMidnight(dateKey) {
  return new Date(`${dateKey}T00:00:00+05:30`);
}

function shiftDateKey(dateKey, amount) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function isDateKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function asDate(value) {
  if (value instanceof Date) return value;
  if (value && typeof value.toDate === "function") return value.toDate();
  return null;
}
