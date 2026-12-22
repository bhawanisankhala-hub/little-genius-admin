import {
  collection, doc, documentId, getCountFromServer, getDoc, getDocs, limit, orderBy,
  query, runTransaction, serverTimestamp, startAfter, where
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import { auth, db } from "../core/firebase.js";
import { AGE_GROUPS, normalizeProductInput, normalizeProductSearchTerm, normalizeSlug, validateForPublish } from "./product-validation.js";

const PRODUCTS = "products";
const SLUGS = "productSlugs";
const PUBLIC = "publicProducts";
const PRIVATE_FILES = "productPrivateFiles";
const CATEGORIES = "categories";
const ADMIN_USERS = "adminUsers";
const PAGE_SIZES = new Set([10, 20, 50, 100]);
const SORT_FIELDS = Object.freeze({ updated: "updatedAt", created: "createdAt", name: "nameLower", price: "price", category: "categoryId", status: "status" });

function uid() {
  const value = auth.currentUser?.uid;
  if (!value) throw new Error("Your administrator session is no longer available.");
  return value;
}

function logReadFailure(operation, path, constraints, error) {
  const currentUser = auth.currentUser;
  const details = {
    operation,
    path,
    constraints,
    uid: currentUser?.uid || null,
    authenticated: Boolean(currentUser),
    errorCode: error?.code || "unknown",
    errorMessage: error?.message || String(error)
  };
  console.error("[Products] Firestore read failed", details);
  const reported = new Error(details.errorMessage);
  reported.code = error?.code || "unknown";
  reported.productOperation = operation;
  reported.productPath = path;
  reported.productConstraints = constraints;
  return reported;
}

async function runRead(operation, path, constraints, read) {
  try {
    return await read();
  } catch (error) {
    throw logReadFailure(operation, path, constraints, error);
  }
}

/** Confirm the current client session and its self-readable active admin profile. */
export async function verifyProductAdminAccess() {
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    const error = new Error("Your admin sign-in is unavailable. Sign in again and retry.");
    error.code = "products/auth-unavailable";
    error.productOperation = "admin authentication check";
    throw error;
  }
  const path = `${ADMIN_USERS}/${currentUser.uid}`;
  const profile = await runRead("admin authorization profile read", path, [], () =>
    getDoc(doc(db, ADMIN_USERS, currentUser.uid))
  );
  if (!profile.exists() || profile.data().status !== "active" || profile.data().role !== "admin") {
    const error = new Error("This account does not have an active admin profile.");
    error.code = "products/admin-authorization";
    error.productOperation = "admin authorization profile read";
    error.productPath = path;
    throw error;
  }
  return currentUser.uid;
}

function validId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,150}$/.test(value)) throw new Error("This product has an invalid ID.");
  return value;
}

function productRef(id) { return doc(db, PRODUCTS, validId(id)); }
function slugRef(slug) { return doc(db, SLUGS, slug); }
function privateRef(id) { return doc(db, PRIVATE_FILES, id); }
function publicRef(id) { return doc(db, PUBLIC, id); }

function productDocument(fields, status, metadata) {
  return {
    name: fields.name,
    nameLower: fields.name.normalize("NFKC").toLocaleLowerCase("und"),
    slug: fields.slug,
    shortDescription: fields.shortDescription,
    description: fields.description,
    price: fields.price,
    currency: "INR",
    mainImage: fields.mainImage,
    previewImageUrls: fields.previewImageUrls,
    categoryId: fields.categoryId,
    ageGroups: fields.ageGroups,
    learningObjectives: fields.learningObjectives,
    includedContent: fields.includedContent,
    seoTitle: fields.seoTitle,
    seoDescription: fields.seoDescription,
    searchTokens: fields.searchTokens,
    status,
    createdAt: metadata.createdAt,
    createdBy: metadata.createdBy,
    updatedAt: metadata.updatedAt,
    updatedBy: metadata.updatedBy,
    publishedAt: metadata.publishedAt,
    publishedBy: metadata.publishedBy,
    schemaVersion: 1,
    ...(Object.hasOwn(metadata, "couponRestrictionCount") ? { couponRestrictionCount: metadata.couponRestrictionCount } : {}),
    ...(Object.hasOwn(metadata, "couponRestrictionMutation") ? { couponRestrictionMutation: metadata.couponRestrictionMutation } : {})
  };
}

