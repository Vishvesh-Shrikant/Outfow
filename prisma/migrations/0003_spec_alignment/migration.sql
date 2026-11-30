-- ============================================================================
-- Migration 0003_spec_alignment
--
-- Part 1: Data-preserving schema alignment from 0001/0002 to the expanded
--         Personal Finance Tracker specification.
-- Part 2: PostgreSQL integrity rules that Prisma DSL cannot express natively
--         (CHECK constraints, partial/expression indexes, triggers, and
--         ledger-to-summary reconciliation/rebuild routines).
-- ============================================================================

-- ============================================================================
-- PART 1: Schema and data migration
-- ============================================================================

-- 1. Create new finite-state application enums
CREATE TYPE "NotificationAttemptOutcome" AS ENUM (
  'ACCEPTED',
  'TRANSIENT_FAILURE',
  'PERMANENT_FAILURE',
  'SUBSCRIPTION_GONE',
  'UNKNOWN'
);

CREATE TYPE "NotificationPrivacy" AS ENUM (
  'SHOW_AMOUNTS',
  'HIDE_AMOUNTS',
  'GENERIC'
);

CREATE TYPE "Appearance" AS ENUM (
  'SYSTEM',
  'LIGHT',
  'DARK'
);

CREATE TYPE "DashboardPeriod" AS ENUM (
  'LAST_3_MONTHS',
  'LAST_6_MONTHS',
  'LAST_12_MONTHS',
  'ALL_TIME'
);

-- 2. Drop constraints and custom indexes from 0001/0002 whose target columns
--    are being renamed or restructured
ALTER TABLE "RecurringPayment" DROP CONSTRAINT "recurring_valid_reminder";
DROP INDEX "recurring_active_due";

ALTER TABLE "PaymentOccurrence" DROP CONSTRAINT "occurrence_paid_timestamp";

ALTER TABLE "MonthlyFinancialSummary"
  DROP CONSTRAINT "summary_nonnegative_values",
  DROP CONSTRAINT "summary_month_start";

ALTER TABLE "MonthlyRecap" DROP CONSTRAINT "recap_valid_period";

ALTER TABLE "NotificationJob" DROP CONSTRAINT "notification_target";
DROP INDEX "notification_ready_queue";
DROP INDEX "notification_expired_leases";

-- 3. Drop superseded foreign keys and indexes from 0001
ALTER TABLE "IdempotencyRecord" DROP CONSTRAINT "IdempotencyRecord_userId_fkey";
ALTER TABLE "NotificationAttempt" DROP CONSTRAINT "NotificationAttempt_userId_fkey";
ALTER TABLE "NotificationAttempt" DROP CONSTRAINT "NotificationAttempt_userId_jobId_fkey";
ALTER TABLE "NotificationAttempt" DROP CONSTRAINT "NotificationAttempt_userId_subscriptionId_fkey";
ALTER TABLE "NotificationJob" DROP CONSTRAINT "NotificationJob_userId_occurrenceId_fkey";
ALTER TABLE "NotificationJob" DROP CONSTRAINT "NotificationJob_userId_recapId_fkey";

DROP INDEX "Category_userId_direction_idx";
DROP INDEX "Category_userId_name_key";
DROP INDEX "IdempotencyRecord_userId_id_key";
DROP INDEX "IdempotencyRecord_userId_operation_key_key";
DROP INDEX "MonthlyFinancialSummary_userId_id_key";
DROP INDEX "MonthlyFinancialSummary_userId_month_accountId_categoryId_s_key";
DROP INDEX "MonthlyRecap_userId_month_revision_key";
DROP INDEX "NotificationAttempt_userId_id_key";
DROP INDEX "NotificationAttempt_userId_jobId_subscriptionId_attemptNumb_key";
DROP INDEX "NotificationJob_userId_dedupeKey_key";
DROP INDEX "NotificationJob_userId_id_key";
DROP INDEX "PaymentOccurrence_userId_recurringPaymentId_dueDate_key";
DROP INDEX "PaymentOccurrence_userId_status_dueDate_idx";
DROP INDEX "PushSubscription_endpoint_key";
DROP INDEX "RecurringPayment_userId_status_nextDueDate_idx";
DROP INDEX "Subcategory_userId_categoryId_name_key";
DROP INDEX "Subcategory_userId_id_key";
DROP INDEX "Transaction_userId_accountId_idx";
DROP INDEX "Transaction_userId_categoryId_subcategoryId_idx";
DROP INDEX "Transaction_userId_paymentOccurrenceId_key";
DROP INDEX "TransactionAudit_userId_id_key";
DROP INDEX "TransactionAudit_userId_transactionId_createdAt_idx";

-- 4. User and UserPreference (preserve existing timezone and currency)
ALTER TABLE "User"
  ADD COLUMN "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  ADD COLUMN "currency" CHAR(3) NOT NULL DEFAULT 'INR';

UPDATE "User" u
   SET "timezone" = p."timezone",
       "currency" = p."currency"
  FROM "UserPreference" p
 WHERE p."userId" = u."id";

