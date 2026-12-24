"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const category = { categoryId: "cat-1", name: "Shapes", nameHi: "आकार", status: "Active", sortOrder: 1 };

function loadService({ user = { uid: "admin-1" }, apiFailure = null, snapshots = null } = {}) {
  const sourcePath = path.join("assets", "js/services/categories.js");
  const source = fs.readFileSync(sourcePath, "utf8")
    .replace(/^import[\s\S]*?;\s*/gm, "")
    .replace(/export async function /g, "async function ")
    .replace(/export function /g, "function ")
    + "\nglobalThis.__api = { deleteCategory, getCategories, getCategorySummaryCounts };";
  const calls = [];
  const context = {
    auth: { currentUser: user }, db: {},
    collection: (_db, name) => ({ name }),
    doc: (_db, name, id) => ({ id, collection: name }),
    documentId: () => "__name__",
    orderBy: (...args) => ({ type: "orderBy", args }),
    limit: (value) => ({ type: "limit", value }),
    startAfter: (snapshot) => ({ type: "startAfter", id: snapshot.id }),
    query: (sourceRef, ...constraints) => ({ sourceRef, constraints }),
    getDocs: async () => ({ docs: snapshots || [], size: snapshots?.length || 0 }),
    apiAt: async (...args) => {
      calls.push(args);
      if (apiFailure) throw apiFailure;
      return { id: "cat-1" };
    }
  };
  vm.runInNewContext(source, context, { filename: sourcePath });
  return { api: context.__api, calls };
}

function loadModule({ deleteFailure = null, confirm = true } = {}) {
  const sourcePath = path.join("assets", "js/modules/categories/categories.js");
  const source = fs.readFileSync(sourcePath, "utf8")
    .replace(/^import[\s\S]*?;\s*/gm, "")
    .replace(/export async function /g, "async function ")
    .replace(/export function /g, "function ")
    + "\nglobalThis.__renderCategories = renderCategories;";
  const nodes = new Map();
  const node = () => ({ hidden: false, disabled: false, textContent: "", innerHTML: "", value: "", querySelector: () => node() });
  const body = node();
  nodes.set("[data-categories-body]", body);
  const form = node();
  form.elements = { name: { value: "", focus() {} }, nameHi: { value: "" }, sortOrder: { value: "0" }, status: { value: "Active" } };
  form.reset = () => {};
  nodes.set("[data-form]", form);
  const page = { querySelector(selector) { if (selector === "[data-form]") return form; if (!nodes.has(selector)) nodes.set(selector, node()); return nodes.get(selector); } };
  const root = { innerHTML: "", querySelector: () => page, contains: () => true };
  const events = [], calls = { delete: 0, load: 0 };
  const context = {
    document: { getElementById: () => root },
    window: { confirm: (message) => { events.push(message); return confirm; } },
    notify: { success: (...args) => events.push(["success", ...args]), error: (...args) => events.push(["error", ...args]) },
    createCategory: async () => {},
    deleteCategory: async () => { calls.delete++; if (deleteFailure) throw deleteFailure; },
    getCategories: async () => { calls.load++; return calls.delete ? [] : [category]; },
    getCategorySummaryCounts: async (items) => ({ total: items.length, active: 1, inactive: 0 }),
    setCategoryStatus: async () => {}, updateCategory: async () => {},
    navigate() {}, Date, Intl, Number, String, Math
  };
  vm.runInNewContext(source, context, { filename: sourcePath });
  return { render: context.__renderCategories, page, body, events, calls };
}

