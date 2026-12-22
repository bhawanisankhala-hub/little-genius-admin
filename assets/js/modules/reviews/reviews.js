import { getReviewAudit, getReviewDetails, getReviewMetrics, getReviewsPage, moderateReview, reconcilePublicReviews } from "../../services/reviews.js";
import { navigate } from "../../core/router.js";
import { getState } from "../../core/state.js";
import { notify } from "../../services/notifications.js";

const statusClass = { Pending: "warning", Approved: "success", Rejected: "danger" };
let sequence = 0;
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const dateText = (v) => {
  const d = v?.toDate ? v.toDate() : new Date(v || NaN);
  return Number.isNaN(d.getTime()) ? "Date unavailable" : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(d);
};
const badge = (s) => `<span class="order-status-badge ${statusClass[s] || "neutral"}">${esc(s || "Unknown")}</span>`;

function metricsHtml(m) {
  return [["total", "Total Reviews", m.total, "All non-deleted"], ["pending", "Pending", m.pending, "Awaiting moderation"], ["approved", "Approved", m.approved, "Approved reviews"], ["rejected", "Rejected", m.rejected, "Hidden reviews"], ["averageRating", "Average Rating", Number.isFinite(m.averageRating) ? `${m.averageRating.toFixed(1)} / 5` : "\u2014", "Approved only"]]
    .map(([key, label, value, note]) => {
      const error = m.errors?.[key];
      const diagnostic = key === "averageRating" && error && isActiveAdmin()
        ? `<small class="review-metric-diagnostic"><strong>Error ${esc(error.code || "unknown")}:</strong> ${esc(safeMetricErrorMessage(error.message))}</small>`
        : "";
      return `<article class="card review-metric-card"><span>${label}</span><strong>${error ? "Unavailable" : esc(value)}</strong><small>${error ? "Could not be loaded" : note}</small>${diagnostic}</article>`;
    }).join("");
}

function isActiveAdmin() {
  const { isAuthenticated, user, adminProfile } = getState();
  return isAuthenticated === true && Boolean(user?.uid) &&
    adminProfile?.uid === user.uid && adminProfile.role === "admin" &&
    adminProfile.status === "active";
}

