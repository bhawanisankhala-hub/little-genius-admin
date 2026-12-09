import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import { auth, db } from "../core/firebase.js";

const PRIVATE_SETTINGS = doc(db, "announcementSettingsPrivate", "current");
const PUBLIC_SETTINGS = doc(db, "announcementSettingsPublic", "current");

export function makeDefaultAnnouncement() {
  return {
    enabled: false,
    text: "",
    linkUrl: "",
    linkText: "",
    backgroundColor: "#5b5ce2",
    textColor: "#ffffff"
  };
}

export function validateAnnouncement(value) {
  const errors = {};
  if (!value || typeof value.enabled !== "boolean") errors.enabled = "Choose whether the announcement is enabled.";
  if (typeof value?.text !== "string" || value.text.length > 240) errors.text = "Enter up to 240 characters.";
  else if (value.enabled && !value.text.trim()) errors.text = "Add announcement text before enabling it.";

  if (typeof value?.linkUrl !== "string" || value.linkUrl.length > 2048) {
    errors.linkUrl = "Enter a valid HTTPS link, or leave this field empty.";
  } else if (value.linkUrl.trim()) {
    try {
      if (/[^\x21-\x7e]/.test(value.linkUrl)) throw new Error("Use a URL without spaces.");
      if (!value.linkUrl.startsWith("https://")) throw new Error("HTTPS is required.");
      const parsed = new URL(value.linkUrl);
      if (parsed.protocol !== "https:"
        || !/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i.test(parsed.hostname)
        || parsed.username || parsed.password) {
        throw new Error("Use a valid HTTPS URL without credentials.");
      }
    } catch {
      errors.linkUrl = "Enter a valid HTTPS link, or leave this field empty.";
    }
  }

  if (typeof value?.linkText !== "string" || value.linkText.length > 60) errors.linkText = "Enter up to 60 characters.";
  if (typeof value?.backgroundColor !== "string" || !/^#[0-9a-f]{6}$/i.test(value.backgroundColor)) errors.backgroundColor = "Use a HEX color such as #5b5ce2.";
  if (typeof value?.textColor !== "string" || !/^#[0-9a-f]{6}$/i.test(value.textColor)) errors.textColor = "Use a HEX color such as #ffffff.";
  return errors;
}

function currentAdminUid() {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("An authenticated admin session is required.");
  return uid;
}

function millis(value) {
  return value?.toMillis?.() ?? (value instanceof Date ? value.getTime() : null);
}

function assertRevision(privateData, expectedRevision) {
  if (millis(privateData?.updatedAt) !== (expectedRevision ?? null)) {
    throw new Error("The Draft changed in another session. Reload it before continuing.");
  }
}

function publicConfig(data) {
  if (!data) return null;
  const { enabled, text, linkUrl, linkText, backgroundColor, textColor } = data;
  return { enabled, text, linkUrl, linkText, backgroundColor, textColor };
}

export async function loadAnnouncementSettings() {
  const [privateSnapshot, publicSnapshot] = await Promise.all([
    getDoc(PRIVATE_SETTINGS),
    getDoc(PUBLIC_SETTINGS)
  ]);
  const privateData = privateSnapshot.exists() ? privateSnapshot.data() : null;
  const publicData = publicSnapshot.exists() ? publicSnapshot.data() : null;
  const published = publicConfig(publicData);
  return {
    draft: privateData?.draft || published || makeDefaultAnnouncement(),
    published,
    updatedAt: privateData?.updatedAt || publicData?.publishedAt || null,
    publishedAt: publicData?.publishedAt || null,
    revision: millis(privateData?.updatedAt)
  };
}

export async function saveAnnouncementDraft(config, expectedRevision) {
  const uid = currentAdminUid();
  const errors = validateAnnouncement(config);
  if (Object.keys(errors).length) throw new Error("Fix the highlighted fields before saving.");

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(PRIVATE_SETTINGS);
    const current = snapshot.exists() ? snapshot.data() : null;
    assertRevision(current, expectedRevision);
    transaction.set(PRIVATE_SETTINGS, {
      draft: config,
      updatedAt: serverTimestamp(),
      updatedBy: uid
    });
  });
  return loadAnnouncementSettings();
}

export async function publishAnnouncement(config, expectedRevision) {
  const uid = currentAdminUid();
  const errors = validateAnnouncement(config);
  if (Object.keys(errors).length) throw new Error("Fix the highlighted fields before publishing.");

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(PRIVATE_SETTINGS);
    const current = snapshot.exists() ? snapshot.data() : null;
    assertRevision(current, expectedRevision);
    const publishedAt = serverTimestamp();
    transaction.set(PUBLIC_SETTINGS, { ...config, publishedAt });
    transaction.set(PRIVATE_SETTINGS, {
      draft: config,
      updatedAt: serverTimestamp(),
      updatedBy: uid
    });
  });
  return loadAnnouncementSettings();
}

export async function discardAnnouncementDraft(expectedRevision) {
  const uid = currentAdminUid();
  await runTransaction(db, async (transaction) => {
    const [privateSnapshot, publicSnapshot] = await Promise.all([
      transaction.get(PRIVATE_SETTINGS),
      transaction.get(PUBLIC_SETTINGS)
    ]);
    const current = privateSnapshot.exists() ? privateSnapshot.data() : null;
    assertRevision(current, expectedRevision);
    const published = publicSnapshot.exists() ? publicConfig(publicSnapshot.data()) : makeDefaultAnnouncement();
    transaction.set(PRIVATE_SETTINGS, {
      draft: published,
      updatedAt: serverTimestamp(),
      updatedBy: uid
    });
  });
  return loadAnnouncementSettings();
}