function couponRestrictionMetadata(product) {
  if (!product) return {};
  return {
    ...(Object.hasOwn(product, "couponRestrictionCount") ? { couponRestrictionCount: product.couponRestrictionCount } : {}),
    ...(Object.hasOwn(product, "couponRestrictionMutation") ? { couponRestrictionMutation: product.couponRestrictionMutation } : {})
  };
}

function projection(id, product, publishedAt = product.publishedAt) {
  return {
    productId: id,
    name: product.name,
    slug: product.slug,
    shortDescription: product.shortDescription,
    description: product.description,
    price: product.price,
    currency: "INR",
    mainImage: product.mainImage,
    previewImageUrls: product.previewImageUrls,
    categoryId: product.categoryId,
    ageGroups: product.ageGroups,
    learningObjectives: product.learningObjectives,
    includedContent: product.includedContent,
    seoTitle: product.seoTitle,
    seoDescription: product.seoDescription,
    status: "Published",
    publishedAt
  };
}

function slugRecord(id, actor) {
  return { productId: id, createdAt: serverTimestamp(), createdBy: actor };
}

function privateDocument(driveFileId, prior, actor) {
  return {
    ...(driveFileId ? { driveFileId } : {}),
    ...(prior?.pdfUrl ? { pdfUrl: prior.pdfUrl } : {}),
    createdAt: prior?.createdAt || serverTimestamp(),
    createdBy: prior?.createdBy || actor,
    updatedAt: serverTimestamp(),
    updatedBy: actor
  };
}

function asProduct(snapshot, privateData = null) {
  return { ...snapshot.data(), productId: snapshot.id, driveFileId: privateData?.driveFileId || "", hasLegacyPdfUrl: Boolean(privateData?.pdfUrl) };
}

function timestampsEqual(left, right) {
  if (left === right) return true;
  if (!left || !right) return false;
  if (typeof left.isEqual === "function") return left.isEqual(right);
  return left.seconds === right.seconds && left.nanoseconds === right.nanoseconds;
}

function assertExpectedVersion(current, expectedUpdatedAt) {
  if (expectedUpdatedAt && !timestampsEqual(current.updatedAt, expectedUpdatedAt)) {
    const error = new Error("This product changed in another session. Reload it before saving.");
    error.code = "product/concurrent-update";
    throw error;
  }
}

async function readSlugSnapshots(transaction, oldSlug, nextSlug) {
  const oldRef = oldSlug ? slugRef(oldSlug) : null;
  const nextRef = nextSlug ? slugRef(nextSlug) : null;
  if (oldSlug && oldSlug === nextSlug) {
    const snapshot = await transaction.get(oldRef);
    return { oldRef, nextRef, oldSnapshot: snapshot, nextSnapshot: snapshot };
  }
  const [oldSnapshot, nextSnapshot] = await Promise.all([
    oldRef ? transaction.get(oldRef) : Promise.resolve(null),
    nextRef ? transaction.get(nextRef) : Promise.resolve(null)
  ]);
  return { oldRef, nextRef, oldSnapshot, nextSnapshot };
}

function validateSlugOwnership(id, oldSlug, nextSlug, records) {
  if (oldSlug && (!records.oldSnapshot?.exists() || records.oldSnapshot.data().productId !== id)) {
    throw new Error("This product's slug ownership record is missing or inconsistent. No changes were made.");
  }
  if (nextSlug && records.nextSnapshot?.exists() && records.nextSnapshot.data().productId !== id) {
    const error = new Error("That slug is already in use. Choose another slug.");
    error.code = "product/slug-conflict";
    throw error;
  }
}

