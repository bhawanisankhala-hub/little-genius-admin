import {
  collection,
  deleteField,
  doc,
  documentId,
  getCountFromServer,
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

const CATEGORIES = "categories";
const PRODUCTS = "products";
const PUBLIC_CATEGORIES = "publicCategories";
const READ_BATCH_SIZE = 400;
const CATEGORY_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function currentAdminUid() {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("An authenticated admin session is required.");
  return uid;
}

function categoryRef(categoryId) {
  if (typeof categoryId !== "string" || !CATEGORY_ID_PATTERN.test(categoryId)) {
    throw new Error("A valid category ID is required.");
  }
  return doc(db, CATEGORIES, categoryId);
}

function normalizeCategoryInput(input) {
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const nameHi = typeof input?.nameHi === "string" ? input.nameHi.trim() : "";
  if (input?.sortOrder === "") throw new Error("Sort order must be a non-negative whole number.");
  const sortOrder = Number(input?.sortOrder);
  const status = input?.status;

  if (!name || name.length > 100) throw new Error("Enter an English category name of up to 100 characters.");
  if (nameHi.length > 100) throw new Error("Hindi category name must be 100 characters or fewer.");
  if (!Number.isSafeInteger(sortOrder) || sortOrder < 0) throw new Error("Sort order must be a non-negative whole number.");
  if (!new Set(["Active", "Inactive"]).has(status)) throw new Error("Choose Active or Inactive status.");

  return { name, nameHi, sortOrder, status };
}

function normalizedName(value) {
  return value.normalize("NFKC").trim().toLocaleLowerCase("en");
}

/** Build the strict public category shape without copying administrative fields. */
export function toPublicCategoryProjection(categoryId, category) {
  if (typeof categoryId !== "string" || !CATEGORY_ID_PATTERN.test(categoryId)) {
    throw new Error("A valid category ID is required for its public projection.");
  }
  if (!category || typeof category !== "object" || Array.isArray(category)
    || category.status !== "Active") {
    throw new Error("Only active categories can have a public projection.");
  }
  if (typeof category.name !== "string" || !category.name.trim() || category.name.length > 100) {
    throw new Error("Public category name is invalid.");
  }
  if (Object.hasOwn(category, "nameHi")
    && (typeof category.nameHi !== "string" || category.nameHi.length > 100)) {
    throw new Error("Public Hindi category name is invalid.");
  }
  if (!Number.isSafeInteger(category.sortOrder) || category.sortOrder < 0) {
    throw new Error("Public category sort order is invalid.");
  }

  const projection = { categoryId, name: category.name, sortOrder: category.sortOrder };
  if (Object.hasOwn(category, "nameHi")) projection.nameHi = category.nameHi;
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

/** Fetch categories in bounded batches; the UI filters and paginates the returned catalog. */
export async function getCategories() {
  const categories = [];
  let cursor = null;

  while (true) {
    const constraints = [orderBy(documentId()), limit(READ_BATCH_SIZE)];
    if (cursor) constraints.splice(1, 0, startAfter(cursor));
    const snapshot = await getDocs(query(collection(db, CATEGORIES), ...constraints));
    categories.push(...snapshot.docs.map((item) => ({ categoryId: item.id, ...item.data() })));
    if (snapshot.size < READ_BATCH_SIZE) return categories;
    cursor = snapshot.docs[snapshot.docs.length - 1];
  }
}

/** Read one bounded page for selectors that should not load the entire catalog. */
export async function getCategoriesPage({ cursor = null, pageSize = 50 } = {}) {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) {
    throw new Error("Category page size must be between 1 and 50.");
  }
  if (cursor && cursor.ref?.parent?.path !== CATEGORIES) {
    throw new Error("Category pagination cursor is invalid.");
  }
  const constraints = [orderBy(documentId())];
  if (cursor) constraints.push(startAfter(cursor));
  constraints.push(limit(pageSize + 1));
  const snapshot = await getDocs(query(collection(db, CATEGORIES), ...constraints));
  const docs = snapshot.docs.slice(0, pageSize);
  return {
    categories: docs.map((item) => ({ categoryId: item.id, ...item.data() })),
    hasMore: snapshot.size > pageSize,
    nextCursor: snapshot.size > pageSize ? docs[docs.length - 1] : null
  };
}

export async function getCategorySummaryCounts() {
  const base = collection(db, CATEGORIES);
  const [total, active, inactive] = await Promise.all([
    getCountFromServer(base),
    getCountFromServer(query(base, where("status", "==", "Active"))),
    getCountFromServer(query(base, where("status", "==", "Inactive")))
  ]);
  return {
    total: total.data().count,
    active: active.data().count,
    inactive: inactive.data().count
  };
}

async function findDuplicateName(name, exceptId = null) {
  const target = normalizedName(name);
  const categories = await getCategories();
  return categories.find((category) =>
    category.categoryId !== exceptId && normalizedName(category.name || "") === target
  ) || null;
}

export async function createCategory(input) {
  const uid = currentAdminUid();
  const fields = normalizeCategoryInput({ ...input, status: input?.status || "Active" });
  const duplicate = await findDuplicateName(fields.name);
  if (duplicate) throw new Error(`A category named “${duplicate.name}” already exists (case-insensitive).`);

  const ref = doc(collection(db, CATEGORIES));
  const data = {
    name: fields.name,
    ...(fields.nameHi ? { nameHi: fields.nameHi } : {}),
    status: fields.status,
    sortOrder: fields.sortOrder,
    createdAt: serverTimestamp(),
    createdBy: uid,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
    couponRestrictionCount: 0,
    couponRestrictionMutation: null
  };
  await runTransaction(db, async (transaction) => {
    transaction.set(ref, data);
    if (fields.status === "Active") {
      transaction.set(
        doc(db, PUBLIC_CATEGORIES, ref.id),
        toPublicCategoryProjection(ref.id, data)
      );
    }
  });
  return ref.id;
}

export async function updateCategory(categoryId, input) {
  const uid = currentAdminUid();
  const ref = categoryRef(categoryId);
  const fields = normalizeCategoryInput(input);
  const duplicate = await findDuplicateName(fields.name, categoryId);
  if (duplicate) throw new Error(`A category named “${duplicate.name}” already exists (case-insensitive).`);

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("Category not found.");
    const current = snapshot.data();
    if (current.couponRestrictionCount > 0 && fields.status !== "Active") {
      throw new Error("This category is assigned to one or more coupons and must remain Active until those coupon selections are removed.");
    }
    const publicRef = doc(db, PUBLIC_CATEGORIES, ref.id);
    const projectionSnapshot = await transaction.get(publicRef);
    const nextCategory = { ...current, name: fields.name, status: fields.status, sortOrder: fields.sortOrder };
    if (fields.nameHi) nextCategory.nameHi = fields.nameHi;
    else delete nextCategory.nameHi;

    transaction.update(ref, {
      name: fields.name,
      nameHi: fields.nameHi || deleteField(),
      status: fields.status,
      sortOrder: fields.sortOrder,
      updatedAt: serverTimestamp(),
      updatedBy: uid
    });
    if (fields.status === "Active") {
      transaction.set(publicRef, toPublicCategoryProjection(ref.id, nextCategory));
    } else if (projectionSnapshot.exists()) {
      transaction.delete(publicRef);
    }
  });
}

