-- Additive composite indexes for all searched (WHERE) and sorted (ORDER BY) columns.
-- Preserves all custom partial/expression indexes, CHECK constraints, and triggers.

-- Session
CREATE INDEX IF NOT EXISTS "Session_userId_expires_idx" ON "Session"("userId", "expires");

-- FinancialAccount
CREATE INDEX IF NOT EXISTS "FinancialAccount_userId_archivedAt_name_idx" ON "FinancialAccount"("userId", "archivedAt", "name");
CREATE INDEX IF NOT EXISTS "FinancialAccount_userId_type_archivedAt_idx" ON "FinancialAccount"("userId", "type", "archivedAt");

-- Category
CREATE INDEX IF NOT EXISTS "Category_userId_archivedAt_name_idx" ON "Category"("userId", "archivedAt", "name");
CREATE INDEX IF NOT EXISTS "Category_userId_direction_idx" ON "Category"("userId", "direction");

-- Subcategory
CREATE INDEX IF NOT EXISTS "Subcategory_userId_categoryId_archivedAt_name_idx" ON "Subcategory"("userId", "categoryId", "archivedAt", "name");

-- Transaction
CREATE INDEX IF NOT EXISTS "Transaction_userId_voidedAt_transactionDate_id_idx" ON "Transaction"("userId", "voidedAt", "transactionDate", "id");
CREATE INDEX IF NOT EXISTS "Transaction_userId_voidedAt_amount_id_idx" ON "Transaction"("userId", "voidedAt", "amount", "id");
CREATE INDEX IF NOT EXISTS "Transaction_userId_voidedAt_accountId_transactionDate_idx" ON "Transaction"("userId", "voidedAt", "accountId", "transactionDate");
CREATE INDEX IF NOT EXISTS "Transaction_userId_voidedAt_categoryId_subcategoryId_transa_idx" ON "Transaction"("userId", "voidedAt", "categoryId", "subcategoryId", "transactionDate");
CREATE INDEX IF NOT EXISTS "Transaction_userId_voidedAt_type_transactionDate_idx" ON "Transaction"("userId", "voidedAt", "type", "transactionDate");
CREATE INDEX IF NOT EXISTS "Transaction_userId_voidedAt_source_transactionDate_idx" ON "Transaction"("userId", "voidedAt", "source", "transactionDate");
CREATE INDEX IF NOT EXISTS "Transaction_userId_voidedAt_classification_transactionDate_idx" ON "Transaction"("userId", "voidedAt", "classification", "transactionDate");

-- RecurringPayment
CREATE INDEX IF NOT EXISTS "RecurringPayment_userId_status_nextOccurrenceDate_idx" ON "RecurringPayment"("userId", "status", "nextOccurrenceDate");
CREATE INDEX IF NOT EXISTS "RecurringPayment_userId_status_frequency_name_idx" ON "RecurringPayment"("userId", "status", "frequency", "name");

-- PaymentOccurrence
CREATE INDEX IF NOT EXISTS "PaymentOccurrence_userId_status_dueDate_idx" ON "PaymentOccurrence"("userId", "status", "dueDate");
CREATE INDEX IF NOT EXISTS "PaymentOccurrence_userId_recurringPaymentId_dueDate_idx" ON "PaymentOccurrence"("userId", "recurringPaymentId", "dueDate");

-- MonthlyRecap
CREATE INDEX IF NOT EXISTS "MonthlyRecap_userId_viewedAt_monthStart_idx" ON "MonthlyRecap"("userId", "viewedAt", "monthStart");

-- PushSubscription
CREATE INDEX IF NOT EXISTS "PushSubscription_userId_revokedAt_createdAt_idx" ON "PushSubscription"("userId", "revokedAt", "createdAt");

-- Investment & InvestmentValuation
CREATE INDEX IF NOT EXISTS "Investment_userId_status_investmentType_idx" ON "Investment"("userId", "status", "investmentType");
CREATE INDEX IF NOT EXISTS "Investment_userId_status_name_idx" ON "Investment"("userId", "status", "name");
CREATE INDEX IF NOT EXISTS "InvestmentValuation_userId_investmentId_valuationDate_idx" ON "InvestmentValuation"("userId", "investmentId", "valuationDate");

-- Liability & LiabilityValuation
CREATE INDEX IF NOT EXISTS "Liability_userId_status_name_idx" ON "Liability"("userId", "status", "name");
CREATE INDEX IF NOT EXISTS "LiabilityValuation_userId_liabilityId_valuationDate_idx" ON "LiabilityValuation"("userId", "liabilityId", "valuationDate");
