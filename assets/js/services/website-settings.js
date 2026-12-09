/**
 * LITTLE GENIUS ADMIN PANEL
 * PRIVATE AND PUBLISHED SEO SETTINGS
 */

import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

import { auth, db } from "../core/firebase.js";
import { getStateValue } from "../core/state.js";

export const DEFAULT_SEO_SETTINGS = Object.freeze({
  defaultMetaTitle: "",
  metaDescription: "",
  metaKeywords: "",
  ogImageUrl: "",
  allowIndexing: false
});

const PRIVATE_PATH = ["websiteSettingsPrivate", "seo"];
const PUBLIC_PATH = ["websiteSettingsPublic", "seo"];

function requireActiveAdmin(uid) {
  if (!uid || auth.currentUser?.uid !== uid || !getStateValue("isAuthenticated")) {
    throw new Error("Your administrator session is no longer available. Sign in again.");
  }
}

export function normalizeSeoSettings(input) {
  if (typeof input?.allowIndexing !== "boolean") {
    throw new Error("Choose whether search engines may index the storefront.");
  }
  const settings = {
    defaultMetaTitle: String(input?.defaultMetaTitle || "").trim(),
    metaDescription: String(input?.metaDescription || "").trim(),
    metaKeywords: normalizeKeywords(input?.metaKeywords || ""),
    ogImageUrl: String(input?.ogImageUrl || "").trim(),
    allowIndexing: input?.allowIndexing === true
  };

  if (!settings.defaultMetaTitle) throw new Error("Enter a default meta title.");
  if (settings.defaultMetaTitle.length > 70) throw new Error("The meta title must be 70 characters or fewer.");
  if (!settings.metaDescription) throw new Error("Enter a meta description.");
  if (settings.metaDescription.length > 300) throw new Error("The meta description must be 300 characters or fewer.");
  if (settings.metaKeywords.length > 500) throw new Error("Meta keywords must be 500 characters or fewer.");
  if (settings.ogImageUrl.length > 2048) throw new Error("The social sharing image URL must be 2,048 characters or fewer.");
  if (settings.ogImageUrl) {
    let parsed;
    try { parsed = new URL(settings.ogImageUrl); } catch {
      throw new Error("Enter a valid HTTPS image URL.");
    }
    if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) {
      throw new Error("Enter a valid HTTPS image URL without embedded credentials.");
    }
  }

  return settings;
}

function normalizeKeywords(value) {
  const unique = new Map();
  String(value).split(",").forEach((keyword) => {
    const trimmed = keyword.trim();
    if (trimmed && !unique.has(trimmed.toLocaleLowerCase())) {
      unique.set(trimmed.toLocaleLowerCase(), trimmed);
    }
  });
  return [...unique.values()].join(", ");
}

function settingsFromDocument(data) {
  const settings = {
    defaultMetaTitle: data?.defaultMetaTitle,
    metaDescription: data?.metaDescription,
    metaKeywords: normalizeKeywords(data?.metaKeywords || ""),
    ogImageUrl: data?.ogImageUrl,
    allowIndexing: data?.allowIndexing
  };
  if (
    typeof settings.defaultMetaTitle !== "string" || settings.defaultMetaTitle.length > 70 ||
    typeof settings.metaDescription !== "string" || settings.metaDescription.length > 300 ||
    typeof settings.metaKeywords !== "string" || settings.metaKeywords.length > 500 ||
    typeof settings.ogImageUrl !== "string" || settings.ogImageUrl.length > 2048 ||
    typeof settings.allowIndexing !== "boolean"
  ) throw new Error("Stored SEO settings are invalid. They were not loaded.");
  if (settings.ogImageUrl) {
    let parsed;
    try { parsed = new URL(settings.ogImageUrl); } catch {
      throw new Error("The stored social image URL is invalid. It was not loaded.");
    }
    if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) {
      throw new Error("The stored social image URL must use HTTPS. It was not loaded.");
    }
  }
  return settings;
}

function privateDocument(settings, uid, revision) {
  return {
    ...settings,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
    revision
  };
}

function publicDocument(settings) {
  return {
    ...settings,
    updatedAt: serverTimestamp()
  };
}

