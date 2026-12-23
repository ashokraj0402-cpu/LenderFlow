import './styles/index.css';
import { icons } from './icons.js';
import {
  ACCOUNT_STATUS_LIST,
  ACTIONABLE_TRANSACTION_TYPES,
  AccountStatus,
  PAYMENT_MODE_LIST,
  PaymentMode,
  TRANSACTION_TYPE_LIST,
  TransactionType,
  buildMonthlyCollectionSummaries,
  calculateMonthlyInterest,
  computePortfolioKpis,
  formatCompactCurrency,
  formatCurrency,
  formatDateDisplay,
  formatRate,
  formatTillDateRange,
  getAvatarColor,
  getInitials,
  isInterestOverdue,
  overdueInterestAmount,
  todayIso,
} from './loanCalculator.js';
import {
  applyTransaction,
  createBorrower,
  deleteBorrower,
  getNextCustomerCode,
  loadState,
  replaceState,
  resetToDemoData,
  saveState,
  updateBorrowerTerms,
} from './store.js';
import {
  buildCsvExport,
  downloadTextFile,
  exportExcelWorkbook,
  exportJsonBackup,
} from './exporter.js';
import {
  applyTransactionInCloud,
  clearFirebaseConfig,
  createBorrowerInCloud,
  deleteBorrowerInCloud,
  getFirebaseConfig,
  isFirebaseConfigured,
  pushLocalLedgerToCloud,
  saveFirebaseConfig,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  signUpWithEmail,
  subscribeAuth,
  subscribeUserLedger,
  updateBorrowerTermsInCloud,
} from './firebase.js';

// Register offline-first Service Worker for PWA installability
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ui = {
  state: loadState(),
  activeTab: 'home', // 'home' | 'borrowers' | 'followup' | 'ledger'
  searchOpen: false,
  searchQuery: '',
  statusFilter: 'All',
  txnTypeFilter: 'All',
  paymentModeFilter: 'All',
  modal: null, // { type: 'add-borrower' | 'record-txn' | 'borrower-detail' | 'export' | 'cloud-sync', ... }
  modalError: '',
  toastMessage: '',
  toastTimer: null,
  deferredInstallPrompt: null,
  editMode: false,
  // Firebase Cloud Sync
  authUser: null,
  syncStatus: isFirebaseConfigured() ? 'signed_out' : 'unconfigured', // 'unconfigured' | 'signed_out' | 'syncing' | 'synced' | 'error'
  syncError: '',
  authMode: 'signin', // 'signin' | 'signup'
  lastSyncedAt: null,
};

let unsubAuth = null;
let unsubLedger = null;

function stopLedgerSubscription() {
  if (unsubLedger) {
    unsubLedger();
    unsubLedger = null;
  }
}

function initFirebaseSync() {
  if (unsubAuth) {
    unsubAuth();
    unsubAuth = null;
  }
  stopLedgerSubscription();

  if (!isFirebaseConfigured()) {
    ui.authUser = null;
    ui.syncStatus = 'unconfigured';
    ui.syncError = '';
    return;
  }

  ui.syncStatus = 'signed_out';
  unsubAuth = subscribeAuth((user) => {
    ui.authUser = user;
    stopLedgerSubscription();
    if (!user) {
      ui.syncStatus = 'signed_out';
      render();
      return;
    }

    ui.syncStatus = 'syncing';
    ui.syncError = '';
    render();

    unsubLedger = subscribeUserLedger(
      user.uid,
      (cloudState) => {
        if (cloudState.borrowers.length > 0 || cloudState.transactions.length > 0) {
          ui.state = cloudState;
          saveState(cloudState);
        }
        ui.syncStatus = 'synced';
        ui.syncError = '';
        ui.lastSyncedAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        render();
      },
      (err) => {
        ui.syncStatus = 'error';
        ui.syncError = err?.message || 'Firestore sync error';
        render();
      }
    );
  });
}

function handleCloudError(err, fallbackMsg) {
  ui.syncStatus = 'error';
  ui.syncError = err?.message || fallbackMsg;
  showToast(fallbackMsg);
  render();
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  ui.deferredInstallPrompt = e;
  render();
});

window.addEventListener('appinstalled', () => {
  ui.deferredInstallPrompt = null;
  showToast('LendFlow installed on your device');
  render();
});

function showToast(message) {
  ui.toastMessage = message;
  if (ui.toastTimer) clearTimeout(ui.toastTimer);
  renderToastOnly();
  ui.toastTimer = setTimeout(() => {
    ui.toastMessage = '';
    renderToastOnly();
  }, 2800);
}

function renderToastOnly() {
  const existing = document.getElementById('toast-el');
  if (existing) existing.remove();
  if (!ui.toastMessage) return;
  const el = document.createElement('div');
  el.id = 'toast-el';
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = ui.toastMessage;
  document.body.appendChild(el);
}

