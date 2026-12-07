-- ============================================================================
-- Migration 0007_v2_1_investments_net_worth
--   Outflow V2.1: Individual Investments, Manual Valuations, Liabilities,
--   Monthly Net Worth Snapshots, and Monthly Valuation Reminder State.
-- ============================================================================

-- 1. Extend NotificationType safely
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
  'GOAL_UNDERFUNDED',
  'SAVINGS_RECONCILIATION_DUE',
  'INVESTMENT_VALUATION_DUE'
);

ALTER TABLE "NotificationJob"
  ALTER COLUMN "type" TYPE "NotificationType_new"
  USING ("type"::text::"NotificationType_new");

DROP TYPE "NotificationType";
ALTER TYPE "NotificationType_new" RENAME TO "NotificationType";

-- 2. Create V2.1 Enums
CREATE TYPE "InvestmentType" AS ENUM (
  'MUTUAL_FUND',
  'STOCK',
  'ETF',
  'FIXED_DEPOSIT',
  'RECURRING_DEPOSIT',
  'PPF',
  'EPF',
  'NPS',
  'GOLD',
  'SILVER',
  'REAL_ESTATE',
  'BONDS',
  'OTHER'
);

CREATE TYPE "InvestmentStatus" AS ENUM (
  'ACTIVE',
  'CLOSED',
  'ARCHIVED'
);

CREATE TYPE "LiabilityType" AS ENUM (
  'HOME_LOAN',
  'EDUCATION_LOAN',
  'VEHICLE_LOAN',
  'PERSONAL_LOAN',
  'BORROWED_MONEY',
  'OTHER'
);

CREATE TYPE "LiabilityStatus" AS ENUM (
  'ACTIVE',
  'SETTLED',
  'ARCHIVED'
);

CREATE TYPE "NetWorthCompleteness" AS ENUM (
  'COMPLETE',
  'ESTIMATED',
  'INCOMPLETE'
);

CREATE TYPE "MonthlyValuationStatus" AS ENUM (
  'PENDING',
  'PARTIAL',
  'COMPLETED',
  'SKIPPED',
  'DISMISSED'
);

-- 3. Extend UserPreference & FinancialAccount
ALTER TABLE "UserPreference"
  ADD COLUMN "investmentValuationReminders" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "FinancialAccount"
  ADD COLUMN "includeInNetWorth" BOOLEAN NOT NULL DEFAULT true;

-- Prevent double-counting historical contribution-only INVESTMENT accounts
UPDATE "FinancialAccount"
   SET "includeInNetWorth" = false
 WHERE "type" = 'INVESTMENT';

-- 4. Create V2.1 Tables
CREATE TABLE "Investment" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "name" VARCHAR(150) NOT NULL,
  "investmentType" "InvestmentType" NOT NULL,
  "institution" VARCHAR(100),
  "description" VARCHAR(500),
  "status" "InvestmentStatus" NOT NULL DEFAULT 'ACTIVE',
  "closedAt" DATE,
  "archivedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Investment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT investment_name_not_blank CHECK (btrim("name") <> ''),
  CONSTRAINT investment_closed_date CHECK (("status" = 'CLOSED') = ("closedAt" IS NOT NULL))
);

CREATE UNIQUE INDEX "Investment_userId_id_key" ON "Investment"("userId", "id");
CREATE INDEX "Investment_userId_status_idx" ON "Investment"("userId", "status");

ALTER TABLE "Investment"
  ADD CONSTRAINT "Investment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "InvestmentValuation" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "investmentId" TEXT NOT NULL,
  "marketValue" DECIMAL(14,2) NOT NULL,
  "costBasis" DECIMAL(14,2),
  "valuationDate" DATE NOT NULL,
  "notes" VARCHAR(300),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "InvestmentValuation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT inv_val_nonnegative_market CHECK ("marketValue" >= 0 AND "marketValue" < 'Infinity'::numeric),
  CONSTRAINT inv_val_nonnegative_cost CHECK ("costBasis" IS NULL OR ("costBasis" >= 0 AND "costBasis" < 'Infinity'::numeric))
);

