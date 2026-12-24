import {
  collection, deleteField, doc, documentId, getDoc, getDocs,
  limit, orderBy, query, runTransaction, serverTimestamp, startAfter
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import { auth, db } from "../core/firebase.js";
import { apiAt } from "./worker-api.js";

const CATEGORIES = "categories";
const PUBLIC_CATEGORIES = "publicCategories";
const CATEGORY_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const CATEGORIES_ADMIN_WORKER = "https://little-genius-delivery-production.bhawanisankhala346.workers.dev";

function requireAdmin() {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("An authenticated admin session is required.");
  return uid;
}

function categoryRef(id) {
  if (typeof id !== "string" || !CATEGORY_ID_PATTERN.test(id)) throw new Error("A valid category ID is required.");
  return doc(db, CATEGORIES, id);
}

function publicCategoryRef(id) {
  return doc(db, PUBLIC_CATEGORIES, id);
}

function publicCategoryDocument(id, category) {
  return {
    categoryId: id,
    name: category.name,
    ...(category.nameHi ? { nameHi: category.nameHi } : {}),
    sortOrder: category.sortOrder,
    status: "Active"
  };
}

function normalize(input) {
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const nameHi = typeof input?.nameHi === "string" ? input.nameHi.trim() : "";
  const sortOrder = input?.sortOrder === "" ? NaN : Number(input?.sortOrder);
  const status = input?.status;
  if (!name || name.length > 100) throw new Error("Enter an English category name of up to 100 characters.");
  if (nameHi.length > 100) throw new Error("Hindi category name must be 100 characters or fewer.");
  if (!Number.isSafeInteger(sortOrder) || sortOrder < 0) throw new Error("Sort order must be a non-negative whole number.");
  if (!new Set(["Active", "Inactive"]).has(status)) throw new Error("Choose Active or Inactive status.");
  return { name, nameHi, sortOrder, status };
}

const normalizedName = (value) => value.normalize("NFKC").trim().toLocaleLowerCase("en");

export async function getCategories() {
  const categories = [];
  let cursor = null;
  while (true) {
    const constraints = [orderBy(documentId()), limit(400)];
    if (cursor) constraints.splice(1, 0, startAfter(cursor));
    let snapshot;
    try {
      snapshot = await getDocs(query(collection(db, CATEGORIES), ...constraints));
    } catch (error) {
      console.error("[Categories] Firestore read failed", {
        operation: "category list query",
        path: CATEGORIES,
        constraints: [
          { orderBy: "__name__", direction: "asc" },
          ...(cursor ? [{ startAfter: cursor.id }] : []),
          { limit: 400 }
        ],
        uid: auth.currentUser?.uid || null,
        authenticated: Boolean(auth.currentUser),
        errorCode: error?.code || "unknown",
        errorMessage: error?.message || String(error)
      });
      error.productOperation = "category list query";
      error.productPath = CATEGORIES;
      throw error;
    }
    categories.push(...snapshot.docs
      .map((item) => ({ categoryId: item.id, ...item.data() }))
      .filter((item) => !item.deletedAt));
    if (snapshot.size < 400) return categories;
    cursor = snapshot.docs.at(-1);
  }
}

export async function getCategorySummaryCounts(categories = null) {
  const records = Array.isArray(categories) ? categories : await getCategories();
  return {
    total: records.length,
    active: records.filter((item) => item.status === "Active").length,
    inactive: records.filter((item) => item.status === "Inactive").length
  };
}

/** Soft-delete an unreferenced category through the existing admin Worker. */
export async function deleteCategory(categoryId) {
  const id = categoryRef(categoryId).id;
  requireAdmin();
  await apiAt(CATEGORIES_ADMIN_WORKER, `/admin/categories/${id}`, { method: "DELETE", body: {} });
}

async function assertUniqueName(name, exceptId = null) {
  const existing = (await getCategories()).find((item) => item.categoryId !== exceptId && normalizedName(item.name || "") === normalizedName(name));
  if (existing) throw new Error(`A category named “${existing.name}” already exists (case-insensitive).`);
}

export async function createCategory(input) {
  const uid = requireAdmin();
  const fields = normalize({ ...input, status: input?.status || "Active" });
  await assertUniqueName(fields.name);
  const ref = doc(collection(db, CATEGORIES));
  await runTransaction(db, async (transaction) => {
    transaction.set(ref, {
      name: fields.name,
      ...(fields.nameHi ? { nameHi: fields.nameHi } : {}),
      status: fields.status,
      sortOrder: fields.sortOrder,
      createdAt: serverTimestamp(), createdBy: uid,
      updatedAt: serverTimestamp(), updatedBy: uid
    });
    if (fields.status === "Active") {
      transaction.set(publicCategoryRef(ref.id), publicCategoryDocument(ref.id, fields));
    }
  });
  return ref.id;
}

export async function updateCategory(categoryId, input) {
  const uid = requireAdmin();
  const ref = categoryRef(categoryId);
  const fields = normalize(input);
  await assertUniqueName(fields.name, categoryId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("Category not found.");
    const current = snapshot.data();
    if (fields.status !== current.status && (current.couponRestrictionCount || 0) > 0) {
      throw new Error("Remove this category from coupon restrictions before changing its status.");
    }
    transaction.update(ref, {
      name: fields.name, nameHi: fields.nameHi || deleteField(), status: fields.status,
      sortOrder: fields.sortOrder, updatedAt: serverTimestamp(), updatedBy: uid
    });
    const publicRef = publicCategoryRef(categoryId);
    if (fields.status === "Active") {
      transaction.set(publicRef, publicCategoryDocument(categoryId, fields));
    } else {
      transaction.delete(publicRef);
    }
  });
}