function stageSlugChanges(transaction, id, actor, oldSlug, nextSlug, records) {
  if (oldSlug === nextSlug) return;
  if (nextSlug) transaction.set(records.nextRef, slugRecord(id, actor));
  if (oldSlug) transaction.delete(records.oldRef);
}

function stagePrivateFile(transaction, id, actor, driveFileId, priorSnapshot) {
  const prior = priorSnapshot?.exists() ? priorSnapshot.data() : null;
  if (driveFileId) transaction.set(privateRef(id), privateDocument(driveFileId, prior, actor));
  else if (prior?.pdfUrl) transaction.set(privateRef(id), privateDocument("", prior, actor));
  else if (priorSnapshot?.exists()) transaction.delete(privateRef(id));
}

function logProductTransactionPlan(operation, actor, reads, writes) {
  console.info("[Products] Transaction plan", {
    operation,
    uid: actor,
    reads,
    writes
  });
}

function logProductTransactionFailure(operation, actor, reads, writes, error) {
  console.error("[Products] Transaction failed", {
    operation,
    uid: actor,
    attemptedReads: reads,
    plannedWrites: writes,
    errorCode: error?.code || "unknown",
    errorMessage: error?.message || String(error)
  });
}

function editableFrom(product) {
  return {
    name: product.name,
    slug: product.slug,
    shortDescription: product.shortDescription,
    description: product.description,
    price: product.price,
    mainImage: product.mainImage,
    previewImageUrls: product.previewImageUrls,
    categoryId: product.categoryId,
    ageGroups: product.ageGroups,
    learningObjectives: product.learningObjectives,
    includedContent: product.includedContent,
    seoTitle: product.seoTitle,
    seoDescription: product.seoDescription,
    driveFileId: product.driveFileId || ""
  };
}

/** Create a Hidden product. Blank content is valid; optional entered URLs are still validated. */
export async function createHiddenProduct(input = {}) {
  const actor = uid();
  const fields = normalizeProductInput(input);
  const ref = doc(collection(db, PRODUCTS));
  const registry = fields.slug ? slugRef(fields.slug) : null;
  await runTransaction(db, async (transaction) => {
    const [productSnapshot, slugSnapshot] = await Promise.all([
      transaction.get(ref),
      registry ? transaction.get(registry) : Promise.resolve(null)
    ]);
    if (productSnapshot.exists()) throw new Error("Generated product ID is already in use. Retry the save.");
    if (slugSnapshot?.exists()) {
      const error = new Error("That slug is already in use. Choose another slug.");
      error.code = "product/slug-conflict";
      throw error;
    }
    const now = serverTimestamp();
    transaction.set(ref, productDocument(fields, "Hidden", {
      createdAt: now, createdBy: actor, updatedAt: now, updatedBy: actor,
      publishedAt: null, publishedBy: null
    }));
    if (registry) transaction.set(registry, slugRecord(ref.id, actor));
    if (fields.driveFileId) transaction.set(privateRef(ref.id), privateDocument(fields.driveFileId, null, actor));
  });
  return ref.id;
}

