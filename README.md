# outflow

A production-oriented, responsive **Personal Finance Tracker PWA** built with Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui primitives, Recharts, Auth.js, Zod, Web Push (VAPID), and PostgreSQL + Prisma 6.

See [docs/database-architecture.md](./docs/database-architecture.md) for the complete Entity Relationship Diagram, composite ownership constraints, partial/expression index matrix, PostgreSQL triggers, hybrid analytics engine, and disaster recovery strategy.

## Quick Start

1. Copy `.env.example` to `.env` and configure `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `CRON_SECRET`, and optional VAPID keys (`npx web-push generate-vapid-keys`).
2. Validate and deploy the PostgreSQL schema & triggers:
   ```powershell
   npm install
   npm run db:validate
   npm run db:deploy
   npm run db:generate
   ```
3. Run the development server:
   ```powershell
   npm run dev
   ```
4. Open `http://localhost:3000/login` to create an account (which automatically seeds the 12 default categories & subcategories, including **Investments** and **Transfers & Settlements**).

## Verification & Tests

```powershell
npm run check      # TypeScript strict type-checking (tsc --noEmit)
npm test           # Automated recurrence math + PGlite PostgreSQL migration/trigger/isolation tests
npm run build      # Next.js production build
```

## Implemented Modules

- **Auth & Sessions (`auth.ts`, `lib/services/auth.service.ts`)**: Auth.js credentials login/registration, persistent revocable multi-device PostgreSQL `Session` records, user timezone (default `Asia/Kolkata`) & preferences, and confirmation-gated atomic account purge.
- **Accounts (`app/accounts/page.tsx`)**: Create, edit, archive/restore `SAVINGS`, `CURRENT`, `CREDIT_CARD`, `CASH`, `WALLET`, and `INVESTMENT` accounts with recorded cash-flow summaries.
- **Categories & Subcategories (`app/categories/page.tsx`)**: Customisable hierarchy, colour/icon tags, direction enforcement (`DEBIT`, `CREDIT`, `BOTH`), `requiresFundName`, and `excludeFromCashFlow` for internal transfers & credit-card bill settlements.
- **Transactions & Audit History (`app/transactions/page.tsx`)**: Combined server-side filters, date & amount sorting with composite keyset pagination, optimistic version locking, idempotency protection, void reconciliation, and immutable versioned audit trail inspection.
- **Dashboard & Category Analytics (`app/page.tsx`, `app/analytics/page.tsx`)**: Hybrid analytics engine combining `MonthlyFinancialSummary` (complete months) + raw `Transaction` SQL (partial months), independent Recharts range controls (`3M`/`6M`/`12M`/`All`/`Custom`), grouped cash-flow bars, delta + average reference lines, category pies, multi-category trends, and subcategory drill-downs.
- **Recurring Commitments & Occurrences (`app/recurring/page.tsx`)**: Month-end anchor clamping (`recurrenceAnchor`), pause (muting reminders & blocking payments), resume (with optional altered autopay date), permanent cancellation, skip, and idempotent manual payment confirmation with custom actual amount & date.
- **Investments (`app/investments/page.tsx`)**: External MFCentral integration, pending SIP commitments, fund-wise filtering, and exact PostgreSQL `Decimal` period contribution totals.
- **Monthly Recaps (`app/recaps/page.tsx`)**: Automatic unviewed recap popup on Dashboard, persistent `viewedAt` state, missed-cron recovery, and automatic snapshot revisioning on backdated edits.
- **PWA, Web Push & Scheduler (`public/sw.js`, `app/pwa.tsx`, `app/api/cron/route.ts`)**: Standalone iPhone/Desktop PWA manifest, offline banner & fallback, iOS push subscription recovery, worker-leased Web Push delivery with exponential backoff & 404/410 auto-revocation, and `CRON_SECRET`-protected batch processing.
