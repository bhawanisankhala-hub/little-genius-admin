/** Admin Messages inbox and detail view. */
import {
  applyBulkMessageAction,
  deleteMessage,
  getMessage,
  getMessageMetrics,
  getMessagesPage,
  setMessageStatus
} from "../../services/messages.js";
import { navigate } from "../../core/router.js";
import { notify } from "../../services/notifications.js";

const PAGE_SIZE = 20;
const STATUS_CLASS = { Unread: "warning", Read: "info", Resolved: "success" };
let routeSequence = 0;

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));

function dateParts(value) {
  const date = value?.toDate ? value.toDate() : new Date(value || NaN);
  if (Number.isNaN(date.getTime())) return { date: "Date unavailable", time: "" };
  const format = (options) => new Intl.DateTimeFormat("en-IN", {
    ...options, timeZone: "Asia/Kolkata"
  }).format(date);
  return {
    date: format({ day: "2-digit", month: "short", year: "numeric" }),
    time: format({ hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true })
  };
}

function badge(status) {
  return `<span class="order-status-badge ${STATUS_CLASS[status] || "neutral"}">${esc(status || "Unknown")}</span>`;
}

function metricsHtml(metrics) {
  return [
    ["Total Messages", metrics.total, "All received messages"],
    ["Unread Messages", metrics.unread, "Awaiting review"],
    ["Resolved Messages", metrics.resolved, "Marked resolved"]
  ].map(([label, value, note]) => `<article class="card message-metric-card"><span>${label}</span><strong>${esc(value)}</strong><small>${note}</small></article>`).join("");
}

function messageRow(message, state) {
  const selected = state.selected.has(message.id);
  const date = dateParts(message.createdAt);
  return `<tr class="${message.status === "Unread" ? "message-row-unread" : ""}">
    <td><input type="checkbox" data-message-select="${esc(message.id)}" ${selected ? "checked" : ""} aria-label="Select message from ${esc(message.name)}"></td>
    <td><strong class="message-sender-name">${esc(message.name)}</strong></td>
    <td><a class="message-email" href="mailto:${esc(message.email)}">${esc(message.email)}</a></td>
    <td><span class="message-subject">${esc(message.subject)}</span></td>
    <td><p class="message-preview">${esc(message.message)}</p></td>
    <td><time>${esc(date.date)}<small>${esc(date.time)}</small></time></td>
    <td>${badge(message.status)}</td>
    <td><button type="button" class="btn-secondary btn-sm" data-view-message="${esc(message.id)}">View</button></td>
  </tr>`;
}

function bulkToolbar(state) {
  const selectedCount = state.selected.size;
  const disabled = selectedCount ? "" : "disabled";
  return `<div class="message-bulk-toolbar" aria-label="Bulk message actions">
    <span class="message-selection-count"><strong>${selectedCount}</strong> selected</span>
    <div class="message-bulk-actions">
      <button type="button" class="btn-secondary btn-sm" data-bulk-action="Read" ${disabled}>Mark as Read</button>
      <button type="button" class="btn-secondary btn-sm" data-bulk-action="Unread" ${disabled}>Mark as Unread</button>
      <button type="button" class="btn-secondary btn-sm" data-bulk-action="Resolved" ${disabled}>Mark Resolved</button>
      <button type="button" class="btn-outline btn-sm" data-export-selected ${disabled}>Export Selected</button>
      <button type="button" class="btn-danger btn-sm" data-bulk-action="Delete" ${disabled}>Delete Selected</button>
    </div>
  </div>`;
}

