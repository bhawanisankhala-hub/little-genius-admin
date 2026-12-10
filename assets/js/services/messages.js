/** Admin-only access to Blogger contact messages. Storefront records contain
 * name, email, subject, message, createdAt, status, and normalized searchTerms.
 * Firestore snapshot IDs are the message IDs; legacy extra fields are ignored. */
import {
  Timestamp,
  collection,
  doc,
  getCountFromServer,
  getDocFromServer,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  runTransaction,
  startAfter,
  where,
  writeBatch
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import { auth, db } from "../core/firebase.js";
import { getState } from "../core/state.js";

const MESSAGES = "messages";
const PAGE_SIZE = 20;
const MAX_BATCH_SIZE = 400;
const STATUSES = new Set(["Unread", "Read", "Resolved"]);
const INDIA_OFFSET = "+05:30";

function requireActiveAdmin() {
  const uid = auth.currentUser?.uid;
  const state = getState();
  if (
    !uid || state.isAuthenticated !== true || state.user?.uid !== uid ||
    state.adminProfile?.uid !== uid || state.adminProfile?.role !== "admin" ||
    state.adminProfile?.status !== "active"
  ) {
    throw new Error("An active administrator session is required to access messages.");
  }
  return uid;
}

function messageRef(messageId) {
  if (typeof messageId !== "string" || !messageId || messageId.includes("/")) {
    throw new Error("This message has an invalid ID.");
  }
  return doc(db, MESSAGES, messageId);
}

function dateBounds(filters) {
  const { startDate = "", endDate = "" } = filters;
  const valid = (value) => {
    if (!value) return "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Enter valid start and end dates.");
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      throw new Error("Enter valid start and end dates.");
    }
    return value;
  };
  const start = valid(startDate);
  const end = valid(endDate);
  if (start && end && start > end) throw new Error("Start date cannot be after end date.");
  const nextDay = end ? new Date(`${end}T00:00:00Z`) : null;
  if (nextDay) nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  return {
    startAt: start ? Timestamp.fromDate(new Date(`${start}T00:00:00${INDIA_OFFSET}`)) : null,
    endAt: nextDay ? Timestamp.fromDate(new Date(`${nextDay.toISOString().slice(0, 10)}T00:00:00${INDIA_OFFSET}`)) : null
  };
}

function normalizeSearchTerm(value) {
  const term = String(value || "").normalize("NFKC").toLocaleLowerCase("en").trim();
  if (term && (!/^[\p{L}\p{N}@._+-]+$/u.test(term) || term.length > 120)) {
    throw new Error("Search for one word, email, or subject token (up to 120 characters).");
  }
  return term;
}

function normalizeMessage(snapshot) {
  const data = snapshot.data();
  const receivedAt = data?.createdAt;
  if (
    !snapshot?.id || typeof snapshot.id !== "string" ||
    !data || typeof data.name !== "string" || !data.name.trim() ||
    typeof data.email !== "string" || !data.email.trim() ||
    typeof data.subject !== "string" || !data.subject.trim() ||
    typeof data.message !== "string" || !data.message.trim() ||
    typeof receivedAt?.toDate !== "function" ||
    !(STATUSES.has(data.status) || data.status === "unread") ||
    !Array.isArray(data.searchTerms) ||
    !data.searchTerms.every((term) => typeof term === "string")
  ) {
    throw new Error(`Message ${snapshot.id} does not match the required Messages record schema.`);
  }
  return {
    id: snapshot.id,
    name: data.name,
    email: data.email,
    subject: data.subject,
    message: data.message,
    createdAt: receivedAt,
    // Public form submissions use the required lowercase wire value. Keep the
    // existing Admin Messages UI and moderation actions on their established labels.
    status: data.status === "unread" ? "Unread" : data.status,
    searchTerms: data.searchTerms
  };
}

function statusQuery(status) {
  if (status === "All") return [];
  if (!STATUSES.has(status)) throw new Error("Choose a valid message status.");
  return status === "Unread"
    ? [where("status", "in", ["Unread", "unread"])]
    : [where("status", "==", status)];
}

