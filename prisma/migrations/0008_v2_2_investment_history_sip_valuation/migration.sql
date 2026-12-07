-- ============================================================================
-- Migration 0008_v2_2_investment_history_sip_valuation
--   Outflow V2.2: Investment Transaction History, Withdrawals/Redemptions,
--   Incremental Cost Basis Maintenance, and SIP-Driven Valuation Reminders.
-- ============================================================================

-- 1. Extend TransactionClassification with INVESTMENT_REDEMPTION
ALTER TYPE "TransactionClassification" ADD VALUE IF NOT EXISTS 'INVESTMENT_REDEMPTION';

-- 2. Extend NotificationType with INVESTMENT_CONTRIBUTION_VALUATION_DUE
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
  'INVESTMENT_VALUATION_DUE',
  'INVESTMENT_CONTRIBUTION_VALUATION_DUE'
);

ALTER TABLE "NotificationJob"
  ALTER COLUMN "type" TYPE "NotificationType_new"
  USING ("type"::text::"NotificationType_new");

DROP TYPE "NotificationType";
ALTER TYPE "NotificationType_new" RENAME TO "NotificationType";

-- 3. Create V2.2 Enums
CREATE TYPE "CostBasisStatus" AS ENUM ('KNOWN', 'ESTIMATED', 'NEEDS_REVIEW');

CREATE TYPE "InvestmentEventType" AS ENUM (
  'INITIAL_INVESTMENT',
  'SIP_CONTRIBUTION',
  'LUMP_SUM_CONTRIBUTION',
  'PARTIAL_WITHDRAWAL',
  'FULL_WITHDRAWAL',
  'COST_BASIS_CORRECTION'
);

CREATE TYPE "ValuationReminderReason" AS ENUM (
  'MONTHLY_VALUATION',
  'INVESTMENT_CONTRIBUTION'
);

CREATE TYPE "ValuationReminderStatus" AS ENUM (
  'PENDING',
  'ALLOTMENT_PENDING',
  'POSTPONED',
  'COMPLETED',
  'DISMISSED'
);

-- 4. Extend Investment with cost basis baseline & maintenance fields
ALTER TABLE "Investment"
  ADD COLUMN "currentCostBasis" DECIMAL(14, 2),
  ADD COLUMN "costBasisBaseline" DECIMAL(14, 2),
  ADD COLUMN "costBasisBaselineDate" DATE,
  ADD COLUMN "costBasisStatus" "CostBasisStatus" NOT NULL DEFAULT 'KNOWN';

ALTER TABLE "Investment"
  ADD CONSTRAINT investment_nonneg_cost_basis CHECK ("currentCostBasis" IS NULL OR "currentCostBasis" >= 0);

-- Backfill existing investments from their latest InvestmentValuation (migration baseline)
WITH latest_val AS (
  SELECT DISTINCT ON ("investmentId")
         "investmentId",
         "costBasis",
         "valuationDate"
    FROM "InvestmentValuation"
   ORDER BY "investmentId", "valuationDate" DESC
)
UPDATE "Investment" i
   SET "currentCostBasis" = lv."costBasis",
       "costBasisBaseline" = lv."costBasis",
       "costBasisBaselineDate" = COALESCE(lv."valuationDate", CURRENT_DATE),
       "costBasisStatus" = CASE
         WHEN lv."costBasis" IS NOT NULL THEN 'KNOWN'::"CostBasisStatus"
         ELSE 'NEEDS_REVIEW'::"CostBasisStatus"
       END
  FROM latest_val lv
 WHERE lv."investmentId" = i."id";

UPDATE "Investment"
   SET "costBasisBaselineDate" = CURRENT_DATE,
       "costBasisStatus" = 'NEEDS_REVIEW'::"CostBasisStatus"
 WHERE "costBasisBaselineDate" IS NULL;

-- 5. Add investmentId snapshot to PaymentOccurrence
ALTER TABLE "PaymentOccurrence"
  ADD COLUMN "investmentId" TEXT;

UPDATE "PaymentOccurrence" po
   SET "investmentId" = rp."investmentId"
  FROM "RecurringPayment" rp
 WHERE po."recurringPaymentId" = rp."id"
   AND rp."investmentId" IS NOT NULL;

ALTER TABLE "PaymentOccurrence"
  ADD CONSTRAINT "PaymentOccurrence_userId_investmentId_fkey"
  FOREIGN KEY ("userId", "investmentId") REFERENCES "Investment"("userId", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- 6. Create InvestmentTransactionDetail (1:1 optional metadata on Transaction)
CREATE TABLE "InvestmentTransactionDetail" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "transactionId" TEXT NOT NULL,
  "eventType" "InvestmentEventType" NOT NULL,
  "actualInvestedAmount" DECIMAL(14, 2),
  "grossRedemptionAmount" DECIMAL(14, 2),
  "redeemedCostBasis" DECIMAL(14, 2),
  "isCostBasisEstimated" BOOLEAN NOT NULL DEFAULT false,
  "previousCostBasis" DECIMAL(14, 2),
  "updatedCostBasis" DECIMAL(14, 2),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "InvestmentTransactionDetail_pkey" PRIMARY KEY ("id"),
  CONSTRAINT inv_tx_detail_positive_invested CHECK ("actualInvestedAmount" IS NULL OR "actualInvestedAmount" > 0),
  CONSTRAINT inv_tx_detail_positive_redemption CHECK ("grossRedemptionAmount" IS NULL OR "grossRedemptionAmount" > 0),
  CONSTRAINT inv_tx_detail_nonneg_redeemed_cb CHECK ("redeemedCostBasis" IS NULL OR "redeemedCostBasis" >= 0)
);