function listHtml(state) {
  const metrics = state.metrics
    ? `<section class="messages-metrics-grid" aria-label="Message summary">${metricsHtml(state.metrics)}</section>`
    : state.metricsError
      ? `<div class="message-error-card" role="alert"><strong>Message summary unavailable</strong><p>${esc(state.metricsError)}</p><button type="button" class="btn-secondary btn-sm" data-retry-metrics>Retry summary</button></div>`
      : `<div class="messages-loading" role="status">Loading message summary…</div>`;
  const tabs = ["All", "Unread", "Read", "Resolved"].map((status) => {
    const count = status === "All" ? state.metrics?.total : state.metrics?.[status.toLowerCase()];
    return `<button type="button" data-status-tab="${status}" aria-pressed="${state.filters.status === status}" class="${state.filters.status === status ? "active" : ""}">${status}<span>${Number.isFinite(count) ? esc(count) : "—"}</span></button>`;
  }).join("");
  const page = state.error
    ? `<div class="message-error-card" role="alert"><strong>Messages could not be loaded</strong><p>${esc(state.error)}</p><button type="button" class="btn-secondary btn-sm" data-retry>Retry</button></div>`
    : state.loading ? `<div class="messages-loading" role="status">Loading messages…</div>`
      : state.page?.messages.length
        ? `<div class="table-wrapper messages-table-wrapper"><table class="data-table messages-table"><thead><tr>
          <th><input type="checkbox" data-select-page ${state.page.messages.length && state.page.messages.every(({ id }) => state.selected.has(id)) ? "checked" : ""} aria-label="Select all messages on this page"></th>
          <th>Sender Name</th><th>Email</th><th>Subject</th><th>Message Preview</th><th>Received Date</th><th>Status</th><th>Actions</th>
        </tr></thead><tbody>${state.page.messages.map((message) => messageRow(message, state)).join("")}</tbody></table></div>
        <footer class="messages-pagination"><span>Page ${state.pageIndex + 1}${state.page.hasMore ? " · more results" : " · end"}</span><div><button type="button" class="btn-secondary btn-sm" data-prev ${state.pageIndex === 0 ? "disabled" : ""}>Previous</button><button type="button" class="btn-secondary btn-sm" data-next ${state.page.hasMore ? "" : "disabled"}>Next</button></div></footer>`
        : `<div class="message-empty-state"><span aria-hidden="true">✉</span><h2>${state.filters.search || state.filters.status !== "All" || state.filters.startDate || state.filters.endDate ? "No messages match these filters" : "No messages yet"}</h2><p>${state.filters.search || state.filters.status !== "All" || state.filters.startDate || state.filters.endDate ? "Adjust the search, status, or date range and try again." : "Messages will appear here when received. No sample messages are shown."}</p></div>`;

  return `<main class="messages-page">
    <header class="page-header messages-heading"><div><p class="messages-eyebrow">CUSTOMER EXPERIENCE</p><h1>Messages</h1><p>Review and organize incoming customer messages.</p></div></header>
    ${metrics}
    <section class="messages-inbox card">
      <div class="messages-inbox-heading"><div><h2>Message Inbox</h2><p>Use filters to find a message. Replies are handled in your email application.</p></div></div>
      <div class="messages-status-tabs" role="group" aria-label="Filter messages by status">${tabs}</div>
      <form class="messages-filter-form" data-message-filter>
        <label class="messages-search-field"><span>Search name, email, or subject</span><input name="search" type="search" maxlength="120" value="${esc(state.filters.search)}" placeholder="Enter one word or email token"></label>
        <label><span>Received from</span><input name="startDate" type="date" value="${esc(state.filters.startDate)}"></label>
        <label><span>Received to</span><input name="endDate" type="date" value="${esc(state.filters.endDate)}"></label>
        <label><span>Sort by received date</span><select name="sort"><option value="newest" ${state.filters.sort === "newest" ? "selected" : ""}>Newest first</option><option value="oldest" ${state.filters.sort === "oldest" ? "selected" : ""}>Oldest first</option></select></label>
        <div class="messages-filter-actions"><button class="btn-primary btn-sm">Apply</button><button type="button" class="btn-secondary btn-sm" data-clear-filters>Clear</button></div>
        <small class="messages-search-note">Search matches one normalized word stored with the message. Date range uses India Standard Time.</small>
      </form>
      ${bulkToolbar(state)}
      ${page}
    </section>
  </main>`;
}

