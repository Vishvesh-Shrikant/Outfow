import { cache, Suspense } from "react"
import type { DashboardPeriod } from "@prisma/client"
import Link from "next/link"
import { Plus, Sparkles } from "lucide-react"
import { GroupedCashFlowChartCard } from "@/components/charts/financial-charts"
import { Plus, Sparkles } from "lucide-react"
import { GroupedCashFlowChartCard } from "@/components/charts/financial-charts"
import { MonthlyValuationModal } from "@/components/monthly-valuation-modal"
import { RecapPopupModal } from "@/components/recap-popup-modal"
import { Money } from "@/components/ui/money"
import { Money } from "@/components/ui/money"
import {
  Badge,
  Button,
  EmptyState,
  PageHeader,
  Section,
  SectionHeader,
  Skeleton,
} from "@/components/ui/primitives"
import { RankedCategoryList } from "@/components/ui/ranked-category-list"
import { ListRowsSkeleton } from "@/components/ui/skeletons"
  Badge,
  Button,
  EmptyState,
  PageHeader,
  Section,
  SectionHeader,
  Skeleton,
} from "@/components/ui/primitives"
import { RankedCategoryList } from "@/components/ui/ranked-category-list"
import { ListRowsSkeleton } from "@/components/ui/skeletons"
import { db } from "@/lib/db"
import { getLiquidAndLiabilityTotals } from "@/lib/services/accounts.service"
import {
  getUnifiedDashboardAnalytics,
  resolveAnalyticsDateRange,
} from "@/lib/services/analytics.service"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { listCreditCardsWithMetrics } from "@/lib/services/credit-cards.service"
import { getMonthlyValuationPopupData } from "@/lib/services/monthly-valuation.service"
import { getNetWorthWorkspace } from "@/lib/services/net-worth.service"
import { getDashboardRecapState } from "@/lib/services/recaps.service"
import { listDashboardCommitments } from "@/lib/services/recurring.service"
import { formatLocalDate } from "@/lib/timezone"
import { formatShortDueDate } from "@/lib/utils"
import { formatShortDueDate } from "@/lib/utils"

const getDashboardAnalyticsCached = cache(
  async (
    userId: string,
    timezone: string,
    presetQuery: string | undefined,
    customStart: string | undefined,
    customEnd: string | undefined,
    fallbackPreset: DashboardPeriod
  ) => {
    const resolvedRange = await resolveAnalyticsDateRange({
      userId,
      timezone,
      preset: presetQuery,
      customStart,
      customEnd,
      fallbackPreset,
    })

    const bundle = await getUnifiedDashboardAnalytics({
      userId,
      timezone,
      startDateStr: resolvedRange.startDateStr,
      endDateStr: resolvedRange.endDateStr,
    })

    return { resolvedRange, bundle }
  }
)

