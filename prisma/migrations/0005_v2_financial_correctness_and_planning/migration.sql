-- ============================================================================
-- Migration 0005_v2_financial_correctness_and_planning
--
-- Outflow V2: Financial Correctness and Planning
--   1. Financial classification architecture (TransactionClassification)
--   2. Internal account transfers (Transfer)
--   3. Financial account balances & audit (FinancialAccount extensions + triggers)
--   4. Account reconciliation (AccountReconciliation)
--   5. Credit card management (CreditCardProfile, CreditCardStatement, CreditCardStatementPayment)
--   6. Monthly budgeting (Budget, BudgetPeriod, BudgetNotification)
--   7. Financial goals & sinking funds (FinancialGoal, GoalContribution)
--   8. Notification & summary trigger updates
-- ============================================================================

-- 1. Extend existing enums safely within a single migration transaction
CREATE TYPE "FinancialAccountType_new" AS ENUM (
  'SAVINGS',
  'CURRENT',
  'CASH',
  'WALLET',
  'INVESTMENT',
  'CREDIT_CARD'
);
ALTER TABLE "FinancialAccount"
  ALTER COLUMN "type" TYPE "FinancialAccountType_new"
  USING ("type"::text::"FinancialAccountType_new");
DROP TYPE "FinancialAccountType";
ALTER TYPE "FinancialAccountType_new" RENAME TO "FinancialAccountType";

ALTER TABLE "Transaction"
  DROP CONSTRAINT "transaction_occurrence_source",
  DROP CONSTRAINT "transaction_recurring_is_debit";

CREATE TYPE "TransactionSource_new" AS ENUM (
  'MANUAL',
  'RECURRING_PAYMENT',
  'TRANSFER',
  'RECONCILIATION_ADJUSTMENT'
);
ALTER TABLE "Transaction"
  ALTER COLUMN "source" DROP DEFAULT,
  ALTER COLUMN "source" TYPE "TransactionSource_new"
  USING ("source"::text::"TransactionSource_new"),
  ALTER COLUMN "source" SET DEFAULT 'MANUAL';
DROP TYPE "TransactionSource";
ALTER TYPE "TransactionSource_new" RENAME TO "TransactionSource";

ALTER TABLE "Transaction"
  ADD CONSTRAINT transaction_occurrence_source CHECK (("source" = 'RECURRING_PAYMENT') = ("paymentOccurrenceId" IS NOT NULL)),
  ADD CONSTRAINT transaction_recurring_is_debit CHECK ("source" <> 'RECURRING_PAYMENT' OR "type" = 'DEBIT');

ALTER TABLE "NotificationJob" DROP CONSTRAINT "notification_target";
CREATE TYPE "NotificationType_new" AS ENUM (
  'PAYMENT_DUE',
  'PAYMENT_OVERDUE',
  'MONTHLY_RECAP',
  'CREDIT_CARD_PAYMENT_DUE',
  'CREDIT_CARD_PAYMENT_OVERDUE',
  'BUDGET_THRESHOLD_REACHED',
  'GOAL_CONTRIBUTION_DUE',
  'GOAL_TARGET_APPROACHING',
  'GOAL_COMPLETED',
  'GOAL_UNDERFUNDED'
);
ALTER TABLE "NotificationJob"
  ALTER COLUMN "type" TYPE "NotificationType_new"
  USING ("type"::text::"NotificationType_new");
DROP TYPE "NotificationType";
ALTER TYPE "NotificationType_new" RENAME TO "NotificationType";

-- 2. Create new V2 enums
CREATE TYPE "TransactionClassification" AS ENUM (
  'INCOME',
  'EXPENSE',
  'INTERNAL_TRANSFER',
  'CREDIT_CARD_REPAYMENT',
  'BALANCE_ADJUSTMENT',
  'INVESTMENT_CONTRIBUTION',
  'EXPENSE_REFUND'
);

CREATE TYPE "ReconciliationStatus" AS ENUM (
  'PENDING',
  'RECONCILED',
  'ADJUSTED',
  'CANCELLED',
  'NEEDS_REVIEW'
);

CREATE TYPE "CreditCardStatementStatus" AS ENUM (
  'UNPAID',
  'PARTIALLY_PAID',
  'PAID'
);

CREATE TYPE "BudgetScope" AS ENUM (
  'OVERALL',
  'CATEGORY',
  'SUBCATEGORY'
);

CREATE TYPE "BudgetStatus" AS ENUM (
  'ACTIVE',
  'ARCHIVED'
);

CREATE TYPE "FinancialGoalStatus" AS ENUM (
  'ACTIVE',
  'PAUSED',
  'COMPLETED',
  'CANCELLED',
  'ARCHIVED'
);

CREATE TYPE "GoalContributionType" AS ENUM (
  'ALLOCATION',
  'WITHDRAWAL',
  'SPENDING_RELEASE',
  'CANCELLATION_RELEASE'
);

-- 3. Extend FinancialAccount
ALTER TABLE "FinancialAccount"
  ADD COLUMN "openingBalance" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "openingBalanceDate" TIMESTAMPTZ(3),
  ADD COLUMN "balanceInitializedAt" TIMESTAMPTZ(3),
  ADD COLUMN "currentBalance" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "isLiquid" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "lastReconciledAt" TIMESTAMPTZ(3),
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

UPDATE "FinancialAccount"
   SET "isLiquid" = false
 WHERE "type" = 'INVESTMENT';

ALTER TABLE "FinancialAccount"
  ADD CONSTRAINT account_valid_version CHECK ("version" >= 1),
  ADD CONSTRAINT account_finite_balances CHECK (
    "openingBalance" > '-Infinity'::numeric AND "openingBalance" < 'Infinity'::numeric
    AND "currentBalance" > '-Infinity'::numeric AND "currentBalance" < 'Infinity'::numeric
  );

-- 4. Extend Transaction with classification & backfill existing V1 rows deterministically
ALTER TABLE "Transaction"
  ADD COLUMN "classification" "TransactionClassification" NOT NULL DEFAULT 'EXPENSE';

