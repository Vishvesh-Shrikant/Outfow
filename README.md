# Outflow

A full-stack, responsive **Personal Finance, Investment Valuation & Net Worth Tracker PWA** built with Next.js App Router, TypeScript, Tailwind CSS, Prisma 7, PostgreSQL, Recharts, Auth.js, Zod, and Web Push (VAPID).

For a complete breakdown of all user-facing capabilities, see [features.md](./features.md).

---

## Tech Stack

- **Framework**: Next.js 16 (App Router, Server Actions, Turbopack), React 19, TypeScript 5.9
- **Database & ORM**: PostgreSQL 15+, Prisma 7 (`@prisma/adapter-pg` + `pg`)
- **Authentication**: Auth.js (`next-auth` v5 beta) with Credentials provider & revocable PostgreSQL sessions
- **UI & Charts**: Tailwind CSS 4, Radix UI primitives (`dialog`, `tabs`, `slot`), Lucide icons, Recharts 3
- **Validation & Notifications**: Zod 4, `web-push` (VAPID)

---

## Project Structure

```text
app/
  (app)/                  # Authenticated App Router pages
    page.tsx              # Dashboard
    accounts/             # Accounts list & [id] detail/reconciliation
    analytics/            # Hybrid category & cash-flow analytics
    categories/           # Category & subcategory management
    credit-cards/         # Credit card liability, statements & repayments
    investments/          # Portfolio overview, valuations & [id] history/withdrawals
    net-worth/            # Net worth snapshots, trends & manual liabilities
    recaps/               # Monthly financial recaps (plus /recap redirect)
    recurring/            # Recurring payments & linked SIP autopays
    settings/             # Profile, preferences, push devices & sessions
    transactions/         # Unified transaction ledger, transfers & audit trail
  api/                    # Route handlers (auth, analytics, cron, export, push, transactions)
  actions.ts              # Server Actions for all mutations
  globals.css             # Theme tokens, uniform form styles & animations
components/               # Shared UI primitives, AppShell, charts & modals
lib/
  classification.ts       # Centralised TransactionClassification semantics
  db.ts                   # PrismaPg pooled client singleton
  idempotency.ts          # Serializable mutation wrapper + idempotency store
  recurrence-math.ts      # Month-end clamped recurrence date engine
  timezone.ts             # User-timezone calendar & hybrid range utilities
  services/               # Domain services (accounts, analytics, auth, categories,
                          # credit-cards, investment-activity, investments, liabilities,
                          # monthly-valuation, net-worth, notifications, recaps,
                          # reconciliation, recurring, scheduler, transactions, transfers)
prisma/
  schema.prisma           # Complete relational schema
  migrations/             # Incremental SQL migrations (0001 through 0008)
public/                   # PWA service worker (sw.js) & brand assets
.github/workflows/        # Hourly cron trigger calling /api/cron
```

---

## Environment Variables

Create a `.env` file in the project root with:

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL pooled connection string used by Prisma Client at runtime |
| `DIRECT_URL` | Yes | Direct PostgreSQL connection string used by `prisma migrate deploy` |
| `AUTH_SECRET` | Yes | Random 32+ byte secret for Auth.js session signing |
| `CRON_SECRET` | Yes | Bearer token protecting `GET /api/cron` |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Optional | Web Push VAPID public key (`npx web-push generate-vapid-keys`) |
| `VAPID_PRIVATE_KEY` | Optional | Web Push VAPID private key |
| `VAPID_SUBJECT` | Optional | Contact URI for VAPID (e.g. `mailto:you@example.com`) |

---

## Local Setup & Commands

```powershell
# 1. Install dependencies
npm install

# 2. Validate schema, deploy migrations, and generate Prisma Client
npm run db:validate
npm run db:deploy
npm run db:generate

# 3. Run development server
npm run dev
```

Open `http://localhost:3000/login` to register an account (which seeds starter categories and subcategories automatically).

### Available Scripts

