/**
 * Admin-only review access. A trusted submission backend supplies normalized
 * word searchTerms plus lastAuditEventId (null until the first moderation event).
 * This client cannot create reviews or establish purchase eligibility.
 */
import {
  average,
  collection,
  doc,
  documentId,
  getAggregateFromServer,
  getCountFromServer,
  getDocFromServer,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  startAfter,
  where
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import { auth, db } from "../core/firebase.js";

const REVIEWS = "reviewSubmissions";
const PUBLIC_REVIEWS = "publicReviews";
const PAGE_SIZES = new Set([10, 20, 50, 100]);
const STATUSES = new Set(["Pending", "Approved", "Rejected"]);
const MAX_NAME = 120;
const MAX_MESSAGE = 3000;

function adminUid() {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Your admin session has expired. Sign in and retry.");
  return uid;
}

function reviewRef(reviewId) {
  if (typeof reviewId !== "string" || !/^[A-Za-z0-9_-]{1,150}$/.test(reviewId)) {
    throw new Error("This review has an invalid ID.");
  }
  return doc(db, REVIEWS, reviewId);
}

function publicReviewRef(reviewId) {
  return doc(db, PUBLIC_REVIEWS, reviewId);
}

function publicReviewDocument(reviewId, review) {
  return {
    reviewId,
    reviewerLabel: "Verified Parent",
    rating: review.rating,
    message: review.message,
    createdAt: review.createdAt,
    verifiedPurchase: true,
    status: "Approved"
  };
}

function normalizeReview(snapshot) {
  const data = snapshot.data();
  if (
    !data || data.reviewId !== snapshot.id ||
    typeof data.orderId !== "string" ||
    (data.customerId !== null && typeof data.customerId !== "string") ||
    typeof data.customerName !== "string" || !data.customerName.trim() || data.customerName.length > MAX_NAME ||
    !Number.isInteger(data.rating) ||
    data.rating < 1 || data.rating > 5 || typeof data.message !== "string" ||
    !data.message.trim() || data.message.length > MAX_MESSAGE ||
    typeof data.verifiedPurchase !== "boolean" ||
    typeof data.createdAt?.toDate !== "function" ||
    !STATUSES.has(data.status) || !Number.isSafeInteger(data.revision) ||
    data.revision < 1 ||
    !Object.hasOwn(data, "deletedAt") ||
    !Object.hasOwn(data, "deletedBy") ||
    (data.deletedAt !== null && typeof data.deletedAt?.toDate !== "function") ||
    (data.deletedBy !== null && typeof data.deletedBy !== "string") ||
    !Array.isArray(data.searchTerms) ||
    !Object.hasOwn(data, "lastAuditEventId") ||
    (data.lastAuditEventId !== null && (typeof data.lastAuditEventId !== "string" || !data.lastAuditEventId))
  ) {
    throw new Error(`Review ${snapshot.id} has invalid or incomplete data. No changes were made.`);
  }
  return { ...data, reviewId: snapshot.id };
}

function wordsForSearch(...values) {
  return [...new Set(values.join(" ").normalize("NFKC").toLocaleLowerCase("en").match(/[\p{L}\p{N}]+/gu) || [])].slice(0, 1600);
}

function validateEdit(input) {
  if (!input || typeof input !== "object") throw new Error("Review details are required.");
  const customerName = String(input.customerName ?? "").trim();
  const message = String(input.message ?? "").trim();
  const rating = Number(input.rating);
  if (!customerName || customerName.length > MAX_NAME) {
    throw new Error(`Customer display name must be 1–${MAX_NAME} characters.`);
  }
  if (!message || message.length > MAX_MESSAGE) {
    throw new Error(`Review message must be 1–${MAX_MESSAGE} characters.`);
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new Error("Rating must be a whole number from 1 to 5.");
  }
  return { customerName, rating, message };
}

function mapError(error, fallback) {
  const code = String(error?.code || "").toLowerCase();
  if (code.includes("permission-denied") || code.includes("unauthenticated")) {
    return new Error("Access denied. Confirm that your active admin session is valid and Reviews Rules are deployed.");
  }
  if (code.includes("failed-precondition") && /index/i.test(error?.message || "")) {
    return new Error("This Reviews query needs a Firestore composite index. Use the index definition documented for this screen, then retry.");
  }
  if (code.includes("unavailable") || code.includes("deadline-exceeded")) {
    return new Error("Firestore is unavailable or the device is offline. The operation result may be uncertain; reload the review before retrying.");
  }
  if (code.includes("aborted") || code.includes("conflict")) {
    return new Error("This review changed in another session. Reload it before making another change.");
  }
  return new Error(error?.message || fallback);
}

async function runRead(operation, fallback) {
  try { return await operation(); }
  catch (error) { throw mapError(error, fallback); }
}

/** Aggregates are server-side; each request retains its own result or raw diagnostic. */
export async function getReviewMetrics() {
  adminUid();
  const ref = collection(db, REVIEWS);
  const active = where("deletedAt", "==", null);
  const requests = [
    { key: "total", run: () => getCountFromServer(query(ref, active)) },
    { key: "pending", run: () => getCountFromServer(query(ref, active, where("status", "==", "Pending"))) },
    { key: "approved", run: () => getCountFromServer(query(ref, active, where("status", "==", "Approved"))) },
    { key: "rejected", run: () => getCountFromServer(query(ref, active, where("status", "==", "Rejected"))) },
    { key: "averageRating", run: () => getAggregateFromServer(query(ref, active, where("status", "==", "Approved")), { averageRating: average("rating") }) }
  ];
  const settled = await Promise.allSettled(requests.map(async ({ run }) => run()));
  const result = { errors: {} };

  settled.forEach((entry, index) => {
    const { key } = requests[index];
    if (entry.status === "fulfilled") {
      result[key] = key === "averageRating"
        ? entry.value.data().averageRating
        : entry.value.data().count;
      return;
    }

    // Preserve the original Firestore diagnostic; the UI sanitizes it before display.
    result.errors[key] = {
      code: entry.reason?.code ?? null,
      message: typeof entry.reason?.message === "string"
        ? entry.reason.message
        : String(entry.reason)
    };
  });

  return result;
}

/** One server page; search matches one normalized word in searchTerms. */
export async function getReviewsPage({ status = "All", rating = "All", search = "", sort = "newest", pageSize = 20, cursor = null } = {}) {
  adminUid();
  if (status !== "All" && !STATUSES.has(status)) throw new Error("Choose a valid review status.");
  if (rating !== "All" && (!Number.isInteger(Number(rating)) || Number(rating) < 1 || Number(rating) > 5)) throw new Error("Choose a rating from 1 to 5.");
  if (!PAGE_SIZES.has(pageSize)) throw new Error("Page size must be 10, 20, 50 or 100.");
  if (!new Set(["newest", "oldest"]).has(sort)) throw new Error("Choose a valid sort order.");
  const term = String(search || "").normalize("NFKC").toLocaleLowerCase("en").trim();
  if (term && (!/^[\p{L}\p{N}]+$/u.test(term) || term.length > 80)) {
    throw new Error("Search one word using letters or numbers (up to 80 characters). Use Clear to reset.");
  }
  return runRead(async () => {
    const constraints = [where("deletedAt", "==", null)];
    if (status !== "All") constraints.push(where("status", "==", status));
    if (rating !== "All") constraints.push(where("rating", "==", Number(rating)));
    if (term) constraints.push(where("searchTerms", "array-contains", term));
    constraints.push(orderBy("createdAt", sort === "newest" ? "desc" : "asc"));
    if (cursor) constraints.push(startAfter(cursor));
    constraints.push(limit(pageSize + 1));
    const snapshot = await getDocsFromServer(query(collection(db, REVIEWS), ...constraints));
    const docs = snapshot.docs.slice(0, pageSize);
    return {
      reviews: docs.map(normalizeReview),
      hasMore: snapshot.docs.length > pageSize,
      nextCursor: snapshot.docs.length > pageSize ? docs.at(-1) : null
    };
  }, "Reviews could not be loaded.");
}

export async function getReviewDetails(reviewId) {
  adminUid();
  return runRead(async () => {
    const snapshot = await getDocFromServer(reviewRef(reviewId));
    return snapshot.exists() ? normalizeReview(snapshot) : null;
  }, "Review details could not be loaded.");
}

export async function getReviewAudit(reviewId) {
  adminUid();
  const parent = reviewRef(reviewId);
  return runRead(async () => {
    const snapshot = await getDocsFromServer(query(collection(parent, "audit"), orderBy("changedAt", "desc"), limit(25)));
    return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
  }, "Review audit history could not be loaded.");
}

/** Backfill only verified, approved public projections after this feature is deployed. */
export async function reconcilePublicReviews({ pageSize = 100 } = {}) {
  adminUid();
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new Error("Review projection batch size must be between 1 and 100.");
  }
  let cursor = null;
  let reconciled = 0;
  while (true) {
    const constraints = [
      where("status", "==", "Approved"),
      where("deletedAt", "==", null),
      orderBy(documentId())
    ];
    if (cursor) constraints.push(startAfter(cursor));
    constraints.push(limit(pageSize));
    const snapshot = await getDocsFromServer(query(collection(db, REVIEWS), ...constraints));
    for (const candidate of snapshot.docs) {
      await runTransaction(db, async (transaction) => {
        const canonicalRef = reviewRef(candidate.id);
        const currentSnapshot = await transaction.get(canonicalRef);
        const projectionRef = publicReviewRef(candidate.id);
        if (!currentSnapshot.exists()) {
          transaction.delete(projectionRef);
          return;
        }
        const current = normalizeReview(currentSnapshot);
        if (current.status === "Approved" && current.deletedAt === null && current.verifiedPurchase) {
          transaction.set(projectionRef, publicReviewDocument(candidate.id, current));
        } else {
          transaction.delete(projectionRef);
        }
      });
      reconciled += 1;
    }
    if (snapshot.size < pageSize) return reconciled;
    cursor = snapshot.docs.at(-1);
  }
}