ALTER TABLE "Transaction"
  DISABLE TRIGGER "transaction_guard",
  DISABLE TRIGGER "transaction_audit",
  DISABLE TRIGGER "transaction_summary";

UPDATE "Transaction" t
   SET "classification" = CASE
     WHEN c."excludeFromCashFlow" = true THEN 'INTERNAL_TRANSFER'::"TransactionClassification"
     WHEN c."requiresFundName" = true AND t."type" = 'DEBIT' THEN 'INVESTMENT_CONTRIBUTION'::"TransactionClassification"
     WHEN t."type" = 'CREDIT' THEN 'INCOME'::"TransactionClassification"
     ELSE 'EXPENSE'::"TransactionClassification"
   END
  FROM "Category" c
 WHERE c."userId" = t."userId"
   AND c."id" = t."categoryId";

ALTER TABLE "Transaction"
  ENABLE TRIGGER "transaction_guard",
  ENABLE TRIGGER "transaction_audit",
  ENABLE TRIGGER "transaction_summary";

ALTER TABLE "Transaction"
  ADD CONSTRAINT transaction_transfer_classification CHECK (
    "source" <> 'TRANSFER' OR "classification" IN ('INTERNAL_TRANSFER', 'CREDIT_CARD_REPAYMENT')
  ),
  ADD CONSTRAINT transaction_adjustment_classification CHECK (
    "source" <> 'RECONCILIATION_ADJUSTMENT' OR "classification" = 'BALANCE_ADJUSTMENT'
  );

CREATE INDEX transaction_live_classification
  ON "Transaction" ("userId", "classification", "transactionDate" DESC, "id" DESC)
  WHERE "voidedAt" IS NULL;

-- 5. Extend MonthlyFinancialSummary with classification
DROP TRIGGER "transaction_summary" ON "Transaction";
DROP FUNCTION "outflow_transaction_summary"();
DROP FUNCTION "outflow_apply_summary"(text, date, text, text, text, "TransactionType", numeric, integer);
DROP FUNCTION "outflow_reconcile_summaries"(text);

TRUNCATE TABLE "MonthlyFinancialSummary";

ALTER TABLE "MonthlyFinancialSummary"
  DROP CONSTRAINT "MonthlyFinancialSummary_pkey",
  ADD COLUMN "classification" "TransactionClassification" NOT NULL DEFAULT 'EXPENSE',
  ADD CONSTRAINT "MonthlyFinancialSummary_pkey"
    PRIMARY KEY ("userId", "monthStart", "classification", "type", "categoryId", "subcategoryId", "accountId");

-- 6. Create V2 tables
CREATE TABLE "Transfer" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "sourceAccountId" TEXT NOT NULL,
  "destinationAccountId" TEXT NOT NULL,
  "debitTransactionId" TEXT NOT NULL,
  "creditTransactionId" TEXT NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "transferDate" TIMESTAMPTZ(3) NOT NULL,
  "description" VARCHAR(500),
  "isCreditCardRepayment" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 1,
  "voidedAt" TIMESTAMPTZ(3),
  "voidReason" VARCHAR(300),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Transfer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT transfer_distinct_accounts CHECK ("sourceAccountId" <> "destinationAccountId"),
  CONSTRAINT transfer_distinct_legs CHECK ("debitTransactionId" <> "creditTransactionId"),
  CONSTRAINT transfer_positive_amount CHECK ("amount" > 0 AND "amount" < 'Infinity'::numeric),
  CONSTRAINT transfer_valid_version CHECK ("version" >= 1),
  CONSTRAINT transfer_void_reason_requires_void CHECK ("voidReason" IS NULL OR "voidedAt" IS NOT NULL)
);

CREATE UNIQUE INDEX "Transfer_userId_id_key" ON "Transfer"("userId", "id");
CREATE UNIQUE INDEX "Transfer_userId_debitTransactionId_key" ON "Transfer"("userId", "debitTransactionId");
CREATE UNIQUE INDEX "Transfer_userId_creditTransactionId_key" ON "Transfer"("userId", "creditTransactionId");
CREATE INDEX "Transfer_userId_transferDate_id_idx" ON "Transfer"("userId", "transferDate", "id");
CREATE INDEX "Transfer_userId_sourceAccountId_transferDate_idx" ON "Transfer"("userId", "sourceAccountId", "transferDate");
CREATE INDEX "Transfer_userId_destinationAccountId_transferDate_idx" ON "Transfer"("userId", "destinationAccountId", "transferDate");

ALTER TABLE "Transfer"
  ADD CONSTRAINT "Transfer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Transfer_userId_sourceAccountId_fkey" FOREIGN KEY ("userId", "sourceAccountId") REFERENCES "FinancialAccount"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "Transfer_userId_destinationAccountId_fkey" FOREIGN KEY ("userId", "destinationAccountId") REFERENCES "FinancialAccount"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "Transfer_userId_debitTransactionId_fkey" FOREIGN KEY ("userId", "debitTransactionId") REFERENCES "Transaction"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "Transfer_userId_creditTransactionId_fkey" FOREIGN KEY ("userId", "creditTransactionId") REFERENCES "Transaction"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "AccountBalanceAudit" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "previousOpeningBalance" DECIMAL(14,2),
  "newOpeningBalance" DECIMAL(14,2) NOT NULL,
  "previousOpeningBalanceDate" TIMESTAMPTZ(3),
  "newOpeningBalanceDate" TIMESTAMPTZ(3) NOT NULL,
  "reason" VARCHAR(300),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AccountBalanceAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AccountBalanceAudit_userId_accountId_createdAt_idx" ON "AccountBalanceAudit"("userId", "accountId", "createdAt");

ALTER TABLE "AccountBalanceAudit"
  ADD CONSTRAINT "AccountBalanceAudit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "AccountBalanceAudit_userId_accountId_fkey" FOREIGN KEY ("userId", "accountId") REFERENCES "FinancialAccount"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "AccountReconciliation" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "recordedBalance" DECIMAL(14,2) NOT NULL,
  "actualBalance" DECIMAL(14,2) NOT NULL,
  "difference" DECIMAL(14,2) NOT NULL,
  "reconciliationDate" TIMESTAMPTZ(3) NOT NULL,
  "status" "ReconciliationStatus" NOT NULL DEFAULT 'PENDING',
  "adjustmentTransactionId" TEXT,
  "notes" VARCHAR(500),
  "resolvedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "AccountReconciliation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT reconciliation_difference_matches CHECK ("difference" = "actualBalance" - "recordedBalance")
);