test("category delete calls the existing Worker soft-delete endpoint", async () => {
  const { api, calls } = loadService();
  await api.deleteCategory("cat-1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "https://little-genius-delivery-production.bhawanisankhala346.workers.dev");
  assert.equal(calls[0][1], "/admin/categories/cat-1");
  assert.equal(calls[0][2].method, "DELETE");
  assert.equal(JSON.stringify(calls[0][2].body), "{}");
});

test("direct category deletion rejects a missing signed-in user", async () => {
  const { api, calls } = loadService({ user: null });
  await assert.rejects(api.deleteCategory("cat-1"), /authenticated admin session/i);
  assert.equal(calls.length, 0);
});

test("deleted categories are omitted from list and summary counts", async () => {
  const snapshots = [
    { id: "cat-1", data: () => category },
    { id: "cat-deleted", data: () => ({ ...category, categoryId: "cat-deleted", deletedAt: new Date() }) }
  ];
  const { api } = loadService({ snapshots });
  const live = await api.getCategories();
  assert.deepEqual(Array.from(live, (item) => item.categoryId), ["cat-1"]);
  const counts = await api.getCategorySummaryCounts(live);
  assert.equal(counts.total, 1);
  assert.equal(counts.active, 1);
  assert.equal(counts.inactive, 0);
});

test("row actions render Edit, status action, Delete in the required order", async () => {
  const harness = loadModule();
  await harness.render();
  const edit = harness.body.innerHTML.indexOf("data-edit=\"cat-1\"");
  const status = harness.body.innerHTML.indexOf("data-status=\"cat-1\"");
  const remove = harness.body.innerHTML.indexOf("data-delete=\"cat-1\"");
  assert.ok(edit >= 0 && edit < status && status < remove);
  assert.match(harness.body.innerHTML, />Delete<\/button>/);
});

test("Delete confirms with the category name, invokes service, notifies and reloads", async () => {
  const harness = loadModule();
  await harness.render();
  const button = { dataset: { delete: "cat-1" }, disabled: false };
  await harness.body.onclick({ target: { closest: (selector) => selector === "[data-delete]" ? button : null } });
  assert.match(harness.events[0], /Shapes/);
  assert.match(harness.events[0], /coupon restrictions.*cleared automatically.*reassign products/i);
  assert.equal(harness.calls.delete, 1);
  assert.equal(harness.calls.load, 2);
  assert.equal(harness.events[1][0], "success");
  const feedback = harness.page.querySelector("[data-category-action-feedback]");
  assert.equal(feedback.hidden, false);
  assert.match(feedback.textContent, /Category “Shapes” deleted/);
  assert.doesNotMatch(harness.body.innerHTML, /data-delete="cat-1"/);
});

test("assigned-product rejection shows a clear message and preserves the row", async () => {
  const harness = loadModule({ deleteFailure: new Error("Reassign products first.") });
  await harness.render();
  const button = { dataset: { delete: "cat-1" }, disabled: false };
  await harness.body.onclick({ target: { closest: (selector) => selector === "[data-delete]" ? button : null } });
  assert.equal(harness.calls.load, 1);
  assert.equal(button.disabled, false);
  const errorNotice = harness.events.find((event) => Array.isArray(event) && event[0] === "error");
  assert.match(errorNotice[2], /assigned products.*reassign/i);
  const feedback = harness.page.querySelector("[data-category-action-feedback]");
  assert.equal(feedback.hidden, false);
  assert.match(feedback.textContent, /assigned products.*reassign/i);
  assert.match(harness.body.innerHTML, /data-delete="cat-1"/);
});

test("Worker validation errors are shown in the category page", async () => {
  const harness = loadModule({ deleteFailure: new Error("Invalid admin request.") });
  await harness.render();
  const button = { dataset: { delete: "cat-1" }, disabled: false };
  await harness.body.onclick({ target: { closest: (selector) => selector === "[data-delete]" ? button : null } });
  const feedback = harness.page.querySelector("[data-category-action-feedback]");
  assert.equal(feedback.hidden, false);
  assert.equal(feedback.textContent, "Invalid admin request.");
  assert.equal(button.disabled, false);
  assert.match(harness.body.innerHTML, /data-delete="cat-1"/);
});

test("cancelled confirmation makes no delete call", async () => {
  const harness = loadModule({ confirm: false });
  await harness.render();
  const button = { dataset: { delete: "cat-1" }, disabled: false };
  await harness.body.onclick({ target: { closest: (selector) => selector === "[data-delete]" ? button : null } });
  assert.equal(harness.calls.delete, 0);
  assert.equal(harness.calls.load, 1);
});

test("both Admin Panel category implementations are identical", () => {
  for (const relativePath of ["assets/js/services/categories.js", "assets/js/modules/categories/categories.js"]) {
    assert.equal(fs.readFileSync(relativePath, "utf8"), fs.readFileSync(path.join("..", "admin-panel", relativePath), "utf8"));
  }
});

test("GitHub Pages entry point and every local module or asset path resolve", () => {
  const html = fs.readFileSync("index.html", "utf8");
  assert.match(html, /<script\s+type="module"\s+src="\.\/assets\/js\/startup\.js"/);
  const shellPaths = [...html.matchAll(/(?:src|href)="(\.\/[^"#?]+)"/g)].map((match) => match[1]);
  for (const relative of shellPaths) assert.ok(fs.existsSync(path.join(".", relative)), `Missing shell asset: ${relative}`);

  const jsRoot = path.join("assets", "js");
  const files = [];
  function collect(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) collect(target);
      else if (entry.isFile() && entry.name.endsWith(".js")) files.push(target);
    }
  }
  collect(jsRoot);
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    const imports = /(?:from\s*|import\s*\(?\s*)["']([^"']+)["']/g;
    for (const match of source.matchAll(imports)) {
      if (!match[1].startsWith(".")) continue;
      const target = path.resolve(path.dirname(file), match[1]);
      assert.ok(fs.existsSync(target), `Missing module import ${match[1]} in ${file}`);
    }
  }
  assert.match(fs.readFileSync(path.join(jsRoot, "app.js"), "utf8"), /modules\/categories\/categories\.js/);
});