function safeMetricErrorMessage(message) {
  return String(message || "No error message was provided.")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[redacted private key]")
    .replace(/\bBearer\s+[^\s"'`]+/gi, "Bearer [redacted]")
    .replace(/\bAIza[A-Za-z0-9_-]{20,}\b/g, "[redacted API key]")
    .replace(/\b(access[_ -]?token|refresh[_ -]?token|id[_ -]?token|private[_ -]?key|authorization)\b\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email redacted]")
    .replace(/(access_token|refresh_token|id_token|key)=([^&\s]+)/gi, "$1=[redacted]")
    .replace(/https?:\/\/[^\s]+/gi, "[link redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 500);
}

function metricFailuresHtml(metrics) {
  const labels = { total: "Total Reviews", pending: "Pending", approved: "Approved", rejected: "Rejected", averageRating: "Average Rating" };
  const failed = Object.keys(metrics?.errors || {}).filter((key) => labels[key]).map((key) => labels[key]);
  return failed.length
    ? `<div class="reviews-error-card" role="alert"><strong>Some metrics are unavailable</strong><p>${esc(failed.join(", "))} could not be loaded. Other metric results are shown where available.</p><button class="btn-secondary btn-sm" data-retry-metrics>Retry metrics</button></div>`
    : "";
}

function rowHtml(r) {
  const rev = `data-id="${esc(r.reviewId)}" data-revision="${r.revision}"`;
  return `<tr><td><strong>${esc(r.customerName)}</strong></td><td><span class="review-rating" aria-label="${r.rating} of 5 stars">${"★".repeat(r.rating)}${"☆".repeat(5-r.rating)}</span></td><td><p class="review-message-preview">${esc(r.message)}</p></td><td>${esc(dateText(r.createdAt))}</td><td>${badge(r.status)}</td><td><div class="review-row-actions"><button class="btn-secondary btn-sm" data-action="view" ${rev}>View</button><button class="btn-secondary btn-sm" data-action="edit" ${rev}>Edit</button>${r.status !== "Approved" ? `<button class="btn-primary btn-sm" data-action="approve" ${rev}>Approve</button>` : ""}${r.status !== "Rejected" ? `<button class="btn-secondary btn-sm" data-action="reject" ${rev}>Reject</button>` : ""}<button class="btn-danger btn-sm" data-action="delete" ${rev}>Soft delete</button></div></td></tr>`;
}

function pageHtml(s) {
  const f = s.filters;
  const listing = s.error
    ? `<div class="reviews-error-card" role="alert"><strong>Reviews could not be loaded</strong><p>${esc(s.error)}</p><button class="btn-secondary btn-sm" data-retry>Retry</button></div>`
    : s.loading ? `<div class="reviews-loading" role="status">Loading reviews…</div>`
      : s.page?.reviews.length
        ? `<div class="table-wrapper reviews-table-wrapper"><table class="data-table reviews-table"><thead><tr><th>Customer</th><th>Rating</th><th>Review</th><th>Date</th><th>Status</th><th>Actions</th></tr></thead><tbody>${s.page.reviews.map(rowHtml).join("")}</tbody></table></div><footer class="reviews-pagination"><span>Page ${s.index + 1}${s.page.hasMore ? " · more results" : " · end"}</span><div><button class="btn-secondary btn-sm" data-prev ${s.index === 0 ? "disabled" : ""}>Previous</button><button class="btn-secondary btn-sm" data-next ${!s.page.hasMore ? "disabled" : ""}>Next</button></div></footer>`
        : `<div class="review-empty-state"><span class="review-empty-icon" aria-hidden="true">☆</span><h3>${f.status === "All" && f.rating === "All" && !f.search ? "No reviews yet" : "No reviews match these filters"}</h3><p>${f.status === "All" && f.rating === "All" && !f.search ? "Reviews appear after a trusted service verifies an eligible purchase. This admin panel does not create reviews or verify purchases." : "Try changing the search or filters."}</p></div>`;
  return `<main class="reviews-page"><header class="page-header reviews-heading"><div><p class="reviews-eyebrow">CUSTOMER EXPERIENCE</p><h1>Reviews</h1><p>Review customer feedback and manage moderation.</p></div><button class="btn-secondary btn-sm" type="button" data-reconcile-public>Sync approved public reviews</button></header>
    ${s.metricsError ? `<div class="reviews-error-card" role="alert"><strong>Metrics unavailable</strong><p>${esc(s.metricsError)}</p><button class="btn-secondary btn-sm" data-retry-metrics>Retry metrics</button></div>` : s.metrics ? `${metricFailuresHtml(s.metrics)}<section class="reviews-metrics-grid" aria-label="Review summary">${metricsHtml(s.metrics)}</section>` : `<div class="reviews-loading">Loading review metrics&hellip;</div>`}
     <section class="reviews-list-card card"><div class="reviews-list-heading"><div><h2>Review inbox</h2><p>Every moderation action is retained in the audit history.</p></div></div>
    <div class="reviews-status-tabs" role="group" aria-label="Filter reviews by status">${[["All","total"],["Pending","pending"],["Approved","approved"],["Rejected","rejected"]].map(([label,key])=>`<button type="button" aria-pressed="${f.status===label}" class="${f.status===label?"active":""}" data-status-tab="${label}">${label}<span>${s.metrics && !s.metrics.errors?.[key] ? esc(s.metrics[key] ?? "&mdash;") : "&mdash;"}</span></button>`).join("")}</div>
    <form class="review-filter-form" data-filter><label class="review-search-field"><span>Search one word</span><input name="search" maxlength="80" value="${esc(f.search)}" placeholder="Name or review text"></label>
    <label><span>Rating</span><select name="rating"><option value="All">All</option>${[5,4,3,2,1].map(x => `<option value="${x}" ${String(f.rating)===String(x)?"selected":""}>${x} stars</option>`).join("")}</select></label>
    <label><span>Sort</span><select name="sort"><option value="newest" ${f.sort==="newest"?"selected":""}>Newest</option><option value="oldest" ${f.sort==="oldest"?"selected":""}>Oldest</option></select></label>
    <label><span>Rows</span><select name="pageSize">${[10,20,50,100].map(x => `<option value="${x}" ${f.pageSize===x?"selected":""}>${x}</option>`).join("")}</select></label>
    <div class="review-filter-actions"><button class="btn-primary btn-sm">Apply</button><button class="btn-secondary btn-sm" type="button" data-clear>Clear</button></div><p class="review-search-note">Search is an exact normalized word match, not phrase or substring search.</p></form>${listing}</section>
    <dialog class="review-dialog" data-dialog aria-labelledby="review-dialog-title"></dialog></main>`;
}

async function load(root, s, metrics = false) {
  const id = ++sequence;
  s.loading = true; s.error = ""; s.page = null; root.innerHTML = pageHtml(s);
  if (metrics || !s.metrics) {
    try { s.metrics = await getReviewMetrics(); s.metricsError = ""; }
    catch (e) { s.metricsError = e.message; }
  }
  try { s.page = await getReviewsPage({ ...s.filters, cursor: s.cursors[s.index] || null }); }
  catch (e) { s.error = e.message; }
  if (!root.isConnected || id !== sequence) return;
  s.loading = false; root.innerHTML = pageHtml(s);
}

function attachListEvents(root, s) {
  root.addEventListener("submit", async (e) => {
    if (!e.target.matches("[data-filter]")) return;
    e.preventDefault();
    const f = e.target.elements;
    s.filters = { search: f.search.value.trim(), status: s.filters.status, rating: f.rating.value, sort: f.sort.value, pageSize: Number(f.pageSize.value) };
    s.cursors = [null]; s.index = 0; await load(root, s);
  });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b || !root.contains(b)) return;
    if (b.hasAttribute("data-reconcile-public")) {
      if (!window.confirm("Sync existing approved, verified reviews to the privacy-filtered public reviews collection? This changes public review projections only.")) return;
      b.disabled = true;
      try {
        const count = await reconcilePublicReviews();
        notify.success("Public reviews synchronized", `${count} approved review records checked.`);
      } catch (err) {
        notify.error("Public reviews were not synchronized", err.message);
        b.disabled = false;
      }
      return;
    }
    if (b.hasAttribute("data-status-tab")) { s.filters.status=b.dataset.statusTab; s.cursors=[null]; s.index=0; await load(root,s); return; }
    if (b.hasAttribute("data-clear")) { s.filters = { ...s.filters, search:"", status:"All", rating:"All" }; s.cursors=[null]; s.index=0; await load(root,s); return; }
    if (b.hasAttribute("data-retry")) { await load(root,s); return; }
    if (b.hasAttribute("data-retry-metrics")) { s.metrics=null; await load(root,s,true); return; }
    if (b.hasAttribute("data-next") && s.page?.hasMore) { s.cursors[s.index+1]=s.page.nextCursor; s.index++; await load(root,s); return; }
    if (b.hasAttribute("data-prev") && s.index>0) { s.index--; await load(root,s); return; }
    const { action, id } = b.dataset;
    if (!action) return;
    if (action === "view") { await navigate(`/reviews/${encodeURIComponent(id)}`); return; }
    if (action === "edit") { await editDialog(root,s,id); return; }
    if (action === "delete" && !window.confirm("Soft-delete this review? It will be retained with its audit history.")) return;
    b.disabled=true;
    try { await moderateReview(id, ({approve:"Approve",reject:"Reject",delete:"SoftDelete"})[action], null, Number(b.dataset.revision)); notify.success(({approve:"Review approved",reject:"Review rejected",delete:"Review soft-deleted"})[action],"Moderation and audit history saved."); await load(root,s,true); }
    catch (err) { notify.error("Review was not changed",err.message); b.disabled=false; }
  });
}