/** Create a Published product or publish/update an existing product atomically. */
export async function publishProduct(productId, input, expectedUpdatedAt = null) {
  const actor = uid();
  const fields = normalizeProductInput(input);
  validateForPublish(fields);
  const isNew = productId == null;
  const target = isNew ? doc(collection(db, PRODUCTS)) : productRef(productId);
  const id = target.id;
  const pdf = privateRef(id);
  let reads = [];
  let writes = [];
  try {
    await runTransaction(db, async (transaction) => {
      reads = [{ path: target.path, purpose: isNew ? "confirm generated product ID is unused" : "read Hidden product and preserve creation metadata" }];
      writes = [];
      const currentSnapshot = await transaction.get(target);
      if (!isNew && !currentSnapshot.exists()) throw new Error("Product not found. It may have been deleted.");
      if (isNew && currentSnapshot.exists()) throw new Error("Generated product ID is already in use. Retry publishing.");
      const current = currentSnapshot.exists() ? currentSnapshot.data() : null;
      if (current) assertExpectedVersion(current, expectedUpdatedAt);

      const oldSlug = current?.slug || "";
      if (oldSlug) reads.push({ path: slugRef(oldSlug).path, purpose: "verify existing slug ownership" });
      if (fields.slug && fields.slug !== oldSlug) reads.push({ path: slugRef(fields.slug).path, purpose: "check requested slug availability" });
      const categoryRef = doc(db, CATEGORIES, fields.categoryId);
      reads.push({ path: categoryRef.path, purpose: "verify the selected category is active" });
      reads.push({ path: pdf.path, purpose: "read existing admin-only file metadata" });
      const ownership = await readSlugSnapshots(transaction, oldSlug, fields.slug);
      const [categorySnapshot, pdfSnapshot] = await Promise.all([
        transaction.get(categoryRef),
        current ? transaction.get(pdf) : Promise.resolve(null)
      ]);
      validateSlugOwnership(id, oldSlug, fields.slug, ownership);
      if (!categorySnapshot.exists() || categorySnapshot.data().status !== "Active") {
        const error = new Error("Choose an active category before publishing.");
        error.fieldErrors = { categoryId: error.message };
        throw error;
      }

      const publishedAt = serverTimestamp();
      const data = productDocument(fields, "Published", {
        createdAt: current?.createdAt || serverTimestamp(),
        createdBy: current?.createdBy || actor,
        updatedAt: serverTimestamp(), updatedBy: actor,
        publishedAt, publishedBy: actor,
        ...couponRestrictionMetadata(current)
      });
      writes.push({ path: target.path, operation: isNew ? "create" : "update", purpose: "write the Published canonical product and publication metadata" });
      writes.push({ path: publicRef(id).path, operation: "create-or-update", purpose: "write the allowlisted public projection atomically with the canonical product" });
      if (oldSlug !== fields.slug) {
        if (fields.slug) writes.push({ path: slugRef(fields.slug).path, operation: "create", purpose: "claim the new slug for this product" });
        if (oldSlug) writes.push({ path: slugRef(oldSlug).path, operation: "delete", purpose: "release the previous slug" });
      }
      if (fields.driveFileId) writes.push({ path: pdf.path, operation: pdfSnapshot?.exists() ? "update" : "create", purpose: "save admin-only Drive File ID; never include it in the public projection" });
      else if (pdfSnapshot?.exists() && !pdfSnapshot.data().pdfUrl) writes.push({ path: pdf.path, operation: "delete", purpose: "remove cleared admin-only Drive metadata" });
      logProductTransactionPlan(isNew ? "Create and Publish" : "Publish Hidden product", actor, reads, writes);

      // Replace the canonical record with the complete normalized schema.
      // A merge/update would preserve legacy fields rejected by the Rules allowlist.
      transaction.set(target, data);
      transaction.set(publicRef(id), projection(id, data, publishedAt));
      stageSlugChanges(transaction, id, actor, oldSlug, fields.slug, ownership);
      stagePrivateFile(transaction, id, actor, fields.driveFileId, pdfSnapshot);
    });
  } catch (error) {
    logProductTransactionFailure(isNew ? "Create and Publish" : "Publish Hidden product", actor, reads, writes, error);
    throw error;
  }
  return id;
}