CREATE UNIQUE INDEX "AccountReconciliation_userId_id_key" ON "AccountReconciliation"("userId", "id");
CREATE UNIQUE INDEX "AccountReconciliation_userId_adjustmentTransactionId_key" ON "AccountReconciliation"("userId", "adjustmentTransactionId");
CREATE INDEX "AccountReconciliation_userId_accountId_reconciliationDate_idx" ON "AccountReconciliation"("userId", "accountId", "reconciliationDate");
CREATE INDEX "AccountReconciliation_userId_status_reconciliationDate_idx" ON "AccountReconciliation"("userId", "status", "reconciliationDate");

ALTER TABLE "AccountReconciliation"
  ADD CONSTRAINT "AccountReconciliation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "AccountReconciliation_userId_accountId_fkey" FOREIGN KEY ("userId", "accountId") REFERENCES "FinancialAccount"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "AccountReconciliation_userId_adjustmentTransactionId_fkey" FOREIGN KEY ("userId", "adjustmentTransactionId") REFERENCES "Transaction"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "CreditCardProfile" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "creditLimit" DECIMAL(14,2) NOT NULL,
  "statementDay" INTEGER NOT NULL,
  "dueDay" INTEGER,
  "dueDaysAfterStatement" INTEGER NOT NULL DEFAULT 20,
  "reminderLeadDays" INTEGER NOT NULL DEFAULT 3,
  "remindersEnabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "CreditCardProfile_pkey" PRIMARY KEY ("id"),
  CONSTRAINT cc_profile_nonnegative_limit CHECK ("creditLimit" >= 0 AND "creditLimit" < 'Infinity'::numeric),
  CONSTRAINT cc_profile_statement_day CHECK ("statementDay" BETWEEN 1 AND 31),
  CONSTRAINT cc_profile_due_day CHECK ("dueDay" IS NULL OR "dueDay" BETWEEN 1 AND 31),
  CONSTRAINT cc_profile_due_days_after CHECK ("dueDaysAfterStatement" BETWEEN 1 AND 45),
  CONSTRAINT cc_profile_reminder_lead CHECK ("reminderLeadDays" BETWEEN 0 AND 30)
);

CREATE UNIQUE INDEX "CreditCardProfile_userId_id_key" ON "CreditCardProfile"("userId", "id");
CREATE UNIQUE INDEX "CreditCardProfile_userId_accountId_key" ON "CreditCardProfile"("userId", "accountId");

ALTER TABLE "CreditCardProfile"
  ADD CONSTRAINT "CreditCardProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CreditCardProfile_userId_accountId_fkey" FOREIGN KEY ("userId", "accountId") REFERENCES "FinancialAccount"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "CreditCardStatement" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "creditCardProfileId" TEXT NOT NULL,
  "cycleStartDate" DATE NOT NULL,
  "cycleEndDate" DATE NOT NULL,
  "statementDate" DATE NOT NULL,
  "dueDate" DATE NOT NULL,
  "openingOutstanding" DECIMAL(14,2) NOT NULL,
  "purchases" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "fees" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "interest" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "refunds" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "payments" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "closingOutstanding" DECIMAL(14,2) NOT NULL,
  "statementAmount" DECIMAL(14,2) NOT NULL,
  "minimumAmountDue" DECIMAL(14,2),
  "paidAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "status" "CreditCardStatementStatus" NOT NULL DEFAULT 'UNPAID',
  "isConfirmed" BOOLEAN NOT NULL DEFAULT false,
  "confirmedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "CreditCardStatement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT cc_stmt_valid_cycle CHECK ("cycleEndDate" >= "cycleStartDate" AND "dueDate" >= "statementDate"),
  CONSTRAINT cc_stmt_nonnegative_paid CHECK ("paidAmount" >= 0)
);

CREATE UNIQUE INDEX "CreditCardStatement_userId_id_key" ON "CreditCardStatement"("userId", "id");
CREATE UNIQUE INDEX "CreditCardStatement_creditCardProfileId_cycleEndDate_key" ON "CreditCardStatement"("creditCardProfileId", "cycleEndDate");
CREATE INDEX "CreditCardStatement_creditCardProfileId_statementDate_idx" ON "CreditCardStatement"("creditCardProfileId", "statementDate");
CREATE INDEX "CreditCardStatement_userId_dueDate_status_idx" ON "CreditCardStatement"("userId", "dueDate", "status");

ALTER TABLE "CreditCardStatement"
  ADD CONSTRAINT "CreditCardStatement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CreditCardStatement_userId_creditCardProfileId_fkey" FOREIGN KEY ("userId", "creditCardProfileId") REFERENCES "CreditCardProfile"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "CreditCardStatementPayment" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "statementId" TEXT NOT NULL,
  "repaymentTransactionId" TEXT NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CreditCardStatementPayment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT cc_stmt_payment_positive CHECK ("amount" > 0 AND "amount" < 'Infinity'::numeric)
);

CREATE UNIQUE INDEX "CreditCardStatementPayment_statementId_repaymentTransactionId_key" ON "CreditCardStatementPayment"("statementId", "repaymentTransactionId");
CREATE INDEX "CreditCardStatementPayment_statementId_idx" ON "CreditCardStatementPayment"("statementId");
CREATE INDEX "CreditCardStatementPayment_repaymentTransactionId_idx" ON "CreditCardStatementPayment"("repaymentTransactionId");