```powershell
npm run dev          # Start Next.js development server
npm run check        # Run strict TypeScript type-checking (tsc --noEmit)
npm run build        # Generate Prisma Client and create production build
npm run start        # Start production server
npm run db:validate  # Validate prisma/schema.prisma
npm run db:deploy    # Apply pending PostgreSQL migrations
npm run db:generate  # Regenerate @prisma/client
```

---

## Database & Financial Architecture

### Single Ledger & Exact Precision
- All actual money movements live in the single `Transaction` table (`DECIMAL(14,2)`), paired with Prisma `Decimal` arithmetic on the server—JavaScript floating-point math is never used for authoritative monetary calculations.
- All multi-record financial mutations run inside `Serializable` transactions with idempotency protection (`lib/idempotency.ts`) and optimistic locking (`Transaction.version`).

### Financial Classification Semantics (`lib/classification.ts`)

| Classification | Account Balance | Recognised Income | Recognised Expense | Liquid Cash-Flow |
|---|---|---|---|---|
| `INCOME` | +Credit | Yes | No | Yes (liquid account) |
| `EXPENSE` | −Debit | No | Yes | Yes (liquid account) |
| `EXPENSE_REFUND` | +Credit | No | Reduces expense | Yes (liquid account) |
| `INVESTMENT_CONTRIBUTION` | −Debit | No | Separate | Yes (liquid account) |
| `INVESTMENT_REDEMPTION` | +Credit | No | No | Yes (liquid account) |
| `INTERNAL_TRANSFER` | Both legs | No | No | Net 0 if both liquid |
| `CREDIT_CARD_REPAYMENT` | Bank −, Card + | No | No | Bank outflow (−) |
| `BALANCE_ADJUSTMENT` | +Credit / −Debit | No | No | No |

### Key PostgreSQL Triggers & Constraints (`prisma/migrations/`)
- `outflow_transaction_guard()`: Enforces voided-row immutability, monotonic `version` increments, and prevents editing/voiding `TRANSFER` legs outside atomic transfer mutations.
- `outflow_transaction_summary()`: Maintains `MonthlyFinancialSummary` aggregates grouped by `(userId, monthStart, classification, type, categoryId, subcategoryId, accountId)`.
- `outflow_transaction_account_balance()`: Atomically updates `FinancialAccount.currentBalance` respecting `openingBalanceDate` and deterministic lock ordering.
- `outflow_transaction_reconciliation_flag()`: Marks prior `RECONCILED` / `ADJUSTED` snapshots as `NEEDS_REVIEW` when backdated transactions alter historical balances.
- Rebuild & diagnostic routines: `outflow_rebuild_summaries(userId)`, `outflow_reconcile_summaries(userId)`, `outflow_rebuild_account_balances(userId)`, `outflow_reconcile_account_balances(userId)`.
- Partial unique indexes enforce at most one live transaction per `PaymentOccurrence` and at most one unresolved contribution-driven `InvestmentValuationReminder` per `Investment`.

---

## Deployment & Cron Scheduling

1. Configure all required environment variables in your hosting provider (e.g., Vercel).
2. Run database migrations against production before or during release:
   ```bash
   npm run db:deploy
   ```
3. Build and deploy:
   ```bash
   npm run build
   npm run start
   ```
4. **Scheduled Jobs**:
   - `vercel.json` schedules `/api/cron` daily (`0 3 * * *` UTC).
   - `.github/workflows/cron.yml` triggers `GET ${APP_URL}/api/cron` hourly with `Authorization: Bearer ${CRON_SECRET}` (set `APP_URL` and `CRON_SECRET` as GitHub Actions secrets).

### Backup & Rollback
Take a logical backup before applying new migrations:
```bash
pg_dump "$DIRECT_URL" --format=custom --file=outflow_backup.dump
```
Restore if needed:
```bash
pg_restore --clean --if-exists --dbname="$DIRECT_URL" outflow_backup.dump
```