/** Update a product without changing its Hidden/Published state. */
export async function updateProduct(productId, input, expectedUpdatedAt = null) {
  const actor = uid();
  const id = validId(productId);
  const fields = normalizeProductInput(input);
  const target = productRef(id);
  const pdf = privateRef(id);

  let reads = [];
  let writes = [];
  try {
    await runTransaction(db, async (transaction) => {
      // Firestore may rerun a transaction callback. Keep diagnostics scoped to
      // the final attempt so the logged plan does not contain duplicate writes.
      reads = [
        { path: target.path, purpose: "read the existing product and preserve immutable metadata" },
        { path: pdf.path, purpose: "read existing private PDF metadata" }
      ];
      writes = [];
      const currentSnapshot = await transaction.get(target);
      if (!currentSnapshot.exists()) throw new Error("Product not found. It may have been deleted.");
      const current = currentSnapshot.data();
      assertExpectedVersion(current, expectedUpdatedAt);

      const ownership = await readSlugSnapshots(transaction, current.slug, fields.slug);
      if (current.slug) reads.push({ path: slugRef(current.slug).path, purpose: "verify current slug ownership" });
      if (fields.slug && fields.slug !== current.slug) reads.push({ path: slugRef(fields.slug).path, purpose: "check requested slug availability" });
      const publicSnapshot = current.status === "Published" ? await transaction.get(publicRef(id)) : null;
      if (current.status === "Published") reads.push({ path: publicRef(id).path, purpose: "verify current public projection before synchronized update" });
      const [pdfSnapshot, categorySnapshot] = await Promise.all([
        transaction.get(pdf),
        current.status === "Published" ? transaction.get(doc(db, CATEGORIES, fields.categoryId)) : Promise.resolve(null)
      ]);
      if (current.status === "Published") reads.push({ path: doc(db, CATEGORIES, fields.categoryId).path, purpose: "verify category remains publishable" });
      validateSlugOwnership(id, current.slug, fields.slug, ownership);

      if (current.status === "Published") {
        validateForPublish(fields);
        if (!categorySnapshot?.exists() || categorySnapshot.data().status !== "Active") {
          const error = new Error("Choose an active category before saving a published product.");
          error.fieldErrors = { categoryId: error.message };
          throw error;
        }
        if (!publicSnapshot?.exists()) throw new Error("The public record is missing. Refresh before editing to avoid an inconsistent update.");
      }

      const updated = productDocument(fields, current.status, {
        createdAt: current.createdAt, createdBy: current.createdBy,
        updatedAt: serverTimestamp(), updatedBy: actor,
        publishedAt: current.publishedAt, publishedBy: current.publishedBy,
        ...couponRestrictionMetadata(current)
      });
      writes.push({ path: target.path, operation: "update", purpose: "save canonical product fields while preserving status and creation metadata" });
      if (current.status === "Published") writes.push({ path: publicRef(id).path, operation: "update", purpose: "synchronize published public projection atomically" });
      if (current.slug !== fields.slug) {
        if (fields.slug) writes.push({ path: slugRef(fields.slug).path, operation: "create", purpose: "claim new slug for this product" });
        if (current.slug) writes.push({ path: slugRef(current.slug).path, operation: "delete", purpose: "release previous slug" });
      }
      if (fields.driveFileId) writes.push({ path: pdf.path, operation: pdfSnapshot.exists() ? "update" : "create", purpose: "save admin-only Drive File ID" });
      else if (pdfSnapshot.exists() && !pdfSnapshot.data().pdfUrl) writes.push({ path: pdf.path, operation: "delete", purpose: "remove cleared admin-only Drive metadata" });
      logProductTransactionPlan("Save Changes", actor, reads, writes);

      // The product was read and confirmed to exist above. Use update semantics
      // so a stale/mismatched ID can never turn Save Changes into a create.
      transaction.update(target, updated);
      if (current.status === "Published") transaction.set(publicRef(id), projection(id, updated));
      stageSlugChanges(transaction, id, actor, current.slug, fields.slug, ownership);
      stagePrivateFile(transaction, id, actor, fields.driveFileId, pdfSnapshot);
    });
  } catch (error) {
    logProductTransactionFailure("Save Changes", actor, reads, writes, error);
    throw error;
  }
}

export async function hideProduct(productId) {
  const actor = uid();
  const id = validId(productId);
  const target = productRef(id);
  await runTransaction(db, async (transaction) => {
    const currentSnapshot = await transaction.get(target);
    if (!currentSnapshot.exists()) throw new Error("Product not found.");
    const current = currentSnapshot.data();
    const ownership = await readSlugSnapshots(transaction, current.slug, current.slug);
    const published = current.status === "Published" ? await transaction.get(publicRef(id)) : null;
    validateSlugOwnership(id, current.slug, current.slug, ownership);
    if (current.status !== "Published") throw new Error("Only a Published product can be hidden.");
    if ((current.couponRestrictionCount || 0) > 0) throw new Error("Remove this product from active coupon restrictions before hiding it.");
    if (!published?.exists()) throw new Error("The public record is missing. Refresh and try again.");
    transaction.update(target, { status: "Hidden", updatedAt: serverTimestamp(), updatedBy: actor });
    transaction.delete(publicRef(id));
  });
}

