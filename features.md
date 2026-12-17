# Outflow — Application Features

Outflow is a full-stack **Personal Finance, Investment Valuation, and Net Worth Tracker PWA** built in INR with exact `Decimal` precision, PostgreSQL-enforced financial invariants, and mobile-first UX.

---

## 1. Authentication, Security & Multi-Device Management (`/login`, `/settings`)
- **Credentials Authentication**: Email/password sign-up and sign-in via Auth.js v5 with secure password hashing.
- **Revocable Database Sessions**: Multi-device PostgreSQL `Session` management with the ability to revoke other active sessions.
- **User Preferences**: Configurable IANA timezone (default `Asia/Kolkata`), default dashboard period (`3M`, `6M`, `12M`, `All`), theme (`Light`, `Dark`, `System`), and notification privacy (`SHOW_AMOUNTS`, `HIDE_AMOUNTS`, `GENERIC`).
- **Atomic Account Purge**: Confirmation-gated full account deletion removing all user-owned records in a single serializable transaction.

---

## 2. Dashboard (`/`)
- **Recognised Income & Expenditure**: Period totals for recognised income, recognised expenditure, income–expenditure delta, and average monthly delta (excluding internal transfers, credit card repayments, balance adjustments, and investment redemptions from ordinary income/expense).
- **Liquid Cash-Flow Metrics**: Tracks actual money movement across the liquid account boundary.
- **Wealth & Liability Overview**: Compact summary cards for Total Recorded Net Worth, Total Investment Value, Total Liquid Balance, Credit Card Outstanding, and Total Liabilities.
- **Interactive Charts**: Grouped cash-flow bar charts and delta + average reference lines with independent period selectors (`3M`, `6M`, `12M`, `All Time`, `Custom Date Range`).
- **Automated Popups**: Sequential presentation of unviewed Monthly Recaps and due Monthly / SIP-driven Investment Valuation update modals.

---

## 3. Transactions Ledger & Audit Trail (`/transactions`)
- **Single Authoritative Ledger**: Unified `Transaction` table for credits, debits, recurring payments, internal transfers, credit card repayments, investment contributions, investment redemptions, expense refunds, and reconciliation adjustments.
- **Centralised Financial Classification**: Eight explicit classifications (`INCOME`, `EXPENSE`, `EXPENSE_REFUND`, `INVESTMENT_CONTRIBUTION`, `INVESTMENT_REDEMPTION`, `INTERNAL_TRANSFER`, `CREDIT_CARD_REPAYMENT`, `BALANCE_ADJUSTMENT`) shared across services, triggers, analytics, and recaps.
- **Filtering, Sorting & Pagination**: Server-side combined filters (type, account, category, subcategory, date range, search) with composite keyset pagination.
- **Editing, Voiding & Audit History**: Optimistic concurrency control (`version` checks), idempotency keys, voiding with mandatory reason, automatic occurrence/investment cost-basis reversal on edit or void, and an immutable `TransactionAudit` trail.
- **CSV Export**: Export filtered transactions via `/api/export`.

---

## 4. Internal Account Transfers (`/transactions`, `/accounts`)
- **Atomic Dual-Leg Transfers**: Creates a linked source debit and destination credit inside a single serializable transaction.
- **Zero Income/Expense Distortion**: Transfers update both account balances without inflating recognised income or expenditure; transfers crossing liquid/non-liquid boundaries accurately reflect in liquid cash flow.
- **Lifecycle Protection**: Database triggers prevent independent editing or voiding of transfer legs; editing or voiding a transfer updates both legs atomically.

---

