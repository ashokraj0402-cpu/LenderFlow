export const AccountStatus = Object.freeze({
  ACTIVE: 'Active',
  FOLLOW_UP_NEEDED: 'Follow-up Needed',
  CLOSED: 'Closed',
});

export const TransactionType = Object.freeze({
  INITIAL_DISBURSEMENT: 'Initial Disbursement',
  MONTHLY_INTEREST_PAYMENT: 'Monthly Interest Payment',
  TOP_UP: 'Top-Up',
  PRINCIPAL_REPAYMENT: 'Principal Repayment',
  FULL_CLOSURE: 'Full Closure',
});

export const PaymentMode = Object.freeze({
  UPI: 'UPI',
  CASH: 'Cash',
  BANK_TRANSFER: 'Bank Transfer',
  CHEQUE: 'Cheque',
});

export const ACCOUNT_STATUS_LIST = Object.values(AccountStatus);
export const PAYMENT_MODE_LIST = Object.values(PaymentMode);
export const TRANSACTION_TYPE_LIST = Object.values(TransactionType);
export const ACTIONABLE_TRANSACTION_TYPES = [
  TransactionType.MONTHLY_INTEREST_PAYMENT,
  TransactionType.TOP_UP,
  TransactionType.PRINCIPAL_REPAYMENT,
  TransactionType.FULL_CLOSURE,
];

export function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function currentYearMonth(referenceDateIso = todayIso()) {
  return referenceDateIso && referenceDateIso.length >= 7
    ? referenceDateIso.slice(0, 7)
    : '2026-12';
}

export function parseIsoDate(isoDate) {
  if (!isoDate || isoDate.length !== 10) return null;
  const parts = isoDate.split('-');
  if (parts.length !== 3) return null;
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  return [y, m, d];
}

export function parseYearMonth(ym) {
  if (!ym || ym.length !== 7) return null;
  const parts = ym.split('-');
  if (parts.length !== 2) return null;
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isInteger(y) || !Number.isInteger(m)) return null;
  return y * 12 + (m - 1);
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDateDisplay(isoDate) {
  if (!isoDate || isoDate.length !== 10) return isoDate || '—';
  const parts = parseIsoDate(isoDate);
  if (!parts) return isoDate;
  const monthIdx = Math.min(12, Math.max(1, parts[1])) - 1;
  return `${parts[2]} ${MONTH_NAMES[monthIdx]} ${parts[0]}`;
}

export function formatTillDateRange(isoDate) {
  const parts = parseIsoDate(isoDate);
  if (!parts) return isoDate;
  const monthIdx = Math.min(12, Math.max(1, parts[1])) - 1;
  return `1–${parts[2]} ${MONTH_NAMES[monthIdx]} ${parts[0]}`;
}

function formatIndianInteger(value) {
  const str = String(Math.floor(Math.abs(value)));
  if (str.length <= 3) return str;
  const lastThree = str.slice(-3);
  const remaining = str.slice(0, -3);
  let out = '';
  let count = 0;
  for (let i = remaining.length - 1; i >= 0; i--) {
    out = remaining[i] + out;
    count++;
    if (count % 2 === 0 && i !== 0) {
      out = ',' + out;
    }
  }
  return `${out},${lastThree}`;
}

export function formatCurrency(amount) {
  const num = Number(amount) || 0;
  const negative = num < 0;
  const rounded = Math.round(Math.abs(num) * 100) / 100;
  const whole = Math.floor(rounded);
  const fraction = Math.round((rounded - whole) * 100);
  const formattedWhole = formatIndianInteger(whole);
  const prefix = negative ? '-₹' : '₹';
  if (fraction > 0) {
    return `${prefix}${formattedWhole}.${String(fraction).padStart(2, '0')}`;
  }
  return `${prefix}${formattedWhole}`;
}

export function formatCompactCurrency(amount) {
  const num = Number(amount) || 0;
  if (num >= 10_000_000) return `₹${(num / 10_000_000).toFixed(2)}Cr`;
  if (num >= 100_000) return `₹${(num / 100_000).toFixed(2)}L`;
  return formatCurrency(num);
}

export function formatRate(rate) {
  const num = Number(rate) || 0;
  return `${parseFloat(num.toFixed(2))}%/mo`;
}

export function calculateMonthlyInterest(principal, ratePercent = 2.0) {
  const raw = (Math.max(0, Number(principal) || 0) * Math.max(0, Number(ratePercent) || 0)) / 100;
  return Math.round(raw * 100) / 100;
}