export async function deleteProduct(productId) {
  const actor = uid();
  const id = validId(productId);
  const target = productRef(id);
  await runTransaction(db, async (transaction) => {
    const currentSnapshot = await transaction.get(target);
    if (!currentSnapshot.exists()) throw new Error("Product not found.");
    const current = currentSnapshot.data();
    if ((current.couponRestrictionCount || 0) > 0) throw new Error("Remove this product from coupon restrictions before deleting it.");
    const ownership = await readSlugSnapshots(transaction, current.slug, "");
    const [publicSnapshot, privateSnapshot] = await Promise.all([
      transaction.get(publicRef(id)),
      transaction.get(privateRef(id))
    ]);
    validateSlugOwnership(id, current.slug, "", ownership);
    if (current.status === "Published" && !publicSnapshot.exists()) {
      throw new Error("The Published product is missing its public record. Resolve the inconsistency before deleting.");
    }
    transaction.delete(target);
    if (current.slug) transaction.delete(ownership.oldRef);
    if (publicSnapshot.exists()) transaction.delete(publicRef(id));
    if (privateSnapshot.exists()) transaction.delete(privateRef(id));
  });
}

/** Duplicate content only; a fresh Hidden record has no slug reservation or private PDF. */
export async function duplicateProduct(productId) {
  const source = await getProduct(productId);
  if (!source) throw new Error("Product not found.");
  return createHiddenProduct({ ...editableFrom(source), slug: "", driveFileId: "" });
}

export async function getProduct(productId) {
  const id = validId(productId);
  const [snapshot, privateSnapshot] = await Promise.all([
    getDoc(productRef(id)), getDoc(privateRef(id))
  ]);
  return snapshot.exists() ? asProduct(snapshot, privateSnapshot.exists() ? privateSnapshot.data() : null) : null;
}

export async function checkSlugAvailability(slug, exceptProductId = null) {
  const candidate = normalizeSlug(slug, { allowEmpty: false });
  if (!candidate) return { valid: false, available: false };
  const ref = slugRef(candidate);
  const snapshot = await getDoc(ref);
  return {
    valid: true,
    available: !snapshot.exists() || snapshot.data().productId === exceptProductId,
    productId: snapshot.exists() ? snapshot.data().productId : null
  };
}

export async function getProductCounts() {
  const base = collection(db, PRODUCTS);
  const [published, hidden] = await Promise.all([
    runRead("Published product count", PRODUCTS, [{ field: "status", op: "==", value: "Published" }], () =>
      getCountFromServer(query(base, where("status", "==", "Published")))
    ),
    runRead("Hidden product count", PRODUCTS, [{ field: "status", op: "==", value: "Hidden" }], () =>
      getCountFromServer(query(base, where("status", "==", "Hidden")))
    )
  ]);
  const publishedCount = published.data().count;
  const hiddenCount = hidden.data().count;
  return { total: publishedCount + hiddenCount, published: publishedCount, hidden: hiddenCount };
}