async function loadMessages(root, state, { refreshMetrics = false } = {}) {
  const requestId = ++routeSequence;
  state.loading = true;
  state.error = "";
  root.innerHTML = listHtml(state);
  if (refreshMetrics || !state.metrics) {
    try { state.metrics = await getMessageMetrics(); state.metricsError = ""; }
    catch (error) { state.metricsError = error.message || "Message summary could not be loaded."; }
  }
  try {
    state.page = await getMessagesPage({ ...state.filters, cursor: state.cursors[state.pageIndex] || null });
  } catch (error) {
    state.page = null;
    state.error = error.message || "Messages could not be loaded.";
  }
  if (!root.isConnected || requestId !== routeSequence) return;
  state.loading = false;
  root.innerHTML = listHtml(state);
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function exportSelected(state) {
  const rows = [...state.selected.values()];
  if (!rows.length) return;
  const columns = ["Sender Name", "Email", "Subject", "Message", "Received Date", "Status"];
  const content = [columns, ...rows.map((message) => [
    message.name, message.email, message.subject, message.message,
    dateParts(message.createdAt).date, message.status
  ])].map((row) => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `messages-selected-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function bindListEvents(root, state) {
  root.addEventListener("submit", async (event) => {
    if (!event.target.matches("[data-message-filter]")) return;
    event.preventDefault();
    const form = event.target.elements;
    state.filters = {
      ...state.filters,
      search: form.search.value.trim(),
      startDate: form.startDate.value,
      endDate: form.endDate.value,
      sort: form.sort.value
    };
    state.cursors = [null];
    state.pageIndex = 0;
    await loadMessages(root, state);
  });
  root.addEventListener("change", async (event) => {
    const checkbox = event.target;
    if (checkbox.matches("[data-select-page]")) {
      for (const message of state.page?.messages || []) {
        if (checkbox.checked) state.selected.set(message.id, message);
        else state.selected.delete(message.id);
      }
      await loadMessages(root, state);
      return;
    }
    if (checkbox.matches("[data-message-select]")) {
      const message = state.page?.messages.find((item) => item.id === checkbox.dataset.messageSelect);
      if (message && checkbox.checked) state.selected.set(message.id, message);
      else state.selected.delete(checkbox.dataset.messageSelect);
      await loadMessages(root, state);
    }
  });
  root.addEventListener("click", async (event) => {
    const button = event.target.closest("button");
    if (!button || !root.contains(button)) return;
    if (button.hasAttribute("data-status-tab")) {
      state.filters.status = button.dataset.statusTab;
      state.cursors = [null]; state.pageIndex = 0;
      await loadMessages(root, state); return;
    }
    if (button.hasAttribute("data-clear-filters")) {
      state.filters = { status: "All", search: "", startDate: "", endDate: "", sort: "newest" };
      state.cursors = [null]; state.pageIndex = 0;
      await loadMessages(root, state); return;
    }
    if (button.hasAttribute("data-retry")) { await loadMessages(root, state, { refreshMetrics: true }); return; }
    if (button.hasAttribute("data-retry-metrics")) { await loadMessages(root, state, { refreshMetrics: true }); return; }
    if (button.hasAttribute("data-next") && state.page?.hasMore) {
      state.cursors[state.pageIndex + 1] = state.page.nextCursor; state.pageIndex++;
      await loadMessages(root, state); return;
    }
    if (button.hasAttribute("data-prev") && state.pageIndex > 0) {
      state.pageIndex--; await loadMessages(root, state); return;
    }
    if (button.hasAttribute("data-export-selected")) { exportSelected(state); return; }
    if (button.hasAttribute("data-view-message")) {
      await navigate(`/messages/${encodeURIComponent(button.dataset.viewMessage)}`); return;
    }
    if (!button.hasAttribute("data-bulk-action")) return;
    const action = button.dataset.bulkAction;
    const ids = [...state.selected.keys()];
    if (action === "Delete" && !window.confirm(`Permanently delete ${ids.length} selected message(s)? This cannot be undone.`)) return;
    button.disabled = true;
    try {
      const result = await applyBulkMessageAction(ids, action);
      result.completedIds.forEach((id) => state.selected.delete(id));
      notify.success("Messages updated", `${result.completedIds.length} message(s) ${action === "Delete" ? "deleted" : `marked ${action.toLowerCase()}`}.`);
      await loadMessages(root, state, { refreshMetrics: true });
    } catch (error) {
      (error.completedIds || []).forEach((id) => state.selected.delete(id));
      notify.error("Bulk action incomplete", error.message);
      await loadMessages(root, state, { refreshMetrics: true });
    }
  });
}

export async function renderMessages() {
  const root = document.getElementById("admin-page-content");
  if (!root) return;
  routeSequence++;
  const state = {
    metrics: null, metricsError: "", page: null, error: "", loading: true,
    filters: { status: "All", search: "", startDate: "", endDate: "", sort: "newest" },
    cursors: [null], pageIndex: 0, selected: new Map()
  };
  root.innerHTML = listHtml(state);
  bindListEvents(root, state);
  await loadMessages(root, state, { refreshMetrics: true });
}

function detailsHtml(message, statusError = "") {
  const received = dateParts(message.createdAt);
  const statusActions = [
    ["Read", "Mark as Read", "btn-primary"],
    ["Unread", "Mark as Unread", "btn-secondary"],
    ["Resolved", "Mark as Resolved", "btn-secondary"]
  ].filter(([status]) => message.status !== status).map(([status, label, cls]) =>
    `<button type="button" class="${cls}" data-set-status="${status}">${label}</button>`
  ).join("");
  return `<main class="messages-page messages-detail-page">
    <header class="messages-detail-heading"><a class="btn-secondary messages-back-link" href="#/messages" data-link><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/><path d="M9 12h12"/></svg><span>Back to Messages</span></a><div><p class="messages-eyebrow">MESSAGE DETAILS</p><h1>${esc(message.subject)}</h1></div></header>
    ${statusError ? `<div class="message-error-card" role="alert"><strong>Message status was not updated</strong><p>${esc(statusError)}</p></div>` : ""}
    <section class="message-detail-overview card"><div><h2>${esc(message.name)}</h2><a href="mailto:${esc(message.email)}">${esc(message.email)}</a></div>${badge(message.status)}</section>
    <div class="message-detail-grid">
      <section class="card message-detail-card"><header><span>MESSAGE</span><h2>${esc(message.subject)}</h2></header><p class="message-detail-body">${esc(message.message)}</p></section>
      <aside class="card message-detail-card message-meta-card"><h2>Message Information</h2><dl><div><dt>Received date</dt><dd>${esc(received.date)}</dd></div><div><dt>Received time (IST)</dt><dd>${esc(received.time)}</dd></div><div><dt>Current status</dt><dd>${badge(message.status)}</dd></div></dl>
        <div class="message-detail-actions">${statusActions}<button type="button" class="btn-danger" data-delete-message>Delete Message</button></div>
      </aside>
    </div>
  </main>`;
}

export async function renderMessageDetails(messageId) {
  const sequence = ++routeSequence;
  const root = document.getElementById("admin-page-content");
  if (!root) return;
  root.innerHTML = `<main class="messages-page"><div class="messages-loading" role="status">Loading message…</div></main>`;
  let message;
  try { message = await getMessage(messageId); }
  catch (error) {
    if (!root.isConnected || sequence !== routeSequence) return;
    root.innerHTML = `<main class="messages-page"><div class="message-error-card" role="alert"><strong>Message could not be loaded</strong><p>${esc(error.message)}</p><a class="btn-secondary" href="#/messages" data-link>Back to Messages</a></div></main>`;
    return;
  }
  if (!message) {
    root.innerHTML = `<main class="messages-page"><div class="message-empty-state"><h2>Message not found</h2><a class="btn-secondary" href="#/messages" data-link>Back to Messages</a></div></main>`;
    return;
  }
  let statusError = "";
  if (message.status === "Unread") {
    try { await setMessageStatus(message.id, "Read"); message.status = "Read"; }
    catch (error) { statusError = error.message || "The message could not be marked as read."; }
  }
  if (!root.isConnected || sequence !== routeSequence) return;
  root.innerHTML = detailsHtml(message, statusError);
  root.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-set-status], button[data-delete-message]");
    if (!button || !root.contains(button)) return;
    if (button.hasAttribute("data-delete-message") && !window.confirm("Permanently delete this message? This cannot be undone.")) return;
    button.disabled = true;
    try {
      if (button.hasAttribute("data-delete-message")) {
        await deleteMessage(message.id);
        notify.success("Message deleted", "The selected message was permanently deleted.");
        await navigate("/messages", { replace: true });
        return;
      }
      const status = button.dataset.setStatus;
      await setMessageStatus(message.id, status);
      message.status = status;
      statusError = "";
      root.innerHTML = detailsHtml(message);
    } catch (error) {
      notify.error("Message was not changed", error.message);
      button.disabled = false;
    }
  });
}