/** Moderation updates and the corresponding audit event share one transaction. */
export async function moderateReview(reviewId, action, editInput = null, expectedRevision = null) {
  const uid = adminUid();
  if (!new Set(["Approve", "Reject", "Edit", "SoftDelete"]).has(action)) throw new Error("Unsupported review action.");
  const targetRef = reviewRef(reviewId);
  const normalizedEdit = action === "Edit" ? validateEdit(editInput) : null;

  try {
    return await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(targetRef);
      if (!snapshot.exists()) throw new Error("Review not found.");
      const current = normalizeReview(snapshot);
      if (current.deletedAt != null) throw new Error("Deleted reviews are read-only.");
      if (expectedRevision !== null && current.revision !== expectedRevision) {
        throw new Error("This review changed in another session. Reload it before editing.");
      }

      const nextStatus = action === "Approve" ? "Approved" : action === "Reject" ? "Rejected" : current.status;
      if ((action === "Approve" || action === "Reject") && current.status === nextStatus) {
        throw new Error(`This review is already ${nextStatus.toLowerCase()}.`);
      }
      const nextRevision = current.revision + 1;
      const eventId = crypto.randomUUID();
      const auditRef = doc(targetRef, "audit", eventId);
      const auditSnapshot = await transaction.get(auditRef);
      if (auditSnapshot.exists()) throw new Error("A duplicate audit event was detected; no changes were made.");

      const updated = {
        ...(normalizedEdit || {}),
        status: nextStatus,
        revision: nextRevision,
        updatedAt: serverTimestamp(),
        updatedBy: uid,
        lastAuditEventId: eventId
      };
      if (action === "SoftDelete") {
        updated.deletedAt = serverTimestamp();
        updated.deletedBy = uid;
      }
      if (normalizedEdit) updated.searchTerms = wordsForSearch(normalizedEdit.customerName, normalizedEdit.message);

      const changedFields = action === "Edit"
        ? ["customerName", "rating", "message"].filter((field) => current[field] !== normalizedEdit[field])
        : action === "SoftDelete" ? ["deletedAt", "deletedBy"] : ["status"];
      if (action === "Edit" && changedFields.length === 0) {
        throw new Error("No review fields changed.");
      }

      transaction.update(targetRef, updated);
      transaction.set(auditRef, {
        action,
        changedBy: uid,
        changedAt: serverTimestamp(),
        previousStatus: current.status,
        newStatus: nextStatus,
        revision: nextRevision,
        changedFields
      });
      const publicRef = publicReviewRef(reviewId);
      const publicStatus = action === "Approve" ? "Approved"
        : action === "Reject" || action === "SoftDelete" ? "Hidden"
          : current.status;
      const publicDeleted = action === "SoftDelete" || current.deletedAt != null;
      if (publicStatus === "Approved" && !publicDeleted) {
        transaction.set(publicRef, publicReviewDocument(reviewId, {
          ...(current || {}), ...(normalizedEdit || {})
        }));
      } else {
        transaction.delete(publicRef);
      }
      return { revision: nextRevision, status: nextStatus };
    });
  } catch (error) {
    throw mapError(error, "The moderation change did not complete.");
  }
}

export { wordsForSearch };
