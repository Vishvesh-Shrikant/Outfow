import { Suspense } from "react"
import Link from "next/link"
import { InvestmentType } from "@prisma/client"
import { AlertTriangle, Archive, ArchiveRestore, Edit3, ExternalLink, Plus, TrendingUp } from "lucide-react"
import {
  linkInvestmentContributionAction,
  saveInvestmentAction,
  saveTransaction,
  transitionInvestmentAction,
  updateInvestmentValuationAction,
} from "@/app/actions"
import {
  PortfolioAllocationDonutChart,
  PortfolioHistoryLineChart,
} from "@/components/charts/wealth-charts"
import { IdempotencyInput } from "@/components/idempotency-input"
import { MonthlyValuationModal } from "@/components/monthly-valuation-modal"
import { StatusBanner } from "@/components/status-banner"
import { Money } from "@/components/ui/money"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader, Section, SectionHeader } from "@/components/ui/primitives"
import { Money } from "@/components/ui/money"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader, Section, SectionHeader } from "@/components/ui/primitives"
import { ChartCardSkeleton, FormCardSkeleton, ListCardSkeleton, MetricGridSkeleton } from "@/components/ui/skeletons"
import { db } from "@/lib/db"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import {
  getInvestmentsPortfolioWorkspace,
  INVESTMENT_TYPE_LABELS,
} from "@/lib/services/investments.service"
import { getMonthlyValuationPopupData } from "@/lib/services/monthly-valuation.service"
import { catchUpUserRecurringSchedules } from "@/lib/services/recurring.service"
import { queryTransactionsPage } from "@/lib/services/transactions.service"
import { formatLocalDate, fromDbDate, localToday } from "@/lib/timezone"
import { formatINR, formatShortDueDate } from "@/lib/utils"

async function MonthlyValuationHeaderTrigger({
  userId,
  timezone,
}: {
  userId: string
  timezone: string
}) {
  const popupData = await getMonthlyValuationPopupData(userId, timezone, { forceLoad: true })
  if (!popupData) return null
  return (
    <MonthlyValuationModal
      data={popupData}
      autoOpen={false}
      triggerLabel="Monthly Valuation Update"
    />
  )
}

async function MonthlyValuationHeaderTrigger({
  userId,
  timezone,
}: {
  userId: string
  timezone: string
}) {
  const popupData = await getMonthlyValuationPopupData(userId, timezone, { forceLoad: true })
  if (!popupData) return null
  return (
    <MonthlyValuationModal
      data={popupData}
      autoOpen={false}
      triggerLabel="Monthly Valuation Update"
    />
  )
}