async function editDialog(root, s, reviewId, supplied = null, onSaved = null) {
  const dialog = root.querySelector("[data-dialog]");
  let r=supplied;
  try { r ||= await getReviewDetails(reviewId); } catch(e) { notify.error("Review unavailable",e.message); return; }
  if (!r || r.deletedAt != null) { notify.error("Review unavailable","Deleted or missing reviews cannot be edited."); return; }
  dialog.innerHTML=`<form class="review-dialog-form" data-edit><header><div><p class="reviews-eyebrow">MODERATION</p><h2 id="review-dialog-title">Edit review</h2></div><button type="button" data-close aria-label="Close">×</button></header><label>Customer display name<input name="customerName" maxlength="120" required value="${esc(r.customerName)}"></label><label>Rating<select name="rating">${[5,4,3,2,1].map(n=>`<option value="${n}" ${n===r.rating?"selected":""}>${n} stars</option>`).join("")}</select></label><label>Review message<textarea name="message" maxlength="3000" rows="6" required>${esc(r.message)}</textarea></label><p>Purchase and verification fields cannot be edited.</p><footer><button type="button" class="btn-secondary" data-close>Cancel</button><button class="btn-primary">Save changes</button></footer><input type="hidden" name="revision" value="${r.revision}"></form>`;
  dialog.showModal(); dialog.querySelectorAll("[data-close]").forEach(x=>x.onclick=()=>dialog.close());
  dialog.querySelector("form").onsubmit=async(e)=>{e.preventDefault();const f=e.currentTarget;const save=f.querySelector('[type="submit"],button:not([type])');save.disabled=true;try{await moderateReview(reviewId,"Edit",{customerName:f.elements.customerName.value,rating:Number(f.elements.rating.value),message:f.elements.message.value},Number(f.elements.revision.value));dialog.close();notify.success("Review updated","Edit and audit event saved.");if(onSaved) await onSaved(); else await load(root,s,true);}catch(err){notify.error("Review was not updated",err.message);save.disabled=false;}};
}