CREATE UNIQUE INDEX "InvestmentValuation_investmentId_valuationDate_key" ON "InvestmentValuation"("investmentId", "valuationDate");
CREATE INDEX "InvestmentValuation_userId_valuationDate_idx" ON "InvestmentValuation"("userId", "valuationDate");

ALTER TABLE "InvestmentValuation"
  ADD CONSTRAINT "InvestmentValuation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InvestmentValuation_userId_investmentId_fkey" FOREIGN KEY ("userId", "investmentId") REFERENCES "Investment"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "Liability" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "name" VARCHAR(150) NOT NULL,
  "liabilityType" "LiabilityType" NOT NULL,
  "institution" VARCHAR(100),
  "originalPrincipal" DECIMAL(14,2),
  "status" "LiabilityStatus" NOT NULL DEFAULT 'ACTIVE',
  "settledAt" DATE,
  "archivedAt" TIMESTAMPTZ(3),
  "notes" VARCHAR(500),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Liability_pkey" PRIMARY KEY ("id"),
  CONSTRAINT liability_name_not_blank CHECK (btrim("name") <> ''),
  CONSTRAINT liability_nonnegative_principal CHECK ("originalPrincipal" IS NULL OR ("originalPrincipal" >= 0 AND "originalPrincipal" < 'Infinity'::numeric)),
  CONSTRAINT liability_settled_date CHECK (("status" = 'SETTLED') = ("settledAt" IS NOT NULL))
);

CREATE UNIQUE INDEX "Liability_userId_id_key" ON "Liability"("userId", "id");
CREATE INDEX "Liability_userId_status_idx" ON "Liability"("userId", "status");

ALTER TABLE "Liability"
  ADD CONSTRAINT "Liability_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "LiabilityValuation" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "liabilityId" TEXT NOT NULL,
  "outstandingAmount" DECIMAL(14,2) NOT NULL,
  "valuationDate" DATE NOT NULL,
  "notes" VARCHAR(300),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "LiabilityValuation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT liab_val_nonnegative CHECK ("outstandingAmount" >= 0 AND "outstandingAmount" < 'Infinity'::numeric)
);

CREATE UNIQUE INDEX "LiabilityValuation_liabilityId_valuationDate_key" ON "LiabilityValuation"("liabilityId", "valuationDate");
CREATE INDEX "LiabilityValuation_userId_valuationDate_idx" ON "LiabilityValuation"("userId", "valuationDate");

ALTER TABLE "LiabilityValuation"
  ADD CONSTRAINT "LiabilityValuation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "LiabilityValuation_userId_liabilityId_fkey" FOREIGN KEY ("userId", "liabilityId") REFERENCES "Liability"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "NetWorthSnapshot" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "reportingMonth" DATE NOT NULL,
  "effectiveDate" DATE NOT NULL,
  "accountAssets" DECIMAL(14,2) NOT NULL,
  "investmentAssets" DECIMAL(14,2) NOT NULL,
  "creditCardLiabilities" DECIMAL(14,2) NOT NULL,
  "otherLiabilities" DECIMAL(14,2) NOT NULL,
  "totalAssets" DECIMAL(14,2) NOT NULL,
  "totalLiabilities" DECIMAL(14,2) NOT NULL,
  "netWorth" DECIMAL(14,2) NOT NULL,
  "completenessStatus" "NetWorthCompleteness" NOT NULL DEFAULT 'COMPLETE',
  "generatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revisedAt" TIMESTAMPTZ(3),
  CONSTRAINT "NetWorthSnapshot_pkey" PRIMARY KEY ("id"),
  CONSTRAINT nw_snapshot_month_start CHECK (EXTRACT(DAY FROM "reportingMonth") = 1)
);

