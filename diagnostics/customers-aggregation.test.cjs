"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

function makeHarness(customers, orders) {
  const sourcePath = path.join("assets", "js/services/customers.js");
  const source = fs.readFileSync(sourcePath, "utf8")
    .replace(/^import[\s\S]*?;\s*/gm, "")
    .replace(/export function /g, "function ")
    .replace(/export async function /g, "async function ")
    + "\nglobalThis.__api = { aggregateCustomerRecords, getCustomers, getCustomerDetails, getCustomerPurchaseHistory, resetCustomerListCache };";
  const data = { customers, orders };
  const context = {
    db: {},
    Date, Map, Set, Math, Number, String, Promise,
    collection: (_db, name) => ({ name }),
    doc: (_db, collectionName, id) => ({ collectionName, id }),
    documentId: () => "__name__",
    orderBy: (field, direction) => ({ type: "orderBy", field, direction }),
    startAfter: (cursor) => ({ type: "startAfter", id: cursor.id }),
    limit: (value) => ({ type: "limit", value }),
    query: (source, ...constraints) => ({ source, constraints }),
    getDocs: async (query) => {
      const limitValue = query.constraints.find((item) => item.type === "limit").value;
      const cursor = query.constraints.find((item) => item.type === "startAfter")?.id;
      const records = data[query.source.name].slice().sort((a, b) => a.id.localeCompare(b.id));
      const start = cursor ? records.findIndex((item) => item.id === cursor) + 1 : 0;
      const docs = records.slice(start, start + limitValue);
      return { docs, size: docs.length };
    }
  };
  vm.runInNewContext(source, context, { filename: sourcePath });
  return context.__api;
}

const snap = (id, value) => ({ id, data: () => value });
const customer = (id, email, overrides = {}) => snap(id, {
  customerId: id, name: "Parent", email, phone: "", createdAt: new Date("2025-01-01T00:00:00Z"),
  updatedAt: new Date("2025-01-01T00:00:00Z"), ...overrides
});
const order = (id, customerId, overrides = {}) => snap(id, {
  orderId: id, customerId, currency: "INR", paymentStatus: "Success", orderStatus: "Confirmed",
  totalAmount: 100, createdAt: new Date("2025-02-01T00:00:00Z"), ...overrides
});

test("same email with case and whitespace differences forms one customer", async () => {
  const api = makeHarness([
    customer("cus-a", " Parent@Example.com "),
    customer("cus-b", "parent@example.COM", { name: "Newest name", phone: "+91 123", updatedAt: new Date("2025-03-01T00:00:00Z") })
  ], [order("order-a", "cus-a"), order("order-b", "cus-b", { totalAmount: 250 })]);

  const result = await api.getCustomers({ pageSize: 20 });
  assert.equal(result.data.total, 1);
  assert.equal(result.data.customers.length, 1);
  assert.equal(result.data.customers[0].email, "parent@example.com");
  assert.equal(result.data.customers[0].name, "Newest name");
  assert.equal(result.data.customers[0].phone, "+91 123");
  assert.equal(result.data.customers[0].totalOrders, 2);
  assert.equal(result.data.customers[0].totalSpent, 350);
});

test("total orders and spend exclude pending, failed, cancelled and refunded orders", () => {
  const api = makeHarness([], []);
  const row = api.aggregateCustomerRecords([customer("cus-a", "a@example.com")], [
    order("paid-1", "cus-a", { totalAmount: 100 }),
    order("pending", "cus-a", { paymentStatus: "Pending", totalAmount: 200 }),
    order("failed", "cus-a", { paymentStatus: "Failed", totalAmount: 300 }),
    order("cancelled", "cus-a", { orderStatus: "Cancelled", totalAmount: 400 }),
    order("refunded", "cus-a", { refundStatus: "Completed", refundedTotalPaise: 10000, totalAmount: 500 })
  ])[0];
  assert.equal(row.totalOrders, 1);
  assert.equal(row.totalSpent, 100);
});

