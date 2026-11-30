-- Convert any existing CREDIT_CARD accounts to CURRENT before narrowing the enum
UPDATE "FinancialAccount" SET "type" = 'CURRENT' WHERE "type" = 'CREDIT_CARD';

CREATE TYPE "FinancialAccountType_new" AS ENUM ('SAVINGS', 'CURRENT', 'CASH', 'WALLET', 'INVESTMENT');
ALTER TABLE "FinancialAccount"
  ALTER COLUMN "type" TYPE "FinancialAccountType_new"
  USING ("type"::text::"FinancialAccountType_new");
DROP TYPE "FinancialAccountType";
ALTER TYPE "FinancialAccountType_new" RENAME TO "FinancialAccountType";