async function DashboardModalsAndBanner({
  userId,
  timezone,
  currency,
  remindersEnabled,
  forceValPopup,
}: {
  userId: string
  timezone: string
  currency: string
  remindersEnabled: boolean
  forceValPopup: boolean
}) {
  const [recapState, valPopup] = await Promise.all([
    getDashboardRecapState(userId, timezone, currency),
    getMonthlyValuationPopupData(userId, timezone, {
      remindersEnabled,
      forceLoad: forceValPopup,
    }),
  ])

  return (
    <>
      {recapState.unviewedRecap && !forceValPopup && (
        <RecapPopupModal
          recapId={recapState.unviewedRecap.id}
          monthKey={recapState.unviewedRecap.monthKey}
          revision={recapState.unviewedRecap.revision}
          snapshot={recapState.unviewedRecap.snapshot}
        />
      )}

      {valPopup && (!recapState.unviewedRecap || forceValPopup) && (
        <MonthlyValuationModal data={valPopup} autoOpen={true} />
      )}

      {recapState.recaps.length > 0 && !recapState.recaps[0].viewedAt && (
        <div className="rounded-[12px] bg-[var(--surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="flex items-center gap-2 text-[var(--text-secondary)]">
      {recapState.recaps.length > 0 && !recapState.recaps[0].viewedAt && (
        <div className="rounded-[12px] bg-[var(--surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="flex items-center gap-2 text-[var(--text-secondary)]">
            <Sparkles className="h-4 w-4 text-[var(--primary)] shrink-0" />
            <span>
              <strong className="text-[var(--text)]">{recapState.recaps[0].monthKey} recap</strong> is ready.
              <strong className="text-[var(--text)]">{recapState.recaps[0].monthKey} recap</strong> is ready.
            </span>
          </div>
          <Link
            href="/recaps"
            className="text-[13px] font-medium text-[var(--primary)] hover:underline no-underline"
          >
            View recap →
          </Link>
          <Link
            href="/recaps"
            className="text-[13px] font-medium text-[var(--primary)] hover:underline no-underline"
          >
            View recap →
          </Link>
        </div>
      )}
    </>
  )
}

async function HeroNetWorthSection({
  userId,
  timezone,
}: {
  userId: string
  timezone: string
}) {
  const [accountTotals, ccDash, nwDash] = await Promise.all([
    getLiquidAndLiabilityTotals(userId),
    listCreditCardsWithMetrics(userId, timezone),
    getNetWorthWorkspace(userId, timezone, { period: "LAST_3_MONTHS" }),
  ])

async function HeroNetWorthSection({
  userId,
  timezone,
}: {
  userId: string
  timezone: string
}) {
  const [accountTotals, ccDash, nwDash] = await Promise.all([
    getLiquidAndLiabilityTotals(userId),
    listCreditCardsWithMetrics(userId, timezone),
    getNetWorthWorkspace(userId, timezone, { period: "LAST_3_MONTHS" }),
  ])

  const isEstimated = nwDash.current.completenessStatus !== "COMPLETE"


  return (
    <div className="outflow-reveal rounded-[12px] bg-[var(--surface)] p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[13px] font-medium text-[var(--text-secondary)] m-0">Net worth</p>
          <div className="mt-1.5 flex items-baseline gap-2">
            <Money
              value={nwDash.current.netWorth}
              odometer
              className="text-3xl sm:text-4xl font-semibold tracking-tight"
            />
            {isEstimated && (
              <span className="text-xs text-[var(--muted)]">est.</span>
            )}
          </div>
        </div>
        <Link
          href="/net-worth"
          className="text-[13px] text-[var(--text-secondary)] hover:text-[var(--text)] no-underline"
        >
          Net worth →
        </Link>
      </div>

      <div className="pt-4 border-t border-[var(--border)] flex flex-wrap items-center gap-x-8 gap-y-3 text-sm">
        <div className="flex items-baseline gap-2">
          <span className="text-[13px] text-[var(--muted)]">Cash balance</span>
          <Money value={accountTotals.totalLiquidBalance} odometer className="font-medium" />
          <Link
            href="/accounts"
            className="text-xs text-[var(--muted)] hover:text-[var(--text)] no-underline ml-1"
          >
            Accounts →
          </Link>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-[13px] text-[var(--muted)]">Credit cards</span>
          <Money
            value={ccDash.totalOutstanding}
            tone={Number(ccDash.totalOutstanding) > 0 ? "debit" : "neutral"}
            className="font-medium"
          />
          <Link
            href="/credit-cards"
            className="text-xs text-[var(--muted)] hover:text-[var(--text)] no-underline ml-1"
          >
            Cards →
          </Link>
        </div>
      </div>
    </div>
  )
}

async function PeriodSummaryRow({
  userId,
  timezone,
  presetQuery,
  customStart,
  customEnd,
  fallbackPreset,
}: {
  userId: string
  timezone: string
  presetQuery?: string
  customStart?: string
  customEnd?: string
  fallbackPreset: DashboardPeriod
}) {
  const { resolvedRange, bundle } = await getDashboardAnalyticsCached(
    userId,
    timezone,
    presetQuery,
    customStart,
    customEnd,
    fallbackPreset
  )

  const { cashFlow } = bundle
  const { cashFlow } = bundle

  return (
    <Section className="outflow-reveal">
      <SectionHeader title={resolvedRange.label} />
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] border-t border-b border-[var(--border)]">
        <div className="py-4 sm:pr-6">
          <span className="text-[13px] text-[var(--muted)] block">Credit</span>
          <Money
            value={cashFlow.totalCredits}
            tone="credit"
            odometer
            className="text-2xl font-semibold mt-1 block"
          />
        </div>
        <div className="py-4 sm:px-6">
          <span className="text-[13px] text-[var(--muted)] block">Debit</span>
          <Money
            value={cashFlow.totalDebits}
            tone="debit"
            odometer
            className="text-2xl font-semibold mt-1 block"
          />
        </div>
        <div className="py-4 sm:pl-6">
          <span className="text-[13px] text-[var(--muted)] block">Net</span>
          <Money
            value={cashFlow.cashFlowDelta}
            signed
            tone="auto"
            odometer
            className="text-2xl font-semibold mt-1 block"
          />
        </div>
      </div>
    </Section>
  )
}

async function SpendingByCategorySection({
async function SpendingByCategorySection({
  userId,
  timezone,
  presetQuery,
  customStart,
  customEnd,
  fallbackPreset,
}: {
  userId: string
  timezone: string
  presetQuery?: string
  customStart?: string
  customEnd?: string
  fallbackPreset: DashboardPeriod
}) {
  const { bundle } = await getDashboardAnalyticsCached(
  const { bundle } = await getDashboardAnalyticsCached(
    userId,
    timezone,
    presetQuery,
    customStart,
    customEnd,
    fallbackPreset
  )

  const rows = bundle.categoryAnalytics.debits.items.map(item => ({
    id: item.categoryId,
    name: item.categoryName,
    amount: item.amountExact,
    percentage: item.percentage,
    subcategories: item.subcategories.map(sub => ({
      id: sub.subcategoryId,
      name: sub.subcategoryName,
      amount: sub.amountExact,
      percentage: sub.percentageOfCategory,
    })),
  }))
  const rows = bundle.categoryAnalytics.debits.items.map(item => ({
    id: item.categoryId,
    name: item.categoryName,
    amount: item.amountExact,
    percentage: item.percentage,
    subcategories: item.subcategories.map(sub => ({
      id: sub.subcategoryId,
      name: sub.subcategoryName,
      amount: sub.amountExact,
      percentage: sub.percentageOfCategory,
    })),
  }))

  return (
    <Section className="outflow-reveal">
      <SectionHeader
        title="Spending by category"
        actions={
          <Link
            href="/analytics"
            className="text-[13px] text-[var(--text-secondary)] hover:text-[var(--text)] no-underline"
          >
            View all →
          </Link>
        }
      />
      <RankedCategoryList
        items={rows}
        maxItems={5}
        emptyMessage="No spending in this period."
      />
    </Section>
  )
}

async function UpcomingBillsSection({
  userId,
  timezone,
}: {
  userId: string
  timezone: string
}) {
async function UpcomingBillsSection({
  userId,
  timezone,
}: {
  userId: string
  timezone: string
}) {
  const commitmentsData = await listDashboardCommitments(userId, timezone)
  const overdue = commitmentsData.items.filter(i => i.derivedState === "OVERDUE")
  const upcoming = commitmentsData.items.filter(i => i.derivedState !== "OVERDUE").slice(0, 5)
  const items = [...overdue, ...upcoming]
  const overdue = commitmentsData.items.filter(i => i.derivedState === "OVERDUE")
  const upcoming = commitmentsData.items.filter(i => i.derivedState !== "OVERDUE").slice(0, 5)
  const items = [...overdue, ...upcoming]

  return (
    <Section className="outflow-reveal">
      <SectionHeader
        title="Upcoming bills"
        actions={
          <Link
            href="/recurring"
            className="text-[13px] text-[var(--text-secondary)] hover:text-[var(--text)] no-underline"
          >
            View all →
          </Link>
        }
      />
      {items.length === 0 ? (
        <EmptyState
          message="No upcoming bills."
          action={
            <Button asChild variant="secondary" size="sm">
              <Link href="/recurring">Add schedule</Link>
            </Button>
          }
        />
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {items.map(occ => (
            <li
              key={occ.id}
              className="min-h-[48px] py-2.5 px-2 -mx-2 rounded-[8px] flex items-center justify-between gap-3 hover:bg-[var(--hover-bg)]"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-[var(--text)] truncate">
                    {occ.paymentName}
                  </span>
                  {occ.derivedState === "OVERDUE" && (
                    <Badge tone="debit">OVERDUE</Badge>
                  )}
                </div>
                <span className="text-xs text-[var(--muted)] block mt-0.5">
                  {formatShortDueDate(occ.dueStr)}
                </span>
              </div>
              <Money value={occ.expectedAmount} className="text-sm font-medium shrink-0" />
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

async function DashboardCashFlowSection({
  userId,
  timezone,
  presetQuery,
  customStart,
  customEnd,
  fallbackPreset,
}: {
  userId: string
  timezone: string
  presetQuery?: string
  customStart?: string
  customEnd?: string
  fallbackPreset: DashboardPeriod
}) {
  const { bundle } = await getDashboardAnalyticsCached(
    userId,
    timezone,
    presetQuery,
    customStart,
    customEnd,
    fallbackPreset
  )

  return (
    <div className="outflow-reveal">
      <GroupedCashFlowChartCard
        initialSeries={bundle.cashFlow.series}
        initialHasPartial={bundle.cashFlow.hasPartialMonths}
      />
    </div>
  )
}

async function RecentTransactionsSection({
  userId,
  timezone,
}: {
  userId: string
  timezone: string
}) {
async function RecentTransactionsSection({
  userId,
  timezone,
}: {
  userId: string
  timezone: string
}) {
  const recentTransactions = await db.transaction.findMany({
    where: { userId, voidedAt: null },
    orderBy: [{ transactionDate: "desc" }, { id: "desc" }],
    take: 8,
    select: {
      id: true,
      type: true,
      amount: true,
      description: true,
      fundName: true,
      transactionDate: true,
      account: { select: { name: true } },
      category: { select: { name: true } },
      category: { select: { name: true } },
      subcategory: { select: { name: true } },
    },
  })

  return (
    <Section className="outflow-reveal">
      <SectionHeader
        title="Recent transactions"
        actions={
          <Link
            href="/transactions"
            className="text-[13px] text-[var(--text-secondary)] hover:text-[var(--text)] no-underline"
          >
            View all →
          </Link>
        }
      />
      {recentTransactions.length === 0 ? (
        <EmptyState
          message="No transactions yet."
          action={
            <Button asChild size="sm">
              <Link href="/transactions?add=1">Add transaction</Link>
            </Button>
          }
        />
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {recentTransactions.map(tx => (
            <li
              key={tx.id}
              className="min-h-[48px] py-2.5 px-2 -mx-2 rounded-[8px] flex items-center justify-between gap-3 hover:bg-[var(--hover-bg)]"
            >
              <div className="min-w-0">
                <span className="text-sm font-medium text-[var(--text)] block truncate">
                  {tx.description || tx.fundName || tx.subcategory.name}
                </span>
                <span className="text-xs text-[var(--muted)] block mt-0.5 truncate">
                  {formatShortDueDate(formatLocalDate(tx.transactionDate, timezone))} ·{" "}
                  {tx.category.name} · {tx.account.name}
                </span>
              </div>
              <Money
                value={tx.type === "CREDIT" ? tx.amount : `-${tx.amount}`}
                signed
                tone={tx.type === "CREDIT" ? "credit" : "debit"}
                className="text-sm font-medium shrink-0"
              />
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams
  const activePreset = (query.period || ctx.preferences.defaultDashboardPeriod).toUpperCase()

  return (
    <div className="space-y-10">
      <PageHeader
        title="Dashboard"
        actions={
          <>
            <div className="inline-flex items-center rounded-[8px] bg-[var(--surface)] p-1 border border-[var(--border)]">
              {(
                [
                  ["LAST_3_MONTHS", "3M"],
                  ["LAST_6_MONTHS", "6M"],
                  ["LAST_12_MONTHS", "12M"],
                  ["ALL_TIME", "All"],
                ] as const
              ).map(([val, label]) => {
                const active = activePreset === val
                return (
                  <Link
                    key={val}
                    href={`/?period=${val}`}
                    className={`rounded-[6px] px-2.5 py-1 text-xs font-medium no-underline transition-colors ${
                      active
                        ? "bg-[var(--surface-elevated)] text-[var(--text)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text)]"
                    }`}
                  >
                    {label}
                  </Link>
                )
              })}
            </div>
            <Button asChild size="sm">
              <Link href="/transactions?add=1">
                <Plus className="h-4 w-4" />
                Add
              </Link>
            </Button>
          </>
        }
      />
    <div className="space-y-10">
      <PageHeader
        title="Dashboard"
        actions={
          <>
            <div className="inline-flex items-center rounded-[8px] bg-[var(--surface)] p-1 border border-[var(--border)]">
              {(
                [
                  ["LAST_3_MONTHS", "3M"],
                  ["LAST_6_MONTHS", "6M"],
                  ["LAST_12_MONTHS", "12M"],
                  ["ALL_TIME", "All"],
                ] as const
              ).map(([val, label]) => {
                const active = activePreset === val
                return (
                  <Link
                    key={val}
                    href={`/?period=${val}`}
                    className={`rounded-[6px] px-2.5 py-1 text-xs font-medium no-underline transition-colors ${
                      active
                        ? "bg-[var(--surface-elevated)] text-[var(--text)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text)]"
                    }`}
                  >
                    {label}
                  </Link>
                )
              })}
            </div>
            <Button asChild size="sm">
              <Link href="/transactions?add=1">
                <Plus className="h-4 w-4" />
                Add
              </Link>
            </Button>
          </>
        }
      />

      <Suspense fallback={null}>
        <DashboardModalsAndBanner
          userId={ctx.userId}
          timezone={ctx.timezone}
          currency={ctx.currency}
          remindersEnabled={ctx.preferences.investmentValuationReminders}
          forceValPopup={query.valPopup === "1"}
        />
      </Suspense>

      {/* 1. Hero Net Worth */}
      <Suspense
        fallback={
          <div className="rounded-[12px] bg-[var(--surface)] p-6 space-y-4">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-10 w-52" />
            <Skeleton className="h-4 w-80" />
          </div>
        }
      >
        <HeroNetWorthSection userId={ctx.userId} timezone={ctx.timezone} />
      </Suspense>

      {/* 2. Period Summary (3 numbers in one row separated by thin dividers) */}
      <Suspense
        fallback={
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 py-4 border-t border-b border-[var(--border)]">
            <Skeleton className="h-12 w-36" />
            <Skeleton className="h-12 w-36" />
            <Skeleton className="h-12 w-36" />
          </div>
        }
      >
        <PeriodSummaryRow
      {/* 1. Hero Net Worth */}
      <Suspense
        fallback={
          <div className="rounded-[12px] bg-[var(--surface)] p-6 space-y-4">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-10 w-52" />
            <Skeleton className="h-4 w-80" />
          </div>
        }
      >
        <HeroNetWorthSection userId={ctx.userId} timezone={ctx.timezone} />
      </Suspense>

      {/* 2. Period Summary (3 numbers in one row separated by thin dividers) */}
      <Suspense
        fallback={
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 py-4 border-t border-b border-[var(--border)]">
            <Skeleton className="h-12 w-36" />
            <Skeleton className="h-12 w-36" />
            <Skeleton className="h-12 w-36" />
          </div>
        }
      >
        <PeriodSummaryRow
          userId={ctx.userId}
          timezone={ctx.timezone}
          presetQuery={query.period}
          customStart={query.startDate}
          customEnd={query.endDate}
          fallbackPreset={ctx.preferences.defaultDashboardPeriod}
        />
      </Suspense>

      {/* 3. Two columns: Spending by category & Upcoming bills */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
        <Suspense fallback={<ListRowsSkeleton rows={5} />}>
          <SpendingByCategorySection
            userId={ctx.userId}
            timezone={ctx.timezone}
            presetQuery={query.period}
            customStart={query.startDate}
            customEnd={query.endDate}
            fallbackPreset={ctx.preferences.defaultDashboardPeriod}
          />
      {/* 3. Two columns: Spending by category & Upcoming bills */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
        <Suspense fallback={<ListRowsSkeleton rows={5} />}>
          <SpendingByCategorySection
            userId={ctx.userId}
            timezone={ctx.timezone}
            presetQuery={query.period}
            customStart={query.startDate}
            customEnd={query.endDate}
            fallbackPreset={ctx.preferences.defaultDashboardPeriod}
          />
        </Suspense>

        <Suspense fallback={<ListRowsSkeleton rows={5} />}>
          <UpcomingBillsSection userId={ctx.userId} timezone={ctx.timezone} />

        <Suspense fallback={<ListRowsSkeleton rows={5} />}>
          <UpcomingBillsSection userId={ctx.userId} timezone={ctx.timezone} />
        </Suspense>
      </div>

      {/* 4. Cash Flow Bar Chart */}
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <DashboardCashFlowSection
      {/* 4. Cash Flow Bar Chart */}
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <DashboardCashFlowSection
          userId={ctx.userId}
          timezone={ctx.timezone}
          presetQuery={query.period}
          customStart={query.startDate}
          customEnd={query.endDate}
          fallbackPreset={ctx.preferences.defaultDashboardPeriod}
        />
      </Suspense>

      {/* 5. Recent Transactions */}
      <Suspense fallback={<ListRowsSkeleton rows={6} />}>
        <RecentTransactionsSection userId={ctx.userId} timezone={ctx.timezone} />
      </Suspense>
      {/* 5. Recent Transactions */}
      <Suspense fallback={<ListRowsSkeleton rows={6} />}>
        <RecentTransactionsSection userId={ctx.userId} timezone={ctx.timezone} />
      </Suspense>
    </div>
  )
}