test("earliest customer or associated order date becomes Joined On", () => {
  const api = makeHarness([], []);
  const result = api.aggregateCustomerRecords([
    customer("cus-new", "a@example.com", { createdAt: new Date("2025-05-01T00:00:00Z") }),
    customer("cus-old", "A@example.com", { createdAt: new Date("2025-03-01T00:00:00Z") })
  ], [order("order-earliest", "cus-new", { createdAt: new Date("2025-02-01T00:00:00Z") })]);
  assert.equal(result[0].createdAt, "2025-02-01T00:00:00.000Z");
});

test("different emails and emailless customer IDs remain separate", () => {
  const api = makeHarness([
    customer("cus-a", "a@example.com"), customer("cus-b", "b@example.com"),
    customer("cus-no-email-a", ""), customer("cus-no-email-b", "   ")
  ], []);
  const result = api.aggregateCustomerRecords([
    customer("cus-a", "a@example.com"), customer("cus-b", "b@example.com"),
    customer("cus-no-email-a", ""), customer("cus-no-email-b", "   ")
  ], []);
  assert.equal(result.length, 4);
  assert.deepEqual(Array.from(result.filter((row) => !row.email), (row) => row.customerId).sort(), ["cus-no-email-a", "cus-no-email-b"]);
});

test("view details and purchase history resolve every ID in the email group", async () => {
  const api = makeHarness([
    customer("cus-a", "same@example.com"), customer("cus-b", "SAME@example.com")
  ], [order("order-a", "cus-a"), order("order-b", "cus-b", { totalAmount: 250 }), order("order-c", "cus-a", { paymentStatus: "Pending" })]);
  const details = await api.getCustomerDetails("cus-a");
  const history = await api.getCustomerPurchaseHistory(details.data.customer.customerId, 1, 20);
  assert.equal(details.data.customer.totalOrders, 2);
  assert.equal(details.data.customer.totalSpent, 350);
  assert.deepEqual(Array.from(history.data.orders, (item) => item.orderId).sort(), ["order-a", "order-b", "order-c"]);
  assert.equal(history.data.total, 3);
});

test("pagination happens after whole-dataset grouping and does not split duplicates across pages", async () => {
  const customers = [];
  const orders = [];
  for (let i = 0; i < 105; i++) {
    customers.push(customer(`cus-${String(i).padStart(3, "0")}`, `u${i}@example.com`));
    orders.push(order(`order-${String(i).padStart(3, "0")}`, `cus-${String(i).padStart(3, "0")}`));
  }
  customers.push(customer("cus-duplicate", " U0@EXAMPLE.com "));
  orders.push(order("order-duplicate", "cus-duplicate", { totalAmount: 25 }));
  const api = makeHarness(customers, orders);
  const pages = [];
  for (let page = 1; ; page++) {
    const result = await api.getCustomers({ page, pageSize: 10 });
    pages.push(result.data);
    if (!result.data.hasMore) break;
  }
  const first = pages[0];
  const second = pages[1];
  const allRows = pages.flatMap((page) => page.customers);
  assert.equal(first.total, 105);
  assert.equal(first.customers.length, 10);
  assert.equal(second.customers.length, 10);
  assert.equal(allRows.length, 105);
  assert.equal(new Set(allRows.map((row) => row.email)).size, 105);
  const groupedCustomer = allRows.find((row) => row.email === "u0@example.com");
  assert.ok(groupedCustomer);
  assert.equal(groupedCustomer.totalOrders, 2);
  assert.equal(groupedCustomer.totalSpent, 125);
});

test("both Admin Panel copies use the same customer aggregation service", () => {
  assert.equal(
    fs.readFileSync("assets/js/services/customers.js", "utf8"),
    fs.readFileSync("../admin-panel/assets/js/services/customers.js", "utf8")
  );
});