## 5. Financial Accounts, Balances & Reconciliation (`/accounts`, `/accounts/[id]`)
- **Account Types**: Supports `SAVINGS`, `CURRENT`, `CASH`, `WALLET`, `INVESTMENT`, and `CREDIT_CARD` accounts with institution name and masked last-4 digits.
- **Trigger-Maintained Balances**: PostgreSQL triggers atomically maintain `currentBalance` from `openingBalance` + valid credits − valid debits, excluding voided and future-dated transactions from present-day balances.
- **Opening Balance Initialization & Audit**: Safe opening balance setup with `AccountBalanceAudit` history and clear labeling for uninitialized accounts.
- **Account Detail & Trend Chart**: Account-level balance history chart, credit/debit totals, transfer history, and balance rebuild diagnostics.
- **Account Reconciliation**: Compare recorded balances against actual bank/wallet balances as of a boundary date, resolve discrepancies via missing/edited transactions or audited `BALANCE_ADJUSTMENT` entries, and automatically flag prior reconciliations as `NEEDS_REVIEW` if backdated transactions alter historical balances.
- **Monthly Savings Reconciliation Reminder**: 1st-of-month reminder for active savings accounts to verify opening balances and reconcile.

---

## 6. Credit Card Management (`/credit-cards`)
- **Liability-First Accounting**: Purchases increase liability and recognised expenditure once; repayments are recorded as linked bank-to-card transfers that reduce both bank balance and card liability without double-counting expenditure.
- **Card Metrics**: Credit limit, recorded outstanding liability, estimated available credit, credit utilisation percentage, billed vs. unbilled amounts, and overpayment credit handling.
- **Billing Cycles & Statements**: Configurable statement day, due date rules (handling short months, February, and leap years), idempotent statement generation, manual issuer amount confirmation, and FIFO statement repayment allocation (`UNPAID`, `PARTIALLY_PAID`, `PAID`, overdue derivation).
- **Payment Reminders**: Configurable due-date and overdue push reminders via the existing notification pipeline.

---

## 7. Recurring Payments & SIP Autopays (`/recurring`)
- **Flexible Schedules**: `WEEKLY`, `MONTHLY`, `QUARTERLY`, and `YEARLY` schedules with month-end anchor clamping (`recurrenceAnchor`, e.g., 31st → Feb 28/29 → Mar 31).
- **Occurrence Lifecycle**: Materializes pending occurrences with manual confirmation (supporting custom actual amount, actual invested amount, payment date, and account override), skip, pause (muting reminders and blocking payments), resume (with optional altered date), and permanent cancellation.
- **Linked Investment SIPs**: Optional `investmentId` linkage on schedules and snapshotted onto occurrences so confirming a SIP automatically increments the holding's cost basis and schedules a day-after valuation reminder.

---

## 8. Individual Investments, Valuations & History (`/investments`, `/investments/[id]`)
- **13 Supported Asset Types**: Mutual Funds, Stocks, ETFs, Fixed Deposits, Recurring Deposits, PPF, EPF, NPS, Gold, Silver, Real Estate, Bonds, and Other.
- **Manual Market Valuations**: One effective valuation per holding per calendar date (with explicit overwrite/correction mode), non-negative value enforcement, no future dates, and historical valuation preservation—without creating fictitious cash-flow transactions.
- **Automatic Cost Basis Maintenance**: Maintains `currentCostBasis` atomically across initial baselines, confirmed SIPs, lump-sum contributions, explicitly confirmed historical links, partial/full withdrawals, and transaction edits/voids.
- **Partial & Full Withdrawals / Redemptions**: Records proceeds as `INVESTMENT_REDEMPTION` credits to a destination bank account (never ordinary income), supports exit loads/deductions (`actualReceivedAmount`), manual or opt-in proportional redeemed cost basis estimation, unknown cost basis (`NEEDS_REVIEW`), and confirmed full withdrawals (setting remaining value/cost basis to `₹0` and closing the holding).
- **Portfolio & Per-Fund Visualisations**:
  - Portfolio overview with confirmed vs. estimated current value (`lastConfirmed + subsequentContributions - subsequentWithdrawals`), total current cost basis, unrealised gain/loss, absolute return %, monthly value change, and period withdrawals.
  - Portfolio history line chart (`3M`, `6M`, `12M`, `All Time`) and allocation-by-type donut chart.
  - Per-holding **Value Over Time** line chart across months and years on `/investments/[id]`.