CREATE UNIQUE INDEX "NetWorthSnapshot_userId_id_key" ON "NetWorthSnapshot"("userId", "id");
CREATE UNIQUE INDEX "NetWorthSnapshot_userId_reportingMonth_key" ON "NetWorthSnapshot"("userId", "reportingMonth");

ALTER TABLE "NetWorthSnapshot"
  ADD CONSTRAINT "NetWorthSnapshot_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "MonthlyValuationState" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "reportingMonth" DATE NOT NULL,
  "status" "MonthlyValuationStatus" NOT NULL DEFAULT 'PENDING',
  "dismissedAt" TIMESTAMPTZ(3),
  "postponedUntil" TIMESTAMPTZ(3),
  "completedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "MonthlyValuationState_pkey" PRIMARY KEY ("id"),
  CONSTRAINT monthly_val_state_month_start CHECK (EXTRACT(DAY FROM "reportingMonth") = 1)
);

CREATE UNIQUE INDEX "MonthlyValuationState_userId_id_key" ON "MonthlyValuationState"("userId", "id");
CREATE UNIQUE INDEX "MonthlyValuationState_userId_reportingMonth_key" ON "MonthlyValuationState"("userId", "reportingMonth");

ALTER TABLE "MonthlyValuationState"
  ADD CONSTRAINT "MonthlyValuationState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 5. Add optional investmentId to Transaction and RecurringPayment
ALTER TABLE "Transaction"
  ADD COLUMN "investmentId" TEXT;

CREATE INDEX "Transaction_userId_investmentId_transactionDate_idx"
  ON "Transaction"("userId", "investmentId", "transactionDate");

ALTER TABLE "Transaction"
  ADD CONSTRAINT "Transaction_userId_investmentId_fkey"
  FOREIGN KEY ("userId", "investmentId") REFERENCES "Investment"("userId", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "RecurringPayment"
  ADD COLUMN "investmentId" TEXT;

ALTER TABLE "RecurringPayment"
  ADD CONSTRAINT "RecurringPayment_userId_investmentId_fkey"
  FOREIGN KEY ("userId", "investmentId") REFERENCES "Investment"("userId", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- 6. Extend NotificationJob for MonthlyValuationState
ALTER TABLE "NotificationJob"
  ADD COLUMN "monthlyValuationStateId" TEXT;

ALTER TABLE "NotificationJob"
  ADD CONSTRAINT "NotificationJob_userId_monthlyValuationStateId_fkey"
  FOREIGN KEY ("userId", "monthlyValuationStateId") REFERENCES "MonthlyValuationState"("userId", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "NotificationJob"
  ADD CONSTRAINT notification_target CHECK (
    (CASE WHEN "paymentOccurrenceId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "monthlyRecapId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "creditCardStatementId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "budgetPeriodId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "financialGoalId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "financialAccountId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "monthlyValuationStateId" IS NOT NULL THEN 1 ELSE 0 END) = 1
    AND (
      ("type" = 'MONTHLY_RECAP' AND "monthlyRecapId" IS NOT NULL)
      OR ("type" IN ('PAYMENT_DUE', 'PAYMENT_OVERDUE') AND "paymentOccurrenceId" IS NOT NULL)
      OR ("type" IN ('CREDIT_CARD_PAYMENT_DUE', 'CREDIT_CARD_PAYMENT_OVERDUE') AND "creditCardStatementId" IS NOT NULL)
      OR ("type" = 'BUDGET_THRESHOLD_REACHED' AND "budgetPeriodId" IS NOT NULL)
      OR ("type" IN ('GOAL_CONTRIBUTION_DUE', 'GOAL_TARGET_APPROACHING', 'GOAL_COMPLETED', 'GOAL_UNDERFUNDED') AND "financialGoalId" IS NOT NULL)
      OR ("type" = 'SAVINGS_RECONCILIATION_DUE' AND "financialAccountId" IS NOT NULL)
      OR ("type" = 'INVESTMENT_VALUATION_DUE' AND "monthlyValuationStateId" IS NOT NULL)
    )
  );