ALTER TABLE "CreditCardStatementPayment"
  ADD CONSTRAINT "CreditCardStatementPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CreditCardStatementPayment_userId_statementId_fkey" FOREIGN KEY ("userId", "statementId") REFERENCES "CreditCardStatement"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "CreditCardStatementPayment_userId_repaymentTransactionId_fkey" FOREIGN KEY ("userId", "repaymentTransactionId") REFERENCES "Transaction"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "Budget" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "scope" "BudgetScope" NOT NULL,
  "categoryId" TEXT,
  "subcategoryId" TEXT,
  "amount" DECIMAL(14,2) NOT NULL,
  "effectiveFrom" DATE NOT NULL,
  "effectiveUntil" DATE,
  "status" "BudgetStatus" NOT NULL DEFAULT 'ACTIVE',
  "alertThreshold1" INTEGER NOT NULL DEFAULT 75,
  "alertThreshold2" INTEGER NOT NULL DEFAULT 90,
  "alertThreshold3" INTEGER NOT NULL DEFAULT 100,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Budget_pkey" PRIMARY KEY ("id"),
  CONSTRAINT budget_nonnegative_amount CHECK ("amount" >= 0 AND "amount" < 'Infinity'::numeric),
  CONSTRAINT budget_month_start CHECK (EXTRACT(DAY FROM "effectiveFrom") = 1 AND ("effectiveUntil" IS NULL OR (EXTRACT(DAY FROM "effectiveUntil") = 1 AND "effectiveUntil" >= "effectiveFrom"))),
  CONSTRAINT budget_scope_refs CHECK (
    ("scope" = 'OVERALL' AND "categoryId" IS NULL AND "subcategoryId" IS NULL)
    OR ("scope" = 'CATEGORY' AND "categoryId" IS NOT NULL AND "subcategoryId" IS NULL)
    OR ("scope" = 'SUBCATEGORY' AND "categoryId" IS NOT NULL AND "subcategoryId" IS NOT NULL)
  ),
  CONSTRAINT budget_thresholds_range CHECK (
    "alertThreshold1" BETWEEN 1 AND 200 AND "alertThreshold2" BETWEEN 1 AND 200 AND "alertThreshold3" BETWEEN 1 AND 200
  )
);

CREATE UNIQUE INDEX "Budget_userId_id_key" ON "Budget"("userId", "id");
CREATE INDEX "Budget_userId_status_scope_idx" ON "Budget"("userId", "status", "scope");
CREATE INDEX "Budget_userId_categoryId_subcategoryId_idx" ON "Budget"("userId", "categoryId", "subcategoryId");

-- Prevent duplicate active budgets for the same scope/target
CREATE UNIQUE INDEX budget_active_overall_unique
  ON "Budget" ("userId")
  WHERE "status" = 'ACTIVE' AND "scope" = 'OVERALL';

CREATE UNIQUE INDEX budget_active_category_unique
  ON "Budget" ("userId", "categoryId")
  WHERE "status" = 'ACTIVE' AND "scope" = 'CATEGORY';

CREATE UNIQUE INDEX budget_active_subcategory_unique
  ON "Budget" ("userId", "categoryId", "subcategoryId")
  WHERE "status" = 'ACTIVE' AND "scope" = 'SUBCATEGORY';

ALTER TABLE "Budget"
  ADD CONSTRAINT "Budget_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Budget_userId_categoryId_fkey" FOREIGN KEY ("userId", "categoryId") REFERENCES "Category"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "Budget_userId_categoryId_subcategoryId_fkey" FOREIGN KEY ("userId", "categoryId", "subcategoryId") REFERENCES "Subcategory"("userId", "categoryId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "BudgetPeriod" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "budgetId" TEXT NOT NULL,
  "monthStart" DATE NOT NULL,
  "effectiveAmount" DECIMAL(14,2) NOT NULL,
  "isOverride" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "BudgetPeriod_pkey" PRIMARY KEY ("id"),
  CONSTRAINT budget_period_nonnegative CHECK ("effectiveAmount" >= 0 AND "effectiveAmount" < 'Infinity'::numeric),
  CONSTRAINT budget_period_month_start CHECK (EXTRACT(DAY FROM "monthStart") = 1)
);

CREATE UNIQUE INDEX "BudgetPeriod_userId_id_key" ON "BudgetPeriod"("userId", "id");
CREATE UNIQUE INDEX "BudgetPeriod_budgetId_monthStart_key" ON "BudgetPeriod"("budgetId", "monthStart");
CREATE INDEX "BudgetPeriod_userId_monthStart_idx" ON "BudgetPeriod"("userId", "monthStart");

ALTER TABLE "BudgetPeriod"
  ADD CONSTRAINT "BudgetPeriod_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "BudgetPeriod_userId_budgetId_fkey" FOREIGN KEY ("userId", "budgetId") REFERENCES "Budget"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "BudgetNotification" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "budgetPeriodId" TEXT NOT NULL,
  "threshold" INTEGER NOT NULL,
  "utilisationPct" DECIMAL(6,2) NOT NULL,
  "notifiedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BudgetNotification_pkey" PRIMARY KEY ("id"),
  CONSTRAINT budget_notification_threshold_positive CHECK ("threshold" > 0)
);

CREATE UNIQUE INDEX "BudgetNotification_budgetPeriodId_threshold_key" ON "BudgetNotification"("budgetPeriodId", "threshold");
CREATE INDEX "BudgetNotification_userId_notifiedAt_idx" ON "BudgetNotification"("userId", "notifiedAt");

ALTER TABLE "BudgetNotification"
  ADD CONSTRAINT "BudgetNotification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "BudgetNotification_userId_budgetPeriodId_fkey" FOREIGN KEY ("userId", "budgetPeriodId") REFERENCES "BudgetPeriod"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "FinancialGoal" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "fundingAccountId" TEXT NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "description" VARCHAR(300),
  "targetAmount" DECIMAL(14,2) NOT NULL,
  "targetDate" DATE,
  "plannedMonthlyContribution" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "allocatedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "status" "FinancialGoalStatus" NOT NULL DEFAULT 'ACTIVE',
  "icon" VARCHAR(50),
  "color" VARCHAR(7),
  "reminderEnabled" BOOLEAN NOT NULL DEFAULT true,
  "reminderDay" INTEGER NOT NULL DEFAULT 1,
  "completedAt" TIMESTAMPTZ(3),
  "archivedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "FinancialGoal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT goal_name_not_blank CHECK (btrim("name") <> ''),
  CONSTRAINT goal_positive_target CHECK ("targetAmount" > 0 AND "targetAmount" < 'Infinity'::numeric),
  CONSTRAINT goal_nonnegative_planned CHECK ("plannedMonthlyContribution" >= 0 AND "plannedMonthlyContribution" < 'Infinity'::numeric),
  CONSTRAINT goal_nonnegative_allocated CHECK ("allocatedAmount" >= 0 AND "allocatedAmount" < 'Infinity'::numeric),
  CONSTRAINT goal_reminder_day CHECK ("reminderDay" BETWEEN 1 AND 28)
);