export async function renderReviews() {
  const root=document.getElementById("admin-page-content");
  const s={metrics:null,metricsError:"",page:null,error:"",loading:true,filters:{status:"All",rating:"All",search:"",sort:"newest",pageSize:20},cursors:[null],index:0};
  root.innerHTML=pageHtml(s);attachListEvents(root,s);await load(root,s,true);
}

function detailHtml(r,audits,auditError) {
  const isDeleted=r.deletedAt!=null;
  return `<main class="reviews-page"><header class="reviews-heading reviews-detail-heading"><a href="#/reviews" class="btn-secondary" data-link>← Back to Reviews</a><div><p class="reviews-eyebrow">REVIEW RECORD</p><h1>Review Details</h1><p>Review ID <code>${esc(r.reviewId)}</code></p></div></header>
  <section class="review-detail-overview card"><div><span class="review-rating">${"★".repeat(r.rating)}${"☆".repeat(5-r.rating)}</span><h2>${esc(r.customerName)}</h2><p>${esc(r.customerName)} · ${esc(dateText(r.createdAt))}</p></div><div>${badge(isDeleted?"Deleted":r.status)}<span class="badge ${r.verifiedPurchase===true?"badge-info":"badge-neutral"}">${r.verifiedPurchase===true?"Verified purchase":"Not verified"}</span></div></section>
  <div class="review-detail-grid"><section class="card review-detail-card"><h2>Review</h2><p class="review-detail-message">${esc(r.message)}</p><dl><div><dt>Rating</dt><dd>${r.rating} / 5</dd></div><div><dt>Order ID</dt><dd><code>${esc(r.orderId)}</code></dd></div><div><dt>Created</dt><dd>${esc(dateText(r.createdAt))}</dd></div><div><dt>Last updated</dt><dd>${esc(dateText(r.updatedAt))}</dd></div><div><dt>Revision</dt><dd>${r.revision}</dd></div></dl></section>
  <section class="card review-detail-card"><h2>Moderation</h2>${isDeleted?`<p>Soft-deleted ${esc(dateText(r.deletedAt))}. Retained privately; editing is disabled.</p>`:`<div class="review-detail-actions"><button class="btn-secondary" data-detail="edit">Edit</button>${r.status!=="Approved"?'<button class="btn-primary" data-detail="approve">Approve</button>':""}${r.status!=="Rejected"?'<button class="btn-secondary" data-detail="reject">Reject</button>':""}<button class="btn-danger" data-detail="delete">Soft delete</button></div>`}</section>
  <section class="card review-detail-card review-audit-card"><h2>Audit history</h2>${auditError?`<p role="alert">${esc(auditError)}</p><button type="button" class="btn-secondary btn-sm" data-retry-audit>Retry audit history</button>`:audits.length?`<ol class="review-audit-list">${audits.map(a=>`<li><strong>${esc(a.action)} · ${esc(a.previousStatus||"—")} → ${esc(a.newStatus||"—")}</strong><p>${esc(dateText(a.changedAt))} · Admin ${esc(a.changedBy)}</p></li>`).join("")}</ol>`:"<p>No moderation events recorded.</p>"}</section></div><dialog class="review-dialog" data-dialog aria-labelledby="review-dialog-title"></dialog></main>`;
}