async function listProductsByCategoryName({ status, categoryId, term, direction, pageSize, cursor, categories }) {
  const categoryRows = Array.isArray(categories) ? categories : [];
  const validCategories = categoryRows
    .filter((category) => typeof category?.categoryId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(category.categoryId))
    .sort((left, right) => {
      const leftName = String(left.name || "").normalize("NFKC").trim().toLocaleLowerCase("und");
      const rightName = String(right.name || "").normalize("NFKC").trim().toLocaleLowerCase("und");
      return (leftName.localeCompare(rightName, "und") || left.categoryId.localeCompare(right.categoryId)) * (direction === "asc" ? 1 : -1);
    });
  const ids = [...new Set(validCategories.map((category) => category.categoryId))];
  const groups = categoryId !== "All"
    ? [{ kind: "category", id: categoryId }]
    : ids.length
      ? [...ids.map((id) => ({ kind: "category", id })), { kind: "other", ids }]
      : [{ kind: "all" }];

  if (groups.at(-1)?.kind === "other" && ids.length > 10) {
    throw new Error("Category-name sorting supports up to 10 categories while preserving uncategorized and missing-category products.");
  }

  const pageProducts = [];
  let nextCursor = null;
  let hasMore = false;
  const startIndex = cursor?.sortKey === "category-name-v1" ? cursor.categoryIndex : 0;

  for (let index = startIndex; index < groups.length; index += 1) {
    const group = groups[index];
    const constraints = [];
    const diagnosticConstraints = [];
    if (status !== "All") {
      constraints.push(where("status", "==", status));
      diagnosticConstraints.push({ field: "status", op: "==", value: status });
    }
    if (group.kind === "category") {
      constraints.push(where("categoryId", "==", group.id));
      diagnosticConstraints.push({ field: "categoryId", op: "==", value: group.id });
    }
    if (group.kind === "other") {
      constraints.push(where("categoryId", "not-in", group.ids));
      diagnosticConstraints.push({ field: "categoryId", op: "not-in", value: group.ids });
    }
    if (term) {
      constraints.push(where("searchTokens", "array-contains", term));
      diagnosticConstraints.push({ field: "searchTokens", op: "array-contains", value: term });
    }
    if (group.kind === "other") {
      constraints.push(orderBy("categoryId", "asc"));
      diagnosticConstraints.push({ orderBy: "categoryId", direction: "asc" });
    }
    constraints.push(orderBy(SORT_FIELDS.name, "asc"));
    constraints.push(orderBy(documentId(), "asc"));
    diagnosticConstraints.push({ orderBy: SORT_FIELDS.name, direction: "asc" }, { orderBy: "__name__", direction: "asc" });
    if (cursor?.sortKey === "category-name-v1" && index === startIndex && cursor.snapshot) {
      constraints.push(startAfter(cursor.snapshot));
      diagnosticConstraints.push({ startAfter: cursor.snapshot.id });
    }
    const remaining = pageSize - pageProducts.length;
    constraints.push(limit(remaining + 1));
    diagnosticConstraints.push({ limit: remaining + 1 });
    const snapshot = await runRead("product list query", PRODUCTS, diagnosticConstraints, () =>
      getDocs(query(collection(db, PRODUCTS), ...constraints))
    );
    const selected = snapshot.docs.slice(0, remaining);
    pageProducts.push(...selected.map((item) => ({ ...item.data(), productId: item.id })));

    if (snapshot.docs.length > remaining) {
      hasMore = true;
      nextCursor = { sortKey: "category-name-v1", categoryIndex: index, snapshot: selected.at(-1) };
      break;
    }
    if (pageProducts.length === pageSize) {
      if (index < groups.length - 1) {
        hasMore = true;
        nextCursor = { sortKey: "category-name-v1", categoryIndex: index + 1, snapshot: null };
      }
      break;
    }
  }
  return { products: pageProducts, hasMore, nextCursor };
}

async function listProductsByAgeGroup(options) {
  const { ageGroup, pageSize, cursor } = options;
  const matchingCursor = cursor?.kind === "age-group-pagination" && cursor.ageGroup === ageGroup ? cursor : null;
  let baseCursor = matchingCursor?.baseCursor || null;
  let pendingProducts = Array.isArray(matchingCursor?.pendingProducts) ? [...matchingCursor.pendingProducts] : [];
  let exhausted = matchingCursor?.exhausted === true;

  // Use the existing authorized, indexed product query and filter its pages in
  // memory. This keeps age filtering correct without adding composite indexes.
  while (pendingProducts.length <= pageSize && !exhausted) {
    const result = await listProducts({ ...options, ageGroup: "All", pageSize: 100, cursor: baseCursor });
    pendingProducts.push(...result.products.filter((product) => product.ageGroups?.includes(ageGroup)));
    baseCursor = result.nextCursor;
    exhausted = !result.hasMore || result.products.length === 0;
  }

  const products = pendingProducts.slice(0, pageSize);
  const remaining = pendingProducts.slice(pageSize);
  const hasMore = remaining.length > 0 || !exhausted;
  return {
    products,
    hasMore,
    nextCursor: hasMore ? { kind: "age-group-pagination", ageGroup, baseCursor, pendingProducts: remaining, exhausted } : null
  };
}