CREATE UNIQUE INDEX "FinancialGoal_userId_id_key" ON "FinancialGoal"("userId", "id");
CREATE INDEX "FinancialGoal_userId_status_idx" ON "FinancialGoal"("userId", "status");
CREATE INDEX "FinancialGoal_userId_fundingAccountId_idx" ON "FinancialGoal"("userId", "fundingAccountId");

ALTER TABLE "FinancialGoal"
  ADD CONSTRAINT "FinancialGoal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "FinancialGoal_userId_fundingAccountId_fkey" FOREIGN KEY ("userId", "fundingAccountId") REFERENCES "FinancialAccount"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "GoalContribution" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "financialGoalId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "contributionType" "GoalContributionType" NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "effectiveDate" DATE NOT NULL,
  "linkedTransactionId" TEXT,
  "linkedTransferId" TEXT,
  "notes" VARCHAR(300),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GoalContribution_pkey" PRIMARY KEY ("id"),
  CONSTRAINT goal_contribution_positive CHECK ("amount" > 0 AND "amount" < 'Infinity'::numeric)
);

CREATE INDEX "GoalContribution_financialGoalId_effectiveDate_id_idx" ON "GoalContribution"("financialGoalId", "effectiveDate", "id");
CREATE INDEX "GoalContribution_userId_accountId_effectiveDate_idx" ON "GoalContribution"("userId", "accountId", "effectiveDate");

-- Prevent a single transfer or transaction from being linked to multiple goal contributions
CREATE UNIQUE INDEX goal_contribution_unique_transfer
  ON "GoalContribution" ("linkedTransferId")
  WHERE "linkedTransferId" IS NOT NULL;

CREATE UNIQUE INDEX goal_contribution_unique_transaction
  ON "GoalContribution" ("linkedTransactionId")
  WHERE "linkedTransactionId" IS NOT NULL;

ALTER TABLE "GoalContribution"
  ADD CONSTRAINT "GoalContribution_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "GoalContribution_userId_financialGoalId_fkey" FOREIGN KEY ("userId", "financialGoalId") REFERENCES "FinancialGoal"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "GoalContribution_userId_accountId_fkey" FOREIGN KEY ("userId", "accountId") REFERENCES "FinancialAccount"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "GoalContribution_userId_linkedTransactionId_fkey" FOREIGN KEY ("userId", "linkedTransactionId") REFERENCES "Transaction"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "GoalContribution_userId_linkedTransferId_fkey" FOREIGN KEY ("userId", "linkedTransferId") REFERENCES "Transfer"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- 7. Extend NotificationJob for V2 targets
ALTER TABLE "NotificationJob"
  ADD COLUMN "creditCardStatementId" TEXT,
  ADD COLUMN "budgetPeriodId" TEXT,
  ADD COLUMN "financialGoalId" TEXT;

ALTER TABLE "NotificationJob"
  ADD CONSTRAINT "NotificationJob_userId_creditCardStatementId_fkey" FOREIGN KEY ("userId", "creditCardStatementId") REFERENCES "CreditCardStatement"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "NotificationJob_userId_budgetPeriodId_fkey" FOREIGN KEY ("userId", "budgetPeriodId") REFERENCES "BudgetPeriod"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "NotificationJob_userId_financialGoalId_fkey" FOREIGN KEY ("userId", "financialGoalId") REFERENCES "FinancialGoal"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "NotificationJob"
  ADD CONSTRAINT notification_target CHECK (
    (CASE WHEN "paymentOccurrenceId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "monthlyRecapId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "creditCardStatementId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "budgetPeriodId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "financialGoalId" IS NOT NULL THEN 1 ELSE 0 END) = 1
    AND (
      ("type" = 'MONTHLY_RECAP' AND "monthlyRecapId" IS NOT NULL)
      OR ("type" IN ('PAYMENT_DUE', 'PAYMENT_OVERDUE') AND "paymentOccurrenceId" IS NOT NULL)
      OR ("type" IN ('CREDIT_CARD_PAYMENT_DUE', 'CREDIT_CARD_PAYMENT_OVERDUE') AND "creditCardStatementId" IS NOT NULL)
      OR ("type" = 'BUDGET_THRESHOLD_REACHED' AND "budgetPeriodId" IS NOT NULL)
      OR ("type" IN ('GOAL_CONTRIBUTION_DUE', 'GOAL_TARGET_APPROACHING', 'GOAL_COMPLETED', 'GOAL_UNDERFUNDED') AND "financialGoalId" IS NOT NULL)
    )
  );