function searchQuery(search) {
  const term = normalizeSearchTerm(search);
  return term ? [where("searchTerms", "array-contains", term)] : [];
}

function sortDirection(sort) {
  if (sort === "oldest") return "asc";
  if (sort === "newest") return "desc";
  throw new Error("Choose a valid received-date sort order.");
}

export async function getMessageMetrics() {
  requireActiveAdmin();
  const ref = collection(db, MESSAGES);
  const [total, unread, read, resolved] = await Promise.all([
    getCountFromServer(ref),
    getCountFromServer(query(ref, where("status", "in", ["Unread", "unread"]))),
    getCountFromServer(query(ref, where("status", "==", "Read"))),
    getCountFromServer(query(ref, where("status", "==", "Resolved")))
  ]);
  return {
    total: total.data().count,
    unread: unread.data().count,
    read: read.data().count,
    resolved: resolved.data().count
  };
}

export async function getMessagesPage({
  status = "All", search = "", startDate = "", endDate = "", sort = "newest", cursor = null
} = {}) {
  requireActiveAdmin();
  const ref = collection(db, MESSAGES);
  const { startAt, endAt } = dateBounds({ startDate, endDate });
  const constraints = [...statusQuery(status), ...searchQuery(search)];
  if (startAt) constraints.push(where("createdAt", ">=", startAt));
  if (endAt) constraints.push(where("createdAt", "<", endAt));
  constraints.push(orderBy("createdAt", sortDirection(sort)));
  if (cursor) constraints.push(startAfter(cursor));
  constraints.push(limit(PAGE_SIZE + 1));
  const snapshot = await getDocsFromServer(query(ref, ...constraints));
  const docs = snapshot.docs.slice(0, PAGE_SIZE);
  return {
    messages: docs.map(normalizeMessage),
    hasMore: snapshot.docs.length > PAGE_SIZE,
    nextCursor: snapshot.docs.length > PAGE_SIZE ? docs.at(-1) : null
  };
}

export async function getMessage(messageId) {
  requireActiveAdmin();
  const snapshot = await getDocFromServer(messageRef(messageId));
  return snapshot.exists() ? normalizeMessage(snapshot) : null;
}

export async function setMessageStatus(messageId, status) {
  requireActiveAdmin();
  if (!STATUSES.has(status)) throw new Error("Choose a valid message status.");
  const ref = messageRef(messageId);
  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("This message no longer exists.");
    const current = normalizeMessage(snapshot);
    if (current.status === status) return false;
    transaction.update(ref, { status });
    return true;
  });
}

export async function deleteMessage(messageId) {
  requireActiveAdmin();
  const ref = messageRef(messageId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("This message no longer exists.");
    transaction.delete(ref);
  });
}

export async function applyBulkMessageAction(messageIds, action) {
  requireActiveAdmin();
  const ids = [...new Set(messageIds)];
  if (!ids.length) throw new Error("Select at least one message.");
  if (action !== "Delete" && !STATUSES.has(action)) throw new Error("Choose a valid bulk action.");

  const completedIds = [];
  for (let offset = 0; offset < ids.length; offset += MAX_BATCH_SIZE) {
    const chunk = ids.slice(offset, offset + MAX_BATCH_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((id) => {
      const ref = messageRef(id);
      if (action === "Delete") batch.delete(ref);
      else batch.update(ref, { status: action });
    });
    try {
      await batch.commit();
      completedIds.push(...chunk);
    } catch (error) {
      const remainingCount = ids.length - completedIds.length - chunk.length;
      const diagnostic = error?.message || "Firestore rejected the batch.";
      const failure = new Error(
        `Bulk ${action.toLowerCase()} stopped. ${completedIds.length} earlier message(s) are confirmed complete; ` +
        `the failed batch outcome is uncertain and ${remainingCount} later message(s) were not attempted. ${diagnostic}`
      );
      failure.completedIds = completedIds;
      failure.uncertainIds = chunk;
      failure.remainingIds = ids.slice(offset + chunk.length);
      throw failure;
    }
  }
  return { completedIds };
}

