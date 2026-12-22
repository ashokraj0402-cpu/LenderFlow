import {
  AccountStatus,
  PaymentMode,
  TransactionType,
  calculateMonthlyInterest,
  currentYearMonth,
  formatCurrency,
} from './loanCalculator.js';

const STORAGE_KEY = 'lendflow_web_ledger_v1';

const DEFAULT_SPECS = [
  {
    code: 'CUST-1001',
    name: 'மணிமாறன்',
    principal: 100000,
    dueDay: 15,
    outstandingInterest: 0,
    status: AccountStatus.ACTIVE,
    lastPaidMonth: '2026-10',
    lastPaymentDate: '2026-10-15',
    notes: 'ஒழுங்காக செலுத்துபவர் (தேதி 15)',
  },
  {
    code: 'CUST-1002',
    name: 'இளங்கோ',
    principal: 100000,
    dueDay: 20,
    outstandingInterest: 0,
    status: AccountStatus.ACTIVE,
    lastPaidMonth: '2026-10',
    lastPaymentDate: '2026-10-20',
    notes: 'ஒழுங்காக செலுத்துபவர் (தேதி 20)',
  },
  {
    code: 'CUST-1003',
    name: 'குமரன்',
    principal: 200000,
    dueDay: 1,
    outstandingInterest: 11000,
    status: AccountStatus.FOLLOW_UP_NEEDED,
    lastPaidMonth: '2026-11',
    lastPaymentDate: '2026-08-01',
    notes: 'நிலுவை வட்டி: ₹11,000 செலுத்த வேண்டும்',
  },
  {
    code: 'CUST-1004',
    name: 'பால்பண்ணை',
    principal: 900000,
    dueDay: 15,
    outstandingInterest: 0,
    status: AccountStatus.ACTIVE,
    lastPaidMonth: '2026-10',
    lastPaymentDate: '2026-10-15',
    notes: 'ஒழுங்காக செலுத்துபவர் (தேதி 15)',
  },
  {
    code: 'CUST-1005',
    name: 'லதா ராஜா',
    principal: 100000,
    dueDay: 20,
    outstandingInterest: 0,
    status: AccountStatus.ACTIVE,
    lastPaidMonth: '2026-10',
    lastPaymentDate: '2026-10-20',
    notes: 'ஒழுங்காக செலுத்துபவர் (தேதி 20)',
  },
  {
    code: 'CUST-1006',
    name: 'கிருஷ்ணன் (1)',
    principal: 150000,
    dueDay: 2,
    outstandingInterest: 0,
    status: AccountStatus.ACTIVE,
    lastPaidMonth: '2026-11',
    lastPaymentDate: '2026-11-02',
    notes: 'நவம்பர் வட்டி செலுத்தப்பட்டது (தேதி 2)',
  },
  {
    code: 'CUST-1007',
    name: 'கிருஷ்ணன் (2)',
    principal: 50000,
    dueDay: 20,
    outstandingInterest: 0,
    status: AccountStatus.ACTIVE,
    lastPaidMonth: '2026-10',
    lastPaymentDate: '2026-10-20',
    notes: 'ஒழுங்காக செலுத்துபவர் (தேதி 20)',
  },
  {
    code: 'CUST-1008',
    name: 'ராம்குமார்',
    principal: 100000,
    dueDay: 1,
    outstandingInterest: 0,
    status: AccountStatus.ACTIVE,
    lastPaidMonth: '2026-11',
    lastPaymentDate: '2026-11-01',
    notes: 'நவம்பர் வட்டி செலுத்தப்பட்டது (தேதி 1)',
  },
  {
    code: 'CUST-1009',
    name: 'பாக்கியம்',
    principal: 200000,
    dueDay: 20,
    outstandingInterest: 0,
    status: AccountStatus.ACTIVE,
    lastPaidMonth: '2026-10',
    lastPaymentDate: '2026-10-20',
    notes: 'ஒழுங்காக செலுத்துபவர் (தேதி 20)',
  },
];