-- 8. Update Transaction guard trigger to protect transfer legs & classification invariants
CREATE OR REPLACE FUNCTION outflow_transaction_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_category record;
  v_reference_changed boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF outflow_purging(OLD."userId") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Transactions are never deleted; void them instead'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."voidedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Transaction % is voided and immutable', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."source" = 'TRANSFER'
       AND coalesce(current_setting('outflow.allow_transfer_mutation', true), '') <> '1' THEN
      RAISE EXCEPTION 'Transfer legs cannot be modified independently; edit or void the transfer'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."id" <> OLD."id"
       OR NEW."userId" <> OLD."userId"
       OR NEW."source" <> OLD."source"
       OR NEW."paymentOccurrenceId" IS DISTINCT FROM OLD."paymentOccurrenceId"
       OR NEW."createdAt" <> OLD."createdAt" THEN
      RAISE EXCEPTION 'Transaction identity, owner, source and occurrence link are immutable'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."version" <> OLD."version" + 1 THEN
      RAISE EXCEPTION 'Transaction updates must increment version from % to %', OLD."version", OLD."version" + 1
        USING ERRCODE = 'serialization_failure';
    END IF;
    IF NEW."voidedAt" IS NOT NULL AND (
         NEW."accountId" <> OLD."accountId"
         OR NEW."categoryId" <> OLD."categoryId"
         OR NEW."subcategoryId" <> OLD."subcategoryId"
         OR NEW."type" <> OLD."type"
         OR NEW."classification" <> OLD."classification"
         OR NEW."amount" <> OLD."amount"
         OR NEW."transactionDate" <> OLD."transactionDate"
       ) THEN
      RAISE EXCEPTION 'A void cannot modify financial fields'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  v_reference_changed := TG_OP = 'INSERT'
    OR NEW."accountId" <> OLD."accountId"
    OR NEW."categoryId" <> OLD."categoryId"
    OR NEW."subcategoryId" <> OLD."subcategoryId"
    OR NEW."type" <> OLD."type"
    OR NEW."fundName" IS DISTINCT FROM OLD."fundName";

  IF v_reference_changed THEN
    PERFORM 1
      FROM "FinancialAccount"
     WHERE "userId" = NEW."userId"
       AND "id" = NEW."accountId"
       AND "archivedAt" IS NULL
     FOR SHARE;
    IF NOT FOUND AND (TG_OP = 'INSERT' OR NEW."accountId" <> OLD."accountId") THEN
      RAISE EXCEPTION 'Account is archived or not owned by this user'
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    SELECT "direction", "requiresFundName", "archivedAt"
      INTO v_category
      FROM "Category"
     WHERE "userId" = NEW."userId"
       AND "id" = NEW."categoryId"
     FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Category is not owned by this user'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF v_category."archivedAt" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."categoryId" <> OLD."categoryId") THEN
      RAISE EXCEPTION 'Category is archived'
        USING ERRCODE = 'check_violation';
    END IF;
    IF v_category."direction" <> 'BOTH' AND v_category."direction"::text <> NEW."type"::text THEN
      RAISE EXCEPTION '% transactions are not allowed in a % category', NEW."type", v_category."direction"
        USING ERRCODE = 'check_violation';
    END IF;
    IF v_category."requiresFundName" AND coalesce(btrim(NEW."fundName"), '') = '' THEN
      RAISE EXCEPTION 'This category requires a fund name'
        USING ERRCODE = 'check_violation';
    END IF;

    IF TG_OP = 'INSERT' OR NEW."subcategoryId" <> OLD."subcategoryId" OR NEW."categoryId" <> OLD."categoryId" THEN
      PERFORM 1
        FROM "Subcategory"
       WHERE "userId" = NEW."userId"
         AND "categoryId" = NEW."categoryId"
         AND "id" = NEW."subcategoryId"
         AND "archivedAt" IS NULL
       FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Subcategory is archived or does not belong to the category'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END $$;

-- 9. Rebuild MonthlyFinancialSummary functions & trigger with classification
CREATE FUNCTION outflow_apply_summary(
  p_user text,
  p_month date,
  p_account text,
  p_category text,
  p_subcategory text,
  p_type "TransactionType",
  p_classification "TransactionClassification",
  p_amount numeric,
  p_count integer
) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_count = 1 THEN
    INSERT INTO "MonthlyFinancialSummary" AS s
      ("userId", "monthStart", "accountId", "categoryId", "subcategoryId", "type", "classification", "totalAmount", "transactionCount", "updatedAt")
    VALUES
      (p_user, p_month, p_account, p_category, p_subcategory, p_type, p_classification, p_amount, 1, now())
    ON CONFLICT ("userId", "monthStart", "classification", "type", "categoryId", "subcategoryId", "accountId")
    DO UPDATE SET
      "totalAmount" = s."totalAmount" + EXCLUDED."totalAmount",
      "transactionCount" = s."transactionCount" + 1,
      "updatedAt" = now();
    RETURN;
  END IF;

  IF p_count = -1 THEN
    DELETE FROM "MonthlyFinancialSummary"
     WHERE "userId" = p_user
       AND "monthStart" = p_month
       AND "classification" = p_classification
       AND "type" = p_type
       AND "categoryId" = p_category
       AND "subcategoryId" = p_subcategory
       AND "accountId" = p_account
       AND "transactionCount" = 1
       AND "totalAmount" = p_amount;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 1 THEN
      RETURN;
    END IF;
  END IF;

  UPDATE "MonthlyFinancialSummary"
     SET "totalAmount" = "totalAmount" + (CASE WHEN p_count = -1 THEN -p_amount ELSE p_amount END),
         "transactionCount" = "transactionCount" + p_count,
         "updatedAt" = now()
   WHERE "userId" = p_user
     AND "monthStart" = p_month
     AND "classification" = p_classification
     AND "type" = p_type
     AND "categoryId" = p_category
     AND "subcategoryId" = p_subcategory
     AND "accountId" = p_account;
  GET DIAGNOSTICS v_rows = ROW_COUNT;

  IF v_rows = 0 THEN
    RAISE EXCEPTION 'Monthly summary group is missing for user %, month %', p_user, p_month
      USING ERRCODE = 'data_exception', HINT = 'Run outflow_rebuild_summaries for this user.';
  END IF;
END $$;

CREATE FUNCTION outflow_transaction_summary() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_tz text;
  v_old_live boolean := TG_OP = 'UPDATE' AND OLD."voidedAt" IS NULL;
  v_new_live boolean := NEW."voidedAt" IS NULL;
  v_old_month date;
  v_new_month date;
  v_old_key text;
  v_new_key text;