- **Paginated & Filterable Holding History**: Dedicated history view on `/investments/[id]` combining Initial Investment, SIP Contribution, Lump-Sum Contribution, Partial/Full Withdrawal, Manual Valuation Update, and Cost Basis Correction events with filters and date range controls.
- **Consolidated Valuation Reminders**: Combines 1st-of-month portfolio reminders with day-after SIP/contribution reminders in a single batch modal supporting **Save Updates**, **Confirm Unchanged**, **Allotment Pending**, **Remind Tomorrow**, and **Dismiss for Now**.

---

## 9. Manual Liabilities & Net Worth Tracking (`/net-worth`)
- **Manual Liability Management**: Track Home Loans, Education Loans, Vehicle Loans, Personal Loans, Borrowed Money, and Other liabilities with historical outstanding valuations, settlement (zeroing balance with effective date), and archival.
- **Accurate Net Worth Calculation**: `Net Worth = Account Assets + Investment Market Values − (Credit Card Outstanding + Manual Liabilities + Negative Account Debt)`. Prevents double-counting by excluding investment cost bases, goal allocations, and contribution-only `INVESTMENT` accounts (`includeInNetWorth = false` by default, configurable per account).
- **Monthly Net Worth Snapshots**: Stores one `NetWorthSnapshot` per user per reporting month (`COMPLETE`, `ESTIMATED`, `INCOMPLETE`), recomputing only affected periods on backdated edits.
- **Visual Breakdown**: Multi-month Net Worth / Assets / Liabilities trend chart, asset breakdown (bank, cash/wallets, mutual funds, stocks/ETFs, fixed income, retirement, other), liability breakdown, and monthly history table.

---

## 10. Category & Subcategory Analytics (`/categories`, `/analytics`)
- **Custom Hierarchy**: Create, edit, archive, and restore categories and subcategories with direction rules (`DEBIT`, `CREDIT`, `BOTH`), color/icon tags, `requiresFundName`, and `excludeFromCashFlow`.
- **Hybrid Analytics Engine**: Reads pre-aggregated `MonthlyFinancialSummary` rows for complete months and raw `Transaction` rows for partial-month boundaries, powering category pie charts, multi-category trends, and subcategory drill-downs.

---

## 11. Monthly Recaps (`/recaps`)
- **Automated Monthly Summaries**: Generates monthly snapshots of income, expenditure, cash-flow delta, top categories, investment contributions, and closing net worth (`netWorthSummary`).
- **Persistent State & Revisioning**: Tracks `viewedAt` for automatic Dashboard popups, recovers missed cron runs, and revises historical snapshots when backdated transactions are edited.

---

## 12. PWA, Push Notifications, Cron & Responsive UX
- **Installable PWA**: Web App Manifest (`/manifest.webmanifest`), service worker (`public/sw.js`), offline status banner, and iOS/Desktop standalone support.
- **Durable Web Push Delivery**: VAPID push subscriptions, worker-leased `NotificationJob` queue with exponential backoff retries, idempotency keys, and automatic 404/410 subscription revocation.
- **Scheduled Batch Processor (`/api/cron`)**: Protected by `CRON_SECRET` and triggered via Vercel Cron / GitHub Actions to materialize occurrences, generate recaps and monthly net worth snapshots, enqueue due/overdue/valuation/reconciliation notifications, and dispatch push batches.
- **Responsive UI & Smooth Transitions**: Light/dark/system themes, uniform mobile form control sizing (`40px` height / `14px` text across inputs, selects, date pickers, and buttons), collapsible navigation guides on `/investments` and `/net-worth`, and a smooth sliding active navigation pill with subtle page-enter transitions.