function getFilteredBorrowers(refDate) {
  const q = ui.searchQuery.trim().toLowerCase();
  return ui.state.borrowers
    .filter((b) => {
      if (ui.activeTab === 'followup') {
        const needsFollowUp =
          b.status !== AccountStatus.CLOSED &&
          (b.status === AccountStatus.FOLLOW_UP_NEEDED || isInterestOverdue(b, refDate));
        if (!needsFollowUp) return false;
      } else if (ui.statusFilter !== 'All' && b.status !== ui.statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.customerCode.toLowerCase().includes(q) ||
        (b.phoneNumber || '').toLowerCase().includes(q) ||
        (b.followUpNotes || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const aOver = isInterestOverdue(a, refDate) ? 1 : 0;
      const bOver = isInterestOverdue(b, refDate) ? 1 : 0;
      if (bOver !== aOver) return bOver - aOver;
      const aClosed = a.status === AccountStatus.CLOSED ? 1 : 0;
      const bClosed = b.status === AccountStatus.CLOSED ? 1 : 0;
      if (aClosed !== bClosed) return aClosed - bClosed;
      return (a.dueDayOfMonth || 1) - (b.dueDayOfMonth || 1);
    });
}

function getFilteredTransactions() {
  const q = ui.searchQuery.trim().toLowerCase();
  return [...ui.state.transactions]
    .filter((t) => {
      if (ui.txnTypeFilter !== 'All' && t.transactionType !== ui.txnTypeFilter) return false;
      if (ui.paymentModeFilter !== 'All' && t.paymentMode !== ui.paymentModeFilter) return false;
      if (!q) return true;
      return (
        t.customerName.toLowerCase().includes(q) ||
        t.customerCode.toLowerCase().includes(q) ||
        t.transactionCode.toLowerCase().includes(q) ||
        t.transactionType.toLowerCase().includes(q) ||
        (t.notes || '').toLowerCase().includes(q)
      );
    })
    .sort(
      (a, b) =>
        (b.transactionDate || '').localeCompare(a.transactionDate || '') ||
        (b.createdAtMillis || 0) - (a.createdAtMillis || 0)
    );
}

function statusPillHtml(status) {
  if (status === AccountStatus.ACTIVE) {
    return `<span class="pill pill-green">Active</span>`;
  }
  if (status === AccountStatus.FOLLOW_UP_NEEDED) {
    return `<span class="pill pill-amber">Follow-up Needed</span>`;
  }
  return `<span class="pill pill-gray">Closed</span>`;
}

function renderBorrowerCard(b, refDate) {
  const overdue = isInterestOverdue(b, refDate);
  const overdueAmt = overdueInterestAmount(b, refDate);
  const avatar = getAvatarColor(b.name);
  const hasPhone = b.phoneNumber && b.phoneNumber !== '—';
  const isClosed = b.status === AccountStatus.CLOSED;

  return `
    <article class="borrower-card ${overdue ? 'overdue' : ''}" data-open-borrower="${escapeHtml(b.id)}">
      <div class="borrower-head">
        <div class="borrower-id-group">
          <div class="avatar" style="background:${avatar.bg};color:${avatar.fg}">${escapeHtml(getInitials(b.name))}</div>
          <div style="min-width:0">
            <h3 class="borrower-name">${escapeHtml(b.name)}</h3>
            <div class="borrower-sub mono">${escapeHtml(b.customerCode)} · ${escapeHtml(formatRate(b.monthlyInterestRate))}</div>
          </div>
        </div>
        <div class="badge-stack">
          ${statusPillHtml(b.status)}
          ${overdue ? `<span class="pill pill-red">Overdue</span>` : ''}
        </div>
      </div>

      <div class="borrower-metrics">
        <div>
          <div class="metric-item-label">Active Principal</div>
          <div class="metric-item-value">${escapeHtml(formatCurrency(b.currentActivePrincipal))}</div>
        </div>
        <div>
          <div class="metric-item-label">${overdue && overdueAmt > 0 ? 'Overdue Balance' : 'Monthly Interest'}</div>
          <div class="metric-item-value ${overdue && overdueAmt > 0 ? 'red' : 'blue'}">
            ${escapeHtml(formatCurrency(overdue && overdueAmt > 0 ? overdueAmt : b.monthlyInterestDue))}
          </div>
        </div>
      </div>

      ${
        b.followUpNotes
          ? `<div class="borrower-note ${overdue ? 'overdue' : ''}">${escapeHtml(b.followUpNotes)}</div>`
          : ''
      }

      <div class="borrower-foot">
        <span class="due-text">${icons.calendar} Due day ${escapeHtml(b.dueDayOfMonth)}</span>
        <div class="card-actions">
          ${
            hasPhone
              ? `<a href="tel:${escapeHtml(b.phoneNumber)}" class="btn btn-outline btn-sm" data-stop-prop="1">${icons.phone} Call</a>`
              : ''
          }
          ${
            !isClosed
              ? `<button type="button" class="btn btn-primary btn-sm" data-quick-pay="${escapeHtml(b.id)}">Pay</button>`
              : ''
          }
        </div>
      </div>
    </article>
  `;
}

function renderTransactionCard(t) {
  const isInflow =
    t.transactionType === TransactionType.MONTHLY_INTEREST_PAYMENT ||
    t.transactionType === TransactionType.PRINCIPAL_REPAYMENT ||
    t.transactionType === TransactionType.FULL_CLOSURE;
  const isClose = t.transactionType === TransactionType.FULL_CLOSURE;
  const iconClass = isClose ? 'close' : isInflow ? 'inflow' : 'outflow';
  const iconSvg = isInflow ? icons.arrowDownLeft : icons.arrowUpRight;

  return `
    <div class="txn-card">
      <div class="txn-left">
        <div class="txn-icon ${iconClass}">${iconSvg}</div>
        <div style="min-width:0">
          <div class="txn-title">${escapeHtml(t.customerName)} · ${escapeHtml(t.transactionType)}</div>
          <div class="txn-meta">
            <span class="mono">${escapeHtml(t.transactionCode)}</span> · ${escapeHtml(t.paymentMode)}${
              t.notes ? ` · ${escapeHtml(t.notes)}` : ''
            }
          </div>
        </div>
      </div>
      <div class="txn-right">
        <div class="txn-amount ${isInflow ? 'inflow' : 'outflow'}">${isInflow ? '+' : '−'}${escapeHtml(formatCurrency(t.amount))}</div>
        <div class="txn-date">${escapeHtml(formatDateDisplay(t.transactionDate))}</div>
      </div>
    </div>
  `;
}

function renderHomeTab(kpis, refDate) {
  const pct =
    kpis.monthTillDateExpected > 0
      ? Math.min(100, Math.round((kpis.monthTillDateReceived / kpis.monthTillDateExpected) * 100))
      : 100;
  const unpaidTillDate = kpis.tillDateStatuses.filter((s) => s.unpaidAmount > 0);
  const filteredBorrowers = getFilteredBorrowers(refDate);

  return `
    <header class="page-header">
      <div>
        <h1 class="page-title">Dashboard</h1>
        <p class="page-subtitle">மாதாந்திர பணம் மற்றும் வட்டி கணக்கு</p>
      </div>
      <span class="pill pill-green">${kpis.activeBorrowersCount} Active</span>
    </header>

    <section class="kpi-grid" aria-label="Portfolio summary">
      <div class="kpi-card">
        <div class="kpi-label-row">
          <span class="kpi-label">Active Principal</span>
          <span class="kpi-icon blue">${icons.wallet}</span>
        </div>
        <div class="kpi-value">${escapeHtml(formatCurrency(kpis.activeLoanPrincipal))}</div>
        <div class="kpi-meta">${kpis.activeBorrowersCount} active accounts · ${escapeHtml(formatCompactCurrency(kpis.activeLoanPrincipal))}</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-label-row">
          <span class="kpi-label">Monthly Interest</span>
          <span class="kpi-icon blue">${icons.trendUp}</span>
        </div>
        <div class="kpi-value">${escapeHtml(formatCurrency(kpis.monthlyInterestExpected))}</div>
        <div class="kpi-meta">Expected every month (2% rate)</div>
      </div>

      <div class="kpi-card ${kpis.overdueInterestAmount > 0 ? 'overdue-alert' : ''}">
        <div class="kpi-label-row">
          <span class="kpi-label">Overdue Interest</span>
          <span class="kpi-icon red">${icons.alert}</span>
        </div>
        <div class="kpi-value ${kpis.overdueInterestAmount > 0 ? 'red' : ''}">${escapeHtml(formatCurrency(kpis.overdueInterestAmount))}</div>
        <div class="kpi-meta">${kpis.followUpCount} account${kpis.followUpCount === 1 ? '' : 's'} need follow-up</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-label-row">
          <span class="kpi-label">Interest Collected</span>
          <span class="kpi-icon green">${icons.checkCircle}</span>
        </div>
        <div class="kpi-value green">${escapeHtml(formatCurrency(kpis.totalInterestCollected))}</div>
        <div class="kpi-meta">Total recorded interest</div>
      </div>
    </section>

    <section class="card" aria-label="Month till date due">
      <div class="mtd-header">
        <div>
          <h2 class="mtd-title">Month Till Date Due</h2>
          <p class="mtd-sub">${escapeHtml(formatTillDateRange(refDate))} · Due day ≤ ${escapeHtml(Number(refDate.slice(8, 10)))} (${kpis.monthTillDateDueBorrowersCount} due)</p>
        </div>
        ${
          kpis.monthTillDateUnpaid > 0
            ? `<span class="pill pill-red">${escapeHtml(formatCurrency(kpis.monthTillDateUnpaid))} Unpaid</span>`
            : `<span class="pill pill-green">All Paid</span>`
        }
      </div>

      <div class="mtd-stats">
        <div class="mtd-box">
          <div class="mtd-box-label">To Receive</div>
          <div class="mtd-box-value">${escapeHtml(formatCurrency(kpis.monthTillDateExpected))}</div>
        </div>
        <div class="mtd-box recorded">
          <div class="mtd-box-label">Recorded</div>
          <div class="mtd-box-value">${escapeHtml(formatCurrency(kpis.monthTillDateReceived))}</div>
        </div>
        <div class="mtd-box ${kpis.monthTillDateUnpaid > 0 ? 'unpaid' : ''}">
          <div class="mtd-box-label">Not Paid</div>
          <div class="mtd-box-value">${escapeHtml(formatCurrency(kpis.monthTillDateUnpaid))}</div>
        </div>
      </div>

      <div class="progress-row">
        <div class="progress-track">
          <div class="progress-fill" style="width:${pct}%"></div>
        </div>
        <span class="progress-label tabular">${pct}% collected</span>
      </div>

      ${
        unpaidTillDate.length > 0
          ? `
        <div class="unpaid-list">
          ${unpaidTillDate
            .map(
              (item) => `
            <div class="unpaid-row">
              <div class="unpaid-info">
                <div class="unpaid-name">${escapeHtml(item.customer.name)}</div>
                <div class="unpaid-meta">Due day ${escapeHtml(item.customer.dueDayOfMonth)} · ${escapeHtml(formatCurrency(item.unpaidAmount))} unpaid</div>
              </div>
              <button type="button" class="btn btn-primary btn-sm" data-quick-pay="${escapeHtml(item.customer.id)}">Record Pay</button>
            </div>
          `
            )
            .join('')}
        </div>
      `
          : ''
      }
    </section>

    <section class="card" aria-label="Quick actions">
      <div class="composer-top">
        <span class="lf-badge">LF</span>
        <button type="button" class="composer-input-pill" id="btn-composer-pay">
          Record interest, top-up, or repayment…
        </button>
      </div>
      <div class="composer-actions">
        <button type="button" class="composer-action-btn pay" id="btn-quick-interest">
          ${icons.checkCircle} Pay Interest
        </button>
        <button type="button" class="composer-action-btn loan" id="btn-quick-loan">
          ${icons.userPlus} New Loan
        </button>
        <button type="button" class="composer-action-btn topup" id="btn-quick-topup">
          ${icons.trendUp} Top-Up
        </button>
      </div>
    </section>

    <section>
      <div class="section-bar" style="margin-bottom:10px">
        <h2 class="section-heading">Borrower Accounts (${filteredBorrowers.length})</h2>
        <div class="chip-row">
          ${['All', ...ACCOUNT_STATUS_LIST]
            .map(
              (st) => `
            <button type="button" class="chip ${ui.statusFilter === st ? 'selected' : ''}" data-status-filter="${escapeHtml(st)}">
              ${escapeHtml(st)}
            </button>
          `
            )
            .join('')}
        </div>
      </div>

      ${
        filteredBorrowers.length > 0
          ? `<div class="borrower-list">${filteredBorrowers.map((b) => renderBorrowerCard(b, refDate)).join('')}</div>`
          : `<div class="empty-state"><h3>No matching borrowers</h3><p>Try clearing your search or status filter.</p><button type="button" class="btn btn-outline btn-sm" id="btn-reset-filters">Reset filters</button></div>`
      }
    </section>
  `;
}

function renderBorrowersTab(refDate) {
  const filteredBorrowers = getFilteredBorrowers(refDate);
  return `
    <header class="page-header">
      <div>
        <h1 class="page-title">Borrowers</h1>
        <p class="page-subtitle">${ui.state.borrowers.length} total accounts in ledger</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-tab-new-loan">${icons.plus} New Loan</button>
    </header>

    <div class="chip-row">
      ${['All', ...ACCOUNT_STATUS_LIST]
        .map(
          (st) => `
        <button type="button" class="chip ${ui.statusFilter === st ? 'selected' : ''}" data-status-filter="${escapeHtml(st)}">
          ${escapeHtml(st)}
        </button>
      `
        )
        .join('')}
    </div>

    ${
      filteredBorrowers.length > 0
        ? `<div class="borrower-list">${filteredBorrowers.map((b) => renderBorrowerCard(b, refDate)).join('')}</div>`
        : `<div class="empty-state"><h3>No borrowers found</h3><p>Add a new borrower account to start tracking interest.</p><button type="button" class="btn btn-primary btn-sm" id="btn-empty-new-loan">${icons.plus} Add Borrower</button></div>`
    }
  `;
}

function renderFollowUpTab(kpis, refDate) {
  const filteredBorrowers = getFilteredBorrowers(refDate);
  return `
    <header class="page-header">
      <div>
        <h1 class="page-title">Follow-up</h1>
        <p class="page-subtitle">Accounts with overdue or pending interest</p>
      </div>
      <span class="pill ${kpis.overdueInterestAmount > 0 ? 'pill-red' : 'pill-green'}">
        ${escapeHtml(formatCurrency(kpis.overdueInterestAmount))} Overdue
      </span>
    </header>

    ${
      filteredBorrowers.length > 0
        ? `<div class="borrower-list">${filteredBorrowers.map((b) => renderBorrowerCard(b, refDate)).join('')}</div>`
        : `<div class="empty-state"><h3>All caught up!</h3><p>No borrowers currently have overdue balances or follow-up flags.</p></div>`
    }
  `;
}

function renderLedgerTab() {
  const txns = getFilteredTransactions();
  return `
    <header class="page-header">
      <div>
        <h1 class="page-title">Ledger</h1>
        <p class="page-subtitle">${txns.length} chronological audit entries</p>
      </div>
      <button type="button" class="btn btn-emerald" id="btn-ledger-export">${icons.table} Excel / Export</button>
    </header>

    <div class="chip-row">
      ${['All', ...TRANSACTION_TYPE_LIST]
        .map(
          (tp) => `
        <button type="button" class="chip ${ui.txnTypeFilter === tp ? 'selected' : ''}" data-txn-type-filter="${escapeHtml(tp)}">
          ${escapeHtml(tp)}
        </button>
      `
        )
        .join('')}
    </div>

    <div class="chip-row">
      ${['All', ...PAYMENT_MODE_LIST]
        .map(
          (pm) => `
        <button type="button" class="chip ${ui.paymentModeFilter === pm ? 'selected' : ''}" data-pay-mode-filter="${escapeHtml(pm)}">
          ${escapeHtml(pm)}
        </button>
      `
        )
        .join('')}
    </div>

    ${
      txns.length > 0
        ? `<div class="txn-list">${txns.map(renderTransactionCard).join('')}</div>`
        : `<div class="empty-state"><h3>No matching transactions</h3><p>Adjust your search or filters to view ledger entries.</p></div>`
    }
  `;
}

function renderModal() {
  if (!ui.modal) return '';
  const errHtml = ui.modalError ? `<div class="error-box">${escapeHtml(ui.modalError)}</div>` : '';

  if (ui.modal.type === 'add-borrower') {
    const nextCode = getNextCustomerCode(ui.state.borrowers);
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="modal-add-title">
          <div class="modal-header">
            <h2 class="modal-title" id="modal-add-title">New Borrower Loan</h2>
            <button type="button" class="icon-btn" id="btn-close-modal" aria-label="Close">${icons.close}</button>
          </div>
          <form id="form-add-borrower" style="display:flex;flex-direction:column;min-height:0;flex:1">
            <div class="modal-body">
              ${errHtml}
              <div class="form-grid">
                <div class="form-field">
                  <label class="form-label" for="add-code">Customer ID</label>
                  <input id="add-code" name="customerCode" class="form-input mono" value="${escapeHtml(nextCode)}" required />
                </div>
                <div class="form-field">
                  <label class="form-label" for="add-due-day">Due Day (1–31)</label>
                  <input id="add-due-day" name="dueDayOfMonth" type="number" min="1" max="31" class="form-input" value="1" required />
                </div>
                <div class="form-field full">
                  <label class="form-label" for="add-name">Borrower Name</label>
                  <input id="add-name" name="name" class="form-input" placeholder="e.g., சுந்தரம் / Sundaram" required />
                </div>
                <div class="form-field">
                  <label class="form-label" for="add-phone">Phone Number</label>
                  <input id="add-phone" name="phoneNumber" type="tel" class="form-input" placeholder="9876543210" />
                </div>
                <div class="form-field">
                  <label class="form-label" for="add-date">Disbursement Date</label>
                  <input id="add-date" name="disbursementDate" type="date" class="form-input" value="${escapeHtml(todayIso())}" required />
                </div>
                <div class="form-field">
                  <label class="form-label" for="add-principal">Principal (₹)</label>
                  <input id="add-principal" name="initialPrincipal" type="number" min="1" step="0.01" class="form-input tabular" placeholder="100000" required />
                </div>
                <div class="form-field">
                  <label class="form-label" for="add-rate">Monthly Rate (%)</label>
                  <input id="add-rate" name="monthlyInterestRate" type="number" min="0" step="0.1" class="form-input tabular" value="2.0" required />
                </div>
                <div class="form-field full">
                  <label class="form-label" for="add-mode">Disbursement Mode</label>
                  <select id="add-mode" name="paymentMode" class="form-select">
                    ${PAYMENT_MODE_LIST.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('')}
                  </select>
                </div>
                <div class="form-field full">
                  <label class="form-label" for="add-notes">Notes (optional)</label>
                  <textarea id="add-notes" name="followUpNotes" class="form-textarea" placeholder="Collection remarks…"></textarea>
                </div>
              </div>
              <div class="preview-box">
                <span>Monthly Interest Preview</span>
                <strong id="add-interest-preview" class="tabular">₹0</strong>
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline" id="btn-cancel-modal">Cancel</button>
              <button type="submit" class="btn btn-primary">Create Loan</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  if (ui.modal.type === 'record-txn') {
    const activeBorrowers = ui.state.borrowers.filter((b) => b.status !== AccountStatus.CLOSED);
    const preCustomerId = ui.modal.customerId || (activeBorrowers[0] && activeBorrowers[0].id) || '';
    const preType = ui.modal.txnType || TransactionType.MONTHLY_INTEREST_PAYMENT;
    const selectedBorrower = activeBorrowers.find((b) => b.id === preCustomerId) || activeBorrowers[0];

    let defaultAmount = '';
    if (selectedBorrower) {
      if (preType === TransactionType.MONTHLY_INTEREST_PAYMENT) {
        defaultAmount = selectedBorrower.monthlyInterestDue;
      } else if (preType === TransactionType.FULL_CLOSURE) {
        defaultAmount = selectedBorrower.currentActivePrincipal + selectedBorrower.outstandingInterest;
      }
    }

    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="modal-txn-title">
          <div class="modal-header">
            <h2 class="modal-title" id="modal-txn-title">Record Transaction</h2>
            <button type="button" class="icon-btn" id="btn-close-modal" aria-label="Close">${icons.close}</button>
          </div>
          ${
            activeBorrowers.length === 0
              ? `<div class="modal-body"><div class="empty-state"><h3>No active loans</h3><p>Add a borrower first to record payments or top-ups.</p></div></div>`
              : `
            <form id="form-record-txn" style="display:flex;flex-direction:column;min-height:0;flex:1">
              <div class="modal-body">
                ${errHtml}
                <div class="form-grid">
                  <div class="form-field full">
                    <label class="form-label" for="txn-customer">Borrower</label>
                    <select id="txn-customer" name="customerId" class="form-select" required>
                      ${activeBorrowers
                        .map(
                          (b) => `
                        <option value="${escapeHtml(b.id)}" ${b.id === preCustomerId ? 'selected' : ''}>
                          ${escapeHtml(b.name)} (${escapeHtml(b.customerCode)}) — Principal ${escapeHtml(formatCurrency(b.currentActivePrincipal))}
                        </option>
                      `
                        )
                        .join('')}
                    </select>
                  </div>
                  <div class="form-field full">
                    <label class="form-label" for="txn-type">Transaction Type</label>
                    <select id="txn-type" name="transactionType" class="form-select" required>
                      ${ACTIONABLE_TRANSACTION_TYPES.map(
                        (tp) => `<option value="${escapeHtml(tp)}" ${tp === preType ? 'selected' : ''}>${escapeHtml(tp)}</option>`
                      ).join('')}
                    </select>
                  </div>
                  <div class="form-field">
                    <label class="form-label" for="txn-amount">Amount (₹)</label>
                    <input id="txn-amount" name="amount" type="number" min="1" step="0.01" class="form-input tabular" value="${escapeHtml(defaultAmount)}" required />
                  </div>
                  <div class="form-field">
                    <label class="form-label" for="txn-date">Date</label>
                    <input id="txn-date" name="transactionDate" type="date" class="form-input" value="${escapeHtml(todayIso())}" required />
                  </div>
                  <div class="form-field full">
                    <label class="form-label" for="txn-mode">Payment Mode</label>
                    <select id="txn-mode" name="paymentMode" class="form-select">
                      ${PAYMENT_MODE_LIST.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="form-field full">
                    <label class="form-label" for="txn-notes">Notes (optional)</label>
                    <textarea id="txn-notes" name="notes" class="form-textarea" placeholder="UPI ref / remarks…"></textarea>
                  </div>
                </div>
                <div class="preview-box" id="txn-balance-preview">
                  <span>Monthly interest due</span>
                  <strong class="tabular">${escapeHtml(selectedBorrower ? formatCurrency(selectedBorrower.monthlyInterestDue) : '₹0')}</strong>
                </div>
              </div>
              <div class="modal-footer">
                <button type="button" class="btn btn-outline" id="btn-cancel-modal">Cancel</button>
                <button type="submit" class="btn btn-primary">Save Entry</button>
              </div>
            </form>
          `
          }
        </div>
      </div>
    `;
  }

  if (ui.modal.type === 'borrower-detail') {
    const b = ui.state.borrowers.find((item) => item.id === ui.modal.borrowerId);
    if (!b) return '';
    const refDate = todayIso();
    const history = ui.state.transactions
      .filter((t) => t.customerId === b.id)
      .sort(
        (a, c) =>
          (c.transactionDate || '').localeCompare(a.transactionDate || '') ||
          (c.createdAtMillis || 0) - (a.createdAtMillis || 0)
      );
    const isClosed = b.status === AccountStatus.CLOSED;

    if (ui.editMode) {
      return `
        <div class="modal-backdrop" id="modal-backdrop">
          <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="modal-edit-title">
            <div class="modal-header">
              <h2 class="modal-title" id="modal-edit-title">Edit Borrower Terms</h2>
              <button type="button" class="icon-btn" id="btn-close-modal" aria-label="Close">${icons.close}</button>
            </div>
            <form id="form-edit-borrower" style="display:flex;flex-direction:column;min-height:0;flex:1">
              <div class="modal-body">
                ${errHtml}
                <div class="form-grid">
                  <div class="form-field full">
                    <label class="form-label" for="edit-name">Name</label>
                    <input id="edit-name" name="name" class="form-input" value="${escapeHtml(b.name)}" required />
                  </div>
                  <div class="form-field">
                    <label class="form-label" for="edit-phone">Phone</label>
                    <input id="edit-phone" name="phoneNumber" class="form-input" value="${escapeHtml(b.phoneNumber === '—' ? '' : b.phoneNumber)}" />
                  </div>
                  <div class="form-field">
                    <label class="form-label" for="edit-due-day">Due Day</label>
                    <input id="edit-due-day" name="dueDayOfMonth" type="number" min="1" max="31" class="form-input" value="${escapeHtml(b.dueDayOfMonth)}" required />
                  </div>
                  <div class="form-field">
                    <label class="form-label" for="edit-rate">Monthly Rate (%)</label>
                    <input id="edit-rate" name="monthlyInterestRate" type="number" min="0" step="0.1" class="form-input" value="${escapeHtml(b.monthlyInterestRate)}" required />
                  </div>
                  <div class="form-field">
                    <label class="form-label" for="edit-arrears">Outstanding Interest (₹)</label>
                    <input id="edit-arrears" name="outstandingInterest" type="number" min="0" step="0.01" class="form-input" value="${escapeHtml(b.outstandingInterest)}" />
                  </div>
                  <div class="form-field full">
                    <label class="form-label" for="edit-status">Status</label>
                    <select id="edit-status" name="status" class="form-select">
                      ${ACCOUNT_STATUS_LIST.map((st) => `<option value="${escapeHtml(st)}" ${st === b.status ? 'selected' : ''}>${escapeHtml(st)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="form-field full">
                    <label class="form-label" for="edit-notes">Notes</label>
                    <textarea id="edit-notes" name="followUpNotes" class="form-textarea">${escapeHtml(b.followUpNotes)}</textarea>
                  </div>
                </div>
              </div>
              <div class="modal-footer">
                <button type="button" class="btn btn-outline" id="btn-cancel-edit">Back</button>
                <button type="submit" class="btn btn-primary">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      `;
    }

    const avatar = getAvatarColor(b.name);
    const overdue = isInterestOverdue(b, refDate);
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="modal-detail-title">
          <div class="modal-header">
            <div class="borrower-id-group">
              <div class="avatar" style="background:${avatar.bg};color:${avatar.fg}">${escapeHtml(getInitials(b.name))}</div>
              <div>
                <h2 class="modal-title" id="modal-detail-title">${escapeHtml(b.name)}</h2>
                <div class="borrower-sub mono">${escapeHtml(b.customerCode)} · Due day ${escapeHtml(b.dueDayOfMonth)}</div>
              </div>
            </div>
            <button type="button" class="icon-btn" id="btn-close-modal" aria-label="Close">${icons.close}</button>
          </div>
          <div class="modal-body">
            <div class="badge-stack" style="justify-content:flex-start">
              ${statusPillHtml(b.status)}
              ${overdue ? `<span class="pill pill-red">Overdue: ${escapeHtml(formatCurrency(overdueInterestAmount(b, refDate)))}</span>` : ''}
              <span class="pill pill-blue">${escapeHtml(formatRate(b.monthlyInterestRate))}</span>
            </div>

            <div class="borrower-metrics">
              <div>
                <div class="metric-item-label">Active Principal</div>
                <div class="metric-item-value">${escapeHtml(formatCurrency(b.currentActivePrincipal))}</div>
              </div>
              <div>
                <div class="metric-item-label">Monthly Interest</div>
                <div class="metric-item-value blue">${escapeHtml(formatCurrency(b.monthlyInterestDue))}</div>
              </div>
              <div>
                <div class="metric-item-label">Initial / Top-Ups</div>
                <div class="metric-item-value">${escapeHtml(formatCurrency(b.initialPrincipal))} / ${escapeHtml(formatCurrency(b.extraPrincipalAdded))}</div>
              </div>
              <div>
                <div class="metric-item-label">Principal Repaid</div>
                <div class="metric-item-value">${escapeHtml(formatCurrency(b.principalRepaid))}</div>
              </div>
            </div>

            ${
              b.followUpNotes
                ? `<div class="borrower-note ${overdue ? 'overdue' : ''}">${escapeHtml(b.followUpNotes)}</div>`
                : ''
            }

            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${
                !isClosed
                  ? `<button type="button" class="btn btn-primary btn-sm" id="btn-detail-pay">Record Payment</button>
                     <button type="button" class="btn btn-outline btn-sm" id="btn-detail-topup">Top-Up</button>`
                  : ''
              }
              <button type="button" class="btn btn-outline btn-sm" id="btn-detail-edit">${icons.edit} Edit</button>
              <button type="button" class="btn btn-danger-outline btn-sm" id="btn-detail-delete">${icons.trash} Delete</button>
            </div>

            <div>
              <h3 class="section-heading" style="font-size:14px;margin-bottom:8px">History (${history.length})</h3>
              <div class="txn-list">
                ${history.map(renderTransactionCard).join('') || '<p class="page-subtitle">No transactions yet.</p>'}
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="btn-cancel-modal">Close</button>
          </div>
        </div>
      </div>
    `;
  }

  if (ui.modal.type === 'export') {
    const monthly = buildMonthlyCollectionSummaries(ui.state.transactions);
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="modal-export-title">
          <div class="modal-header">
            <h2 class="modal-title" id="modal-export-title">Excel Workbook &amp; Backup</h2>
            <button type="button" class="icon-btn" id="btn-close-modal" aria-label="Close">${icons.close}</button>
          </div>
          <div class="modal-body">
            <p class="page-subtitle" style="margin:0">
              Export your complete 3-sheet Excel workbook (<strong>Summary</strong>, <strong>Borrowers</strong>, <strong>Transactions</strong>), copy CSV, or back up/restore JSON data stored in this browser.
            </p>
            <div class="export-actions-grid">
              <button type="button" class="btn btn-emerald" id="btn-download-xlsx">${icons.download} Download .xlsx</button>
              <button type="button" class="btn btn-outline" id="btn-download-csv">${icons.download} Download CSV</button>
              <button type="button" class="btn btn-outline" id="btn-copy-csv">${icons.copy} Copy CSV</button>
              <button type="button" class="btn btn-outline" id="btn-export-json">${icons.download} Backup JSON</button>
              <label class="btn btn-outline" for="input-import-json" style="cursor:pointer">
                ${icons.upload} Restore JSON
                <input id="input-import-json" type="file" accept="application/json,.json" hidden />
              </label>
              <button type="button" class="btn btn-danger-outline" id="btn-reset-demo">${icons.refresh} Reset Demo Data</button>
            </div>

            <div>
              <h3 class="section-heading" style="font-size:14px;margin:4px 0 8px">Month-by-Month Summary</h3>
              <div class="summary-table-wrap">
                <table class="summary-table">
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th>Interest</th>
                      <th>Repaid</th>
                      <th>Disbursed</th>
                      <th>Txns</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${
                      monthly.length > 0
                        ? monthly
                            .map(
                              (m) => `
                          <tr>
                            <td class="mono">${escapeHtml(m.yearMonth)}</td>
                            <td class="tabular" style="color:var(--emerald);font-weight:600">${escapeHtml(formatCurrency(m.interestCollected))}</td>
                            <td class="tabular">${escapeHtml(formatCurrency(m.principalRepaid))}</td>
                            <td class="tabular">${escapeHtml(formatCurrency(m.disbursedAndTopUps))}</td>
                            <td class="tabular">${m.transactionCount}</td>
                          </tr>
                        `
                            )
                            .join('')
                        : `<tr><td colspan="5">No data yet</td></tr>`
                    }
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="btn-cancel-modal">Close</button>
          </div>
        </div>
      </div>
    `;
  }

  if (ui.modal.type === 'cloud-sync') {
    const config = getFirebaseConfig();
    const isConfigured = Boolean(config);
    const user = ui.authUser;
    const defaultDbId = 'ai-studio-android-lendflow-52955fba-07b9-45d7-8fdf-7ed131613efc';

    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="modal-sync-title">
          <div class="modal-header">
            <h2 class="modal-title" id="modal-sync-title">Firebase Cloud Sync</h2>
            <button type="button" class="icon-btn" id="btn-close-modal" aria-label="Close">${icons.close}</button>
          </div>
          <div class="modal-body">
            ${errHtml}
            ${ui.syncError ? `<div class="error-box">${escapeHtml(ui.syncError)}</div>` : ''}

            ${
              !isConfigured
                ? `
              <p class="page-subtitle" style="margin:0">
                Paste your Firebase Web App config below (from <strong>Firebase Console → Project Settings → Your apps → Web app</strong>) to enable Google / Email login and live Firestore sync across devices.
              </p>
              <form id="form-firebase-config" class="form-grid">
                <div class="form-field full">
                  <label class="form-label" for="fb-api-key">apiKey</label>
                  <input id="fb-api-key" name="apiKey" class="form-input mono" placeholder="AIzaSy…" required />
                </div>
                <div class="form-field">
                  <label class="form-label" for="fb-project-id">projectId</label>
                  <input id="fb-project-id" name="projectId" class="form-input mono" placeholder="my-lendflow-app" required />
                </div>
                <div class="form-field">
                  <label class="form-label" for="fb-auth-domain">authDomain</label>
                  <input id="fb-auth-domain" name="authDomain" class="form-input mono" placeholder="my-lendflow-app.firebaseapp.com" />
                </div>
                <div class="form-field full">
                  <label class="form-label" for="fb-app-id">appId</label>
                  <input id="fb-app-id" name="appId" class="form-input mono" placeholder="1:123456:web:abcdef" required />
                </div>
                <div class="form-field full">
                  <label class="form-label" for="fb-db-id">Firestore Database ID</label>
                  <input id="fb-db-id" name="databaseId" class="form-input mono" value="${escapeHtml(defaultDbId)}" placeholder="(default)" />
                </div>
                <div class="form-field full" style="display:flex;flex-direction:row;justify-content:flex-end;gap:8px;margin-top:4px">
                  <button type="submit" class="btn btn-primary">Save &amp; Connect</button>
                </div>
              </form>
            `
                : user
                  ? `
              <div class="sync-account-card">
                <div style="min-width:0">
                  <div style="font-weight:700;font-size:14px;color:var(--text-primary)">${escapeHtml(user.displayName || user.email || 'Signed in')}</div>
                  <div class="sync-account-meta">
                    ${ui.syncStatus === 'synced' ? `Live Synced${ui.lastSyncedAt ? ` · ${ui.lastSyncedAt}` : ''}` : ui.syncStatus === 'syncing' ? 'Syncing with Firestore…' : 'Sync needs attention'}
                  </div>
                </div>
                <span class="pill pill-green">${escapeHtml(config.projectId)}</span>
              </div>

              <p class="page-subtitle" style="margin:0">
                Changes are saved offline first and automatically synced to <span class="mono">/users/${escapeHtml(user.uid.slice(0, 8))}…</span> in Firestore.
              </p>

              <div class="export-actions-grid">
                <button type="button" class="btn btn-primary" id="btn-push-cloud">${icons.upload} Push Local Data</button>
                <button type="button" class="btn btn-outline" id="btn-sign-out">${icons.logOut} Sign Out</button>
              </div>
              ${
                config.source === 'localStorage'
                  ? `<button type="button" class="btn btn-danger-outline btn-sm" id="btn-clear-fb-config">Remove Saved Firebase Config</button>`
                  : ''
              }
            `
                  : `
              <p class="page-subtitle" style="margin:0">
                Connected to Firebase project <strong>${escapeHtml(config.projectId)}</strong>. Sign in to sync your ledger across mobile and desktop.
              </p>
              <button type="button" class="btn btn-outline" id="btn-google-signin" style="width:100%;padding:10px 14px">
                ${icons.cloud} Continue with Google
              </button>
              <div class="auth-divider">or with email</div>
              <form id="form-email-auth" class="form-grid">
                <div class="form-field full">
                  <label class="form-label" for="auth-email">Email</label>
                  <input id="auth-email" name="email" type="email" class="form-input" placeholder="you@example.com" required />
                </div>
                <div class="form-field full">
                  <label class="form-label" for="auth-password">Password</label>
                  <input id="auth-password" name="password" type="password" minlength="6" class="form-input" placeholder="At least 6 characters" required />
                </div>
                <div class="form-field full" style="display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:8px;margin-top:4px">
                  <button type="button" class="btn btn-outline btn-sm" id="btn-toggle-auth-mode">
                    ${ui.authMode === 'signin' ? 'Need an account? Sign up' : 'Have an account? Sign in'}
                  </button>
                  <button type="submit" class="btn btn-primary">
                    ${ui.authMode === 'signin' ? 'Sign In' : 'Create Account'}
                  </button>
                </div>
              </form>
              ${
                config.source === 'localStorage'
                  ? `<button type="button" class="btn btn-danger-outline btn-sm" id="btn-clear-fb-config">Change Firebase Config</button>`
                  : ''
              }
            `
            }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="btn-cancel-modal">Close</button>
          </div>
        </div>
      </div>
    `;
  }

  return '';
}

function render() {
  const refDate = todayIso();
  const kpis = computePortfolioKpis(ui.state.borrowers, ui.state.transactions, refDate);
  const app = document.getElementById('app');

  let mainContent = '';
  if (ui.activeTab === 'home') mainContent = renderHomeTab(kpis, refDate);
  else if (ui.activeTab === 'borrowers') mainContent = renderBorrowersTab(refDate);
  else if (ui.activeTab === 'followup') mainContent = renderFollowUpTab(kpis, refDate);
  else if (ui.activeTab === 'ledger') mainContent = renderLedgerTab();

  const navDefs = [
    { id: 'home', label: 'Home', icon: icons.home },
    { id: 'borrowers', label: 'Borrowers', icon: icons.users },
    { id: 'followup', label: 'Follow-up', icon: icons.bell, badge: kpis.followUpCount },
    { id: 'ledger', label: 'Ledger', icon: icons.receipt },
  ];

  const syncClass =
    ui.syncStatus === 'synced'
      ? 'synced'
      : ui.syncStatus === 'error'
        ? 'error'
        : '';
  const syncLabel =
    ui.syncStatus === 'synced'
      ? 'Synced'
      : ui.syncStatus === 'syncing'
        ? 'Syncing…'
        : ui.syncStatus === 'error'
          ? 'Sync Error'
          : ui.syncStatus === 'signed_out'
            ? 'Sign In'
            : 'Cloud Sync';

  app.innerHTML = `
    <div class="app-shell">
      <aside class="nav-rail" aria-label="Primary navigation">
        <div class="rail-brand">
          <div class="brand-mark"><img src="./icon-192.png" alt="LendFlow icon" /></div>
          <div>
            <div class="brand-title" style="display:block;font-size:17px">LendFlow</div>
            <div style="font-size:11px;color:var(--text-secondary)">Loan Ledger</div>
          </div>
        </div>
        ${navDefs
          .map(
            (n) => `
          <button type="button" class="rail-nav-btn ${ui.activeTab === n.id ? 'active' : ''}" data-nav-tab="${n.id}">
            ${n.icon}
            <span>${n.label}</span>
            ${n.badge > 0 ? `<span class="rail-badge">${n.badge}</span>` : ''}
          </button>
        `
          )
          .join('')}
        <div class="rail-footer">
          ${ui.authUser ? `Signed in as <strong>${escapeHtml(ui.authUser.email || 'User')}</strong>` : 'Offline-first PWA.<br />Enable Cloud Sync to share across devices.'}
        </div>
      </aside>

      <div class="main-column">
        <header class="topbar">
          <div class="topbar-brand">
            <div class="brand-mark"><img src="./icon-192.png" alt="LendFlow icon" /></div>
            <span class="brand-title">LendFlow</span>
            <span class="brand-badge">${ui.syncStatus === 'synced' ? 'Cloud Synced' : 'PWA Offline Ready'}</span>
          </div>
          <div class="topbar-actions">
            ${
              ui.deferredInstallPrompt
                ? `<button type="button" class="icon-btn install" id="btn-install-pwa" title="Install app">${icons.install}<span>Install</span></button>`
                : ''
            }
            <button type="button" class="icon-btn sync ${syncClass}" id="btn-top-sync" title="Firebase Cloud Sync">
              <span class="sync-dot"></span><span>${syncLabel}</span>
            </button>
            <button type="button" class="icon-btn" id="btn-top-add" title="Add Borrower" aria-label="Add Borrower">${icons.plus}</button>
            <button type="button" class="icon-btn ${ui.searchOpen ? 'active' : ''}" id="btn-top-search" title="Search" aria-label="Search">${icons.search}</button>
            <button type="button" class="icon-btn excel" id="btn-top-export" title="Excel Export & Backup" aria-label="Excel Export">${icons.table}</button>
          </div>
        </header>

        ${
          ui.searchOpen
            ? `
          <div class="search-bar-wrap">
            <div class="search-input-box">
              ${icons.search}
              <input id="global-search-input" type="search" placeholder="Search borrower name, code, phone, or notes…" value="${escapeHtml(ui.searchQuery)}" />
              ${ui.searchQuery ? `<button type="button" id="btn-clear-search" aria-label="Clear search">${icons.close}</button>` : ''}
            </div>
          </div>
        `
            : ''
        }

        <main class="content-wrap">
          ${mainContent}
        </main>
      </div>

      <button type="button" class="fab" id="btn-fab-pay" aria-label="Record payment">
        ${icons.plus}
        <span>Payment</span>
      </button>

      <nav class="bottom-nav" aria-label="Bottom navigation">
        ${navDefs
          .map(
            (n) => `
          <button type="button" class="nav-item ${ui.activeTab === n.id ? 'active' : ''}" data-nav-tab="${n.id}">
            ${n.icon}
            <span>${n.label}</span>
            ${n.badge > 0 ? `<span class="nav-badge">${n.badge}</span>` : ''}
          </button>
        `
          )
          .join('')}
      </nav>
    </div>

    ${renderModal()}
  `;

  bindEvents();
  renderToastOnly();
}

function openModal(modal) {
  ui.modal = modal;
  ui.modalError = '';
  ui.editMode = false;
  render();
}

function closeModal() {
  ui.modal = null;
  ui.modalError = '';
  ui.editMode = false;
  render();
}

function bindEvents() {
  // Nav tabs
  document.querySelectorAll('[data-nav-tab]').forEach((el) => {
    el.addEventListener('click', () => {
      ui.activeTab = el.getAttribute('data-nav-tab');
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  // Top bar
  document.getElementById('btn-top-sync')?.addEventListener('click', () => openModal({ type: 'cloud-sync' }));
  document.getElementById('btn-top-add')?.addEventListener('click', () => openModal({ type: 'add-borrower' }));
  document.getElementById('btn-top-search')?.addEventListener('click', () => {
    ui.searchOpen = !ui.searchOpen;
    render();
    if (ui.searchOpen) {
      document.getElementById('global-search-input')?.focus();
    }
  });
  document.getElementById('btn-top-export')?.addEventListener('click', () => openModal({ type: 'export' }));
  document.getElementById('btn-install-pwa')?.addEventListener('click', async () => {
    if (!ui.deferredInstallPrompt) return;
    ui.deferredInstallPrompt.prompt();
    await ui.deferredInstallPrompt.userChoice;
    ui.deferredInstallPrompt = null;
    render();
  });

  // Search input
  const searchInput = document.getElementById('global-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      ui.searchQuery = e.target.value;
      const cursor = e.target.selectionStart;
      render();
      const refreshed = document.getElementById('global-search-input');
      if (refreshed) {
        refreshed.focus();
        refreshed.setSelectionRange(cursor, cursor);
      }
    });
  }
  document.getElementById('btn-clear-search')?.addEventListener('click', () => {
    ui.searchQuery = '';
    render();
  });

  // Quick composer / FAB
  document.getElementById('btn-fab-pay')?.addEventListener('click', () =>
    openModal({ type: 'record-txn', txnType: TransactionType.MONTHLY_INTEREST_PAYMENT })
  );
  document.getElementById('btn-composer-pay')?.addEventListener('click', () =>
    openModal({ type: 'record-txn', txnType: TransactionType.MONTHLY_INTEREST_PAYMENT })
  );
  document.getElementById('btn-quick-interest')?.addEventListener('click', () =>
    openModal({ type: 'record-txn', txnType: TransactionType.MONTHLY_INTEREST_PAYMENT })
  );
  document.getElementById('btn-quick-loan')?.addEventListener('click', () =>
    openModal({ type: 'add-borrower' })
  );
  document.getElementById('btn-quick-topup')?.addEventListener('click', () =>
    openModal({ type: 'record-txn', txnType: TransactionType.TOP_UP })
  );
  document.getElementById('btn-tab-new-loan')?.addEventListener('click', () =>
    openModal({ type: 'add-borrower' })
  );
  document.getElementById('btn-empty-new-loan')?.addEventListener('click', () =>
    openModal({ type: 'add-borrower' })
  );
  document.getElementById('btn-ledger-export')?.addEventListener('click', () =>
    openModal({ type: 'export' })
  );
  document.getElementById('btn-reset-filters')?.addEventListener('click', () => {
    ui.searchQuery = '';
    ui.statusFilter = 'All';
    render();
  });

  // Filter chips
  document.querySelectorAll('[data-status-filter]').forEach((el) => {
    el.addEventListener('click', () => {
      ui.statusFilter = el.getAttribute('data-status-filter');
      render();
    });
  });
  document.querySelectorAll('[data-txn-type-filter]').forEach((el) => {
    el.addEventListener('click', () => {
      ui.txnTypeFilter = el.getAttribute('data-txn-type-filter');
      render();
    });
  });
  document.querySelectorAll('[data-pay-mode-filter]').forEach((el) => {
    el.addEventListener('click', () => {
      ui.paymentModeFilter = el.getAttribute('data-pay-mode-filter');
      render();
    });
  });

  // Card interactions
  document.querySelectorAll('[data-stop-prop]').forEach((el) => {
    el.addEventListener('click', (e) => e.stopPropagation());
  });
  document.querySelectorAll('[data-quick-pay]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const customerId = el.getAttribute('data-quick-pay');
      openModal({
        type: 'record-txn',
        customerId,
        txnType: TransactionType.MONTHLY_INTEREST_PAYMENT,
      });
    });
  });
  document.querySelectorAll('[data-open-borrower]').forEach((el) => {
    el.addEventListener('click', () => {
      openModal({ type: 'borrower-detail', borrowerId: el.getAttribute('data-open-borrower') });
    });
  });

  // Modal close
  document.getElementById('btn-close-modal')?.addEventListener('click', closeModal);
  document.getElementById('btn-cancel-modal')?.addEventListener('click', closeModal);
  document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });

  // Add borrower form live preview + submit
  const addPrincipal = document.getElementById('add-principal');
  const addRate = document.getElementById('add-rate');
  const updateAddPreview = () => {
    const preview = document.getElementById('add-interest-preview');
    if (!preview) return;
    const val = calculateMonthlyInterest(addPrincipal?.value, addRate?.value);
    preview.textContent = `${formatCurrency(val)}/mo`;
  };
  addPrincipal?.addEventListener('input', updateAddPreview);
  addRate?.addEventListener('input', updateAddPreview);

  document.getElementById('form-add-borrower')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const result = createBorrower(ui.state, {
        customerCode: fd.get('customerCode'),
        name: fd.get('name'),
        phoneNumber: fd.get('phoneNumber'),
        disbursementDate: fd.get('disbursementDate'),
        dueDayOfMonth: fd.get('dueDayOfMonth'),
        initialPrincipal: fd.get('initialPrincipal'),
        monthlyInterestRate: fd.get('monthlyInterestRate'),
        paymentMode: fd.get('paymentMode') || PaymentMode.BANK_TRANSFER,
        followUpNotes: fd.get('followUpNotes'),
      });
      ui.state = result.state;
      closeModal();
      showToast(`Added ${result.borrower.name}`);
      if (ui.authUser) {
        createBorrowerInCloud(ui.authUser.uid, result.borrower, result.transaction).catch((err) =>
          handleCloudError(err, 'Saved locally, cloud sync failed')
        );
      }
    } catch (err) {
      ui.modalError = err.message;
      render();
    }
  });

  // Record transaction dynamic prefill + submit
  const txnCustomer = document.getElementById('txn-customer');
  const txnType = document.getElementById('txn-type');
  const txnAmount = document.getElementById('txn-amount');
  const txnPreview = document.getElementById('txn-balance-preview');
  const updateTxnPrefill = (prefillAmt) => {
    if (!txnCustomer || !txnType) return;
    const b = ui.state.borrowers.find((item) => item.id === txnCustomer.value);
    if (!b) return;
    if (prefillAmt && txnAmount) {
      if (txnType.value === TransactionType.MONTHLY_INTEREST_PAYMENT) {
        txnAmount.value = b.monthlyInterestDue;
      } else if (txnType.value === TransactionType.FULL_CLOSURE) {
        txnAmount.value = b.currentActivePrincipal + b.outstandingInterest;
      } else {
        txnAmount.value = '';
      }
    }
    if (txnPreview) {
      const amt = Number(txnAmount?.value) || 0;
      let label = 'Monthly interest due';
      let value = formatCurrency(b.monthlyInterestDue);
      if (txnType.value === TransactionType.TOP_UP) {
        label = 'New active principal';
        value = formatCurrency(b.currentActivePrincipal + amt);
      } else if (txnType.value === TransactionType.PRINCIPAL_REPAYMENT) {
        label = 'Remaining principal';
        value = formatCurrency(Math.max(0, b.currentActivePrincipal - amt));
      } else if (txnType.value === TransactionType.FULL_CLOSURE) {
        label = 'Status after save';
        value = 'Closed (₹0)';
      }
      txnPreview.innerHTML = `<span>${escapeHtml(label)}</span><strong class="tabular">${escapeHtml(value)}</strong>`;
    }
  };
  txnCustomer?.addEventListener('change', () => updateTxnPrefill(true));
  txnType?.addEventListener('change', () => updateTxnPrefill(true));
  txnAmount?.addEventListener('input', () => updateTxnPrefill(false));

  document.getElementById('form-record-txn')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const result = applyTransaction(ui.state, {
        customerId: fd.get('customerId'),
        transactionType: fd.get('transactionType'),
        amount: fd.get('amount'),
        paymentMode: fd.get('paymentMode'),
        transactionDate: fd.get('transactionDate'),
        notes: fd.get('notes'),
      });
      ui.state = result.state;
      closeModal();
      showToast(`Recorded ${formatCurrency(result.transaction.amount)} for ${result.borrower.name}`);
      if (ui.authUser) {
        applyTransactionInCloud(ui.authUser.uid, result.borrower, result.transaction).catch((err) =>
          handleCloudError(err, 'Saved locally, cloud sync failed')
        );
      }
    } catch (err) {
      ui.modalError = err.message;
      render();
    }
  });

  // Borrower detail actions
  document.getElementById('btn-detail-pay')?.addEventListener('click', () => {
    const id = ui.modal.borrowerId;
    openModal({ type: 'record-txn', customerId: id, txnType: TransactionType.MONTHLY_INTEREST_PAYMENT });
  });
  document.getElementById('btn-detail-topup')?.addEventListener('click', () => {
    const id = ui.modal.borrowerId;
    openModal({ type: 'record-txn', customerId: id, txnType: TransactionType.TOP_UP });
  });
  document.getElementById('btn-detail-edit')?.addEventListener('click', () => {
    ui.editMode = true;
    render();
  });
  document.getElementById('btn-cancel-edit')?.addEventListener('click', () => {
    ui.editMode = false;
    render();
  });
  document.getElementById('btn-detail-delete')?.addEventListener('click', () => {
    const id = ui.modal.borrowerId;
    const b = ui.state.borrowers.find((item) => item.id === id);
    if (!b) return;
    if (confirm(`Delete ${b.name} (${b.customerCode}) and all their transaction history?`)) {
      ui.state = deleteBorrower(ui.state, id);
      closeModal();
      showToast(`Deleted ${b.name}`);
      if (ui.authUser) {
        deleteBorrowerInCloud(ui.authUser.uid, id).catch((err) =>
          handleCloudError(err, 'Deleted locally, cloud sync failed')
        );
      }
    }
  });
  document.getElementById('form-edit-borrower')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const result = updateBorrowerTerms(ui.state, ui.modal.borrowerId, {
        name: fd.get('name'),
        phoneNumber: fd.get('phoneNumber'),
        dueDayOfMonth: fd.get('dueDayOfMonth'),
        monthlyInterestRate: fd.get('monthlyInterestRate'),
        outstandingInterest: fd.get('outstandingInterest'),
        status: fd.get('status'),
        followUpNotes: fd.get('followUpNotes'),
      });
      ui.state = result.state;
      ui.editMode = false;
      render();
      showToast(`Updated ${result.borrower.name}`);
      if (ui.authUser) {
        updateBorrowerTermsInCloud(ui.authUser.uid, result.borrower).catch((err) =>
          handleCloudError(err, 'Updated locally, cloud sync failed')
        );
      }
    } catch (err) {
      ui.modalError = err.message;
      render();
    }
  });

  // Export modal actions
  document.getElementById('btn-download-xlsx')?.addEventListener('click', () => {
    const file = exportExcelWorkbook(ui.state.borrowers, ui.state.transactions);
    showToast(`Downloaded ${file}`);
  });
  document.getElementById('btn-download-csv')?.addEventListener('click', () => {
    const csv = buildCsvExport(ui.state.borrowers, ui.state.transactions);
    const filename = `LendFlow_Ledger_${todayIso()}.csv`;
    downloadTextFile(csv, filename, 'text/csv;charset=utf-8');
    showToast(`Downloaded ${filename}`);
  });
  document.getElementById('btn-copy-csv')?.addEventListener('click', async () => {
    const csv = buildCsvExport(ui.state.borrowers, ui.state.transactions);
    try {
      await navigator.clipboard.writeText(csv);
      showToast('CSV copied to clipboard');
    } catch {
      showToast('Could not copy CSV');
    }
  });
  document.getElementById('btn-export-json')?.addEventListener('click', () => {
    const file = exportJsonBackup(ui.state);
    showToast(`Backed up ${file}`);
  });
  document.getElementById('input-import-json')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      ui.state = replaceState(parsed);
      closeModal();
      showToast('Backup restored successfully');
    } catch {
      showToast('Invalid JSON backup file');
    }
  });
  document.getElementById('btn-reset-demo')?.addEventListener('click', () => {
    if (confirm('Reset ledger back to the 9 default Tamil borrower accounts?')) {
      ui.state = resetToDemoData();
      closeModal();
      showToast('Reset to demo data');
    }
  });

  // Cloud Sync modal actions
  document.getElementById('form-firebase-config')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      saveFirebaseConfig({
        apiKey: fd.get('apiKey'),
        projectId: fd.get('projectId'),
        authDomain: fd.get('authDomain'),
        appId: fd.get('appId'),
        databaseId: fd.get('databaseId'),
      });
      ui.modalError = '';
      initFirebaseSync();
      render();
      showToast('Firebase connected! Please sign in.');
    } catch (err) {
      ui.modalError = err.message;
      render();
    }
  });

  document.getElementById('btn-clear-fb-config')?.addEventListener('click', () => {
    if (confirm('Remove the saved Firebase config from this browser?')) {
      clearFirebaseConfig();
      initFirebaseSync();
      render();
      showToast('Firebase config removed');
    }
  });

  document.getElementById('btn-google-signin')?.addEventListener('click', async () => {
    try {
      ui.modalError = '';
      await signInWithGoogle();
      showToast('Signed in with Google');
    } catch (err) {
      ui.modalError = err?.message || 'Google sign-in failed';
      render();
    }
  });

  document.getElementById('btn-toggle-auth-mode')?.addEventListener('click', () => {
    ui.authMode = ui.authMode === 'signin' ? 'signup' : 'signin';
    ui.modalError = '';
    render();
  });

  document.getElementById('form-email-auth')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const email = String(fd.get('email') || '');
    const password = String(fd.get('password') || '');
    try {
      ui.modalError = '';
      if (ui.authMode === 'signin') {
        await signInWithEmail(email, password);
        showToast('Signed in');
      } else {
        await signUpWithEmail(email, password);
        showToast('Account created & signed in');
      }
    } catch (err) {
      ui.modalError = err?.message || 'Authentication failed';
      render();
    }
  });

  document.getElementById('btn-push-cloud')?.addEventListener('click', async () => {
    if (!ui.authUser) return;
    try {
      ui.syncStatus = 'syncing';
      ui.modalError = '';
      render();
      await pushLocalLedgerToCloud(ui.authUser.uid, ui.state);
      ui.syncStatus = 'synced';
      ui.lastSyncedAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      render();
      showToast('All local borrowers & transactions pushed to cloud');
    } catch (err) {
      ui.syncStatus = 'error';
      ui.modalError = err?.message || 'Failed to upload data to Firestore';
      render();
    }
  });

  document.getElementById('btn-sign-out')?.addEventListener('click', async () => {
    await signOutUser();
    ui.modalError = '';
    render();
    showToast('Signed out (local offline mode)');
  });
}

// Initial boot
initFirebaseSync();
render();