BEGIN
  SELECT "timezone" INTO v_tz FROM "User" WHERE "id" = NEW."userId" FOR SHARE;

  IF v_new_live THEN
    v_new_month := date_trunc('month', NEW."transactionDate" AT TIME ZONE v_tz)::date;
    v_new_key := concat_ws('|', v_new_month, NEW."classification", NEW."type", NEW."categoryId", NEW."subcategoryId", NEW."accountId");
  END IF;
  IF v_old_live THEN
    v_old_month := date_trunc('month', OLD."transactionDate" AT TIME ZONE v_tz)::date;
    v_old_key := concat_ws('|', v_old_month, OLD."classification", OLD."type", OLD."categoryId", OLD."subcategoryId", OLD."accountId");
  END IF;

  IF v_old_live AND v_new_live AND v_old_key = v_new_key THEN
    IF NEW."amount" <> OLD."amount" THEN
      PERFORM outflow_apply_summary(
        NEW."userId", v_new_month, NEW."accountId", NEW."categoryId",
        NEW."subcategoryId", NEW."type", NEW."classification", NEW."amount" - OLD."amount", 0
      );
    END IF;
    RETURN NULL;
  END IF;

  IF v_old_live AND (NOT v_new_live OR v_old_key < v_new_key) THEN
    PERFORM outflow_apply_summary(
      OLD."userId", v_old_month, OLD."accountId", OLD."categoryId",
      OLD."subcategoryId", OLD."type", OLD."classification", OLD."amount", -1
    );
    v_old_live := false;
  END IF;

  IF v_new_live THEN
    PERFORM outflow_apply_summary(
      NEW."userId", v_new_month, NEW."accountId", NEW."categoryId",
      NEW."subcategoryId", NEW."type", NEW."classification", NEW."amount", 1
    );
  END IF;

  IF v_old_live THEN
    PERFORM outflow_apply_summary(
      OLD."userId", v_old_month, OLD."accountId", OLD."categoryId",
      OLD."subcategoryId", OLD."type", OLD."classification", OLD."amount", -1
    );
  END IF;

  RETURN NULL;
END $$;

CREATE TRIGGER transaction_summary
  AFTER INSERT OR UPDATE ON "Transaction"
  FOR EACH ROW EXECUTE FUNCTION outflow_transaction_summary();