export function unpaidCyclesCount(customer, referenceDateIso = todayIso()) {
  if (customer.status === AccountStatus.CLOSED || (Number(customer.currentActivePrincipal) || 0) <= 0) {
    return 0;
  }
  const refParts = parseIsoDate(referenceDateIso);
  const disbParts = parseIsoDate(customer.disbursementDate);
  if (!refParts || !disbParts) return 0;

  const [refYear, refMonth, refDay] = refParts;
  const dueDay = Math.min(28, Math.max(1, Number(customer.dueDayOfMonth) || 1));

  const latestDueYm =
    refDay >= dueDay ? refYear * 12 + (refMonth - 1) : refYear * 12 + (refMonth - 1) - 1;

  const disbYm = disbParts[0] * 12 + (disbParts[1] - 1);
  const firstDueYm = disbYm + 1;

  if (latestDueYm < firstDueYm) {
    return customer.status === AccountStatus.FOLLOW_UP_NEEDED ? 1 : 0;
  }

  const lastPaidYm = parseYearMonth(customer.lastInterestPaidMonth);
  const effectivePaidThrough = lastPaidYm !== null ? Math.max(lastPaidYm, disbYm) : disbYm;

  const unpaid = latestDueYm - effectivePaidThrough;
  if (unpaid > 0) return unpaid;
  if (customer.status === AccountStatus.FOLLOW_UP_NEEDED) return 1;
  return 0;
}

export function isInterestOverdue(customer, referenceDateIso = todayIso()) {
  if (customer.status === AccountStatus.CLOSED || (Number(customer.currentActivePrincipal) || 0) <= 0) {
    return false;
  }
  return (Number(customer.outstandingInterest) || 0) > 0 || unpaidCyclesCount(customer, referenceDateIso) > 0;
}

export function overdueInterestAmount(customer, referenceDateIso = todayIso()) {
  if (customer.status === AccountStatus.CLOSED || (Number(customer.currentActivePrincipal) || 0) <= 0) {
    return 0;
  }
  const outstanding = Number(customer.outstandingInterest) || 0;
  const cycles = unpaidCyclesCount(customer, referenceDateIso);
  const cycleAmount =
    outstanding > 0 && customer.status === AccountStatus.FOLLOW_UP_NEEDED
      ? 0
      : (Number(customer.monthlyInterestDue) || 0) * cycles;
  return outstanding + cycleAmount;
}