ALTER TABLE "UserPreference"
  DROP COLUMN "timezone",
  DROP COLUMN "currency",
  ADD COLUMN "appearance" "Appearance" NOT NULL DEFAULT 'SYSTEM',
  ADD COLUMN "defaultDashboardPeriod" "DashboardPeriod" NOT NULL DEFAULT 'LAST_6_MONTHS',
  ADD COLUMN "overdueReminders" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "overdueReminderIntervalDays" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "notificationPrivacy" "NotificationPrivacy" NOT NULL DEFAULT 'HIDE_AMOUNTS',
  ADD COLUMN "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "paymentReminders" SET DEFAULT true,
  ALTER COLUMN "monthlyRecapNotifications" SET DEFAULT true;

-- 5. FinancialAccount, Category, Subcategory
ALTER TABLE "FinancialAccount"
  ADD COLUMN "institutionName" VARCHAR(100),
  ADD COLUMN "lastFourDigits" CHAR(4),
  ALTER COLUMN "name" SET DATA TYPE VARCHAR(100),
  ALTER COLUMN "currency" SET DEFAULT 'INR';

ALTER TABLE "Category"
  ADD COLUMN "requiresFundName" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "excludeFromCashFlow" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "name" SET DATA TYPE VARCHAR(100),
  ALTER COLUMN "color" SET DATA TYPE VARCHAR(7),
  ALTER COLUMN "icon" SET DATA TYPE VARCHAR(50);

ALTER TABLE "Category" ALTER COLUMN "updatedAt" DROP DEFAULT;

UPDATE "Category"
   SET "requiresFundName" = true
 WHERE lower("name") = 'investments';

ALTER TABLE "Subcategory"
  ADD COLUMN "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "name" SET DATA TYPE VARCHAR(100);

ALTER TABLE "Subcategory" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- 6. Transaction
ALTER TABLE "Transaction"
  ALTER COLUMN "description" SET DATA TYPE VARCHAR(500),
  ALTER COLUMN "fundName" SET DATA TYPE VARCHAR(150),
  ALTER COLUMN "voidReason" SET DATA TYPE VARCHAR(300);

-- Backfill missing fundName on pre-existing investment transactions if any exist
UPDATE "Transaction" t
   SET "fundName" = coalesce(nullif(btrim(t."description"), ''), 'Unspecified Fund')
  FROM "Category" c
 WHERE c."userId" = t."userId"
   AND c."id" = t."categoryId"
   AND c."requiresFundName" = true
   AND coalesce(btrim(t."fundName"), '') = '';

-- 7. RecurringPayment (preserve nextDueDate and anchor on startDate)
ALTER TABLE "RecurringPayment"
  RENAME COLUMN "nextDueDate" TO "nextOccurrenceDate";

ALTER TABLE "RecurringPayment"
  DROP COLUMN "timezone",
  ADD COLUMN "recurrenceAnchor" DATE,
  ADD COLUMN "fundName" VARCHAR(150),
  ADD COLUMN "reminderTime" TIME(0) NOT NULL DEFAULT '09:00:00'::time without time zone,
  ADD COLUMN "pausedAt" TIMESTAMPTZ(3),
  ADD COLUMN "cancelledAt" TIMESTAMPTZ(3),
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ALTER COLUMN "name" SET DATA TYPE VARCHAR(100);

UPDATE "RecurringPayment"
   SET "recurrenceAnchor" = "startDate",
       "pausedAt" = CASE WHEN "status" = 'PAUSED' THEN "updatedAt" END,
       "cancelledAt" = CASE WHEN "status" = 'CANCELLED' THEN "updatedAt" END;

UPDATE "RecurringPayment" r
   SET "fundName" = r."name"
  FROM "Category" c
 WHERE c."userId" = r."userId"
   AND c."id" = r."categoryId"
   AND c."requiresFundName" = true
   AND coalesce(btrim(r."fundName"), '') = '';

ALTER TABLE "RecurringPayment"
  ALTER COLUMN "recurrenceAnchor" SET NOT NULL;

-- 8. PaymentOccurrence (snapshot schedule metadata onto existing occurrences)
ALTER TABLE "PaymentOccurrence"
  RENAME COLUMN "paidAt" TO "resolvedAt";

ALTER TABLE "PaymentOccurrence"
  ADD COLUMN "accountId" TEXT,
  ADD COLUMN "categoryId" TEXT,
  ADD COLUMN "subcategoryId" TEXT,
  ADD COLUMN "paymentName" VARCHAR(100),
  ADD COLUMN "fundName" VARCHAR(150);

UPDATE "PaymentOccurrence" o
   SET "accountId" = r."accountId",
       "categoryId" = r."categoryId",
       "subcategoryId" = r."subcategoryId",
       "paymentName" = r."name",
       "fundName" = r."fundName",
       "resolvedAt" = CASE
         WHEN o."status" = 'PENDING' THEN NULL
         ELSE coalesce(o."resolvedAt", o."updatedAt")
       END
  FROM "RecurringPayment" r
 WHERE r."userId" = o."userId"
   AND r."id" = o."recurringPaymentId";