export async function listProducts({ status = "All", categoryId = "All", ageGroup = "All", search = "", sortBy = "updated", direction = "desc", pageSize = 20, cursor = null, categories = [] } = {}) {
  if (!new Set(["All", "Published", "Hidden"]).has(status)) throw new Error("Choose a valid product status.");
  if (categoryId !== "All" && (typeof categoryId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(categoryId))) throw new Error("Choose a valid category filter.");
  if (ageGroup !== "All" && !AGE_GROUPS.includes(ageGroup)) throw new Error("Choose a valid age group filter.");
  if (!PAGE_SIZES.has(pageSize)) throw new Error("Page size must be 10, 20, 50 or 100.");
  if (!Object.hasOwn(SORT_FIELDS, sortBy) || !["asc", "desc"].includes(direction)) throw new Error("Choose a valid product sort order.");
  if (ageGroup !== "All") return listProductsByAgeGroup({ status, categoryId, ageGroup, search, sortBy, direction, pageSize, cursor, categories });
  const term = normalizeProductSearchTerm(search);
  if (sortBy === "category") {
    return listProductsByCategoryName({ status, categoryId, term, direction, pageSize, cursor, categories });
  }
  const constraints = [];
  if (status !== "All") constraints.push(where("status", "==", status));
  if (categoryId !== "All") constraints.push(where("categoryId", "==", categoryId));
  if (term) constraints.push(where("searchTokens", "array-contains", term));
  constraints.push(orderBy(SORT_FIELDS[sortBy], direction));
  constraints.push(orderBy(documentId(), direction));
  if (cursor) constraints.push(startAfter(cursor));
  constraints.push(limit(pageSize + 1));
  const diagnosticConstraints = [
    ...(status !== "All" ? [{ field: "status", op: "==", value: status }] : []),
    ...(categoryId !== "All" ? [{ field: "categoryId", op: "==", value: categoryId }] : []),
    ...(term ? [{ field: "searchTokens", op: "array-contains", value: term }] : []),
    { orderBy: SORT_FIELDS[sortBy], direction },
    { orderBy: "__name__", direction },
    ...(cursor ? [{ startAfter: cursor.id || "cursor" }] : []),
    { limit: pageSize + 1 }
  ];
  const snapshot = await runRead("product list query", PRODUCTS, diagnosticConstraints, () =>
    getDocs(query(collection(db, PRODUCTS), ...constraints))
  );
  const docs = snapshot.docs.slice(0, pageSize);
  return {
    products: docs.map((item) => ({ ...item.data(), productId: item.id })),
    hasMore: snapshot.docs.length > pageSize,
    nextCursor: snapshot.docs.length > pageSize ? docs.at(-1) : null
  };
}

export async function getProductsPage(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new Error("Product page options must be an object.");
  }
  const allowed = new Set(["status", "categoryId", "ageGroup", "search", "sortBy", "sortDirection", "direction", "pageSize", "cursor", "categories"]);
  if (Object.keys(options).some((key) => !allowed.has(key))) {
    throw new Error("Product page options contain unsupported fields.");
  }
  return listProducts({
    status: options.status ?? "All",
    categoryId: options.categoryId ?? "All",
    ageGroup: options.ageGroup ?? "All",
    search: options.search ?? "",
    sortBy: options.sortBy ?? "updated",
    direction: options.sortDirection ?? options.direction ?? "desc",
    pageSize: options.pageSize ?? 20,
    cursor: options.cursor ?? null,
    categories: options.categories ?? []
  });
}