export function computeTillDateCycleStatuses(customers, transactions, referenceDateIso = todayIso()) {
  const refParts = parseIsoDate(referenceDateIso);
  if (!refParts) return [];
  const [refYear, refMonth, refDay] = refParts;
  const refYmIndex = refYear * 12 + (refMonth - 1);
  const refYmStr = currentYearMonth(referenceDateIso);
  const maxDayInRefMonth = new Date(refYear, refMonth, 0).getDate();

  const paidByCustomerInMonth = new Map();
  for (const txn of transactions) {
    if (
      txn.transactionType === TransactionType.MONTHLY_INTEREST_PAYMENT &&
      txn.transactionDate.startsWith(refYmStr) &&
      txn.transactionDate <= referenceDateIso
    ) {
      const prev = paidByCustomerInMonth.get(txn.customerId) || 0;
      paidByCustomerInMonth.set(txn.customerId, prev + Math.max(0, Number(txn.amount) || 0));
    }
  }

  return customers
    .filter((c) => c.status !== AccountStatus.CLOSED && (Number(c.currentActivePrincipal) || 0) > 0)
    .map((customer) => {
      const disbParts = parseIsoDate(customer.disbursementDate);
      const disbYmIndex = disbParts ? disbParts[0] * 12 + (disbParts[1] - 1) : refYmIndex - 1;
      if (disbYmIndex >= refYmIndex) return null;

      const effectiveDueDay = Math.min(maxDayInRefMonth, Math.max(1, Number(customer.dueDayOfMonth) || 1));
      if (effectiveDueDay > refDay) return null;

      const expectedAmount = Math.max(0, Number(customer.monthlyInterestDue) || 0);
      const recordedInTxns = paidByCustomerInMonth.get(customer.id) || 0;
      let rawPaid = 0;
      if (recordedInTxns > 0) {
        rawPaid = recordedInTxns;
      } else if (
        customer.lastInterestPaidMonth >= refYmStr &&
        (Number(customer.outstandingInterest) || 0) === 0
      ) {
        rawPaid = expectedAmount;
      }

      const paidTowardMonth = Math.min(expectedAmount, rawPaid);
      const unpaidAmount = Math.max(0, expectedAmount - paidTowardMonth);

      return {
        customer,
        expectedAmount,
        paidTowardMonth,
        unpaidAmount,
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      const aUnpaid = a.unpaidAmount > 0 ? 1 : 0;
      const bUnpaid = b.unpaidAmount > 0 ? 1 : 0;
      if (bUnpaid !== aUnpaid) return bUnpaid - aUnpaid;
      return (Number(a.customer.dueDayOfMonth) || 1) - (Number(b.customer.dueDayOfMonth) || 1);
    });
}

export function computePortfolioKpis(customers, transactions, referenceDateIso = todayIso()) {
  const nonClosed = customers.filter((c) => c.status !== AccountStatus.CLOSED);
  const activeLoanPrincipal = nonClosed.reduce((sum, c) => sum + Math.max(0, Number(c.currentActivePrincipal) || 0), 0);
  const monthlyInterestExpected = nonClosed.reduce((sum, c) => sum + Math.max(0, Number(c.monthlyInterestDue) || 0), 0);
  const totalInterestCollected = transactions
    .filter((t) => t.transactionType === TransactionType.MONTHLY_INTEREST_PAYMENT)
    .reduce((sum, t) => sum + Math.max(0, Number(t.amount) || 0), 0);
  const overdueInterestAmountTotal = nonClosed.reduce(
    (sum, c) => sum + overdueInterestAmount(c, referenceDateIso),
    0
  );
  const followUpCount = nonClosed.filter(
    (c) => c.status === AccountStatus.FOLLOW_UP_NEEDED || isInterestOverdue(c, referenceDateIso)
  ).length;
  const closedCount = customers.filter((c) => c.status === AccountStatus.CLOSED).length;

  const refYmStr = currentYearMonth(referenceDateIso);
  const tillDateStatuses = computeTillDateCycleStatuses(customers, transactions, referenceDateIso);
  const monthTillDateExpected = tillDateStatuses.reduce((sum, s) => sum + s.expectedAmount, 0);
  const monthTillDateReceived = tillDateStatuses.reduce((sum, s) => sum + s.paidTowardMonth, 0);
  const monthTillDateUnpaid = tillDateStatuses.reduce((sum, s) => sum + s.unpaidAmount, 0);
  const monthTillDateUnpaidBorrowersCount = tillDateStatuses.filter((s) => s.unpaidAmount > 0).length;
  const monthTillDatePaidBorrowersCount = tillDateStatuses.filter(
    (s) => s.unpaidAmount <= 0 && s.expectedAmount > 0
  ).length;
  const monthTotalCollectedThisMonth = transactions
    .filter(
      (t) =>
        t.transactionType === TransactionType.MONTHLY_INTEREST_PAYMENT &&
        t.transactionDate.startsWith(refYmStr) &&
        t.transactionDate <= referenceDateIso
    )
    .reduce((sum, t) => sum + Math.max(0, Number(t.amount) || 0), 0);

  return {
    activeLoanPrincipal,
    monthlyInterestExpected,
    totalInterestCollected,
    overdueInterestAmount: overdueInterestAmountTotal,
    activeBorrowersCount: nonClosed.length,
    followUpCount,
    closedCount,
    monthTillDateExpected,
    monthTillDateReceived,
    monthTillDateUnpaid,
    monthTillDateDueBorrowersCount: tillDateStatuses.length,
    monthTillDatePaidBorrowersCount,
    monthTillDateUnpaidBorrowersCount,
    monthTotalCollectedThisMonth,
    tillDateStatuses,
  };
}

export function buildMonthlyCollectionSummaries(transactions) {
  const map = new Map();
  for (const t of transactions) {
    if (!t.transactionDate || t.transactionDate.length < 7) continue;
    const ym = t.transactionDate.slice(0, 7);
    if (!map.has(ym)) {
      map.set(ym, {
        yearMonth: ym,
        interestCollected: 0,
        principalRepaid: 0,
        disbursedAndTopUps: 0,
        transactionCount: 0,
      });
    }
    const row = map.get(ym);
    row.transactionCount += 1;
    const amt = Number(t.amount) || 0;
    if (t.transactionType === TransactionType.MONTHLY_INTEREST_PAYMENT) {
      row.interestCollected += amt;
    } else if (
      t.transactionType === TransactionType.PRINCIPAL_REPAYMENT ||
      t.transactionType === TransactionType.FULL_CLOSURE
    ) {
      row.principalRepaid += amt;
    } else if (
      t.transactionType === TransactionType.INITIAL_DISBURSEMENT ||
      t.transactionType === TransactionType.TOP_UP
    ) {
      row.disbursedAndTopUps += amt;
    }
  }
  return Array.from(map.values()).sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));
}

export function getInitials(name) {
  if (!name) return 'LF';
  const trimmed = name.trim();
  const segments = trimmed.split(/\s+/).filter(Boolean);
  if (segments.length >= 2) {
    const first = Array.from(segments[0])[0] || '';
    const second = Array.from(segments[1])[0] || '';
    return (first + second).toUpperCase();
  }
  return Array.from(trimmed).slice(0, 2).join('').toUpperCase();
}

export function getAvatarColor(name) {
  const palette = [
    { bg: '#EFF6FF', fg: '#1D4ED8' },
    { bg: '#ECFDF5', fg: '#15803D' },
    { bg: '#FFFBEB', fg: '#B45309' },
    { bg: '#FEF2F2', fg: '#DC2626' },
    { bg: '#F0F9FF', fg: '#0369A1' },
    { bg: '#F5F3FF', fg: '#6D28D9' },
    { bg: '#FDF2F8', fg: '#BE185D' },
    { bg: '#F0FDFA', fg: '#0F766E' },
  ];
  let hash = 0;
  for (const ch of name || 'L') {
    hash = (hash * 31 + ch.codePointAt(0)) & 0xfffffff;
  }
  return palette[hash % palette.length];
}
