ALTER TABLE "Transaction"
  ADD CONSTRAINT transaction_positive_amount CHECK ("amount" > 0 AND "amount" < 'Infinity'::numeric),
  ADD CONSTRAINT transaction_valid_version CHECK ("version" >= 1),
  ADD CONSTRAINT transaction_occurrence_source CHECK (("source" = 'RECURRING_PAYMENT') = ("paymentOccurrenceId" IS NOT NULL));

ALTER TABLE "RecurringPayment"
  ADD CONSTRAINT recurring_positive_amount CHECK ("amount" > 0 AND "amount" < 'Infinity'::numeric),
  ADD CONSTRAINT recurring_valid_dates CHECK ("endDate" IS NULL OR "endDate" >= "startDate"),
  ADD CONSTRAINT recurring_valid_reminder CHECK ("reminderLeadDays" >= 0);

ALTER TABLE "PaymentOccurrence"
  ADD CONSTRAINT occurrence_positive_amount CHECK ("expectedAmount" > 0 AND "expectedAmount" < 'Infinity'::numeric),
  ADD CONSTRAINT occurrence_paid_timestamp CHECK (("status" = 'PAID') = ("paidAt" IS NOT NULL));

ALTER TABLE "MonthlyFinancialSummary"
  ADD CONSTRAINT summary_nonnegative_values CHECK ("income" >= 0 AND "income" < 'Infinity'::numeric AND "spending" >= 0 AND "spending" < 'Infinity'::numeric AND "transactionCount" >= 0),
  ADD CONSTRAINT summary_month_start CHECK (EXTRACT(DAY FROM "month") = 1);

ALTER TABLE "MonthlyRecap"
  ADD CONSTRAINT recap_valid_period CHECK (EXTRACT(DAY FROM "month") = 1 AND "revision" >= 1);

ALTER TABLE "NotificationJob"
  ADD CONSTRAINT notification_target CHECK (
    ("type" = 'MONTHLY_RECAP' AND "recapId" IS NOT NULL AND "occurrenceId" IS NULL)
    OR ("type" <> 'MONTHLY_RECAP' AND "occurrenceId" IS NOT NULL AND "recapId" IS NULL)
  );

CREATE INDEX transaction_live_timeline
  ON "Transaction" ("userId", "transactionDate" DESC, "id" DESC)
  WHERE "voidedAt" IS NULL;

CREATE INDEX recurring_active_due
  ON "RecurringPayment" ("nextDueDate", "id")
  WHERE "status" = 'ACTIVE' AND "nextDueDate" IS NOT NULL;

CREATE INDEX notification_ready_queue
  ON "NotificationJob" ("runAt", "id")
  WHERE "status" IN ('PENDING', 'RETRY_PENDING');

CREATE INDEX notification_expired_leases
  ON "NotificationJob" ("leaseUntil", "id")
  WHERE "status" = 'PROCESSING';