CREATE UNIQUE INDEX "InvestmentTransactionDetail_transactionId_key"
  ON "InvestmentTransactionDetail"("transactionId");

CREATE UNIQUE INDEX "InvestmentTransactionDetail_userId_transactionId_key"
  ON "InvestmentTransactionDetail"("userId", "transactionId");

ALTER TABLE "InvestmentTransactionDetail"
  ADD CONSTRAINT "InvestmentTransactionDetail_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "InvestmentTransactionDetail"
  ADD CONSTRAINT "InvestmentTransactionDetail_userId_transactionId_fkey"
  FOREIGN KEY ("userId", "transactionId") REFERENCES "Transaction"("userId", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;

-- 7. Create InvestmentValuationReminder
CREATE TABLE "InvestmentValuationReminder" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "investmentId" TEXT NOT NULL,
  "reminderReason" "ValuationReminderReason" NOT NULL DEFAULT 'INVESTMENT_CONTRIBUTION',
  "dueDate" DATE NOT NULL,
  "lastContributionDate" DATE,
  "status" "ValuationReminderStatus" NOT NULL DEFAULT 'PENDING',
  "postponedUntil" DATE,
  "lastNotifiedAt" TIMESTAMPTZ(3),
  "completedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "InvestmentValuationReminder_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "InvestmentValuationReminder_userId_id_key"
  ON "InvestmentValuationReminder"("userId", "id");

CREATE INDEX "InvestmentValuationReminder_userId_status_dueDate_idx"
  ON "InvestmentValuationReminder"("userId", "status", "dueDate");

CREATE INDEX "InvestmentValuationReminder_investmentId_status_idx"
  ON "InvestmentValuationReminder"("investmentId", "status");

-- At most one unresolved contribution-driven reminder per investment
CREATE UNIQUE INDEX "InvestmentValuationReminder_active_unique"
  ON "InvestmentValuationReminder"("investmentId")
  WHERE "status" IN ('PENDING', 'ALLOTMENT_PENDING', 'POSTPONED');

ALTER TABLE "InvestmentValuationReminder"
  ADD CONSTRAINT "InvestmentValuationReminder_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "InvestmentValuationReminder"
  ADD CONSTRAINT "InvestmentValuationReminder_userId_investmentId_fkey"
  FOREIGN KEY ("userId", "investmentId") REFERENCES "Investment"("userId", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- 8. Extend NotificationJob for InvestmentValuationReminder
ALTER TABLE "NotificationJob"
  ADD COLUMN "investmentValuationReminderId" TEXT;

ALTER TABLE "NotificationJob"
  ADD CONSTRAINT "NotificationJob_userId_investmentValuationReminderId_fkey"
  FOREIGN KEY ("userId", "investmentValuationReminderId") REFERENCES "InvestmentValuationReminder"("userId", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "NotificationJob"
  ADD CONSTRAINT notification_target CHECK (
    (CASE WHEN "paymentOccurrenceId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "monthlyRecapId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "creditCardStatementId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "budgetPeriodId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "financialGoalId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "financialAccountId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "monthlyValuationStateId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "investmentValuationReminderId" IS NOT NULL THEN 1 ELSE 0 END) = 1
    AND (
      ("type" = 'MONTHLY_RECAP' AND "monthlyRecapId" IS NOT NULL)
      OR ("type" IN ('PAYMENT_DUE', 'PAYMENT_OVERDUE') AND "paymentOccurrenceId" IS NOT NULL)
      OR ("type" IN ('CREDIT_CARD_PAYMENT_DUE', 'CREDIT_CARD_PAYMENT_OVERDUE') AND "creditCardStatementId" IS NOT NULL)
      OR ("type" = 'BUDGET_THRESHOLD_REACHED' AND "budgetPeriodId" IS NOT NULL)
      OR ("type" IN ('GOAL_CONTRIBUTION_DUE', 'GOAL_TARGET_APPROACHING', 'GOAL_COMPLETED', 'GOAL_UNDERFUNDED') AND "financialGoalId" IS NOT NULL)
      OR ("type" = 'SAVINGS_RECONCILIATION_DUE' AND "financialAccountId" IS NOT NULL)
      OR ("type" = 'INVESTMENT_VALUATION_DUE' AND "monthlyValuationStateId" IS NOT NULL)
      OR ("type" = 'INVESTMENT_CONTRIBUTION_VALUATION_DUE' AND "investmentValuationReminderId" IS NOT NULL)
    )
  );