ALTER TABLE "PaymentOccurrence"
  ALTER COLUMN "accountId" SET NOT NULL,
  ALTER COLUMN "categoryId" SET NOT NULL,
  ALTER COLUMN "subcategoryId" SET NOT NULL,
  ALTER COLUMN "paymentName" SET NOT NULL;

-- 9. MonthlyFinancialSummary (derived cache; rebuilt from ledger at end of migration)
TRUNCATE TABLE "MonthlyFinancialSummary";

ALTER TABLE "MonthlyFinancialSummary"
  DROP CONSTRAINT "MonthlyFinancialSummary_pkey",
  DROP COLUMN "id",
  DROP COLUMN "month",
  DROP COLUMN "income",
  DROP COLUMN "spending",
  ADD COLUMN "monthStart" DATE NOT NULL,
  ADD COLUMN "type" "TransactionType" NOT NULL,
  ADD COLUMN "totalAmount" DECIMAL(18,2) NOT NULL,
  ALTER COLUMN "transactionCount" DROP DEFAULT,
  ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP,
  ADD CONSTRAINT "MonthlyFinancialSummary_pkey"
    PRIMARY KEY ("userId", "monthStart", "type", "categoryId", "subcategoryId", "accountId");

-- 10. MonthlyRecap (preserve latest revision per user and month)
ALTER TABLE "MonthlyRecap" RENAME COLUMN "month" TO "monthStart";
ALTER TABLE "MonthlyRecap" RENAME COLUMN "createdAt" TO "generatedAt";

DELETE FROM "MonthlyRecap" a
 USING "MonthlyRecap" b
 WHERE a."userId" = b."userId"
   AND a."monthStart" = b."monthStart"
   AND a."revision" < b."revision";

ALTER TABLE "MonthlyRecap"
  ADD COLUMN "revisedAt" TIMESTAMPTZ(3),
  ADD COLUMN "viewedAt" TIMESTAMPTZ(3);

UPDATE "MonthlyRecap"
   SET "revisedAt" = "generatedAt"
 WHERE "revision" > 1;

-- 11. PushSubscription, NotificationJob, NotificationAttempt
DELETE FROM "NotificationAttempt";
DELETE FROM "NotificationJob";

ALTER TABLE "PushSubscription" RENAME COLUMN "disabledAt" TO "revokedAt";

ALTER TABLE "PushSubscription"
  ADD COLUMN "endpointHash" CHAR(64),
  ADD COLUMN "userAgent" VARCHAR(500),
  ADD COLUMN "failureCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lastUsedAt" TIMESTAMPTZ(3),
  ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "p256dh" SET DATA TYPE VARCHAR(255),
  ALTER COLUMN "auth" SET DATA TYPE VARCHAR(255);

UPDATE "PushSubscription"
   SET "endpointHash" = encode(sha256(convert_to("endpoint", 'UTF8')), 'hex');

ALTER TABLE "PushSubscription"
  ALTER COLUMN "endpointHash" SET NOT NULL,
  ALTER COLUMN "updatedAt" DROP DEFAULT;

ALTER TABLE "NotificationJob"
  DROP COLUMN "occurrenceId",
  DROP COLUMN "recapId",
  DROP COLUMN "dedupeKey",
  DROP COLUMN "runAt",
  DROP COLUMN "leaseUntil",
  ADD COLUMN "pushSubscriptionId" TEXT NOT NULL,
  ADD COLUMN "paymentOccurrenceId" TEXT,
  ADD COLUMN "monthlyRecapId" TEXT,
  ADD COLUMN "idempotencyKey" VARCHAR(200) NOT NULL,
  ADD COLUMN "scheduledAt" TIMESTAMPTZ(3) NOT NULL,
  ADD COLUMN "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL,
  ADD COLUMN "attemptCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "claimedAt" TIMESTAMPTZ(3),
  ADD COLUMN "leaseExpiresAt" TIMESTAMPTZ(3),
  ADD COLUMN "acceptedAt" TIMESTAMPTZ(3),
  ADD COLUMN "lastErrorCode" VARCHAR(100),
  ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL;

ALTER TABLE "NotificationAttempt"
  DROP COLUMN "userId",
  DROP COLUMN "jobId",
  DROP COLUMN "subscriptionId",
  DROP COLUMN "httpStatus",
  DROP COLUMN "deliveredAt",
  DROP COLUMN "createdAt",
  ADD COLUMN "notificationJobId" TEXT NOT NULL,
  ADD COLUMN "attemptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "outcome" "NotificationAttemptOutcome" NOT NULL,
  ADD COLUMN "providerStatusCode" INTEGER,
  ADD COLUMN "errorMessage" VARCHAR(500),
  ALTER COLUMN "errorCode" SET DATA TYPE VARCHAR(100);

-- 12. TransactionAudit and IdempotencyRecord
ALTER TABLE "TransactionAudit" RENAME COLUMN "before" TO "beforeData";
ALTER TABLE "TransactionAudit" RENAME COLUMN "after" TO "afterData";
ALTER TABLE "TransactionAudit" ADD COLUMN "transactionVersion" INTEGER;

WITH numbered AS (
  SELECT "id",
         row_number() OVER (PARTITION BY "transactionId" ORDER BY "createdAt", "id")::integer AS rn
    FROM "TransactionAudit"
)
UPDATE "TransactionAudit" a
   SET "transactionVersion" = n.rn
  FROM numbered n
 WHERE n."id" = a."id";