CREATE OR REPLACE FUNCTION outflow_rebuild_summaries(p_user text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "MonthlyFinancialSummary" WHERE "userId" = p_user;

  INSERT INTO "MonthlyFinancialSummary" (
    "userId", "monthStart", "accountId", "categoryId", "subcategoryId", "type", "classification", "totalAmount", "transactionCount", "updatedAt"
  )
  SELECT t."userId",
         date_trunc('month', t."transactionDate" AT TIME ZONE u."timezone")::date,
         t."accountId",
         t."categoryId",
         t."subcategoryId",
         t."type",
         t."classification",
         sum(t."amount"),
         count(*)::integer,
         now()
    FROM "Transaction" t
    JOIN "User" u ON u."id" = t."userId"
   WHERE t."userId" = p_user
     AND t."voidedAt" IS NULL
   GROUP BY 1, 2, 3, 4, 5, 6, 7;
END $$;

CREATE FUNCTION outflow_reconcile_summaries(p_user text)
RETURNS TABLE (
  "monthStart" date,
  "accountId" text,
  "categoryId" text,
  "subcategoryId" text,
  "type" "TransactionType",
  "classification" "TransactionClassification",
  "summaryAmount" numeric,
  "ledgerAmount" numeric,
  "summaryCount" bigint,
  "ledgerCount" bigint
)
LANGUAGE sql STABLE AS $$
  WITH ledger AS (
    SELECT date_trunc('month', t."transactionDate" AT TIME ZONE u."timezone")::date AS m,
           t."accountId" AS a,
           t."categoryId" AS c,
           t."subcategoryId" AS s,
           t."type" AS ty,
           t."classification" AS cl,
           sum(t."amount") AS amt,
           count(*) AS cnt
      FROM "Transaction" t
      JOIN "User" u ON u."id" = t."userId"
     WHERE t."userId" = p_user
       AND t."voidedAt" IS NULL
     GROUP BY 1, 2, 3, 4, 5, 6
  ),
  summary AS (
    SELECT "monthStart" AS m,
           "accountId" AS a,
           "categoryId" AS c,
           "subcategoryId" AS s,
           "type" AS ty,
           "classification" AS cl,
           "totalAmount" AS amt,
           "transactionCount"::bigint AS cnt
      FROM "MonthlyFinancialSummary"
     WHERE "userId" = p_user
  )
  SELECT coalesce(l.m, s.m),
         coalesce(l.a, s.a),
         coalesce(l.c, s.c),
         coalesce(l.s, s.s),
         coalesce(l.ty, s.ty),
         coalesce(l.cl, s.cl),
         s.amt,
         l.amt,
         s.cnt,
         l.cnt
    FROM ledger l
    FULL JOIN summary s
      ON l.m = s.m AND l.a = s.a AND l.c = s.c AND l.s = s.s AND l.ty = s.ty AND l.cl = s.cl
   WHERE l.amt IS DISTINCT FROM s.amt
      OR l.cnt IS DISTINCT FROM s.cnt
$$;

-- 10. Derived FinancialAccount.currentBalance triggers & rebuild routines
CREATE FUNCTION outflow_transaction_account_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_old_contrib numeric := 0;
  v_new_contrib numeric := 0;
  v_old_ob_date timestamptz(3);
  v_new_ob_date timestamptz(3);
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."voidedAt" IS NULL THEN
    SELECT "openingBalanceDate" INTO v_old_ob_date
      FROM "FinancialAccount"
     WHERE "userId" = OLD."userId" AND "id" = OLD."accountId";
    IF v_old_ob_date IS NULL OR OLD."transactionDate" >= v_old_ob_date THEN
      v_old_contrib := CASE WHEN OLD."type" = 'CREDIT' THEN OLD."amount" ELSE -OLD."amount" END;
    END IF;
  END IF;

  IF NEW."voidedAt" IS NULL THEN
    IF TG_OP = 'UPDATE' AND NEW."accountId" = OLD."accountId" THEN
      v_new_ob_date := v_old_ob_date;
      IF v_new_ob_date IS NULL THEN
        SELECT "openingBalanceDate" INTO v_new_ob_date
          FROM "FinancialAccount"
         WHERE "userId" = NEW."userId" AND "id" = NEW."accountId";
      END IF;
    ELSE
      SELECT "openingBalanceDate" INTO v_new_ob_date
        FROM "FinancialAccount"
       WHERE "userId" = NEW."userId" AND "id" = NEW."accountId";
    END IF;

    IF v_new_ob_date IS NULL OR NEW."transactionDate" >= v_new_ob_date THEN
      v_new_contrib := CASE WHEN NEW."type" = 'CREDIT' THEN NEW."amount" ELSE -NEW."amount" END;
    END IF;
  END IF;

  IF TG_OP = 'INSERT' OR NEW."accountId" = OLD."accountId" THEN
    IF v_new_contrib - v_old_contrib <> 0 THEN
      UPDATE "FinancialAccount"
         SET "currentBalance" = "currentBalance" + (v_new_contrib - v_old_contrib),
             "updatedAt" = now()
       WHERE "userId" = NEW."userId"
         AND "id" = NEW."accountId";
    END IF;
  ELSE
    -- Deterministic account lock order to prevent deadlocks
    IF OLD."accountId" < NEW."accountId" THEN
      IF v_old_contrib <> 0 THEN
        UPDATE "FinancialAccount"
           SET "currentBalance" = "currentBalance" - v_old_contrib,
               "updatedAt" = now()
         WHERE "userId" = OLD."userId" AND "id" = OLD."accountId";
      END IF;
      IF v_new_contrib <> 0 THEN
        UPDATE "FinancialAccount"
           SET "currentBalance" = "currentBalance" + v_new_contrib,
               "updatedAt" = now()
         WHERE "userId" = NEW."userId" AND "id" = NEW."accountId";
      END IF;
    ELSE
      IF v_new_contrib <> 0 THEN
        UPDATE "FinancialAccount"
           SET "currentBalance" = "currentBalance" + v_new_contrib,
               "updatedAt" = now()
         WHERE "userId" = NEW."userId" AND "id" = NEW."accountId";
      END IF;
      IF v_old_contrib <> 0 THEN
        UPDATE "FinancialAccount"
           SET "currentBalance" = "currentBalance" - v_old_contrib,
               "updatedAt" = now()
         WHERE "userId" = OLD."userId" AND "id" = OLD."accountId";
      END IF;
    END IF;
  END IF;

  RETURN NULL;
END $$;

CREATE TRIGGER transaction_account_balance
  AFTER INSERT OR UPDATE ON "Transaction"
  FOR EACH ROW EXECUTE FUNCTION outflow_transaction_account_balance();

-- Automatically flag reconciled snapshots as NEEDS_REVIEW when backdated transactions change
CREATE FUNCTION outflow_transaction_reconciliation_flag() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW."source" = 'RECONCILIATION_ADJUSTMENT' THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."accountId" <> NEW."accountId" THEN
    UPDATE "AccountReconciliation"
       SET "status" = 'NEEDS_REVIEW',
           "updatedAt" = now()
     WHERE "userId" = OLD."userId"
       AND "accountId" = OLD."accountId"
       AND "status" IN ('RECONCILED', 'ADJUSTED')
       AND "reconciliationDate" >= OLD."transactionDate";
  END IF;

  UPDATE "AccountReconciliation"
     SET "status" = 'NEEDS_REVIEW',
         "updatedAt" = now()
   WHERE "userId" = NEW."userId"
     AND "accountId" = NEW."accountId"
     AND "status" IN ('RECONCILED', 'ADJUSTED')
     AND "reconciliationDate" >= CASE
       WHEN TG_OP = 'UPDATE' THEN LEAST(OLD."transactionDate", NEW."transactionDate")
       ELSE NEW."transactionDate"
     END;

  RETURN NULL;
END $$;

CREATE TRIGGER transaction_reconciliation_flag
  AFTER INSERT OR UPDATE ON "Transaction"
  FOR EACH ROW EXECUTE FUNCTION outflow_transaction_reconciliation_flag();

CREATE FUNCTION outflow_rebuild_account_balances(p_user text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "FinancialAccount" a
     SET "currentBalance" = a."openingBalance" + coalesce((
           SELECT sum(CASE WHEN t."type" = 'CREDIT' THEN t."amount" ELSE -t."amount" END)
             FROM "Transaction" t
            WHERE t."userId" = a."userId"
              AND t."accountId" = a."id"
              AND t."voidedAt" IS NULL
              AND (a."openingBalanceDate" IS NULL OR t."transactionDate" >= a."openingBalanceDate")
         ), 0),
         "updatedAt" = now()
   WHERE a."userId" = p_user;
END $$;

CREATE FUNCTION outflow_reconcile_account_balances(p_user text)
RETURNS TABLE (
  "accountId" text,
  "storedBalance" numeric,
  "computedBalance" numeric
)
LANGUAGE sql STABLE AS $$
  SELECT a."id",
         a."currentBalance",
         a."openingBalance" + coalesce((
           SELECT sum(CASE WHEN t."type" = 'CREDIT' THEN t."amount" ELSE -t."amount" END)
             FROM "Transaction" t
            WHERE t."userId" = a."userId"
              AND t."accountId" = a."id"
              AND t."voidedAt" IS NULL
              AND (a."openingBalanceDate" IS NULL OR t."transactionDate" >= a."openingBalanceDate")
         ), 0) AS computed
    FROM "FinancialAccount" a
   WHERE a."userId" = p_user
     AND a."currentBalance" IS DISTINCT FROM (
       a."openingBalance" + coalesce((
         SELECT sum(CASE WHEN t."type" = 'CREDIT' THEN t."amount" ELSE -t."amount" END)
           FROM "Transaction" t
          WHERE t."userId" = a."userId"
            AND t."accountId" = a."id"
            AND t."voidedAt" IS NULL
            AND (a."openingBalanceDate" IS NULL OR t."transactionDate" >= a."openingBalanceDate")
       ), 0)
     )
$$;

-- 11. Backfill MonthlyFinancialSummary & FinancialAccount.currentBalance for all users
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT "id" FROM "User" LOOP
    PERFORM outflow_rebuild_summaries(r."id");
    PERFORM outflow_rebuild_account_balances(r."id");
  END LOOP;
END $$;