export function buildSeedData() {
  const baseTime = 1760000000000;
  const borrowers = [];
  const transactions = [];
  let txnCounter = 1001;

  DEFAULT_SPECS.forEach((spec, index) => {
    const customerId = `seed_cust_${index + 1}`;
    const dayStr = String(spec.dueDay).padStart(2, '0');
    const disbDate = spec.outstandingInterest > 0 ? `2026-07-${dayStr}` : `2026-10-${dayStr}`;
    const monthlyDue = calculateMonthlyInterest(spec.principal, 2.0);
    const timestamp = baseTime + index * 1000;

    borrowers.push({
      id: customerId,
      customerCode: spec.code,
      name: spec.name,
      phoneNumber: '—',
      disbursementDate: disbDate,
      dueDayOfMonth: spec.dueDay,
      initialPrincipal: spec.principal,
      extraPrincipalAdded: 0,
      principalRepaid: 0,
      currentActivePrincipal: spec.principal,
      monthlyInterestRate: 2.0,
      monthlyInterestDue: monthlyDue,
      outstandingInterest: spec.outstandingInterest,
      status: spec.status,
      lastPaymentDate: spec.lastPaymentDate,
      lastInterestPaidMonth: spec.lastPaidMonth,
      followUpNotes: spec.notes,
      createdAtMillis: timestamp,
      updatedAtMillis: timestamp,
    });

    transactions.push({
      id: `seed_txn_${txnCounter}`,
      transactionCode: `TXN-${txnCounter}`,
      customerId,
      customerCode: spec.code,
      customerName: spec.name,
      transactionType: TransactionType.INITIAL_DISBURSEMENT,
      amount: spec.principal,
      paymentMode: PaymentMode.CASH,
      transactionDate: disbDate,
      notes: `ஆரம்ப அசல் தொகை (வட்டி: ${formatCurrency(monthlyDue)}/மாதம்)`,
      createdAtMillis: timestamp,
    });
    txnCounter++;

    if (spec.lastPaidMonth === '2026-11' && spec.outstandingInterest === 0) {
      transactions.push({
        id: `seed_txn_${txnCounter}`,
        transactionCode: `TXN-${txnCounter}`,
        customerId,
        customerCode: spec.code,
        customerName: spec.name,
        transactionType: TransactionType.MONTHLY_INTEREST_PAYMENT,
        amount: monthlyDue,
        paymentMode: PaymentMode.UPI,
        transactionDate: spec.lastPaymentDate,
        notes: 'நவம்பர் மாத வட்டி பெறப்பட்டது',
        createdAtMillis: timestamp + 500_000,
      });
      txnCounter++;
    }
  });

  return { borrowers, transactions };
}

