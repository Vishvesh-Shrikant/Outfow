import { cache, Suspense } from "react"
import type { DashboardPeriod } from "@prisma/client"
import Link from "next/link"
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  Plus,
  Sparkles,
} from "lucide-react"
import {
  CategoryOverviewChartCard,
  GroupedCashFlowChartCard,
  MonthlyDeltaLineChartCard,
} from "@/components/charts/financial-charts"
import { MonthlyValuationModal } from "@/components/monthly-valuation-modal"
import { RecapPopupModal } from "@/components/recap-popup-modal"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import {
  ChartCardSkeleton,
  ListCardSkeleton,
  MetricGridSkeleton,
  SingleMetricCardSkeleton,
} from "@/components/ui/skeletons"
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
import { formatINR, formatShortDueDate, type ComparisonMetric } from "@/lib/utils"

function formatComparisonNote(label: string, m: ComparisonMetric): string {
  const diffFormatted = formatINR(m.absoluteDiff, { signed: true })
  if (m.percentChange !== null) {
    const sign = Number(m.percentChange) > 0 ? "+" : ""
    return `${diffFormatted} (${sign}${m.percentChange}%) vs ${label}`
  }
  if (m.note === "zero_baseline") return `${diffFormatted} vs ${label} (₹0 baseline)`
  return `${diffFormatted} vs ${label}`
}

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

      {recapState.recaps.length > 0 && (
        <div className="rounded-xl border border-[var(--primary)]/30 bg-[var(--primary)]/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--primary)] shrink-0" />
            <span>
              <strong>{recapState.recaps[0].monthKey} Monthly Recap</strong> is available (Credits{" "}
              {formatINR(recapState.recaps[0].snapshot.totalCredits)} · Debits{" "}
              {formatINR(recapState.recaps[0].snapshot.totalDebits)}).
            </span>
          </div>
          <Button asChild variant="secondary" size="sm">
            <Link href="/recaps">View Recaps →</Link>
          </Button>
        </div>
      )}
    </>
  )
}

async function LiquidBalanceCard({ userId }: { userId: string }) {
  const accountTotals = await getLiquidAndLiabilityTotals(userId)
  return (
    <Card>
      <CardHeader className="pb-1">
        <CardDescription>Cash balance</CardDescription>
        <CardTitle className="text-lg font-bold">
          {formatINR(accountTotals.totalLiquidBalance)}
        </CardTitle>
      </CardHeader>
      <CardContent className="text-[11px] text-[var(--muted)]">
        Across active liquid accounts ·{" "}
        <Link href="/accounts" className="text-[var(--primary)] hover:underline">
          Accounts →
        </Link>
      </CardContent>
    </Card>
  )
}

async function CreditCardSummaryCard({ userId, timezone }: { userId: string; timezone: string }) {
  const ccDash = await listCreditCardsWithMetrics(userId, timezone)
  return (
    <Card>
      <CardHeader className="pb-1">
        <CardDescription>Credit Card Outstanding</CardDescription>
        <CardTitle className="text-lg font-bold text-[var(--debit)]">
          {formatINR(ccDash.totalOutstanding)}
        </CardTitle>
      </CardHeader>
      <CardContent className="text-[11px] text-[var(--muted)]">
        Billed unpaid: <strong className="text-[var(--text)]">{formatINR(ccDash.totalUpcomingDue)}</strong> ·{" "}
        <Link href="/credit-cards" className="text-[var(--primary)] hover:underline">
          Cards →
        </Link>
      </CardContent>
    </Card>
  )
}

async function NetWorthSummaryCard({ userId, timezone }: { userId: string; timezone: string }) {
  const nwDash = await getNetWorthWorkspace(userId, timezone, { period: "LAST_3_MONTHS" })
  const isEstimated = nwDash.current.completenessStatus !== "COMPLETE"
  return (
    <Card>
      <CardHeader className="pb-1">
        <CardDescription>Net worth</CardDescription>
        <CardTitle className="text-2xl font-bold flex items-baseline gap-1.5">
          <span>{formatINR(nwDash.current.netWorth)}</span>
          {isEstimated && <span className="text-xs font-normal text-[var(--muted)]">est.</span>}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
        <span className="truncate">
          Investments <strong className="text-[var(--text)]">{formatINR(nwDash.current.investmentAssets)}</strong> ·{" "}
          Liabilities <strong className="text-[var(--debit)]">{formatINR(nwDash.current.totalLiabilities)}</strong>
        </span>
        <Link href="/net-worth" className="text-[var(--primary)] hover:underline whitespace-nowrap shrink-0">
          Net Worth →
        </Link>
      </CardContent>
    </Card>
  )
}

