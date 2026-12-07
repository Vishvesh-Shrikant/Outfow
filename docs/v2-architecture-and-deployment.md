# Outflow V2 — Financial Correctness & Planning

## 1. Financial Classification & Calculation Semantics

All monetary calculations use PostgreSQL `NUMERIC` / `DECIMAL(14,2)` and Prisma `Decimal` (no JavaScript floating-point arithmetic for authoritative balances or aggregates).

### Centralised Classification (`TransactionClassification` in `lib/classification.ts`)

| Classification | Account Balance | Recognised Income | Recognised Expenditure | Budget Utilisation | Liquid Cash-Flow |
|---|---|---|---|---|---|
| `INCOME` | +Credit / −Debit | Yes | No | No | Yes (if liquid account) |
| `EXPENSE` | −Debit | No | Yes | Yes | Yes (if liquid account) |
| `EXPENSE_REFUND` | +Credit | No | Reduces expenditure | Reduces utilisation | Yes (if liquid account) |
| `INVESTMENT_CONTRIBUTION` | −Debit | No | Separate classification | Excluded by default | Yes (if liquid account) |
| `INTERNAL_TRANSFER` | Both legs updated | No | No | No | Net 0 if both liquid; non-zero across boundary |
| `CREDIT_CARD_REPAYMENT` | Bank −, Card + | No | No | No | Bank outflow (−) |
| `BALANCE_ADJUSTMENT` | +Credit / −Debit | No | No | No | No |

### Account Balance Formula

For all `FinancialAccount` rows:
- `currentBalance` (stored, trigger-maintained) = `openingBalance + SUM(CREDIT) - SUM(DEBIT)` for all non-voided transactions with `transactionDate >= openingBalanceDate` (or all non-voided transactions if `openingBalanceDate IS NULL`).
- `presentBalance` = `currentBalance - futureNet`, where `futureNet` is the net of any non-voided transactions with `transactionDate > now()`. Future-dated transactions do not inflate present-day balances.
- Credit card outstanding liability = `max(0, -presentBalance)`. Positive balances represent overpayment/refund credit.

### PostgreSQL Triggers Added/Updated in `0005_v2_financial_correctness_and_planning`

1. `outflow_transaction_guard()`: Enforces immutability of voided transactions, monotonic `version` increments, and blocks independent mutation/voiding of `source = 'TRANSFER'` legs unless `outflow.allow_transfer_mutation = '1'` is set within an atomic transfer service transaction.
2. `outflow_transaction_summary()` & `outflow_apply_summary()`: Maintains `MonthlyFinancialSummary` grouped by `(userId, monthStart, classification, type, categoryId, subcategoryId, accountId)` in deterministic key order.
3. `outflow_transaction_account_balance()`: Atomically updates `FinancialAccount.currentBalance` on `Transaction` insert/update/void in deterministic `accountId` order, respecting `openingBalanceDate`.
4. `outflow_transaction_reconciliation_flag()`: Marks previously `RECONCILED` or `ADJUSTED` `AccountReconciliation` snapshots as `NEEDS_REVIEW` if a backdated transaction is inserted, edited, or voided at or before `reconciliationDate`.
5. Rebuild & diagnostic routines:
   - `outflow_rebuild_summaries(userId)` / `outflow_reconcile_summaries(userId)`
   - `outflow_rebuild_account_balances(userId)` / `outflow_reconcile_account_balances(userId)`

## 2. Migration & Deployment Instructions

1. Ensure `DIRECT_URL` (for Prisma Migrate) and `DATABASE_URL` are configured in `.env`.
2. Deploy the additive V2 migration:
   ```bash
   npm run db:deploy
   npm run db:generate
   ```
   Migration `0005_v2_financial_correctness_and_planning` backfills `Transaction.classification` deterministically from existing `Category` flags (`excludeFromCashFlow`, `requiresFundName`) and `Transaction.type`, sets `isLiquid = false` for `INVESTMENT` accounts, and rebuilds `MonthlyFinancialSummary` and `FinancialAccount.currentBalance` for all users.
3. Build and start the application:
   ```bash
   npm run build
   npm run start
   ```

## 3. Backup & Rollback Instructions

### Before Migration
Take a logical backup of the PostgreSQL database:
```bash
pg_dump "$DIRECT_URL" --format=custom --file=outflow_pre_v2_backup.dump
```

### Rollback
If a rollback to V1 is required:
1. Restore the pre-V2 database dump:
   ```bash
   pg_restore --clean --if-exists --dbname="$DIRECT_URL" outflow_pre_v2_backup.dump
   ```
2. Deploy the previous V1 application commit (`git checkout <v1-commit> && npm run build`).

## 4. Environment Variables

No new environment variables are required for V2. Existing variables remain:
- `DATABASE_URL`, `DIRECT_URL`
- `AUTH_SECRET`
- `CRON_SECRET`
- `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`
