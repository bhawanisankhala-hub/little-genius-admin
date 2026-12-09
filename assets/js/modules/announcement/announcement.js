import {
  discardAnnouncementDraft,
  loadAnnouncementSettings,
  publishAnnouncement,
  saveAnnouncementDraft,
  validateAnnouncement
} from "../../services/announcement.js";
import { setRouteLeaveGuard } from "../../core/router.js";

let state;

setRouteLeaveGuard(({ from, to }) => {
  if (from !== "/announcement-manager" || !state?.dirty) return true;
  if (to === "/login") return true;
  if (state.busy) return false;
  return window.confirm("You have unsaved announcement changes. Leave this page and discard them?");
});

window.addEventListener("beforeunload", (event) => {
  if (!state?.dirty) return;
  event.preventDefault();
  event.returnValue = "";
});

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function dateLabel(value) {
  if (!value) return "Not updated yet";
  const date = value?.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return "Not updated yet";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function renderPreview() {
  const preview = document.getElementById("announcement-preview");
  if (!preview || !state) return;
  preview.replaceChildren();
  preview.style.backgroundColor = /^#[0-9a-f]{6}$/i.test(state.draft.backgroundColor)
    ? state.draft.backgroundColor : "#5b5ce2";
  preview.style.color = /^#[0-9a-f]{6}$/i.test(state.draft.textColor)
    ? state.draft.textColor : "#ffffff";
  preview.hidden = !state.draft.enabled;
  if (!state.draft.enabled) return;

  const content = state.draft.text || "Your announcement will appear here.";
  let link = "";
  try {
    const parsed = new URL(state.draft.linkUrl);
    if (parsed.protocol === "https:") link = parsed.href;
  } catch { /* An incomplete Draft URL is shown as plain preview text. */ }

  if (link) {
    const anchor = document.createElement("a");
    anchor.href = link;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.textContent = content;
    if (state.draft.linkText.trim()) {
      const label = document.createElement("span");
      label.className = "announcement-preview-link-text";
      label.textContent = state.draft.linkText;
      anchor.append(" ", label);
    }
    preview.append(anchor);
  } else {
    preview.textContent = content;
  }
}

function setStatus(message, type = "info") {
  const node = document.getElementById("announcement-status");
  if (!node) return;
  node.textContent = message;
  node.dataset.type = type;
  node.hidden = !message;
}

function updateButtons() {
  const save = document.getElementById("announcement-save");
  const publish = document.getElementById("announcement-publish");
  const discard = document.getElementById("announcement-discard");
  if (save) save.disabled = state.busy;
  if (publish) publish.disabled = state.busy;
  if (discard) discard.disabled = state.busy;
  document.querySelectorAll("#announcement-form input, #announcement-form textarea").forEach((input) => {
    input.disabled = state.busy;
  });
}

function validateAndRender() {
  const errors = validateAnnouncement(state.draft);
  document.querySelectorAll("[data-announcement-error]").forEach((node) => {
    node.textContent = errors[node.dataset.announcementError] || "";
  });
  document.getElementById("announcement-validation-summary").textContent = Object.keys(errors).length
    ? "Check the highlighted fields before saving or publishing."
    : "";
  renderPreview();
  updateButtons();
  return errors;
}

function readForm() {
  const form = document.getElementById("announcement-form");
  if (!form) return;
  state.draft = {
    enabled: form.elements.enabled.checked,
    text: form.elements.text.value,
    linkUrl: form.elements.linkUrl.value.trim(),
    linkText: form.elements.linkText.value,
    backgroundColor: form.elements.backgroundColor.value.trim(),
    textColor: form.elements.textColor.value.trim()
  };
}

function renderForm(content) {
  const value = state.draft;
  content.innerHTML = `
    <main class="announcement-manager">
      <header class="page-header announcement-page-header">
        <div><p class="announcement-eyebrow">STORE MESSAGE</p><h2>Announcement Manager</h2>
        <p>Manage the single message shown at the top of your storefront.</p><span id="announcement-dirty-note" class="announcement-dirty-note"></span></div>
      </header>
      <div id="announcement-status" class="announcement-status" role="status" aria-live="polite" hidden></div>
      <p id="announcement-validation-summary" class="announcement-validation-summary" role="alert"></p>
      <div class="announcement-layout">
        <form id="announcement-form" class="card announcement-form" novalidate>
          <div class="announcement-form-heading"><div><h3>Announcement details</h3><p>Changes stay private until published.</p></div>
            <label class="announcement-switch"><input name="enabled" type="checkbox" ${value.enabled ? "checked" : ""}><span>Enabled</span></label></div>
          <label class="announcement-field announcement-field-wide"><span>Announcement text</span>
            <textarea name="text" rows="3" maxlength="240" placeholder="Share a short update with visitors">${escapeHTML(value.text)}</textarea>
            <small data-announcement-error="text"></small></label>
          <div class="announcement-fields-grid">
            <label class="announcement-field announcement-field-wide"><span>Optional link URL</span>
              <input name="linkUrl" type="url" maxlength="2048" value="${escapeHTML(value.linkUrl)}" placeholder="https://example.com/page">
              <small data-announcement-error="linkUrl"></small></label>
            <label class="announcement-field announcement-field-wide"><span>Optional link text</span>
              <input name="linkText" type="text" maxlength="60" value="${escapeHTML(value.linkText)}" placeholder="Learn more">
              <small data-announcement-error="linkText"></small></label>
            <label class="announcement-field"><span>Background color (HEX)</span><span class="announcement-color-row">
              <input data-color-picker="backgroundColor" type="color" value="${escapeHTML(/^#[0-9a-f]{6}$/i.test(value.backgroundColor) ? value.backgroundColor : "#5b5ce2")}" aria-label="Choose background color">
              <input name="backgroundColor" type="text" maxlength="7" value="${escapeHTML(value.backgroundColor)}" placeholder="#5b5ce2" spellcheck="false"></span>
              <small data-announcement-error="backgroundColor"></small></label>
            <label class="announcement-field"><span>Text color (HEX)</span><span class="announcement-color-row">
              <input data-color-picker="textColor" type="color" value="${escapeHTML(/^#[0-9a-f]{6}$/i.test(value.textColor) ? value.textColor : "#ffffff")}" aria-label="Choose text color">
              <input name="textColor" type="text" maxlength="7" value="${escapeHTML(value.textColor)}" placeholder="#ffffff" spellcheck="false"></span>
              <small data-announcement-error="textColor"></small></label>
          </div>
          <div class="announcement-actions">
            <button id="announcement-save" type="button" class="btn btn-secondary">Save Changes</button>
            <button id="announcement-publish" type="button" class="btn btn-primary">Publish Changes</button>
            <button id="announcement-discard" type="button" class="btn btn-outline">Discard Changes</button>
          </div>
          <p class="announcement-updated">Last updated: <span>${escapeHTML(dateLabel(state.updatedAt))}</span></p>
        </form>
        <section class="card announcement-preview-card" aria-labelledby="announcement-preview-title">
          <div><h3 id="announcement-preview-title">Live preview</h3><p>Preview of the current Draft on desktop and mobile.</p></div>
          <div class="announcement-preview-shell"><div id="announcement-preview" class="announcement-preview" aria-live="polite"></div></div>
          <p class="announcement-disabled-note" ${value.enabled ? "hidden" : ""}>The bar is disabled and hidden from storefront visitors.</p>
          ${state.published ? "" : '<p class="announcement-empty-note">No announcement has been published yet. Visitors will not see a bar until you publish one.</p>'}
        </section>
      </div>
    </main>`;

  const form = document.getElementById("announcement-form");
  form.addEventListener("submit", (event) => event.preventDefault());
  form.addEventListener("input", () => {
    readForm();
    state.dirty = true;
    document.getElementById("announcement-dirty-note").textContent = "Draft changes not saved";
    setStatus("");
    validateAndRender();
    document.querySelector(".announcement-disabled-note").hidden = state.draft.enabled;
  });
  form.addEventListener("change", (event) => {
    if (event.target.matches("[data-color-picker]")) {
      form.elements[event.target.dataset.colorPicker].value = event.target.value;
      readForm();
      validateAndRender();
    }
  });
  // Keep color pickers in sync with typed HEX values.
  form.querySelectorAll("input[name$='Color']").forEach((input) => input.addEventListener("input", () => {
    if (/^#[0-9a-f]{6}$/i.test(input.value)) form.querySelector(`[data-color-picker="${input.name}"]`).value = input.value;
  }));
  document.getElementById("announcement-save").addEventListener("click", () => saveDraft());
  document.getElementById("announcement-publish").addEventListener("click", () => publishDraft());
  document.getElementById("announcement-discard").addEventListener("click", () => discardDraft());
  validateAndRender();
}

async function perform(action, successMessage, { skipValidation = false } = {}) {
  if (state.busy) return;
  readForm();
  if (!skipValidation) {
    const errors = validateAndRender();
    if (Object.keys(errors).length) {
      setStatus("Please correct the highlighted fields.", "error");
      return;
    }
  }
  state.busy = true;
  updateButtons();
  setStatus("Saving...", "info");
  try {
    state = { ...state, ...await action(), busy: false, dirty: false };
    renderForm(document.getElementById("admin-page-content"));
    setStatus(successMessage, "success");
  } catch (error) {
    state.busy = false;
    updateButtons();
    setStatus(error.message || "The announcement could not be saved. Try again.", "error");
  }
}

function saveDraft() {
  return perform(() => saveAnnouncementDraft(state.draft, state.revision), "Draft saved. It is not visible to visitors.");
}

function publishDraft() {
  readForm();
  if (Object.keys(validateAndRender()).length) return setStatus("Please correct the highlighted fields.", "error");
  if (!window.confirm("Publish these announcement changes now? Visitors will see this configuration.")) return;
  return perform(() => publishAnnouncement(state.draft, state.revision), "Announcement published.");
}

function discardDraft() {
  if (!window.confirm("Discard the current Draft and restore the latest Published announcement?")) return;
  return perform(() => discardAnnouncementDraft(state.revision), "Draft restored from the Published announcement.", { skipValidation: true });
}

export async function renderAnnouncementManager() {
  const content = document.getElementById("admin-page-content");
  content.innerHTML = '<main class="announcement-manager"><p class="announcement-loading" role="status">Loading announcement settings...</p></main>';
  try {
    state = { ...await loadAnnouncementSettings(), busy: false };
    renderForm(content);
  } catch (error) {
    content.innerHTML = `<main class="announcement-manager"><div class="announcement-load-error" role="alert"><h2>Announcement Manager could not load</h2><p>${escapeHTML(error.message || "Check your connection and admin access, then try again.")}</p><button class="btn btn-secondary" type="button" id="announcement-reload">Reload</button></div></main>`;
    document.getElementById("announcement-reload").addEventListener("click", () => renderAnnouncementManager());
  }
}
