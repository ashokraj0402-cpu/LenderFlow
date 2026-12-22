import * as XLSX from 'xlsx';
import {
  buildMonthlyCollectionSummaries,
  computePortfolioKpis,
  formatTillDateRange,
  todayIso,
} from './loanCalculator.js';

function csvEscape(value) {
  const str = String(value ?? '');
  return `"${str.replace(/"/g, '""')}"`;
}

export function exportExcelWorkbook(borrowers, transactions) {
  const refDate = todayIso();
  const kpis = computePortfolioKpis(borrowers, transactions, refDate);
  const monthly = buildMonthlyCollectionSummaries(transactions);

  const wb = XLSX.utils.book_new();

  // Sheet 1 — Summary
  const summaryRows = [
    ['LendFlow — Monthly Interest & Loan Ledger Summary'],
    ['Generated Date', refDate],
    ['Month Till Date Range', formatTillDateRange(refDate)],
    [],
    ['Portfolio KPI', 'Value'],
    ['Total Active Principal (INR)', kpis.activeLoanPrincipal],
    ['Monthly Interest Due (INR)', kpis.monthlyInterestExpected],
    ['Overdue Interest (INR)', kpis.overdueInterestAmount],
    ['Total Interest Collected (INR)', kpis.totalInterestCollected],
    ['Active Borrowers', kpis.activeBorrowersCount],
    ['Follow-up Needed', kpis.followUpCount],
    ['Closed Accounts', kpis.closedCount],
    [],
    ['Month Till Date Breakdown', 'Value'],
    ['Due Till Date — To Receive (INR)', kpis.monthTillDateExpected],
    ['Due Till Date — Recorded (INR)', kpis.monthTillDateReceived],
    ['Due Till Date — Not Paid (INR)', kpis.monthTillDateUnpaid],
    ['Due Till Date Borrowers', kpis.monthTillDateDueBorrowersCount],
    ['Paid Till Date Borrowers', kpis.monthTillDatePaidBorrowersCount],
    ['Unpaid Till Date Borrowers', kpis.monthTillDateUnpaidBorrowersCount],
    [],
    ['Month-by-Month Summary'],
    ['Month (YYYY-MM)', 'Interest Collected', 'Principal Repaid', 'Disbursed & Top-Ups', 'Transactions'],
    ...monthly.map((m) => [
      m.yearMonth,
      m.interestCollected,
      m.principalRepaid,
      m.disbursedAndTopUps,
      m.transactionCount,
    ]),
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 34 }, { wch: 20 }, { wch: 18 }, { wch: 20 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  // Sheet 2 — Borrowers
  const borrowerRows = borrowers.map((b) => ({
    'Customer ID': b.customerCode,
    Name: b.name,
    Phone: b.phoneNumber,
    'Disbursement Date': b.disbursementDate,
    'Due Day': b.dueDayOfMonth,
    'Initial Principal': b.initialPrincipal,
    'Top-Ups': b.extraPrincipalAdded,
    Repaid: b.principalRepaid,
    'Current Principal': b.currentActivePrincipal,
    'Rate %': b.monthlyInterestRate,
    'Monthly Interest Due': b.monthlyInterestDue,
    'Outstanding Arrears': b.outstandingInterest,
    Status: b.status,
    'Last Payment': b.lastPaymentDate,
    'Last Paid Month': b.lastInterestPaidMonth,
    Notes: b.followUpNotes,
  }));
  const wsBorrowers = XLSX.utils.json_to_sheet(borrowerRows);
  wsBorrowers['!cols'] = [
    { wch: 13 }, { wch: 18 }, { wch: 14 }, { wch: 16 }, { wch: 9 },
    { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 16 }, { wch: 8 },
    { wch: 18 }, { wch: 18 }, { wch: 17 }, { wch: 13 }, { wch: 14 }, { wch: 30 },
  ];
  XLSX.utils.book_append_sheet(wb, wsBorrowers, 'Borrowers');

  // Sheet 3 — Transactions
  const txnRows = [...transactions]
    .sort((a, b) => (b.transactionDate || '').localeCompare(a.transactionDate || '') || b.createdAtMillis - a.createdAtMillis)
    .map((t) => ({
      'Transaction ID': t.transactionCode,
      Date: t.transactionDate,
      'Customer ID': t.customerCode,
      'Customer Name': t.customerName,
      Type: t.transactionType,
      Amount: t.amount,
      'Payment Mode': t.paymentMode,
      Notes: t.notes,
    }));
  const wsTxns = XLSX.utils.json_to_sheet(txnRows);
  wsTxns['!cols'] = [
    { wch: 14 }, { wch: 12 }, { wch: 13 }, { wch: 18 },
    { wch: 24 }, { wch: 14 }, { wch: 14 }, { wch: 34 },
  ];
  XLSX.utils.book_append_sheet(wb, wsTxns, 'Transactions');

  const filename = `LendFlow_Ledger_${refDate}.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
}

export function buildCsvExport(borrowers, transactions) {
  const lines = [
    '=== BORROWER PORTFOLIO SUMMARY ===',
    'Customer ID,Name,Phone,Disbursement Date,Due Day,Initial Principal,Top-Ups,Repaid,Current Principal,Rate %,Monthly Interest Due,Outstanding Interest,Status,Last Payment,Notes',
    ...borrowers.map((c) =>
      [
        csvEscape(c.customerCode),
        csvEscape(c.name),
        csvEscape(c.phoneNumber),
        csvEscape(c.disbursementDate),
        c.dueDayOfMonth,
        c.initialPrincipal,
        c.extraPrincipalAdded,
        c.principalRepaid,
        c.currentActivePrincipal,
        c.monthlyInterestRate,
        c.monthlyInterestDue,
        c.outstandingInterest,
        csvEscape(c.status),
        csvEscape(c.lastPaymentDate),
        csvEscape(c.followUpNotes),
      ].join(',')
    ),
    '',
    '=== TRANSACTIONS AUDIT TRAIL ===',
    'Transaction ID,Date,Customer ID,Customer Name,Type,Amount,Payment Mode,Notes',
    ...transactions.map((t) =>
      [
        csvEscape(t.transactionCode),
        csvEscape(t.transactionDate),
        csvEscape(t.customerCode),
        csvEscape(t.customerName),
        csvEscape(t.transactionType),
        t.amount,
        csvEscape(t.paymentMode),
        csvEscape(t.notes),
      ].join(',')
    ),
  ];
  return lines.join('\n');
}

export function downloadTextFile(content, filename, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportJsonBackup(state) {
  const refDate = todayIso();
  const payload = JSON.stringify(
    {
      app: 'LendFlow',
      exportedAt: new Date().toISOString(),
      borrowers: state.borrowers,
      transactions: state.transactions,
    },
    null,
    2
  );
  const filename = `LendFlow_Backup_${refDate}.json`;
  downloadTextFile(payload, filename, 'application/json;charset=utf-8');
  return filename;
}