export async function renderReviewDetails(reviewId) {
  sequence += 1;
  const root=document.getElementById("admin-page-content");
  root.innerHTML='<main class="reviews-page"><div class="reviews-loading">Loading review details…</div></main>';
  let r;
  try { r=await getReviewDetails(reviewId); } catch(e) { root.innerHTML=`<main class="reviews-page"><section class="reviews-error-card" role="alert"><h1>Review details unavailable</h1><p>${esc(e.message)}</p><a href="#/reviews" data-link class="btn-secondary">Back to Reviews</a><button data-retry-detail class="btn-secondary">Retry</button></section></main>`;root.querySelector("[data-retry-detail]").onclick=()=>renderReviewDetails(reviewId);return; }
  if(!r){root.innerHTML='<main class="reviews-page"><section class="reviews-error-card"><h1>Review not found</h1><a href="#/reviews" data-link class="btn-secondary">Back to Reviews</a></section></main>';return;}
  let audits=[],auditError="";try{audits=await getReviewAudit(reviewId);}catch(e){auditError=e.message;}
  root.innerHTML=detailHtml(r,audits,auditError);
  root.addEventListener("click",async(e)=>{const retry=e.target.closest("[data-retry-audit]");if(retry){retry.disabled=true;await renderReviewDetails(reviewId);return;}const b=e.target.closest("[data-detail]");if(!b)return;const action=b.dataset.detail;if(action==="edit"){const s={filters:{status:"All",rating:"All",search:"",sort:"newest",pageSize:20}};await editDialog(root,s,reviewId,r,()=>renderReviewDetails(reviewId));return;}if(action==="delete"&&!window.confirm("Soft-delete this review? The record and audit trail will be retained."))return;b.disabled=true;try{await moderateReview(reviewId,({approve:"Approve",reject:"Reject",delete:"SoftDelete"})[action],null,r.revision);notify.success("Review updated","Moderation and audit history saved.");await navigate("/reviews",{replace:true});}catch(err){notify.error("Review was not changed",err.message);b.disabled=false;}});
}