function documentVersion(snapshot) {
  if (!snapshot.exists()) return 0;
  const revision = snapshot.data().revision;
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw new Error("Stored SEO draft metadata is invalid. Reload or contact an administrator.");
  }
  return revision;
}

export async function loadSeoConfiguration(uid) {
  requireActiveAdmin(uid);
  const [privateSnapshot, publicSnapshot] = await Promise.all([
    getDoc(doc(db, ...PRIVATE_PATH)),
    getDoc(doc(db, ...PUBLIC_PATH))
  ]);
  requireActiveAdmin(uid);

  const published = publicSnapshot.exists()
    ? settingsFromDocument(publicSnapshot.data())
    : { ...DEFAULT_SEO_SETTINGS };
  const draft = privateSnapshot.exists()
    ? settingsFromDocument(privateSnapshot.data())
    : { ...published };

  return {
    draft,
    published,
    draftRevision: documentVersion(privateSnapshot),
    hasPrivateDocument: privateSnapshot.exists(),
    hasPublicDocument: publicSnapshot.exists(),
    updatedAt: privateSnapshot.data()?.updatedAt || publicSnapshot.data()?.updatedAt || null
  };
}

export async function saveSeoDraft(uid, settings, expectedRevision) {
  requireActiveAdmin(uid);
  const normalized = normalizeSeoSettings(settings);
  const privateRef = doc(db, ...PRIVATE_PATH);
  let nextRevision;
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(privateRef);
    requireActiveAdmin(uid);
    const currentRevision = documentVersion(current);
    if (currentRevision !== expectedRevision) {
      const error = new Error("SEO settings changed in another session. Reload before saving your draft.");
      error.code = "seo/concurrent-update";
      throw error;
    }
    nextRevision = currentRevision + 1;
    transaction.set(privateRef, privateDocument(normalized, uid, nextRevision));
  });
  return { draft: normalized, draftRevision: nextRevision, updatedAt: new Date() };
}

export async function publishSeoSettings(uid, settings, expectedRevision) {
  requireActiveAdmin(uid);
  const normalized = normalizeSeoSettings(settings);
  const privateRef = doc(db, ...PRIVATE_PATH);
  const publicRef = doc(db, ...PUBLIC_PATH);
  let nextRevision;
  await runTransaction(db, async (transaction) => {
    const [privateSnapshot] = await Promise.all([
      transaction.get(privateRef),
      transaction.get(publicRef)
    ]);
    requireActiveAdmin(uid);
    const currentRevision = documentVersion(privateSnapshot);
    if (currentRevision !== expectedRevision) {
      const error = new Error("SEO settings changed in another session. Reload before publishing.");
      error.code = "seo/concurrent-update";
      throw error;
    }
    nextRevision = currentRevision + 1;
    transaction.set(privateRef, privateDocument(normalized, uid, nextRevision));
    transaction.set(publicRef, publicDocument(normalized));
  });
  return { draft: normalized, published: normalized, draftRevision: nextRevision, updatedAt: new Date() };
}

export async function discardSeoDraft(uid, expectedRevision) {
  requireActiveAdmin(uid);
  const privateRef = doc(db, ...PRIVATE_PATH);
  const publicRef = doc(db, ...PUBLIC_PATH);
  let result;
  await runTransaction(db, async (transaction) => {
    const [privateSnapshot, publicSnapshot] = await Promise.all([
      transaction.get(privateRef),
      transaction.get(publicRef)
    ]);
    requireActiveAdmin(uid);
    const currentRevision = documentVersion(privateSnapshot);
    if (currentRevision !== expectedRevision) {
      const error = new Error("SEO settings changed in another session. Reload before discarding the draft.");
      error.code = "seo/concurrent-update";
      throw error;
    }
    const published = publicSnapshot.exists()
      ? settingsFromDocument(publicSnapshot.data())
      : { ...DEFAULT_SEO_SETTINGS };
    const nextRevision = currentRevision + 1;
    transaction.set(privateRef, privateDocument(published, uid, nextRevision));
    result = { draft: published, published, draftRevision: nextRevision, updatedAt: new Date() };
  });
  return result;
}