ALTER TABLE "TransactionAudit"
  ALTER COLUMN "transactionVersion" SET NOT NULL;

ALTER TABLE "IdempotencyRecord" RENAME COLUMN "key" TO "idempotencyKey";

ALTER TABLE "IdempotencyRecord"
  ADD COLUMN "resultReference" VARCHAR(64),
  ADD COLUMN "completedAt" TIMESTAMPTZ(3),
  ALTER COLUMN "operation" SET DATA TYPE VARCHAR(64),
  ALTER COLUMN "idempotencyKey" SET DATA TYPE VARCHAR(128),
  ALTER COLUMN "requestHash" SET DATA TYPE CHAR(64);

UPDATE "IdempotencyRecord"
   SET "completedAt" = "updatedAt"
 WHERE "status" = 'COMPLETED';

ALTER TABLE "IdempotencyRecord" DROP COLUMN "updatedAt";

-- 13. Prisma-managed indexes and foreign keys
CREATE UNIQUE INDEX "PaymentOccurrence_recurringPaymentId_dueDate_key"
  ON "PaymentOccurrence"("recurringPaymentId", "dueDate");

CREATE INDEX "MonthlyFinancialSummary_userId_categoryId_monthStart_idx"
  ON "MonthlyFinancialSummary"("userId", "categoryId", "monthStart");

CREATE INDEX "MonthlyFinancialSummary_userId_subcategoryId_monthStart_idx"
  ON "MonthlyFinancialSummary"("userId", "subcategoryId", "monthStart");

CREATE INDEX "MonthlyFinancialSummary_userId_accountId_monthStart_idx"
  ON "MonthlyFinancialSummary"("userId", "accountId", "monthStart");

CREATE UNIQUE INDEX "MonthlyRecap_userId_monthStart_key"
  ON "MonthlyRecap"("userId", "monthStart");

CREATE UNIQUE INDEX "PushSubscription_endpointHash_key"
  ON "PushSubscription"("endpointHash");

CREATE UNIQUE INDEX "NotificationJob_idempotencyKey_key"
  ON "NotificationJob"("idempotencyKey");

CREATE INDEX "NotificationJob_userId_createdAt_idx"
  ON "NotificationJob"("userId", "createdAt");

CREATE UNIQUE INDEX "NotificationAttempt_notificationJobId_attemptNumber_key"
  ON "NotificationAttempt"("notificationJobId", "attemptNumber");

CREATE UNIQUE INDEX "TransactionAudit_transactionId_transactionVersion_key"
  ON "TransactionAudit"("transactionId", "transactionVersion");

CREATE INDEX "TransactionAudit_userId_createdAt_idx"
  ON "TransactionAudit"("userId", "createdAt");

CREATE UNIQUE INDEX "IdempotencyRecord_userId_operation_idempotencyKey_key"
  ON "IdempotencyRecord"("userId", "operation", "idempotencyKey");