async function DashboardMetricsSection({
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

  const { cashFlow, comparisons } = bundle
  const deltaIsNeg = cashFlow.cashFlowDelta.startsWith("-")

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <Card>
        <CardHeader className="pb-2">
          <CardDescription>Recognised Income ({resolvedRange.label})</CardDescription>
          <CardTitle className="text-2xl font-bold tabular-nums text-[var(--credit)] flex items-center gap-1.5">
            <ArrowDownLeft className="h-5 w-5" aria-hidden="true" />
            {formatINR(cashFlow.totalCredits)}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-[11px] text-[var(--muted)]">
          <p className="m-0">{formatComparisonNote("prev month", comparisons.credits.vsPrevMonth)}</p>
          <p className="m-0">{formatComparisonNote("prev 3M avg", comparisons.credits.vsPrev3Avg)}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardDescription>Recognised Expenditure ({resolvedRange.label})</CardDescription>
          <CardTitle className="text-2xl font-bold tabular-nums text-[var(--debit)] flex items-center gap-1.5">
            <ArrowUpRight className="h-5 w-5" aria-hidden="true" />
            {formatINR(cashFlow.totalDebits)}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-[11px] text-[var(--muted)]">
          <p className="m-0">{formatComparisonNote("prev month", comparisons.debits.vsPrevMonth)}</p>
          <p className="m-0">{formatComparisonNote("prev 3M avg", comparisons.debits.vsPrev3Avg)}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardDescription>Income–Expenditure Delta</CardDescription>
          <CardTitle
            className={`text-2xl font-bold tabular-nums ${
              deltaIsNeg ? "text-[var(--debit)]" : "text-[var(--delta)]"
            }`}
          >
            {formatINR(cashFlow.cashFlowDelta, { signed: true })}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-[11px] text-[var(--muted)]">
          <p className="m-0">{formatComparisonNote("prev month", comparisons.delta.vsPrevMonth)}</p>
          <p className="m-0">
            Avg/mo: <strong>{formatINR(cashFlow.averageMonthlyDelta, { signed: true })}</strong>
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardDescription>Liquid Cash-Flow Delta ({resolvedRange.label})</CardDescription>
          <CardTitle
            className={`text-2xl font-bold tabular-nums ${
              cashFlow.liquidCashFlowDelta.startsWith("-")
                ? "text-[var(--debit)]"
                : "text-[var(--primary)]"
            }`}
          >
            {formatINR(cashFlow.liquidCashFlowDelta, { signed: true })}
          </CardTitle>
        </CardHeader>
        <CardContent className="text-[11px] text-[var(--muted)]">
          <p className="m-0">
            Inflows {formatINR(cashFlow.liquidInflows)} · Outflows {formatINR(cashFlow.liquidOutflows)} (excludes card purchases until repaid &amp; balance adjustments).
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

async function DashboardChartsSection({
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

  const { cashFlow, categoryAnalytics } = bundle

  return (
    <div className="space-y-6">
      <GroupedCashFlowChartCard
        initialPreset={resolvedRange.preset}
        initialStart={resolvedRange.startDateStr}
        initialEnd={resolvedRange.endDateStr}
        initialSeries={cashFlow.series}
        initialHasPartial={cashFlow.hasPartialMonths}
      />

      <MonthlyDeltaLineChartCard
        initialPreset={resolvedRange.preset}
        initialStart={resolvedRange.startDateStr}
        initialEnd={resolvedRange.endDateStr}
        initialSeries={cashFlow.series}
        initialAverageNumber={cashFlow.averageMonthlyDeltaNumber}
        initialAverageExact={cashFlow.averageMonthlyDelta}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <CategoryOverviewChartCard
          direction="DEBIT"
          initialPreset={resolvedRange.preset}
          initialStart={resolvedRange.startDateStr}
          initialEnd={resolvedRange.endDateStr}
          initialTotalExact={categoryAnalytics.debits.totalExact}
          initialItems={categoryAnalytics.debits.items}
        />
        <CategoryOverviewChartCard
          direction="CREDIT"
          initialPreset={resolvedRange.preset}
          initialStart={resolvedRange.startDateStr}
          initialEnd={resolvedRange.endDateStr}
          initialTotalExact={categoryAnalytics.credits.totalExact}
          initialItems={categoryAnalytics.credits.items}
        />
      </div>
    </div>
  )
}

async function CommitmentsCard({ userId, timezone }: { userId: string; timezone: string }) {
  const commitmentsData = await listDashboardCommitments(userId, timezone)
  const commitments = commitmentsData.items.slice(0, 7)

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-[var(--primary)]" />
            Upcoming &amp; Overdue Commitments
          </CardTitle>
          <CardDescription>
            {commitmentsData.overdueCount > 0
              ? `${commitmentsData.overdueCount} overdue payment(s) need attention.`
              : "Upcoming recurring payments."}
          </CardDescription>
        </div>
        <Button asChild variant="secondary" size="sm">
          <Link href="/recurring">Manage →</Link>
        </Button>
      </CardHeader>
      <CardContent>
        {commitments.length === 0 ? (
          <p className="py-6 text-center text-xs text-[var(--muted)]">
            No pending recurring commitments.{" "}
            <Link href="/recurring" className="text-[var(--primary)] underline">
              Add a schedule
            </Link>
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)] text-xs">
            {commitments.map(occ => (
              <li key={occ.id} className="py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold truncate">{occ.paymentName}</span>
                    {occ.derivedState === "OVERDUE" && (
                      <Badge tone="debit">
                        <AlertTriangle className="h-3 w-3" />
                        OVERDUE
                      </Badge>
                    )}
                  </div>
                  <span className="text-[var(--muted)] block">
                    {formatShortDueDate(occ.dueStr)}
                  </span>
                </div>
                <strong className="tabular-nums shrink-0">{formatINR(occ.expectedAmount)}</strong>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

async function RecentTransactionsCard({ userId, timezone }: { userId: string; timezone: string }) {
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
      category: { select: { name: true, color: true, excludeFromCashFlow: true } },
      subcategory: { select: { name: true } },
    },
  })

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle>Recent Transactions</CardTitle>
          <CardDescription>Latest entries across your accounts.</CardDescription>
        </div>
        <Button asChild variant="secondary" size="sm">
          <Link href="/transactions">Ledger →</Link>
        </Button>
      </CardHeader>
      <CardContent>
        {recentTransactions.length === 0 ? (
          <p className="py-6 text-center text-xs text-[var(--muted)]">
            No transactions recorded yet.{" "}
            <Link href="/transactions" className="text-[var(--primary)] underline">
              Add your first transaction
            </Link>
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)] text-xs">
            {recentTransactions.map(tx => (
              <li key={tx.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <span className="font-medium">
                    {tx.description || tx.fundName || tx.subcategory.name}
                  </span>
                  <span className="text-[var(--muted)] block">
                    {formatLocalDate(tx.transactionDate, timezone)} · {tx.account.name} ·{" "}
                    {tx.category.name}
                  </span>
                </div>
                <strong
                  className={`tabular-nums ${
                    tx.type === "CREDIT" ? "text-[var(--credit)]" : "text-[var(--debit)]"
                  }`}
                >
                  {tx.type === "CREDIT" ? "+" : "−"}
                  {formatINR(tx.amount)}
                </strong>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams
  const personName = ctx.name?.trim() || ctx.email?.split("@")[0] || null
  const activePreset = (query.period || ctx.preferences.defaultDashboardPeriod).toUpperCase()

  return (
    <div className="space-y-6">
      {/* Header + Global Dashboard Period Selector */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {personName ? `${personName}'s Dashboard` : "Financial Dashboard"}
          </h1>
          <p className="text-sm text-[var(--muted)] mt-1">
            Cash-flow analytics, balances, and upcoming commitments.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["LAST_3_MONTHS", "3M"],
              ["LAST_6_MONTHS", "6M"],
              ["LAST_12_MONTHS", "12M"],
              ["ALL_TIME", "All Time"],
            ] as const
          ).map(([val, label]) => (
            <Button
              key={val}
              asChild
              size="sm"
              variant={activePreset === val ? "default" : "secondary"}
            >
              <Link href={`/?period=${val}`}>{label}</Link>
            </Button>
          ))}
          <Button asChild size="sm">
            <Link href="/transactions">
              <Plus className="h-4 w-4" />
              Record Txn
            </Link>
          </Button>
        </div>
      </div>

      <Suspense fallback={null}>
        <DashboardModalsAndBanner
          userId={ctx.userId}
          timezone={ctx.timezone}
          currency={ctx.currency}
          remindersEnabled={ctx.preferences.investmentValuationReminders}
          forceValPopup={query.valPopup === "1"}
        />
      </Suspense>

      <Suspense fallback={<MetricGridSkeleton count={4} />}>
        <DashboardMetricsSection
          userId={ctx.userId}
          timezone={ctx.timezone}
          presetQuery={query.period}
          customStart={query.startDate}
          customEnd={query.endDate}
          fallbackPreset={ctx.preferences.defaultDashboardPeriod}
        />
      </Suspense>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 tabular-nums">
        <Suspense fallback={<SingleMetricCardSkeleton />}>
          <LiquidBalanceCard userId={ctx.userId} />
        </Suspense>
        <Suspense fallback={<SingleMetricCardSkeleton />}>
          <CreditCardSummaryCard userId={ctx.userId} timezone={ctx.timezone} />
        </Suspense>
        <Suspense fallback={<SingleMetricCardSkeleton />}>
          <NetWorthSummaryCard userId={ctx.userId} timezone={ctx.timezone} />
        </Suspense>
      </div>

      <Suspense fallback={<ChartCardSkeleton />}>
        <DashboardChartsSection
          userId={ctx.userId}
          timezone={ctx.timezone}
          presetQuery={query.period}
          customStart={query.startDate}
          customEnd={query.endDate}
          fallbackPreset={ctx.preferences.defaultDashboardPeriod}
        />
      </Suspense>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Suspense fallback={<ListCardSkeleton rows={5} />}>
          <CommitmentsCard userId={ctx.userId} timezone={ctx.timezone} />
        </Suspense>
        <Suspense fallback={<ListCardSkeleton rows={5} />}>
          <RecentTransactionsCard userId={ctx.userId} timezone={ctx.timezone} />
        </Suspense>
      </div>
    </div>
  )
}
