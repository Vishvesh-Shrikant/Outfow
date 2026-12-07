-- ============================================================================
-- Migration 0006_savings_reconciliation_reminder
--   1. Set UserPreference.appearance default to LIGHT
--   2. Add SAVINGS_RECONCILIATION_DUE to NotificationType
--   3. Add financialAccountId target on NotificationJob & update notification_target
-- ============================================================================

ALTER TABLE "UserPreference"
  ALTER COLUMN "appearance" SET DEFAULT 'LIGHT'::"Appearance";

UPDATE "UserPreference"
   SET "appearance" = 'LIGHT'::"Appearance"
 WHERE "appearance" = 'SYSTEM'::"Appearance";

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
  'SAVINGS_RECONCILIATION_DUE'
);

ALTER TABLE "NotificationJob"
  ALTER COLUMN "type" TYPE "NotificationType_new"
  USING ("type"::text::"NotificationType_new");

DROP TYPE "NotificationType";
ALTER TYPE "NotificationType_new" RENAME TO "NotificationType";

ALTER TABLE "NotificationJob"
  ADD COLUMN "financialAccountId" TEXT;

ALTER TABLE "NotificationJob"
  ADD CONSTRAINT "NotificationJob_userId_financialAccountId_fkey"
  FOREIGN KEY ("userId", "financialAccountId")
  REFERENCES "FinancialAccount"("userId", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "NotificationJob"
  ADD CONSTRAINT notification_target CHECK (
    (CASE WHEN "paymentOccurrenceId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "monthlyRecapId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "creditCardStatementId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "budgetPeriodId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "financialGoalId" IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN "financialAccountId" IS NOT NULL THEN 1 ELSE 0 END) = 1
    AND (
      ("type" = 'MONTHLY_RECAP' AND "monthlyRecapId" IS NOT NULL)
      OR ("type" IN ('PAYMENT_DUE', 'PAYMENT_OVERDUE') AND "paymentOccurrenceId" IS NOT NULL)
      OR ("type" IN ('CREDIT_CARD_PAYMENT_DUE', 'CREDIT_CARD_PAYMENT_OVERDUE') AND "creditCardStatementId" IS NOT NULL)
      OR ("type" = 'BUDGET_THRESHOLD_REACHED' AND "budgetPeriodId" IS NOT NULL)
      OR ("type" IN ('GOAL_CONTRIBUTION_DUE', 'GOAL_TARGET_APPROACHING', 'GOAL_COMPLETED', 'GOAL_UNDERFUNDED') AND "financialGoalId" IS NOT NULL)
      OR ("type" = 'SAVINGS_RECONCILIATION_DUE' AND "financialAccountId" IS NOT NULL)
    )
  );