export async function setCategoryStatus(categoryId, status) {
  if (!["Active", "Inactive"].includes(status)) throw new Error("Choose Active or Inactive status.");
  const uid = requireAdmin();
  const ref = categoryRef(categoryId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("Category not found.");
    const current = snapshot.data();
    if (current.status !== status && (current.couponRestrictionCount || 0) > 0) {
      throw new Error("Remove this category from coupon restrictions before changing its status.");
    }
    if (current.status !== status) {
      transaction.update(ref, { status, updatedAt: serverTimestamp(), updatedBy: uid });
    }
    const publicRef = publicCategoryRef(categoryId);
    if (status === "Active") {
      transaction.set(publicRef, publicCategoryDocument(categoryId, current));
    } else {
      transaction.delete(publicRef);
    }
  });
}

export async function getCategoriesPage({ cursor = null, pageSize = 50 } = {}) {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) throw new Error("Category page size must be between 1 and 50.");
  if (cursor && cursor.ref?.parent?.path !== CATEGORIES) throw new Error("Category pagination cursor is invalid.");
  const constraints = [orderBy(documentId())];
  if (cursor) constraints.push(startAfter(cursor));
  constraints.push(limit(pageSize + 1));
  const snapshot = await getDocs(query(collection(db, CATEGORIES), ...constraints));
  const docs = snapshot.docs.slice(0, pageSize);
  return { categories: docs.map((item) => ({ categoryId: item.id, ...item.data() })), hasMore: snapshot.size > pageSize, nextCursor: snapshot.size > pageSize ? docs.at(-1) : null };
}

export async function getCategoriesByIds(ids) {
  requireAdmin();
  if (!Array.isArray(ids) || ids.length > 50 || ids.some((id) => typeof id !== "string" || !CATEGORY_ID_PATTERN.test(id))) {
    throw new Error("Category IDs must be a list of at most 50 valid document IDs.");
  }
  if (new Set(ids).size !== ids.length) throw new Error("Category IDs cannot contain duplicates.");
  const snapshots = await Promise.all(ids.map((id) => getDoc(categoryRef(id))));
  return new Map(snapshots
    .filter((snapshot) => snapshot.exists())
    .map((snapshot) => [snapshot.id, { categoryId: snapshot.id, ...snapshot.data() }]));
}
