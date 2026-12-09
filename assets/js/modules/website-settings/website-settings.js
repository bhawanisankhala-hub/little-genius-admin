/**
 * LITTLE GENIUS ADMIN PANEL
 * WEBSITE SEO SETTINGS
 */

import { addRouteLeaveGuard } from "../../core/router.js";
import { getStateValue } from "../../core/state.js";
import { getCurrentUser } from "../../services/auth.js";
import {
  DEFAULT_SEO_SETTINGS,
  discardSeoDraft,
  loadSeoConfiguration,
  normalizeSeoSettings,
  publishSeoSettings,
  saveSeoDraft
} from "../../services/website-settings.js";

const MAX_TITLE = 70;
const MAX_DESCRIPTION = 300;
const MAX_KEYWORDS = 500;
let cleanupPreviousRender = null;

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function icon(name) {
  const shapes = {
    search: '<circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="m21 15-5-5L5 20"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>'
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${shapes[name] || shapes.search}</svg>`;
}

function formatTimestamp(value) {
  if (!value) return "Not updated yet";
  const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return "Not updated yet";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata"
  }).format(date);
}

function seoMarkup() {
  return `
    <main class="website-seo-page">
      <header class="website-seo-heading">
        <div>
          <p class="website-seo-eyebrow">STOREFRONT CONFIGURATION</p>
          <h2>Website Settings</h2>
          <p>Manage the search and social metadata your future storefront will publish.</p>
        </div>
        <div class="website-seo-heading-status"><span></span>SEO configuration</div>
      </header>

      <section class="website-seo-card" aria-labelledby="seo-settings-title">
        <div class="website-seo-card-heading">
          <div class="website-seo-icon">${icon("search")}</div>
          <div><p class="website-seo-kicker">DISCOVERY</p><h3 id="seo-settings-title">SEO Settings</h3><p>Set the default metadata and indexing policy for the storefront.</p></div>
        </div>

        <div class="website-seo-content-grid">
          <form id="website-seo-form" class="website-seo-form" novalidate>
            <div class="website-seo-field-block">
              <label class="website-seo-label" for="seo-meta-title">Default Meta Title <span>Required</span></label>
              <input id="seo-meta-title" name="defaultMetaTitle" type="text" maxlength="70" autocomplete="off" aria-describedby="seo-title-help seo-title-count">
              <div class="website-seo-field-meta"><small id="seo-title-help">Aim for 50–60 characters so the title displays well in search results.</small><small id="seo-title-count">0 / 70</small></div>
            </div>

            <div class="website-seo-field-block">
              <label class="website-seo-label" for="seo-meta-description">Meta Description <span>Required</span></label>
              <textarea id="seo-meta-description" name="metaDescription" rows="4" maxlength="300" aria-describedby="seo-description-help seo-description-count"></textarea>
              <div class="website-seo-field-meta"><small id="seo-description-help">Aim for 150–160 characters to summarize the page in search results.</small><small id="seo-description-count">0 / 300</small></div>
            </div>

            <div class="website-seo-field-block">
              <label class="website-seo-label" for="seo-meta-keywords">Meta Keywords <span class="website-seo-optional">Optional</span></label>
              <input id="seo-meta-keywords" name="metaKeywords" type="text" maxlength="500" placeholder="preschool activities, learning PDFs" aria-describedby="seo-keywords-help seo-keywords-count">
              <div class="website-seo-field-meta"><small id="seo-keywords-help">Separate keywords with commas. Duplicate entries are removed when saved.</small><small id="seo-keywords-count">0 / 500</small></div>
            </div>

            <div class="website-seo-field-block">
              <label class="website-seo-label" for="seo-og-image">Social Sharing / Open Graph Image <span class="website-seo-optional">Optional</span></label>
              <div class="website-seo-url-row"><input id="seo-og-image" name="ogImageUrl" type="url" maxlength="2048" inputmode="url" placeholder="https://example.com/social-image.jpg" aria-describedby="seo-image-help seo-image-error"><button type="button" id="seo-clear-image" class="website-seo-clear" aria-label="Remove social sharing image" title="Remove image">Clear</button></div>
              <small id="seo-image-help" class="website-seo-help">Use a public HTTPS image URL. Image uploads are not supported.</small>
              <small id="seo-image-error" class="website-seo-image-error" role="status" aria-live="polite" hidden></small>
            </div>

            <fieldset class="website-seo-indexing">
              <legend>Search engine indexing</legend>
              <div class="website-seo-indexing-copy"><strong id="seo-indexing-state">Indexing is off</strong><p id="seo-indexing-description">The storefront should publish noindex, nofollow so search engines do not index it.</p></div>
              <label class="website-seo-switch" for="seo-allow-indexing"><input id="seo-allow-indexing" name="allowIndexing" type="checkbox" role="switch" aria-describedby="seo-indexing-description"><span aria-hidden="true"></span><b class="website-seo-sr-only">Allow search engine indexing</b></label>
            </fieldset>

            <div class="website-seo-actions">
              <button type="button" id="seo-save-draft" class="website-seo-button website-seo-button-secondary">Save Draft</button>
              <button type="button" id="seo-publish" class="website-seo-button website-seo-button-primary">Publish Changes</button>
              <button type="button" id="seo-discard" class="website-seo-button website-seo-button-quiet">Discard to Published</button>
            </div>
            <div class="website-seo-save-meta"><span id="seo-save-feedback" role="status" aria-live="polite"></span><span id="seo-updated-at">Not updated yet</span></div>
          </form>

          <aside class="website-seo-previews" aria-label="Live SEO previews">
            <section class="website-seo-preview-card">
              <div class="website-seo-preview-heading">${icon("globe")}<div><strong>Search result preview</strong><small>Approximate Google result</small></div></div>
              <div class="website-seo-google-preview">
                <p id="seo-preview-domain">[Your storefront domain]</p>
                <h4 id="seo-preview-title">Your page title</h4>
                <p id="seo-preview-description">Your meta description will appear here as a summary in search results.</p>
              </div>
            </section>
            <section class="website-seo-preview-card website-seo-social-card">
              <div class="website-seo-preview-heading">${icon("image")}<div><strong>Social sharing preview</strong><small>Open Graph image</small></div></div>
              <div class="website-seo-og-preview" id="seo-og-preview">
                <div class="website-seo-og-placeholder">${icon("image")}<span>Add an HTTPS image URL to preview</span></div>
                <img id="seo-og-preview-image" alt="Social sharing image preview" hidden>
                <p id="seo-og-preview-error" role="status" hidden>The image could not be loaded. Check that the URL is public and points to an image.</p>
              </div>
              <div class="website-seo-og-caption"><strong id="seo-og-preview-title">Your page title</strong><span id="seo-og-preview-domain">[Your storefront domain]</span></div>
            </section>
            <div class="website-seo-indexing-note">${icon("eye")}<p><strong>Indexing defaults to off.</strong> Turn it on only when the storefront is ready for search engines. This setting does not control authentication or whether the site is reachable.</p></div>
          </aside>
        </div>
      </section>

      <p class="website-seo-load-error" id="website-seo-load-error" role="alert" hidden></p>
    </main>
  `;
}

export async function renderWebsiteSettings() {
  cleanupPreviousRender?.();
  const root = document.getElementById("admin-page-content");
  const user = getCurrentUser();
  if (!root || !user) {
    if (root) root.innerHTML = '<p class="website-seo-load-error" role="alert">Your administrator session could not be verified. Sign in again.</p>';
    return;
  }

  root.innerHTML = '<div class="website-seo-loading" role="status">Loading SEO configuration…</div>';
  let configuration;
  try {
    configuration = await loadSeoConfiguration(user.uid);
  } catch (error) {
    if (getCurrentUser()?.uid !== user.uid) return;
    root.innerHTML = `<main class="website-seo-page"><p class="website-seo-load-error" role="alert">${escapeHTML(error?.message || "SEO settings could not be loaded. Check your connection and administrator access.")}</p><button type="button" class="website-seo-button website-seo-button-secondary" id="seo-retry-load">Retry</button></main>`;
    root.querySelector("#seo-retry-load")?.addEventListener("click", renderWebsiteSettings);
    return;
  }

  root.innerHTML = seoMarkup();
  const form = root.querySelector("#website-seo-form");
  const title = form.elements.defaultMetaTitle;
  const description = form.elements.metaDescription;
  const keywords = form.elements.metaKeywords;
  const imageUrl = form.elements.ogImageUrl;
  const indexing = form.elements.allowIndexing;
  let draft = { ...configuration.draft };
  let published = { ...configuration.published };
  let draftRevision = configuration.draftRevision;
  let dirty = false;
  let busy = false;
  let disposed = false;
  let imageLoadToken = 0;

  const setFeedback = (message, type = "") => {
    const node = root.querySelector("#seo-save-feedback");
    node.textContent = message;
    node.dataset.state = type;
  };
  const setBusy = (value) => {
    busy = value;
    root.querySelectorAll(".website-seo-actions button").forEach((button) => { button.disabled = value; });
    root.querySelector("#seo-save-draft").textContent = value ? "Saving…" : "Save Draft";
    root.querySelector("#seo-publish").textContent = value ? "Publishing…" : "Publish Changes";
    root.querySelector("#seo-discard").textContent = value ? "Working…" : "Discard to Published";
  };
  const currentValues = () => ({
    defaultMetaTitle: title.value,
    metaDescription: description.value,
    metaKeywords: keywords.value,
    ogImageUrl: imageUrl.value,
    allowIndexing: indexing.checked
  });
  const updateCounters = () => {
    root.querySelector("#seo-title-count").textContent = `${title.value.length} / ${MAX_TITLE}`;
    root.querySelector("#seo-description-count").textContent = `${description.value.length} / ${MAX_DESCRIPTION}`;
    root.querySelector("#seo-keywords-count").textContent = `${keywords.value.length} / ${MAX_KEYWORDS}`;
  };
  const setImagePreview = () => {
    const token = ++imageLoadToken;
    const url = imageUrl.value.trim();
    const image = root.querySelector("#seo-og-preview-image");
    const placeholder = root.querySelector(".website-seo-og-placeholder");
    const previewError = root.querySelector("#seo-og-preview-error");
    const validationError = root.querySelector("#seo-image-error");
    image.hidden = true;
    previewError.hidden = true;
    placeholder.hidden = false;
    validationError.hidden = true;
    image.removeAttribute("src");
    if (!url) {
      imageUrl.removeAttribute("aria-invalid");
      return;
    }
    let parsed;
    try { parsed = new URL(url); } catch { parsed = null; }
    if (!parsed || parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) {
      imageUrl.setAttribute("aria-invalid", "true");
      validationError.textContent = "Enter a valid HTTPS image URL.";
      validationError.hidden = false;
      return;
    }
    imageUrl.removeAttribute("aria-invalid");
    image.onload = () => {
      if (token !== imageLoadToken || disposed) return;
      image.hidden = false;
      placeholder.hidden = true;
    };
    image.onerror = () => {
      if (token !== imageLoadToken || disposed) return;
      previewError.hidden = false;
    };
    image.src = url;
  };
  const updatePreview = () => {
    const titleText = title.value.trim() || "Your page title";
    const descriptionText = description.value.trim() || "Your meta description will appear here as a summary in search results.";
    root.querySelector("#seo-preview-title").textContent = titleText;
    root.querySelector("#seo-preview-description").textContent = descriptionText;
    root.querySelector("#seo-og-preview-title").textContent = titleText;
    root.querySelector("#seo-indexing-state").textContent = indexing.checked ? "Indexing is on" : "Indexing is off";
    root.querySelector("#seo-indexing-description").textContent = indexing.checked
      ? "The storefront may be indexed by search engines."
      : "The storefront should publish noindex, nofollow so search engines do not index it.";
    updateCounters();
  };
  const setFormValues = (values) => {
    title.value = values.defaultMetaTitle || "";
    description.value = values.metaDescription || "";
    keywords.value = values.metaKeywords || "";
    imageUrl.value = values.ogImageUrl || "";
    indexing.checked = values.allowIndexing === true;
    updatePreview();
    setImagePreview();
  };
  const updateDirty = () => {
    dirty = JSON.stringify(currentValues()) !== JSON.stringify(draft);
    root.classList.toggle("has-unsaved-seo-changes", dirty);
  };

  setFormValues(draft);
  root.querySelector("#seo-updated-at").textContent = `Last updated ${formatTimestamp(configuration.updatedAt)}`;
  root.querySelectorAll("#website-seo-form input, #website-seo-form textarea").forEach((control) => {
    control.addEventListener("input", () => { updatePreview(); updateDirty(); });
    control.addEventListener("change", () => { updatePreview(); updateDirty(); });
  });
  imageUrl.addEventListener("input", setImagePreview);
  imageUrl.addEventListener("change", setImagePreview);
  root.querySelector("#seo-clear-image").addEventListener("click", () => {
    imageUrl.value = "";
    setImagePreview();
    updateDirty();
  });

  const onOperation = async (operation) => {
    if (busy) return;
    setBusy(true);
    setFeedback("");
    try {
      const validated = operation === "discard" ? null : normalizeSeoSettings(currentValues());
      let result;
      if (operation === "save") {
        result = await saveSeoDraft(user.uid, validated, draftRevision);
        draft = { ...result.draft };
        draftRevision = result.draftRevision;
        setFeedback("Draft saved. It is not live on the storefront yet.", "success");
      } else if (operation === "publish") {
        result = await publishSeoSettings(user.uid, validated, draftRevision);
        draft = { ...result.draft };
        published = { ...result.published };
        draftRevision = result.draftRevision;
        setFeedback("SEO settings published successfully.", "success");
      } else {
        result = await discardSeoDraft(user.uid, draftRevision);
        draft = { ...result.draft };
        published = { ...result.published };
        draftRevision = result.draftRevision;
        setFormValues(draft);
        setFeedback("Draft discarded. The current published settings have been restored.", "success");
      }
      if (operation !== "discard") setFormValues(draft);
      root.querySelector("#seo-updated-at").textContent = `Last updated ${formatTimestamp(result.updatedAt)}`;
      updateDirty();
    } catch (error) {
      setFeedback(error?.message || "SEO settings could not be saved. Try again.", "error");
    } finally {
      if (!disposed) setBusy(false);
    }
  };

  root.querySelector("#seo-save-draft").addEventListener("click", () => onOperation("save"));
  root.querySelector("#seo-publish").addEventListener("click", () => onOperation("publish"));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void onOperation("save");
  });
  root.querySelector("#seo-discard").addEventListener("click", async () => {
    if (busy) return;
    if (!window.confirm("Discard the current draft and restore the currently published SEO settings?")) return;
    await onOperation("discard");
  });

  const leaveGuard = () => {
    if (busy) {
      setFeedback("Please wait for the current operation to finish before leaving.", "error");
      return false;
    }
    if (!getStateValue("isAuthenticated")) {
      dirty = false;
      root.classList.remove("has-unsaved-seo-changes");
      return true;
    }
    if (!dirty) return true;
    const discard = window.confirm("You have unsaved SEO changes. Discard them and leave Website Settings?");
    if (discard) {
      setFormValues(draft);
      dirty = false;
      root.classList.remove("has-unsaved-seo-changes");
    }
    return discard;
  };
  const beforeUnload = (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = "";
  };
  const removeLeaveGuard = addRouteLeaveGuard(leaveGuard);
  const routeChanged = (event) => {
    if (event.detail?.path === "/website-settings") return;
    cleanupPreviousRender?.();
    cleanupPreviousRender = null;
  };
  document.addEventListener("lg:route-changed", routeChanged);
  window.addEventListener("beforeunload", beforeUnload);
  cleanupPreviousRender = () => {
    disposed = true;
    imageLoadToken += 1;
    removeLeaveGuard();
    document.removeEventListener("lg:route-changed", routeChanged);
    window.removeEventListener("beforeunload", beforeUnload);
  };
}