export async function setCategoryStatus(categoryId, status) {
  if (!["Active", "Inactive"].includes(status)) throw new Error("Choose Active or Inactive status.");
  const uid = currentAdminUid();
  const ref = categoryRef(categoryId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("Category not found.");
    const current = snapshot.data();
    if (current.status !== status && current.couponRestrictionCount > 0 && status !== "Active") {
      throw new Error("This category is assigned to one or more coupons and must remain Active until those coupon selections are removed.");
    }
    const publicRef = doc(db, PUBLIC_CATEGORIES, ref.id);
    const projectionSnapshot = await transaction.get(publicRef);

    if (current.status === status) {
      if (status === "Active") {
        const expectedProjection = toPublicCategoryProjection(ref.id, current);
        if (!projectionSnapshot.exists()
          || !publicProjectionMatches(projectionSnapshot.data(), expectedProjection)) {
          transaction.set(publicRef, expectedProjection);
        }
      } else if (projectionSnapshot.exists()) {
        transaction.delete(publicRef);
      }
      return;
    }

    transaction.update(ref, { status, updatedAt: serverTimestamp(), updatedBy: uid });
    if (status === "Active") {
      transaction.set(publicRef, toPublicCategoryProjection(ref.id, { ...current, status }));
    } else if (projectionSnapshot.exists()) {
      transaction.delete(publicRef);
    }
  });
}

export async function getAssignedProductCount(categoryId) {
  const source = query(collection(db, PRODUCTS), where("categoryIds", "array-contains", categoryId));
  return (await getCountFromServer(source)).data().count;
}

export async function getAssignedProductsPage(categoryId, { cursor = null, pageSize = 10 } = {}) {
  const ref = categoryRef(categoryId);
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) {
    throw new Error("Assigned product page size must be between 1 and 50.");
  }
  const constraints = [where("categoryIds", "array-contains", ref.id)];
  if (cursor) {
    if (cursor.ref?.parent?.path !== PRODUCTS) throw new Error("Product pagination cursor is invalid.");
    constraints.push(startAfter(cursor));
  }
  constraints.push(limit(pageSize + 1));
  const snapshot = await getDocs(query(collection(db, PRODUCTS), ...constraints));
  const docs = snapshot.docs.slice(0, pageSize);
  return {
    products: docs.map((item) => ({ productId: item.id, ...item.data() })),
    hasMore: snapshot.docs.length > pageSize,
    nextCursor: snapshot.docs.length > pageSize ? docs[docs.length - 1] : null
  };
}

export async function getCategoriesByIds(categoryIds) {
  const ids = [...new Set(categoryIds.filter((id) => typeof id === "string" && CATEGORY_ID_PATTERN.test(id)))];
  const categories = new Map();
  for (let offset = 0; offset < ids.length; offset += 30) {
    const chunk = ids.slice(offset, offset + 30);
    if (!chunk.length) continue;
    const snapshot = await getDocs(query(collection(db, CATEGORIES), where(documentId(), "in", chunk)));
    snapshot.docs.forEach((item) => categories.set(item.id, { categoryId: item.id, ...item.data() }));
  }
  return categories;
}