function generateId(prefix) {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.borrowers) && Array.isArray(parsed.transactions)) {
        return parsed;
      }
    }
  } catch {
    // Fall through to seed data
  }
  const seed = buildSeedData();
  saveState(seed);
  return seed;
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function getNextCustomerCode(borrowers) {
  let maxNum = 1000;
  for (const b of borrowers) {
    const match = String(b.customerCode || '').match(/(\d+)$/);
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `CUST-${maxNum + 1}`;
}

export function getNextTxnCode(transactions) {
  let maxNum = 1000;
  for (const t of transactions) {
    const match = String(t.transactionCode || '').match(/(\d+)$/);
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `TXN-${maxNum + 1}`;
}

export function createBorrower(state, input) {
  const now = Date.now();
  const id = generateId('cust');
  const code = (input.customerCode || '').trim() || getNextCustomerCode(state.borrowers);
  const initialPrincipal = Math.max(0, Number(input.initialPrincipal) || 0);
  if (initialPrincipal <= 0) {
    throw new Error('Initial principal must be greater than zero.');
  }
  const rate = Math.max(0, Number(input.monthlyInterestRate) || 2.0);
  const monthlyDue = calculateMonthlyInterest(initialPrincipal, rate);
  const dueDay = Math.min(31, Math.max(1, parseInt(input.dueDayOfMonth, 10) || 1));

  const borrower = {
    id,
    customerCode: code,
    name: input.name.trim(),
    phoneNumber: (input.phoneNumber || '').trim() || '—',
    disbursementDate: input.disbursementDate,
    dueDayOfMonth: dueDay,
    initialPrincipal,
    extraPrincipalAdded: 0,
    principalRepaid: 0,
    currentActivePrincipal: initialPrincipal,
    monthlyInterestRate: rate,
    monthlyInterestDue: monthlyDue,
    outstandingInterest: 0,
    status: AccountStatus.ACTIVE,
    lastPaymentDate: '',
    lastInterestPaidMonth: '',
    followUpNotes: (input.followUpNotes || '').trim(),
    createdAtMillis: now,
    updatedAtMillis: now,
  };

  const txn = {
    id: generateId('txn'),
    transactionCode: getNextTxnCode(state.transactions),
    customerId: id,
    customerCode: code,
    customerName: borrower.name,
    transactionType: TransactionType.INITIAL_DISBURSEMENT,
    amount: initialPrincipal,
    paymentMode: input.paymentMode || PaymentMode.BANK_TRANSFER,
    transactionDate: input.disbursementDate,
    notes: `Initial disbursement (${formatCurrency(monthlyDue)}/mo interest)`,
    createdAtMillis: now,
  };

  const next = {
    borrowers: [borrower, ...state.borrowers],
    transactions: [txn, ...state.transactions],
  };
  saveState(next);
  return { state: next, borrower, transaction: txn };
}

export function applyTransaction(state, input) {
  const idx = state.borrowers.findIndex((b) => b.id === input.customerId);
  if (idx === -1) throw new Error('Borrower account not found.');
  const borrower = state.borrowers[idx];
  if (borrower.status === AccountStatus.CLOSED) {
    throw new Error('Cannot log transactions on a closed borrower account.');
  }
  const amount = Number(input.amount) || 0;
  if (amount <= 0) {
    throw new Error('Transaction amount must be greater than zero.');
  }

  let newExtraAdded = Number(borrower.extraPrincipalAdded) || 0;
  let newRepaid = Number(borrower.principalRepaid) || 0;
  let newCurrentPrincipal = Number(borrower.currentActivePrincipal) || 0;
  let newMonthlyInterestDue = Number(borrower.monthlyInterestDue) || 0;
  let newStatus = borrower.status;
  let newLastPaymentDate = borrower.lastPaymentDate;
  let newLastInterestPaidMonth = borrower.lastInterestPaidMonth;
  let newOutstandingInterest = Number(borrower.outstandingInterest) || 0;

  const txnYearMonth =
    input.transactionDate && input.transactionDate.length >= 7
      ? input.transactionDate.slice(0, 7)
      : currentYearMonth();

  switch (input.transactionType) {
    case TransactionType.MONTHLY_INTEREST_PAYMENT: {
      newLastPaymentDate = input.transactionDate;
      newLastInterestPaidMonth = txnYearMonth;
      if (newOutstandingInterest > 0) {
        newOutstandingInterest = Math.max(0, newOutstandingInterest - amount);
      }
      if (newOutstandingInterest === 0 && newStatus === AccountStatus.FOLLOW_UP_NEEDED) {
        newStatus = AccountStatus.ACTIVE;
      }
      break;
    }
    case TransactionType.TOP_UP: {
      newExtraAdded += amount;
      newCurrentPrincipal = Math.max(0, borrower.initialPrincipal + newExtraAdded - newRepaid);
      newMonthlyInterestDue = calculateMonthlyInterest(
        newCurrentPrincipal,
        borrower.monthlyInterestRate
      );
      break;
    }
    case TransactionType.PRINCIPAL_REPAYMENT: {
      if (amount > borrower.currentActivePrincipal + 0.01) {
        throw new Error(
          `Repayment cannot exceed current active principal (${formatCurrency(borrower.currentActivePrincipal)}).`
        );
      }
      newRepaid += amount;
      newCurrentPrincipal = Math.max(0, borrower.initialPrincipal + newExtraAdded - newRepaid);
      newMonthlyInterestDue = calculateMonthlyInterest(
        newCurrentPrincipal,
        borrower.monthlyInterestRate
      );
      newLastPaymentDate = input.transactionDate;
      if (newCurrentPrincipal <= 0.01) {
        newCurrentPrincipal = 0;
        newMonthlyInterestDue = 0;
        newOutstandingInterest = 0;
        newStatus = AccountStatus.CLOSED;
      }
      break;
    }
    case TransactionType.FULL_CLOSURE: {
      newRepaid = borrower.initialPrincipal + newExtraAdded;
      newCurrentPrincipal = 0;
      newMonthlyInterestDue = 0;
      newOutstandingInterest = 0;
      newStatus = AccountStatus.CLOSED;
      newLastPaymentDate = input.transactionDate;
      newLastInterestPaidMonth = txnYearMonth;
      break;
    }
    default:
      throw new Error('Unsupported transaction type.');
  }

  const now = Date.now();
  const updatedBorrower = {
    ...borrower,
    extraPrincipalAdded: newExtraAdded,
    principalRepaid: newRepaid,
    currentActivePrincipal: newCurrentPrincipal,
    monthlyInterestDue: newMonthlyInterestDue,
    outstandingInterest: newOutstandingInterest,
    status: newStatus,
    lastPaymentDate: newLastPaymentDate,
    lastInterestPaidMonth: newLastInterestPaidMonth,
    updatedAtMillis: now,
  };

  const transaction = {
    id: generateId('txn'),
    transactionCode: getNextTxnCode(state.transactions),
    customerId: borrower.id,
    customerCode: borrower.customerCode,
    customerName: borrower.name,
    transactionType: input.transactionType,
    amount,
    paymentMode: input.paymentMode || PaymentMode.UPI,
    transactionDate: input.transactionDate,
    notes: (input.notes || '').trim(),
    createdAtMillis: now,
  };

  const borrowers = [...state.borrowers];
  borrowers[idx] = updatedBorrower;

  const next = {
    borrowers,
    transactions: [transaction, ...state.transactions],
  };
  saveState(next);
  return { state: next, borrower: updatedBorrower, transaction };
}

export function updateBorrowerTerms(state, borrowerId, patch) {
  const idx = state.borrowers.findIndex((b) => b.id === borrowerId);
  if (idx === -1) throw new Error('Borrower account not found.');
  const existing = state.borrowers[idx];
  const rate = patch.monthlyInterestRate !== undefined
    ? Math.max(0, Number(patch.monthlyInterestRate) || 0)
    : existing.monthlyInterestRate;
  const dueDay = patch.dueDayOfMonth !== undefined
    ? Math.min(31, Math.max(1, parseInt(patch.dueDayOfMonth, 10) || 1))
    : existing.dueDayOfMonth;
  const status = patch.status || existing.status;
  const monthlyInterestDue =
    status === AccountStatus.CLOSED
      ? 0
      : calculateMonthlyInterest(existing.currentActivePrincipal, rate);

  const updated = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() || existing.name : existing.name,
    phoneNumber: patch.phoneNumber !== undefined ? patch.phoneNumber.trim() || '—' : existing.phoneNumber,
    dueDayOfMonth: dueDay,
    monthlyInterestRate: rate,
    monthlyInterestDue,
    status,
    outstandingInterest:
      patch.outstandingInterest !== undefined
        ? Math.max(0, Number(patch.outstandingInterest) || 0)
        : existing.outstandingInterest,
    followUpNotes: patch.followUpNotes !== undefined ? patch.followUpNotes.trim() : existing.followUpNotes,
    updatedAtMillis: Date.now(),
  };

  const borrowers = [...state.borrowers];
  borrowers[idx] = updated;
  const next = { ...state, borrowers };
  saveState(next);
  return { state: next, borrower: updated };
}

export function deleteBorrower(state, borrowerId) {
  const next = {
    borrowers: state.borrowers.filter((b) => b.id !== borrowerId),
    transactions: state.transactions.filter((t) => t.customerId !== borrowerId),
  };
  saveState(next);
  return next;
}

export function resetToDemoData() {
  const seed = buildSeedData();
  saveState(seed);
  return seed;
}

export function replaceState(newState) {
  if (!newState || !Array.isArray(newState.borrowers) || !Array.isArray(newState.transactions)) {
    throw new Error('Invalid backup file format.');
  }
  saveState(newState);
  return newState;
}