ALTER TABLE "PaymentOccurrence"
  ADD CONSTRAINT "PaymentOccurrence_userId_accountId_fkey"
    FOREIGN KEY ("userId", "accountId") REFERENCES "FinancialAccount"("userId", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "PaymentOccurrence_userId_categoryId_fkey"
    FOREIGN KEY ("userId", "categoryId") REFERENCES "Category"("userId", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "PaymentOccurrence_userId_categoryId_subcategoryId_fkey"
    FOREIGN KEY ("userId", "categoryId", "subcategoryId") REFERENCES "Subcategory"("userId", "categoryId", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "NotificationJob"
  ADD CONSTRAINT "NotificationJob_userId_pushSubscriptionId_fkey"
    FOREIGN KEY ("userId", "pushSubscriptionId") REFERENCES "PushSubscription"("userId", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "NotificationJob_userId_paymentOccurrenceId_fkey"
    FOREIGN KEY ("userId", "paymentOccurrenceId") REFERENCES "PaymentOccurrence"("userId", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "NotificationJob_userId_monthlyRecapId_fkey"
    FOREIGN KEY ("userId", "monthlyRecapId") REFERENCES "MonthlyRecap"("userId", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "NotificationAttempt"
  ADD CONSTRAINT "NotificationAttempt_notificationJobId_fkey"
    FOREIGN KEY ("notificationJobId") REFERENCES "NotificationJob"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "IdempotencyRecord"
  ADD CONSTRAINT "IdempotencyRecord_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- ============================================================================
-- PART 2: PostgreSQL CHECK constraints, partial/expression indexes, & triggers
-- ============================================================================

-- ---------- CHECK constraints -----------------------------------------------

ALTER TABLE "User"
  ADD CONSTRAINT user_currency_format CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "UserPreference"
  ADD CONSTRAINT preference_overdue_interval CHECK ("overdueReminderIntervalDays" BETWEEN 0 AND 30);

ALTER TABLE "FinancialAccount"
  ADD CONSTRAINT account_currency_format CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT account_last_four_digits CHECK ("lastFourDigits" IS NULL OR "lastFourDigits" ~ '^[0-9]{4}$'),
  ADD CONSTRAINT account_name_not_blank CHECK (btrim("name") <> '');

ALTER TABLE "Category"
  ADD CONSTRAINT category_name_not_blank CHECK (btrim("name") <> ''),
  ADD CONSTRAINT category_color_hex CHECK ("color" IS NULL OR "color" ~ '^#[0-9A-Fa-f]{6}$');

ALTER TABLE "Subcategory"
  ADD CONSTRAINT subcategory_name_not_blank CHECK (btrim("name") <> '');

-- transaction_positive_amount, transaction_valid_version, and
-- transaction_occurrence_source from 0002_integrity remain active.
ALTER TABLE "Transaction"
  ADD CONSTRAINT transaction_void_reason_requires_void CHECK ("voidReason" IS NULL OR "voidedAt" IS NOT NULL),
  ADD CONSTRAINT transaction_recurring_is_debit CHECK ("source" <> 'RECURRING_PAYMENT' OR "type" = 'DEBIT');

-- recurring_positive_amount and recurring_valid_dates from 0002_integrity remain active.
ALTER TABLE "RecurringPayment"
  ADD CONSTRAINT recurring_valid_reminder CHECK ("reminderLeadDays" BETWEEN 0 AND 30),
  ADD CONSTRAINT recurring_reminder_minute CHECK (EXTRACT(SECOND FROM "reminderTime") = 0),
  ADD CONSTRAINT recurring_anchor_after_start CHECK ("recurrenceAnchor" >= "startDate"),
  ADD CONSTRAINT recurring_next_in_range CHECK (
    "nextOccurrenceDate" IS NULL
    OR ("nextOccurrenceDate" >= "startDate" AND ("endDate" IS NULL OR "nextOccurrenceDate" <= "endDate"))
  ),
  ADD CONSTRAINT recurring_cancelled_timestamp CHECK (("status" = 'CANCELLED') = ("cancelledAt" IS NOT NULL)),
  ADD CONSTRAINT recurring_paused_timestamp CHECK (("status" = 'PAUSED') = ("pausedAt" IS NOT NULL)),
  ADD CONSTRAINT recurring_valid_version CHECK ("version" >= 1),
  ADD CONSTRAINT recurring_name_not_blank CHECK (btrim("name") <> '');

-- occurrence_positive_amount from 0002_integrity remains active.
ALTER TABLE "PaymentOccurrence"
  ADD CONSTRAINT occurrence_resolved_timestamp CHECK (("status" = 'PENDING') = ("resolvedAt" IS NULL)),
  ADD CONSTRAINT occurrence_payment_name_not_blank CHECK (btrim("paymentName") <> '');

ALTER TABLE "MonthlyFinancialSummary"
  ADD CONSTRAINT summary_positive_values CHECK (
    "transactionCount" > 0 AND "totalAmount" > 0 AND "totalAmount" < 'Infinity'::numeric
  ),
  ADD CONSTRAINT summary_month_start CHECK (EXTRACT(DAY FROM "monthStart") = 1);

ALTER TABLE "MonthlyRecap"
  ADD CONSTRAINT recap_valid_period CHECK (EXTRACT(DAY FROM "monthStart") = 1),
  ADD CONSTRAINT recap_valid_revision CHECK ("revision" >= 1 AND (("revision" = 1) = ("revisedAt" IS NULL))),
  ADD CONSTRAINT recap_snapshot_object CHECK (jsonb_typeof("snapshot") = 'object');

ALTER TABLE "PushSubscription"
  ADD CONSTRAINT push_endpoint_https CHECK ("endpoint" LIKE 'https://%'),
  ADD CONSTRAINT push_endpoint_hash_matches CHECK ("endpointHash" = encode(sha256(convert_to("endpoint", 'UTF8')), 'hex')),
  ADD CONSTRAINT push_failure_count CHECK ("failureCount" >= 0);

ALTER TABLE "NotificationJob"
  ADD CONSTRAINT notification_target CHECK (
    ("type" = 'MONTHLY_RECAP' AND "monthlyRecapId" IS NOT NULL AND "paymentOccurrenceId" IS NULL)
    OR ("type" <> 'MONTHLY_RECAP' AND "paymentOccurrenceId" IS NOT NULL AND "monthlyRecapId" IS NULL)
  ),
  ADD CONSTRAINT notification_attempt_bounds CHECK ("maxAttempts" BETWEEN 1 AND 20 AND "attemptCount" BETWEEN 0 AND "maxAttempts"),
  ADD CONSTRAINT notification_lease CHECK (("status" = 'PROCESSING') = ("leaseExpiresAt" IS NOT NULL AND "claimedAt" IS NOT NULL)),
  ADD CONSTRAINT notification_accepted CHECK (("status" = 'ACCEPTED') = ("acceptedAt" IS NOT NULL));

ALTER TABLE "NotificationAttempt"
  ADD CONSTRAINT attempt_number_positive CHECK ("attemptNumber" >= 1),
  ADD CONSTRAINT attempt_status_code CHECK ("providerStatusCode" IS NULL OR "providerStatusCode" BETWEEN 100 AND 599);

ALTER TABLE "TransactionAudit"
  ADD CONSTRAINT audit_before_matches_action CHECK (("action" = 'CREATED') = ("beforeData" IS NULL)),
  ADD CONSTRAINT audit_version_positive CHECK ("transactionVersion" >= 1);

ALTER TABLE "IdempotencyRecord"
  ADD CONSTRAINT idempotency_completed CHECK (("status" = 'COMPLETED') = ("completedAt" IS NOT NULL)),
  ADD CONSTRAINT idempotency_expiry CHECK ("expiresAt" > "createdAt"),
  ADD CONSTRAINT idempotency_hash_hex CHECK ("requestHash" ~ '^[0-9a-f]{64}$');

-- ---------- Partial and expression indexes ----------------------------------

-- Case-insensitive uniqueness on user-facing reference names.
CREATE UNIQUE INDEX category_user_name_ci
  ON "Category" ("userId", lower("name"));

CREATE UNIQUE INDEX subcategory_category_name_ci
  ON "Subcategory" ("userId", "categoryId", lower("name"));

CREATE UNIQUE INDEX account_user_active_name_ci
  ON "FinancialAccount" ("userId", lower("name"))
  WHERE "archivedAt" IS NULL;

-- Ledger partial indexes excluding voided rows (transaction_live_timeline from
-- 0002_integrity already covers (userId, transactionDate DESC, id DESC)).
CREATE INDEX transaction_live_type
  ON "Transaction" ("userId", "type", "transactionDate" DESC, "id" DESC)
  WHERE "voidedAt" IS NULL;

CREATE INDEX transaction_live_account
  ON "Transaction" ("userId", "accountId", "transactionDate" DESC, "id" DESC)
  WHERE "voidedAt" IS NULL;

CREATE INDEX transaction_live_category
  ON "Transaction" ("userId", "categoryId", "transactionDate" DESC, "id" DESC)
  WHERE "voidedAt" IS NULL;

CREATE INDEX transaction_live_subcategory
  ON "Transaction" ("userId", "subcategoryId", "transactionDate" DESC, "id" DESC)
  WHERE "voidedAt" IS NULL;

CREATE INDEX transaction_live_investments
  ON "Transaction" ("userId", "fundName", "transactionDate" DESC, "id" DESC)
  WHERE "voidedAt" IS NULL AND "fundName" IS NOT NULL;

CREATE UNIQUE INDEX transaction_live_occurrence
  ON "Transaction" ("userId", "paymentOccurrenceId")
  WHERE "voidedAt" IS NULL AND "paymentOccurrenceId" IS NOT NULL;

-- Recurrence and occurrence partial indexes.
CREATE INDEX recurring_active_next
  ON "RecurringPayment" ("nextOccurrenceDate", "id")
  WHERE "status" = 'ACTIVE' AND "nextOccurrenceDate" IS NOT NULL;

CREATE INDEX occurrence_user_pending
  ON "PaymentOccurrence" ("userId", "dueDate", "id")
  WHERE "status" = 'PENDING';

CREATE INDEX occurrence_pending_due
  ON "PaymentOccurrence" ("dueDate", "id")
  WHERE "status" = 'PENDING';

-- Active push subscriptions per user.
CREATE INDEX push_user_active
  ON "PushSubscription" ("userId", "id")
  WHERE "revokedAt" IS NULL;

-- Notification scheduler queue, lease recovery, and cancellation lookups.
CREATE INDEX notification_ready_queue
  ON "NotificationJob" ("nextAttemptAt", "id")
  WHERE "status" IN ('PENDING', 'RETRY_PENDING');

CREATE INDEX notification_expired_leases
  ON "NotificationJob" ("leaseExpiresAt", "id")
  WHERE "status" = 'PROCESSING';

CREATE INDEX notification_open_by_occurrence
  ON "NotificationJob" ("paymentOccurrenceId")
  WHERE "status" IN ('PENDING', 'RETRY_PENDING', 'PROCESSING') AND "paymentOccurrenceId" IS NOT NULL;

CREATE INDEX notification_open_by_subscription
  ON "NotificationJob" ("pushSubscriptionId")
  WHERE "status" IN ('PENDING', 'RETRY_PENDING', 'PROCESSING');

-- ---------- Functions and triggers ------------------------------------------

-- Controlled escape hatch for explicit user-account purge workflows:
--   SELECT set_config('outflow.purge_user', '<userId>', true);
CREATE FUNCTION outflow_purging(p_user text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('outflow.purge_user', true), '') = p_user
$$;

-- Validate IANA timezone strings via PostgreSQL's timezone database.
CREATE FUNCTION outflow_user_validate_timezone() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF btrim(NEW."timezone") = '' THEN
    RAISE EXCEPTION 'Timezone must not be blank' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM now() AT TIME ZONE NEW."timezone";
  RETURN NEW;
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE EXCEPTION 'Invalid timezone "%"', NEW."timezone" USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER user_validate_timezone
  BEFORE INSERT OR UPDATE OF "timezone" ON "User"
  FOR EACH ROW EXECUTE FUNCTION outflow_user_validate_timezone();

-- Apply one delta to MonthlyFinancialSummary.
--   p_count = +1: add one live transaction
--   p_count = -1: remove one live transaction (deletes group row when count hits 0)
--   p_count =  0: adjust amount in place on the same group
CREATE FUNCTION outflow_apply_summary(
  p_user text,
  p_month date,
  p_account text,
  p_category text,
  p_subcategory text,
  p_type "TransactionType",
  p_amount numeric,
  p_count integer
) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_count = 1 THEN
    INSERT INTO "MonthlyFinancialSummary" AS s
      ("userId", "monthStart", "accountId", "categoryId", "subcategoryId", "type", "totalAmount", "transactionCount", "updatedAt")
    VALUES
      (p_user, p_month, p_account, p_category, p_subcategory, p_type, p_amount, 1, now())
    ON CONFLICT ("userId", "monthStart", "type", "categoryId", "subcategoryId", "accountId")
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

-- Guard every Transaction write: immutability of voided rows, monotonic version
-- increments, active status of newly assigned references, direction compatibility,
-- and required fund names.
CREATE FUNCTION outflow_transaction_guard() RETURNS trigger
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

CREATE TRIGGER transaction_guard
  BEFORE INSERT OR UPDATE OR DELETE ON "Transaction"
  FOR EACH ROW EXECUTE FUNCTION outflow_transaction_guard();

-- Atomically maintain MonthlyFinancialSummary in deterministic PK order to
-- prevent deadlocks across concurrent multi-group edits.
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
    v_new_key := concat_ws('|', v_new_month, NEW."type", NEW."categoryId", NEW."subcategoryId", NEW."accountId");
  END IF;
  IF v_old_live THEN
    v_old_month := date_trunc('month', OLD."transactionDate" AT TIME ZONE v_tz)::date;
    v_old_key := concat_ws('|', v_old_month, OLD."type", OLD."categoryId", OLD."subcategoryId", OLD."accountId");
  END IF;

  IF v_old_live AND v_new_live AND v_old_key = v_new_key THEN
    IF NEW."amount" <> OLD."amount" THEN
      PERFORM outflow_apply_summary(
        NEW."userId", v_new_month, NEW."accountId", NEW."categoryId",
        NEW."subcategoryId", NEW."type", NEW."amount" - OLD."amount", 0
      );
    END IF;
    RETURN NULL;
  END IF;

  IF v_old_live AND (NOT v_new_live OR v_old_key < v_new_key) THEN
    PERFORM outflow_apply_summary(
      OLD."userId", v_old_month, OLD."accountId", OLD."categoryId",
      OLD."subcategoryId", OLD."type", OLD."amount", -1
    );
    v_old_live := false;
  END IF;

  IF v_new_live THEN
    PERFORM outflow_apply_summary(
      NEW."userId", v_new_month, NEW."accountId", NEW."categoryId",
      NEW."subcategoryId", NEW."type", NEW."amount", 1
    );
  END IF;

  IF v_old_live THEN
    PERFORM outflow_apply_summary(
      OLD."userId", v_old_month, OLD."accountId", OLD."categoryId",
      OLD."subcategoryId", OLD."type", OLD."amount", -1
    );
  END IF;

  RETURN NULL;
END $$;

CREATE TRIGGER transaction_summary
  AFTER INSERT OR UPDATE ON "Transaction"
  FOR EACH ROW EXECUTE FUNCTION outflow_transaction_summary();

-- Serialize Transaction snapshots with exact decimal strings (never JSON floats).
CREATE FUNCTION outflow_transaction_snapshot(t "Transaction") RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_set(to_jsonb(t), '{amount}', to_jsonb(t."amount"::text))
$$;

-- Append an immutable audit row for every Transaction creation, edit, or void.
CREATE FUNCTION outflow_transaction_audit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "TransactionAudit" (
    "id", "userId", "transactionId", "action", "transactionVersion", "beforeData", "afterData", "createdAt"
  )
  VALUES (
    gen_random_uuid()::text,
    NEW."userId",
    NEW."id",
    CASE
      WHEN TG_OP = 'INSERT' THEN 'CREATED'
      WHEN NEW."voidedAt" IS NOT NULL THEN 'VOIDED'
      ELSE 'UPDATED'
    END::"TransactionAuditAction",
    NEW."version",
    CASE WHEN TG_OP = 'UPDATE' THEN outflow_transaction_snapshot(OLD) END,
    outflow_transaction_snapshot(NEW),
    now()
  );
  RETURN NULL;
END $$;

CREATE TRIGGER transaction_audit
  AFTER INSERT OR UPDATE ON "Transaction"
  FOR EACH ROW EXECUTE FUNCTION outflow_transaction_audit();

CREATE FUNCTION outflow_audit_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND outflow_purging(OLD."userId") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Transaction audit history is append-only'
    USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER audit_append_only
  BEFORE UPDATE OR DELETE ON "TransactionAudit"
  FOR EACH ROW EXECUTE FUNCTION outflow_audit_append_only();

-- Prevent changing a Category's direction in conflict with live transactions or active schedules.
CREATE FUNCTION outflow_category_direction_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."direction" <> 'BOTH' AND NEW."direction" IS DISTINCT FROM OLD."direction" THEN
    IF EXISTS (
      SELECT 1
        FROM "Transaction"
       WHERE "userId" = NEW."userId"
         AND "categoryId" = NEW."id"
         AND "voidedAt" IS NULL
         AND "type"::text <> NEW."direction"::text
    ) THEN
      RAISE EXCEPTION 'Category has live % transactions',
        CASE NEW."direction" WHEN 'DEBIT' THEN 'CREDIT' ELSE 'DEBIT' END
        USING ERRCODE = 'check_violation';
    END IF;

    IF NEW."direction" = 'CREDIT' AND EXISTS (
      SELECT 1
        FROM "RecurringPayment"
       WHERE "userId" = NEW."userId"
         AND "categoryId" = NEW."id"
         AND "status" IN ('ACTIVE', 'PAUSED')
    ) THEN
      RAISE EXCEPTION 'Category has active recurring payments, which are debits'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER category_direction_guard
  BEFORE UPDATE OF "direction" ON "Category"
  FOR EACH ROW EXECUTE FUNCTION outflow_category_direction_guard();

-- Guard RecurringPayment against archived references, credit-only categories, and missing fund names.
CREATE FUNCTION outflow_recurring_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_category record;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."userId" <> OLD."userId" THEN
    RAISE EXCEPTION 'Recurring payment owner is immutable'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."status" = 'CANCELLED' AND NEW."status" <> 'CANCELLED' THEN
    RAISE EXCEPTION 'Cancelled recurring payments are permanently ended and cannot be reactivated'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW."accountId" = OLD."accountId"
     AND NEW."categoryId" = OLD."categoryId"
     AND NEW."subcategoryId" = OLD."subcategoryId"
     AND NEW."fundName" IS NOT DISTINCT FROM OLD."fundName" THEN
    RETURN NEW;
  END IF;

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
  IF v_category."direction" = 'CREDIT' THEN
    RAISE EXCEPTION 'Recurring payments are debits and need a debit-compatible category'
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

  RETURN NEW;
END $$;

CREATE TRIGGER recurring_guard
  BEFORE INSERT OR UPDATE ON "RecurringPayment"
  FOR EACH ROW EXECUTE FUNCTION outflow_recurring_guard();

-- Authoritative per-user rebuild of MonthlyFinancialSummary from Transaction.
CREATE FUNCTION outflow_rebuild_summaries(p_user text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "MonthlyFinancialSummary" WHERE "userId" = p_user;

  INSERT INTO "MonthlyFinancialSummary" (
    "userId", "monthStart", "accountId", "categoryId", "subcategoryId", "type", "totalAmount", "transactionCount", "updatedAt"
  )
  SELECT t."userId",
         date_trunc('month', t."transactionDate" AT TIME ZONE u."timezone")::date,
         t."accountId",
         t."categoryId",
         t."subcategoryId",
         t."type",
         sum(t."amount"),
         count(*)::integer,
         now()
    FROM "Transaction" t
    JOIN "User" u ON u."id" = t."userId"
   WHERE t."userId" = p_user
     AND t."voidedAt" IS NULL
   GROUP BY 1, 2, 3, 4, 5, 6;
END $$;

-- Reconcile MonthlyFinancialSummary against authoritative live Transaction rows.
-- Zero returned rows indicates 100% agreement.
CREATE FUNCTION outflow_reconcile_summaries(p_user text)
RETURNS TABLE (
  "monthStart" date,
  "accountId" text,
  "categoryId" text,
  "subcategoryId" text,
  "type" "TransactionType",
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
           sum(t."amount") AS amt,
           count(*) AS cnt
      FROM "Transaction" t
      JOIN "User" u ON u."id" = t."userId"
     WHERE t."userId" = p_user
       AND t."voidedAt" IS NULL
     GROUP BY 1, 2, 3, 4, 5
  ),
  summary AS (
    SELECT "monthStart" AS m,
           "accountId" AS a,
           "categoryId" AS c,
           "subcategoryId" AS s,
           "type" AS ty,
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
         s.amt,
         l.amt,
         s.cnt,
         l.cnt
    FROM ledger l
    FULL JOIN summary s
      ON l.m = s.m AND l.a = s.a AND l.c = s.c AND l.s = s.s AND l.ty = s.ty
   WHERE l.amt IS DISTINCT FROM s.amt
      OR l.cnt IS DISTINCT FROM s.cnt
$$;

-- Automatically rebuild a user's monthly summaries if their timezone changes.
CREATE FUNCTION outflow_user_timezone_rebuild() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM outflow_rebuild_summaries(NEW."id");
  RETURN NULL;
END $$;

CREATE TRIGGER user_timezone_rebuild
  AFTER UPDATE OF "timezone" ON "User"
  FOR EACH ROW WHEN (OLD."timezone" IS DISTINCT FROM NEW."timezone")
  EXECUTE FUNCTION outflow_user_timezone_rebuild();

-- Backfill summaries from any pre-existing ledger rows.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT "id" FROM "User" LOOP
    PERFORM outflow_rebuild_summaries(r."id");
  END LOOP;
END $$;
