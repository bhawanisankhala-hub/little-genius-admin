
/**
 * LITTLE GENIUS ADMIN PANEL
 * CUSTOMER MANAGEMENT MODULE
 */

import { getCustomers, resetCustomerListCache } from "../../services/customers.js";
import { navigate } from "../../core/router.js";

const PAGE_SIZE = 20;

let currentPage = 1;
let customers = [];
let isLoading = false;
let isExporting = false;
let searchQuery = "";
let hasMoreCustomers = false;
let customersRequestId = 0;
let searchComplete = true;
let searchScanned = 0;

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };

    return entities[char];
  });
}

function formatCurrency(amount = 0) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2
  }).format(Number(amount) || 0);
}

function formatDate(value) {
  if (!value) return "—";

  const date = value?.toDate
    ? value.toDate()
    : new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function getInitials(name = "") {
  return String(name)
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("") || "C";
}

function renderCustomerRow(customer) {
  const customerId = escapeHTML(customer.customerId || "");
  const name = escapeHTML(customer.name || "Unnamed Customer");
  const email = escapeHTML(customer.email || "—");
  const phone = escapeHTML(customer.phone || "—");

  return `
    <tr data-customer-id="${customerId}">
      <td>
        <div class="customer-profile-cell">
          <div class="customer-avatar">
            ${escapeHTML(getInitials(customer.name))}
          </div>

          <div class="customer-profile-info">
            <strong>${name}</strong>
            <span>${email}</span>
          </div>
        </div>
      </td>

      <td>${phone}</td>

      <td>${Number(customer.totalOrders) || 0}</td>

      <td>
        <strong>${formatCurrency(customer.totalSpent)}</strong>
      </td>

      <td>${formatDate(customer.createdAt)}</td>

      <td>
        <button
          type="button"
          class="customer-action-btn"
          data-action="view"
          data-customer-id="${customerId}"
          aria-label="View customer"
        >
          View Customer
        </button>
      </td>
    </tr>
  `;
}

function renderTableRows() {
  if (!customers.length) {
    return `
      <tr>
        <td colspan="6" class="customers-empty">
          No customers found.
        </td>
      </tr>
    `;
  }

  return customers.map(renderCustomerRow).join("");
}

function renderCustomersPage() {
  const container = document.getElementById("admin-page-content");

  if (!container) return;

  container.innerHTML = `
    <main class="customers-page">

      <header class="page-header">
        <div>
          <h1 class="page-title">Customers</h1>
          <p class="page-description">
            View customer information and purchase activity.
          </p>
        </div>
      </header>

      <section class="customers-stats-grid">
        <article class="customer-stat-card">
          <span>Total Customers</span>
          <h2 id="total-customers">—</h2>
        </article>
      </section>

      <section class="customers-toolbar">

        <div class="customers-search">
          <input
            type="search"
            id="customer-search"
            placeholder="Search by name, email or phone..."
            aria-label="Search customers"
          />

          <button
            type="button"
            id="customer-search-btn"
            class="btn-primary"
          >
            Search
          </button>
        </div>

        <div class="customers-toolbar-actions">

          <button
            type="button"
            id="export-customers"
            class="btn-primary"
          >
            Export Customers
          </button>

          <button
            type="button"
            id="refresh-customers"
            class="btn-secondary"
          >
            Refresh
          </button>

        </div>

      </section>

      <section class="customers-table-section">

        <div class="customers-table-header">
          <div>
            <h2>All Customers</h2>
            <p id="customers-count">
              Loading customer information...
            </p>
          </div>
        </div>

        <div class="customers-table-wrapper">
          <table class="customers-table">

            <thead>
              <tr>
                <th>Customer</th>
                <th>Phone</th>
                <th>Total Orders</th>
                <th>Total Spent</th>
                <th>Joined On</th>
                <th>Action</th>
              </tr>
            </thead>

            <tbody id="customers-table-body">
              <tr>
                <td colspan="6" class="customers-loading">
                  Loading customers...
                </td>
              </tr>
            </tbody>

          </table>
        </div>

        <div class="customers-pagination">
          <span id="customers-pagination-info">
            Page 1
          </span>

          <div>
            <button
              type="button"
              id="customers-previous"
              class="btn-secondary"
              disabled
            >
              Previous
            </button>

            <button
              type="button"
              id="customers-next"
              class="btn-secondary"
              disabled
            >
              Next
            </button>
          </div>
        </div>

      </section>

      <p
        id="customers-error"
        class="customers-error"
        role="alert"
        hidden
      ></p>

    </main>
  `;

  attachEventListeners();
}

function updateTable() {
  const tableBody = document.getElementById("customers-table-body");

  if (!tableBody) return;

  tableBody.innerHTML = renderTableRows();

  const count = document.getElementById("customers-count");

  if (count) {
    count.textContent = searchQuery && !searchComplete
      ? `Search may be incomplete: ${customers.length} matches displayed from the newest ${searchScanned.toLocaleString()} customer records scanned.`
      : `${customers.length} customers displayed on this page`;
  }
}

function showError(message) {
  const errorElement = document.getElementById("customers-error");

  if (!errorElement) return;

  errorElement.textContent = message;
  errorElement.hidden = false;
}

function hideError() {
  const errorElement = document.getElementById("customers-error");

  if (!errorElement) return;

  errorElement.textContent = "";
  errorElement.hidden = true;
}

function updateStatistics(data) {
  const total = document.getElementById("total-customers");

  if (total) {
    total.textContent =
      data?.statistics?.totalCustomers ?? "—";
  }
}

function updatePagination(data) {
  if (data && typeof data.hasMore === "boolean") {
    hasMoreCustomers = data.hasMore;
  }

  const previousButton = document.getElementById("customers-previous");
  const nextButton = document.getElementById("customers-next");
  const pageInfo = document.getElementById("customers-pagination-info");

  if (pageInfo) {
    pageInfo.textContent = `Page ${currentPage}`;
  }

  if (previousButton) {
    previousButton.disabled = currentPage <= 1 || isLoading;
  }

  if (nextButton) {
    nextButton.disabled = !hasMoreCustomers || isLoading;
  }
}

async function loadCustomers() {
  const requestId = ++customersRequestId;

  isLoading = true;
  hideError();

  const tableBody = document.getElementById("customers-table-body");

  if (tableBody) {
    tableBody.innerHTML = `
      <tr>
        <td colspan="6" class="customers-loading">
          Loading customers...
        </td>
      </tr>
    `;
  }

  try {
    const response = await getCustomers({
      search: searchQuery,
      page: currentPage,
      pageSize: PAGE_SIZE
    });

    if (requestId !== customersRequestId) return;

    if (!response?.success) {
      throw new Error(
        response?.message || "Unable to retrieve customers."
      );
    }

    const data = response.data || {};
    searchComplete = data.searchComplete !== false;
    searchScanned = Number(data.searchScanned) || 0;

    customers = Array.isArray(data.customers)
      ? data.customers
      : [];

    updateStatistics(data);
    updateTable();
    updatePagination(data);

  } catch (error) {
    if (requestId !== customersRequestId) return;

    console.error("CUSTOMERS LOAD ERROR:", error);

    customers = [];

    if (tableBody) {
      tableBody.innerHTML = `
        <tr>
          <td colspan="6" class="customers-empty">
            Unable to load customers.
          </td>
        </tr>
      `;
    }

    showError(error.message || "Unable to load customers.");

  } finally {
    if (requestId === customersRequestId) {
      isLoading = false;
      updatePagination();
    }
  }
}

/* =========================================
   BULK CUSTOMER EXPORT
========================================= */

function escapeCSV(value) {
  let text = String(value ?? "");
  if (/^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function formatExportDate(value) {
  if (!value) return "";

  const date = value?.toDate
    ? value.toDate()
    : new Date(value);

  if (Number.isNaN(date.getTime())) return "";

  return date.toISOString();
}

function downloadCSV(data) {
  const columns = [
    { label: "Customer ID", key: "customerId" },
    { label: "Name", key: "name" },
    { label: "Email", key: "email" },
    { label: "Phone", key: "phone" },
    { label: "Total Orders", key: "totalOrders" },
    { label: "Total Spent", key: "totalSpent" },
    { label: "Created At", key: "createdAt" },
    { label: "Last Order At", key: "lastOrderAt" }
  ];

  const header = columns
    .map((column) => escapeCSV(column.label))
    .join(",");

  const rows = data.map((customer) => {
    return columns.map((column) => {
      let value = customer[column.key];

      if (
        column.key === "createdAt" ||
        column.key === "lastOrderAt"
      ) {
        value = formatExportDate(value);
      }

      if (
        column.key === "totalOrders" ||
        column.key === "totalSpent"
      ) {
        value = Number(value) || 0;
      }

      return escapeCSV(value);
    }).join(",");
  });

  const csv = "\uFEFF" + [header, ...rows].join("\r\n");

  const blob = new Blob([csv], {
    type: "text/csv;charset=utf-8;"
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = `little-genius-customers-${new Date()
    .toISOString()
    .slice(0, 10)}.csv`;

  document.body.appendChild(link);
  link.click();
  link.remove();

  URL.revokeObjectURL(url);
}

async function exportAllCustomers() {
  if (isExporting || isLoading) return;

  const exportButton = document.getElementById("export-customers");

  isExporting = true;
  hideError();

  if (exportButton) {
    exportButton.disabled = true;
    exportButton.textContent = "Preparing Export...";
  }

  try {
    let page = 1;
    let hasMore = true;
    const allCustomers = [];
    const exportSearchQuery = searchQuery;

    while (hasMore) {
      const response = await getCustomers({
        search: exportSearchQuery,
        page,
        pageSize: PAGE_SIZE
      });

      if (!response?.success) {
        throw new Error(
          response?.message || "Unable to export customers."
        );
      }

      const data = response.data || {};
      if (data.searchComplete === false) {
        throw new Error(`Search reached its ${Number(data.searchScanned).toLocaleString()}-record safety limit. No partial CSV was created; clear or refine the search and try again.`);
      }
      const pageCustomers = Array.isArray(data.customers)
        ? data.customers
        : [];

      allCustomers.push(...pageCustomers);

      hasMore = Boolean(data.hasMore);
      page++;
    }

    if (!allCustomers.length) {
      throw new Error("There are no customers available to export.");
    }

    downloadCSV(allCustomers);

  } catch (error) {
    console.error("CUSTOMERS EXPORT ERROR:", error);

    showError(error.message || "Unable to export customers.");

  } finally {
    isExporting = false;

    if (exportButton) {
      exportButton.disabled = false;
      exportButton.textContent = "Export Customers";
    }
  }
}

/* =========================================
   EVENT LISTENERS
========================================= */

function attachEventListeners() {
  const searchInput = document.getElementById("customer-search");
  const searchButton = document.getElementById("customer-search-btn");
  const refreshButton = document.getElementById("refresh-customers");
  const exportButton = document.getElementById("export-customers");
  const previousButton = document.getElementById("customers-previous");
  const nextButton = document.getElementById("customers-next");
  const tableBody = document.getElementById("customers-table-body");

  searchButton?.addEventListener("click", () => {
    searchQuery = searchInput?.value.trim() || "";
    currentPage = 1;
    resetCustomerListCache();
    loadCustomers();
  });

  searchInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      searchQuery = searchInput.value.trim();
      currentPage = 1;
      resetCustomerListCache();
      loadCustomers();
    }
  });

  refreshButton?.addEventListener("click", () => {
    currentPage = 1;
    resetCustomerListCache();
    loadCustomers();
  });

  exportButton?.addEventListener("click", () => {
    exportAllCustomers();
  });

  previousButton?.addEventListener("click", () => {
    if (currentPage > 1 && !isLoading) {
      currentPage--;
      loadCustomers();
    }
  });

  nextButton?.addEventListener("click", () => {
    if (!isLoading) {
      currentPage++;
      loadCustomers();
    }
  });

  tableBody?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-action='view']");

    if (!button) return;

    const customerId = button.dataset.customerId;

    if (!customerId) return;

    navigate(`/customers/${encodeURIComponent(customerId)}`);
  });
}

export async function renderCustomers() {
  currentPage = 1;
  customers = [];
  searchQuery = "";
  searchComplete = true;
  searchScanned = 0;
  resetCustomerListCache();

  renderCustomersPage();
  await loadCustomers();
}