async function InvestmentsPortfolioSection({
  userId,
  timezone,
  query,
}: {
  userId: string
  timezone: string
  query: Record<string, string | undefined>
}) {
  const todayStr = localToday(timezone)
  const period = query.period || "LAST_6_MONTHS"

  const portfolio = await getInvestmentsPortfolioWorkspace(userId, timezone, { period })
  const portfolio = await getInvestmentsPortfolioWorkspace(userId, timezone, { period })

  const editingInv = query.editInv
    ? portfolio.items.find(i => i.id === query.editInv) ?? null
    : null

  const filteredInvestments = portfolio.items.filter(item => {
    if (query.invType && item.investmentType !== query.invType) return false
    if (query.invStatus && item.status !== query.invStatus) return false
    if (query.valStatus === "STALE" && !item.isStaleForCurrentMonth && !item.hasContributionsSinceLastValuation) {
      return false
    }
    return true
  })

  const { summary } = portfolio
  const gainIsNeg = summary.unrealisedGainLoss?.startsWith("-") ?? false
  const moChangeIsNeg = summary.monthlyValueChange.startsWith("-")

  return (
    <div className="space-y-6 outflow-reveal">

      <Card>
        <CardContent className="pt-4">
          <details open className="group">
            <summary className="cursor-pointer list-none flex items-center justify-between text-sm font-semibold text-[var(--text)]">
              <span>How to navigate Investments &amp; Valuations</span>
              <span className="text-xs font-normal text-[var(--muted)] group-open:hidden">Show guide</span>
              <span className="text-xs font-normal text-[var(--muted)] hidden group-open:inline">Hide guide</span>
            </summary>
            <ol className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs text-[var(--muted)]">
              <li className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                <strong className="text-[var(--text)] block mb-0.5">1. Register individual holdings</strong>
                Use <strong>Add / Edit Investment</strong> below to add Mutual Funds, Stocks, FDs, PPF, Gold, or other assets with their current market value and optional cost basis.
              </li>
              <li className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                <strong className="text-[var(--text)] block mb-0.5">2. Update valuations monthly</strong>
                Click <strong>Monthly Valuation Update</strong> at the top right (or update a single holding in the list) to record new market values without creating cash-flow transactions.
              </li>
              <li className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                <strong className="text-[var(--text)] block mb-0.5">3. Link contributions &amp; SIPs</strong>
                Log manual contributions or confirm pending SIPs and link them to a holding so investment inflows stay tied to the right fund.
              </li>
              <li className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                <strong className="text-[var(--text)] block mb-0.5">4. View fund charts &amp; Net Worth</strong>
                Click <strong>Details</strong> on any holding to see its value line graph over months and years, or visit{" "}
                <Link href="/net-worth" className="text-[var(--primary)] underline">Net Worth</Link> to view overall wealth.
              </li>
            </ol>
          </details>
        </CardContent>
      </Card>

      {/* 1. Headline Portfolio Value */}
      <div className="rounded-[12px] bg-[var(--surface)] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[13px] font-medium text-[var(--text-secondary)] m-0">Portfolio value</p>
            <div className="mt-1.5 flex items-baseline gap-2">
              <Money
                value={
                  summary.hasEstimatedPortfolioValue
                    ? summary.totalEstimatedPortfolioValue
                    : summary.totalPortfolioValue
                }
                odometer
                className="text-3xl sm:text-4xl font-semibold tracking-tight"
              />
              {summary.hasEstimatedPortfolioValue && (
                <span className="text-xs text-[var(--muted)]">est.</span>
              )}
            </div>
          </div>
          {summary.unrealisedGainLoss !== null && (
            <div className="text-right">
              <span className="text-xs text-[var(--muted)] block">Unrealised gain / loss</span>
              <Money
                value={summary.unrealisedGainLoss}
                signed
                tone="auto"
                className="text-lg font-semibold"
              />
              {summary.absoluteReturnPct !== null && (
                <span className="text-xs text-[var(--muted)] ml-1.5 tabular-nums">
                  ({Number(summary.absoluteReturnPct) >= 0 ? "+" : ""}
                  {summary.absoluteReturnPct}%)
                </span>
              )}
            </div>
          )}
        </div>

        <div className="pt-4 border-t border-[var(--border)] flex flex-wrap items-center gap-x-8 gap-y-2 text-sm">
          <div className="flex items-baseline gap-2">
            <span className="text-[13px] text-[var(--muted)]">Cost basis</span>
            <Money value={summary.totalKnownCostBasis} className="font-medium" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-[13px] text-[var(--muted)]">Monthly change</span>
            <Money value={summary.monthlyValueChange} signed tone="auto" className="font-medium" />
          </div>
          <span className="text-xs text-[var(--muted)]">
            {summary.activeCount} active · Valued {summary.latestValuationDateStr ?? "—"}
          </span>
        </div>
        <div className="pt-4 border-t border-[var(--border)] flex flex-wrap items-center gap-x-8 gap-y-2 text-sm">
          <div className="flex items-baseline gap-2">
            <span className="text-[13px] text-[var(--muted)]">Cost basis</span>
            <Money value={summary.totalKnownCostBasis} className="font-medium" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-[13px] text-[var(--muted)]">Monthly change</span>
            <Money value={summary.monthlyValueChange} signed tone="auto" className="font-medium" />
          </div>
          <span className="text-xs text-[var(--muted)]">
            {summary.activeCount} active · Valued {summary.latestValuationDateStr ?? "—"}
          </span>
        </div>
      </div>

      {/* 2. Register / Edit Individual Investment */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Plus className="h-4 w-4 text-[var(--primary)]" />
            {editingInv ? `Edit Investment: ${editingInv.name}` : "Register Individual Investment"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form action={saveInvestmentAction} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <IdempotencyInput />
            {editingInv && <input type="hidden" name="id" value={editingInv.id} />}
            <label className="field">
              Investment Name
              <input name="name" required maxLength={150} defaultValue={editingInv?.name ?? ""} placeholder="e.g. Parag Parikh Flexi Cap Fund" />
            </label>
            <label className="field">
              Investment Type
              <select name="investmentType" defaultValue={editingInv?.investmentType ?? "MUTUAL_FUND"}>
                {Object.entries(INVESTMENT_TYPE_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Platform / Institution (optional)
              <input name="institution" maxLength={100} defaultValue={editingInv?.institution ?? ""} placeholder="e.g. Groww, Zerodha" />
            </label>
            {!editingInv && (
              <>
                <label className="field">
                  Current Market Value (INR)
                  <input name="marketValue" inputMode="decimal" required placeholder="178500.00" />
                </label>
                <label className="field">
                  Cost Basis (optional)
                  <input name="costBasis" inputMode="decimal" placeholder="150000.00" />
                </label>
                <label className="field">
                  Valuation Date
                  <input name="valuationDate" type="date" required defaultValue={todayStr} />
                </label>
              </>
            )}
            <label className="field">
              Description (optional)
              <input name="description" maxLength={500} defaultValue={editingInv?.description ?? ""} />
            </label>
            <div className="flex items-center gap-2">
              <Button type="submit" className="flex-1">
                {editingInv ? "Save Changes" : "Add Investment"}
              </Button>
              {editingInv && (
                <Button asChild variant="secondary">
                  <Link href="/investments">Cancel</Link>
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {/* 3. Individual Investments List + Lightweight Filters */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4 flex-wrap">
          <div>
            <CardTitle>Holdings &amp; Manual Valuations ({filteredInvestments.length})</CardTitle>
            <CardDescription>
              Update market values or inspect historical valuations per holding.
            </CardDescription>
          </div>
          <form
            method="GET"
            action="/investments"
            className="grid grid-cols-2 sm:grid-cols-4 items-center gap-2 w-full lg:w-auto lg:min-w-[560px]"
          >
            <select name="invType" defaultValue={query.invType ?? ""}>
          <form
            method="GET"
            action="/investments"
            className="grid grid-cols-2 sm:grid-cols-4 items-center gap-2 w-full lg:w-auto lg:min-w-[560px]"
          >
            <select name="invType" defaultValue={query.invType ?? ""}>
              <option value="">All types</option>
              {Object.entries(INVESTMENT_TYPE_LABELS).map(([val, label]) => (
                <option key={val} value={val}>{label}</option>
              ))}
            </select>
            <select name="invStatus" defaultValue={query.invStatus ?? ""}>
            <select name="invStatus" defaultValue={query.invStatus ?? ""}>
              <option value="">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="CLOSED">Closed</option>
              <option value="ARCHIVED">Archived</option>
            </select>
            <select name="valStatus" defaultValue={query.valStatus ?? ""}>
            <select name="valStatus" defaultValue={query.valStatus ?? ""}>
              <option value="">All valuations</option>
              <option value="STALE">Needs update / new SIP</option>
            </select>
            <div className="flex items-center gap-1.5">
              <Button type="submit" variant="secondary" className="flex-1">Filter</Button>
              {(query.invType || query.invStatus || query.valStatus) && (
                <Button asChild variant="ghost" size="sm">
                  <Link href="/investments">Reset</Link>
                </Button>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Button type="submit" variant="secondary" className="flex-1">Filter</Button>
              {(query.invType || query.invStatus || query.valStatus) && (
                <Button asChild variant="ghost" size="sm">
                  <Link href="/investments">Reset</Link>
                </Button>
              )}
            </div>
          </form>
        </CardHeader>
        <CardContent>
          {filteredInvestments.length === 0 ? (
            <p className="text-xs text-[var(--muted)] py-6 text-center">
              No individual investments registered yet. Add one above to start tracking market valuations.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredInvestments.map(inv => {
                const isNeg = inv.unrealisedGainLoss?.startsWith("-") ?? false
                return (
                  <div
                    key={inv.id}
                    className={`rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 space-y-3 text-xs ${
                      inv.status !== "ACTIVE" ? "opacity-75" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <Link href={`/investments/${inv.id}`} className="text-sm font-semibold hover:text-[var(--primary)] no-underline">
                            {inv.name}
                          </Link>
                          {inv.status !== "ACTIVE" && <Badge tone="neutral">{inv.status}</Badge>}
                          {inv.valuationStatus !== "CURRENT" && inv.valuationStatus !== "ESTIMATED" && (
                            <Badge
                              tone={
                                inv.valuationStatus === "UPDATE_REQUIRED" ||
                                inv.valuationStatus === "ALLOTMENT_PENDING"
                                  ? "delta"
                                  : "debit"
                              }
                            >
                              {inv.valuationStatus.replace("_", " ")}
                            </Badge>
                          )}
                        </div>
                        <span className="text-[var(--muted)] block mt-0.5 tabular-nums">
                          {INVESTMENT_TYPE_LABELS[inv.investmentType]} ·{" "}
                          {inv.institution ? `${inv.institution} · ` : ""}
                          Valued {inv.latestValuationDateStr ?? "—"}
                          {inv.currentCostBasis ? ` · Cost ${formatINR(inv.currentCostBasis)}` : " · No cost basis"}
                        </span>
                        {(Number(inv.recentContributionsAmount) > 0 || Number(inv.recentWithdrawalsAmount) > 0) && (
                          <span className="text-[11px] text-[var(--primary)] block mt-0.5 tabular-nums">
                            {Number(inv.recentContributionsAmount) > 0
                              ? `+${formatINR(inv.recentContributionsAmount)} contributed`
                              : ""}
                            {Number(inv.recentContributionsAmount) > 0 && Number(inv.recentWithdrawalsAmount) > 0
                              ? " · "
                              : ""}
                            {Number(inv.recentWithdrawalsAmount) > 0
                              ? `-${formatINR(inv.recentWithdrawalsAmount)} withdrawn`
                              : ""}
                            {" since last valuation"}
                          </span>
                        )}
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <strong className="text-base inline-flex items-baseline gap-1">
                          <span>{formatINR(inv.isEstimatedValuation ? inv.estimatedMarketValue : inv.latestMarketValue)}</span>
                          {inv.isEstimatedValuation && (
                            <span className="text-[11px] font-normal text-[var(--muted)]">est.</span>
                          )}
                        </strong>
                        {inv.unrealisedGainLoss !== null && (
                          <span className={isNeg ? "text-[var(--debit)]" : "text-[var(--credit)]"}>
                            {formatINR(inv.unrealisedGainLoss, { signed: true })}
                            {inv.absoluteReturnPct !== null ? ` (${inv.absoluteReturnPct}%)` : ""}
                          </span>
                        )}
                      </div>
                    </div>

                    {inv.status === "ACTIVE" && (
                      <form action={updateInvestmentValuationAction} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                        <IdempotencyInput />
                        <input type="hidden" name="investmentId" value={inv.id} />
                        <input type="hidden" name="returnTo" value="/investments" />
                        <label className="field">
                          Market Value (INR)
                          <input
                            name="marketValue"
                            inputMode="decimal"
                            required
                            defaultValue={inv.latestMarketValue}
                          />
                        </label>
                        <label className="field">
                          Valuation Date
                          <input
                            name="valuationDate"
                            type="date"
                            required
                            defaultValue={todayStr}
                          />
                        </label>
                        <label className="inline-flex items-center gap-2 text-xs text-[var(--muted)] cursor-pointer sm:py-2">
                          <input type="checkbox" name="allowOverwrite" />
                          Overwrite date
                        </label>
                        <Button type="submit">Update Value</Button>
                      </form>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <Button asChild size="sm" variant="secondary">
                        <Link href={`/investments/${inv.id}`}>History &amp; Details</Link>
                      </Button>
                      {inv.status === "ACTIVE" && (
                        <Button asChild size="sm" variant="ghost">
                          <Link href={`/investments/${inv.id}#withdraw`}>Withdraw</Link>
                        </Button>
                      )}
                      <Button asChild size="sm" variant="ghost">
                        <Link href={`/investments?editInv=${inv.id}`}>
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </Link>
                      </Button>
                      <form action={transitionInvestmentAction} className="ml-auto">
                        <input type="hidden" name="investmentId" value={inv.id} />
                        <input type="hidden" name="action" value={inv.status === "ACTIVE" ? "ARCHIVE" : "ACTIVATE"} />
                        <Button type="submit" size="sm" variant="ghost">
                          {inv.status === "ACTIVE" ? (
                            <>
                              <Archive className="h-3.5 w-3.5" />
                              Archive
                            </>
                          ) : (
                            <>
                              <ArchiveRestore className="h-3.5 w-3.5" />
                              Restore
                            </>
                          )}
                        </Button>
                      </form>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4. Portfolio History & Allocation Charts */}
      {(portfolio.history.length > 0 || portfolio.allocationByType.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-row items-center justify-between gap-2 flex-wrap">
              <div>
                <CardTitle>Portfolio value</CardTitle>
                <CardDescription>Market value vs. cost basis</CardDescription>
              </div>
              <div className="flex items-center gap-1.5">
                {(
                  [
                    ["LAST_3_MONTHS", "3M"],
                    ["LAST_6_MONTHS", "6M"],
                    ["LAST_12_MONTHS", "12M"],
                    ["ALL_TIME", "All"],
                  ] as const
                ).map(([val, label]) => (
                  <Button
                    key={val}
                    asChild
                    size="sm"
                    variant={period.toUpperCase() === val ? "default" : "secondary"}
                  >
                    <Link href={`/investments?period=${val}`}>{label}</Link>
                  </Button>
                ))}
              </div>
            </CardHeader>
            <CardContent>
              <PortfolioHistoryLineChart data={portfolio.history} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Allocation</CardTitle>
              <CardDescription>By investment type</CardDescription>
            </CardHeader>
            <CardContent>
              {portfolio.allocationByType.length === 0 ? (
                <p className="text-xs text-[var(--muted)] py-8 text-center">No valued holdings yet.</p>
              ) : (
                <PortfolioAllocationDonutChart data={portfolio.allocationByType} />
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* 5. Preserved SIP Commitments */}
    </div>
  )
}

async function InvestmentsSipSection({
  userId,
  timezone,
}: {
  userId: string
  timezone: string
}) {
  const todayStr = localToday(timezone)
  await catchUpUserRecurringSchedules(userId, timezone)
  const sipOccurrences = await db.paymentOccurrence.findMany({
    where: {
      userId,
      status: "PENDING",
      category: { requiresFundName: true },
      recurringPayment: { status: "ACTIVE" },
    },
    orderBy: [{ dueDate: "asc" }, { id: "asc" }],
    take: 20,
    include: { account: { select: { name: true } } },
  })

  return (
      <Card className="outflow-reveal">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Upcoming &amp; Overdue SIP Commitments</CardTitle>
            <CardDescription>
              Active recurring investment schedules awaiting confirmation.
            </CardDescription>
          </div>
          <Button asChild variant="secondary" size="sm">
            <Link href="/recurring">Manage SIP Schedules →</Link>
          </Button>
        </CardHeader>
        <CardContent>
          {sipOccurrences.length === 0 ? (
            <p className="text-xs text-[var(--muted)]">No pending SIP occurrences right now.</p>
          ) : (
            <ul className="divide-y divide-[var(--border)] text-xs">
              {sipOccurrences.map(occ => {
                const dueStr = fromDbDate(occ.dueDate)
                const isOverdue = dueStr < todayStr
                return (
                  <li key={occ.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{occ.fundName || occ.paymentName}</span>
                        {isOverdue && <Badge tone="debit">OVERDUE</Badge>}
                      </div>
                      <span className="text-[var(--muted)] block">
                        {formatShortDueDate(dueStr)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <strong className="tabular-nums">{formatINR(occ.expectedAmount)}</strong>
                      <Button asChild variant="secondary" size="sm">
                        <Link href="/recurring">Confirm</Link>
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>
  )
}

async function InvestmentsContributionsSection({
  userId,
  timezone,
  query,
}: {
  userId: string
  timezone: string
  query: Record<string, string | undefined>
}) {
  const todayStr = localToday(timezone)
  const filterParams: Record<string, string> = {}
  for (const k of ["fund", "account", "startDate", "endDate"]) {
    if (query[k]) filterParams[k] = query[k]!
  }

  const [accounts, investmentCategories, distinctFunds, historyPage, allInvestments] =
    await Promise.all([
      db.financialAccount.findMany({
        where: { userId, archivedAt: null },
        orderBy: { name: "asc" },
      }),
      db.category.findMany({
        where: { userId, archivedAt: null, requiresFundName: true },
        orderBy: { name: "asc" },
        include: { subcategories: { where: { archivedAt: null }, orderBy: { name: "asc" } } },
      }),
      db.transaction.findMany({
        where: {
          userId,
          voidedAt: null,
          fundName: { not: null },
          category: { requiresFundName: true },
        },
        distinct: ["fundName"],
        select: { fundName: true },
        orderBy: { fundName: "asc" },
      }),
      queryTransactionsPage({
        userId,
        timezone,
        type: "DEBIT",
        onlyInvestments: true,
        fundName: query.fund || undefined,
        accountId: query.account || undefined,
        startDate: query.startDate || undefined,
        endDate: query.endDate || undefined,
        cursor: query.cursor || null,
        limit: 20,
      }),
      db.investment.findMany({
        where: { userId },
        orderBy: { name: "asc" },
        select: { id: true, name: true, status: true },
      }),
    ])

  const ready =
    accounts.length > 0 && investmentCategories.some(c => c.subcategories.length > 0)
  const activeInvestments = allInvestments.filter(i => i.status === "ACTIVE")

  return (
    <div className="space-y-6 outflow-reveal">
      <Card>
        <CardHeader>
          <CardTitle>Log Manual Investment Contribution</CardTitle>
        </CardHeader>
        <CardContent>
          {!ready ? (
            <p className="text-sm text-[var(--muted)]">
              Configure an active <Link href="/accounts" className="text-[var(--primary)] underline">account</Link> and an{" "}
              <Link href="/categories" className="text-[var(--primary)] underline">Investments category</Link> first.
            </p>
          ) : (
            <form action={saveTransaction} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
              <IdempotencyInput />
              <input type="hidden" name="type" value="DEBIT" />
              <input type="hidden" name="returnTo" value="/investments" />

              <label className="field lg:col-span-2">
                Fund / Instrument Name
                <input
                  name="fundName"
                  required
                  maxLength={150}
                  placeholder="e.g. UTI Nifty 50 Index Fund"
                />
              </label>

              <label className="field">
                Link to Investment (optional)
                <select name="investmentId" defaultValue="">
                  <option value="">Unlinked</option>
                  {activeInvestments.map(i => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                Amount (INR)
                <input
                  name="amount"
                  inputMode="decimal"
                  required
                  pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                  placeholder="10000.00"
                />
              </label>

              <label className="field">
                Account
                <select name="accountId" required>
                  <option value="">Select account</option>
                  {accounts.map(a => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                Asset Subcategory
                <select name="subcategoryId" required>
                  {investmentCategories.map(cat => (
                    <optgroup key={cat.id} label={cat.name}>
                      {cat.subcategories.map(sub => (
                        <option key={sub.id} value={sub.id}>
                          {sub.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>

              <label className="field">
                Date
                <input name="date" type="date" required defaultValue={todayStr} />
              </label>

              <label className="field sm:col-span-2 lg:col-span-3">
                Note / Description (optional)
                <input name="description" maxLength={500} placeholder="Monthly SIP or lump-sum top-up" />
              </label>

              <div className="sm:col-span-2">
                <Button type="submit" className="w-full">
                  <TrendingUp className="h-4 w-4" />
                  Record Contribution
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Historical Investment Contributions</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <form method="GET" action="/investments" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
            <label className="field">
              Fund Filter
              <select name="fund" defaultValue={query.fund ?? ""}>
                <option value="">All funds</option>
                {distinctFunds.map(f => (
                  <option key={f.fundName!} value={f.fundName!}>
                    {f.fundName}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Account
              <select name="account" defaultValue={query.account ?? ""}>
                <option value="">All accounts</option>
                {accounts.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              From Date
              <input name="startDate" type="date" defaultValue={query.startDate ?? ""} />
            </label>
            <label className="field">
              To Date
              <input name="endDate" type="date" defaultValue={query.endDate ?? ""} />
            </label>
            <div className="flex items-center gap-2">
              <Button type="submit" size="sm">
                Filter
              </Button>
              <Button asChild variant="ghost" size="sm">
                <Link href="/investments">Reset</Link>
              </Button>
            </div>
          </form>

          {historyPage.items.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--muted)]">
              No investment transactions match your filters.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left text-[var(--muted)]">
                    <th className="py-2 pr-2">Date</th>
                    <th className="py-2 px-2">Fund</th>
                    <th className="py-2 px-2">Subcategory</th>
                    <th className="py-2 px-2">Account</th>
                    <th className="py-2 px-2">Linked Holding</th>
                    <th className="py-2 pl-2 text-right">Contribution</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {historyPage.items.map(row => (
                    <tr key={row.id}>
                      <td className="py-2.5 pr-2 tabular-nums">
                        {formatLocalDate(row.transactionDate, timezone)}
                      </td>
                      <td className="py-2.5 px-2 font-medium">{row.fundName}</td>
                      <td className="py-2.5 px-2 text-[var(--muted)]">{row.subcategory.name}</td>
                      <td className="py-2.5 px-2 text-[var(--muted)]">{row.account.name}</td>
                      <td className="py-2.5 px-2">
                        <form action={linkInvestmentContributionAction} className="inline-flex flex-wrap items-center gap-1.5">
                          <input type="hidden" name="transactionId" value={row.id} />
                          <select name="investmentId" defaultValue={row.investmentId ?? ""} className="h-7 text-[11px] max-w-[150px]">
                            <option value="">Unlinked</option>
                            {allInvestments.map(i => (
                              <option key={i.id} value={i.id}>{i.name}</option>
                            ))}
                          </select>
                          <label className="inline-flex items-center gap-1 text-[10px] text-[var(--muted)] cursor-pointer" title="Uncheck if this amount is already included in the holding's invested amount">
                            <input type="checkbox" name="applyCostBasisAdjustment" defaultChecked className="min-h-0 h-3 w-3" />
                            Add to invested amount
                          <label className="inline-flex items-center gap-1 text-[10px] text-[var(--muted)] cursor-pointer" title="Uncheck if this amount is already included in the holding's invested amount">
                            <input type="checkbox" name="applyCostBasisAdjustment" defaultChecked className="min-h-0 h-3 w-3" />
                            Add to invested amount
                          </label>
                          <Button type="submit" size="sm" variant="ghost">Link</Button>
                        </form>
                      </td>
                      <td className="py-2.5 pl-2 text-right tabular-nums font-semibold">
                        {formatINR(row.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {historyPage.nextCursor && (
            <div className="flex justify-end">
              <Button asChild variant="secondary" size="sm">
                <Link
                  href={{
                    pathname: "/investments",
                    query: { ...filterParams, cursor: historyPage.nextCursor },
                  }}
                >
                  Next Page →
                </Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export default async function InvestmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams

  return (
    <div className="space-y-6">
      <PageHeader
        title="Investments"
        subtitle="Track holdings, market valuations, and SIP contributions."
        actions={
          <>
            <Suspense fallback={null}>
              <MonthlyValuationHeaderTrigger userId={ctx.userId} timezone={ctx.timezone} />
            </Suspense>
            <Button asChild variant="secondary" size="sm">
              <a href="https://www.mfcentral.com/" target="_blank" rel="noreferrer">
                Open MFCentral
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </Button>
          </>
        }
      />
      <PageHeader
        title="Investments"
        subtitle="Track holdings, market valuations, and SIP contributions."
        actions={
          <>
            <Suspense fallback={null}>
              <MonthlyValuationHeaderTrigger userId={ctx.userId} timezone={ctx.timezone} />
            </Suspense>
            <Button asChild variant="secondary" size="sm">
              <a href="https://www.mfcentral.com/" target="_blank" rel="noreferrer">
                Open MFCentral
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </Button>
          </>
        }
      />

      <StatusBanner saved={query.saved} error={query.error} />

      <Suspense
        fallback={
          <div className="space-y-6">
            <MetricGridSkeleton count={4} />
            <FormCardSkeleton fields={4} />
            <ChartCardSkeleton />
          </div>
        }
      >
        <InvestmentsPortfolioSection userId={ctx.userId} timezone={ctx.timezone} query={query} />
      </Suspense>

      <Suspense fallback={<ListCardSkeleton rows={3} />}>
        <InvestmentsSipSection userId={ctx.userId} timezone={ctx.timezone} />
      </Suspense>

      <Suspense fallback={<ListCardSkeleton rows={5} />}>
        <InvestmentsContributionsSection userId={ctx.userId} timezone={ctx.timezone} query={query} />
      </Suspense>
    </div>
  )
}
