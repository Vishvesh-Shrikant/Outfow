import { Suspense } from "react"
import Link from "next/link"
import { LiabilityType } from "@prisma/client"
import { Archive, ArchiveRestore, CheckCircle2, RefreshCw, Scale } from "lucide-react"
import {
  archiveLiabilityAction,
  recomputeNetWorthSnapshotAction,
  saveLiabilityAction,
  settleLiabilityAction,
  updateLiabilityValuationAction,
} from "@/app/actions"
import { NetWorthHistoryLineChart } from "@/components/charts/wealth-charts"
import { IdempotencyInput } from "@/components/idempotency-input"
import { MonthlyValuationModal } from "@/components/monthly-valuation-modal"
import { StatusBanner } from "@/components/status-banner"
import { HoldToConfirmButton } from "@/components/ui/hold-to-confirm-button"
import {
  InlineEditCancelButton,
  InlineEditContent,
  InlineEditScope,
  InlineEditTrigger,
} from "@/components/ui/inline-edit-expand"
import { Money } from "@/components/ui/money"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives"
import { ChartCardSkeleton, ListCardSkeleton, MetricGridSkeleton } from "@/components/ui/skeletons"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { LIABILITY_TYPE_LABELS, listLiabilitiesWithLatest } from "@/lib/services/liabilities.service"
import { getMonthlyValuationPopupData } from "@/lib/services/monthly-valuation.service"
import { getNetWorthWorkspace } from "@/lib/services/net-worth.service"
import { localMonthKey, localToday } from "@/lib/timezone"
import { formatINR } from "@/lib/utils"

async function MonthlyUpdateHeaderTrigger({
  userId,
  timezone,
}: {
  userId: string
  timezone: string
}) {
  const popupData = await getMonthlyValuationPopupData(userId, timezone, { forceLoad: true })
  if (!popupData) return null
  return <MonthlyValuationModal data={popupData} autoOpen={false} triggerLabel="Monthly Update" />
}

async function NetWorthOverviewSection({
  userId,
  timezone,
  period,
}: {
  userId: string
  timezone: string
  period: string
}) {
  const nw = await getNetWorthWorkspace(userId, timezone, { period })

  const { current, latestCompletedSnapshot, monthlyChange, chartSeries, historyRows } = nw
  const nwIsNeg = current.netWorth.startsWith("-")

  return (
    <div className="space-y-6 outflow-reveal">

      <Card>
        <CardContent className="pt-4">
          <details open className="group">
            <summary className="cursor-pointer list-none flex items-center justify-between text-sm font-semibold text-[var(--text)]">
              <span>How to navigate Net Worth &amp; Liabilities</span>
              <span className="text-xs font-normal text-[var(--muted)] group-open:hidden">Show guide</span>
              <span className="text-xs font-normal text-[var(--muted)] hidden group-open:inline">Hide guide</span>
            </summary>
            <ol className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs text-[var(--muted)]">
              <li className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                <strong className="text-[var(--text)] block mb-0.5">1. Understand Net Worth calculation</strong>
                Net Worth equals <strong>Account Assets + Investment Market Values − (Credit Card Balances + Manual Liabilities)</strong>. Investment cost bases and goal allocations are excluded to avoid double-counting.
              </li>
              <li className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                <strong className="text-[var(--text)] block mb-0.5">2. Track &amp; settle liabilities</strong>
                Use <strong>Add Liability</strong> to record loans (Home, Vehicle, Personal, etc.), update their outstanding balance over time, and mark them <strong>Settled</strong> when paid off.
              </li>
              <li className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                <strong className="text-[var(--text)] block mb-0.5">3. Control account inclusion</strong>
                In <strong>Account Net-Worth Inclusion</strong>, choose which accounts count toward Net Worth (funding accounts of type <code>INVESTMENT</code> are excluded by default).
              </li>
              <li className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                <strong className="text-[var(--text)] block mb-0.5">4. Inspect trends &amp; snapshots</strong>
                Switch time ranges (3M, 6M, 12M, All Time) to inspect the trend chart and monthly snapshots, or click <strong>Refresh Snapshot</strong> after updating{" "}
                <Link href="/investments" className="text-[var(--primary)] underline">Investments</Link>.
              </li>
            </ol>
          </details>
        </CardContent>
      </Card>

      {/* Headline Net Worth */}
      <div className="rounded-[12px] bg-[var(--surface)] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[13px] font-medium text-[var(--text-secondary)] m-0">Net worth</p>
            <div className="mt-1.5 flex items-baseline gap-2">
              <Money
                value={current.netWorth}
                odometer
                className="text-3xl sm:text-4xl font-semibold tracking-tight"
              />
              {current.completenessStatus !== "COMPLETE" && (
                <span className="text-xs text-[var(--muted)]">est.</span>
              )}
            </div>
            {monthlyChange && (
              <p className="text-xs text-[var(--muted)] mt-1 mb-0 tabular-nums">
                {formatINR(monthlyChange.absoluteDiff, { signed: true })}
                {monthlyChange.percentChange !== null ? ` (${monthlyChange.percentChange}%)` : ""} vs prev mo
              </p>
            )}
          </div>
          {latestCompletedSnapshot && (
            <div className="text-right">
              <span className="text-xs text-[var(--muted)] block">
                Last completed ({latestCompletedSnapshot.monthKey})
              </span>
              <Money value={latestCompletedSnapshot.netWorth} className="text-lg font-semibold" />
            </div>
          )}
        </div>

        <div className="pt-4 border-t border-[var(--border)] flex flex-wrap items-center gap-x-8 gap-y-2 text-sm">
          <div className="flex items-baseline gap-2">
            <span className="text-[13px] text-[var(--muted)]">Assets</span>
            <Money value={current.totalAssets} tone="credit" odometer className="font-medium" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-[13px] text-[var(--muted)]">Liabilities</span>
            <Money
              value={current.totalLiabilities}
              tone={Number(current.totalLiabilities) > 0 ? "debit" : "neutral"}
              odometer
              className="font-medium"
            />
          </div>
        </div>
      </div>

      {/* Net Worth History Chart */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4 flex-wrap">
          <div>
            <CardTitle>Net worth</CardTitle>
            <CardDescription>Monthly net worth, assets, and liabilities.</CardDescription>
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
                <Link href={`/net-worth?period=${val}`}>{label}</Link>
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {chartSeries.length === 0 ? (
            <p className="text-xs text-[var(--muted)] py-8 text-center">
              No monthly snapshots recorded yet.
            </p>
          ) : (
            <NetWorthHistoryLineChart data={chartSeries} />
          )}
        </CardContent>
      </Card>

      {/* Asset & Liability Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 tabular-nums">
        <Card>
          <CardHeader>
            <CardTitle>Asset Breakdown</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-[var(--border)] text-xs">
            {[
              ["Bank Balances (Savings & Current)", current.assetBreakdown.bankBalances],
              ["Cash & Digital Wallets", current.assetBreakdown.cashAndWallets],
              ["Mutual Funds", current.assetBreakdown.mutualFunds],
              ["Stocks & ETFs", current.assetBreakdown.stocksAndEtfs],
              ["Fixed-Income (FD, RD, Bonds)", current.assetBreakdown.fixedIncome],
              ["Retirement (PPF, EPF, NPS)", current.assetBreakdown.retirement],
              ["Other Investments (Gold, Real Estate, etc.)", current.assetBreakdown.otherInvestments],
              ["Other Account Assets / Card Credits", current.assetBreakdown.otherAccountAssets],
            ].map(([label, amt]) => (
              <div key={label} className="py-2 flex justify-between gap-2">
                <span className="text-[var(--muted)]">{label}</span>
                <strong>{formatINR(amt)}</strong>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Liability Breakdown</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-[var(--border)] text-xs">
            {[
              ["Credit Card Outstanding", current.liabilityBreakdown.creditCardOutstanding],
              ["Loans (Home, Education, Vehicle, Personal)", current.liabilityBreakdown.loans],
              ["Other Borrowed / Negative Account Balances", current.liabilityBreakdown.otherLiabilities],
            ].map(([label, amt]) => (
              <div key={label} className="py-2.5 flex justify-between gap-2">
                <span className="text-[var(--muted)]">{label}</span>
                <strong className="text-[var(--debit)]">{formatINR(amt)}</strong>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Monthly Net Worth Snapshots Table */}
      <Card>
        <CardHeader>
          <CardTitle>Monthly snapshots</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse tabular-nums">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-[var(--muted)]">
                  <th className="py-2 pr-3">Month</th>
                  <th className="py-2 px-3 text-right">Total Assets</th>
                  <th className="py-2 px-3 text-right">Total Liabilities</th>
                  <th className="py-2 px-3 text-right">Net Worth</th>
                  <th className="py-2 pl-3 text-right">Monthly Change</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {historyRows.map(row => (
                  <tr key={row.id}>
                    <td className="py-2.5 pr-3 font-medium">{row.monthKey}</td>
                    <td className="py-2.5 px-3 text-right text-[var(--credit)]">
                      {formatINR(row.totalAssets)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[var(--debit)]">
                      {formatINR(row.totalLiabilities)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold">
                      {formatINR(row.netWorth)}
                      {row.completenessStatus !== "COMPLETE" && (
                        <span className="text-[11px] font-normal text-[var(--muted)] ml-1">est.</span>
                      )}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      {row.change ? (
                        <span
                          className={
                            row.change.absoluteDiff.startsWith("-")
                              ? "text-[var(--debit)]"
                              : "text-[var(--credit)]"
                          }
                        >
                          {formatINR(row.change.absoluteDiff, { signed: true })}
                          {row.change.percentChange !== null ? ` (${row.change.percentChange}%)` : ""}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

async function LiabilitiesSection({
  userId,
  timezone,
  editLiabilityId,
}: {
  userId: string
  timezone: string
  editLiabilityId?: string
}) {
  const todayStr = localToday(timezone)
  const liabilitiesData = await listLiabilitiesWithLatest(userId)
  const editingLiab = editLiabilityId
    ? liabilitiesData.items.find(l => l.id === editLiabilityId) ?? null
    : null

  return (
      /* Manual Liability Management */
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-[var(--primary)]" />
            {editingLiab ? `Edit Liability: ${editingLiab.name}` : "Add Manual Liability"}
          </CardTitle>
          <CardDescription>
            Track loans or borrowed money separately from credit cards.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <form action={saveLiabilityAction} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <IdempotencyInput />
            {editingLiab && <input type="hidden" name="id" value={editingLiab.id} />}
            <label className="field">
              Liability Name
              <input name="name" required maxLength={150} defaultValue={editingLiab?.name ?? ""} placeholder="e.g. Home Loan" />
            </label>
            <label className="field">
              Liability Type
              <select name="liabilityType" defaultValue={editingLiab?.liabilityType ?? "PERSONAL_LOAN"}>
                {Object.entries(LIABILITY_TYPE_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Lender / Institution (optional)
              <input name="institution" maxLength={100} defaultValue={editingLiab?.institution ?? ""} placeholder="e.g. SBI" />
            </label>
            <label className="field">
              Original Principal (optional)
              <input name="originalPrincipal" inputMode="decimal" defaultValue={editingLiab?.originalPrincipal ?? ""} placeholder="500000.00" />
            </label>
            {!editingLiab && (
              <>
                <label className="field">
                  Current Outstanding (INR)
                  <input name="outstandingAmount" inputMode="decimal" required placeholder="50000.00" />
                </label>
                <label className="field">
                  Effective Date
                  <input name="valuationDate" type="date" required defaultValue={todayStr} />
                </label>
              </>
            )}
            <label className="field">
              Notes (optional)
              <input name="notes" maxLength={500} defaultValue={editingLiab?.notes ?? ""} />
            </label>
            <div className="flex items-center gap-2">
              <Button type="submit" className="flex-1">
                {editingLiab ? "Save Details" : "Add Liability"}
              </Button>
              {editingLiab && (
                <Button asChild variant="secondary">
                  <Link href="/net-worth">Cancel</Link>
                </Button>
              )}
            </div>
          </form>

          {liabilitiesData.items.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[var(--border)]">
              {liabilitiesData.items.map(l => (
                <div
                  key={l.id}
                  className={`rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 flex flex-col gap-3 text-xs ${
                    l.status === "ARCHIVED" ? "opacity-65" : ""
                  }`}
                >
                  <InlineEditScope defaultOpen={editingLiab?.id === l.id}>
                  <div className="flex items-start justify-between gap-2 flex-1">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <strong className="text-sm">{l.name}</strong>
                        {l.status !== "ACTIVE" && (
                          <Badge tone={l.status === "SETTLED" ? "credit" : "neutral"}>
                            {l.status}
                          </Badge>
                        )}
                      </div>
                      <span className="text-[var(--muted)] block mt-0.5 tabular-nums">
                        {LIABILITY_TYPE_LABELS[l.liabilityType]} ·{" "}
                        {l.institution ? `${l.institution} · ` : ""}
                        Last updated {l.latestValuationDateStr ?? "—"}
                        {l.originalPrincipal ? ` · Orig. ${formatINR(l.originalPrincipal)}` : ""}
                      </span>
                    </div>
                    <strong className="text-base tabular-nums text-[var(--debit)]">
                      {formatINR(l.latestOutstanding)}
                    </strong>
                  </div>

                  <div className="mt-auto space-y-3">
                  {l.status === "ACTIVE" && (
                    <form action={updateLiabilityValuationAction} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                      <IdempotencyInput />
                      <input type="hidden" name="liabilityId" value={l.id} />
                      <label className="field">
                        Outstanding (INR)
                        <input
                          name="outstandingAmount"
                          inputMode="decimal"
                          required
                          defaultValue={l.latestOutstanding}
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
                      <Button type="submit">Update</Button>
                    </form>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <InlineEditTrigger label="Edit" ariaLabel={`Edit ${l.name}`} />
                    {l.status === "ACTIVE" && (
                      <form action={settleLiabilityAction}>
                        <input type="hidden" name="liabilityId" value={l.id} />
                        <input type="hidden" name="settledDate" value={todayStr} />
                        <Button type="submit" size="sm" variant="secondary">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Mark Settled
                        </Button>
                      </form>
                    )}
                    <form action={archiveLiabilityAction} className="ml-auto">
                      <input type="hidden" name="liabilityId" value={l.id} />
                      <input type="hidden" name="restore" value={l.status === "ARCHIVED" ? "1" : "0"} />
                      {l.status === "ARCHIVED" ? (
                        <Button type="submit" size="sm" variant="ghost">
                          <ArchiveRestore className="h-3.5 w-3.5" />
                          Restore
                        </Button>
                      ) : (
                        <HoldToConfirmButton variant="ghost" size="sm" holdingLabel="Holding…" confirmedLabel="Archived">
                          <Archive className="h-3.5 w-3.5" />
                          Archive
                        </HoldToConfirmButton>
                      )}
                    </form>
                  </div>

                  <InlineEditContent>
                    <form
                      action={saveLiabilityAction}
                      className="rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 items-end"
                    >
                      <IdempotencyInput />
                      <input type="hidden" name="id" value={l.id} />
                      <label className="field">
                        Name
                        <input name="name" required maxLength={150} defaultValue={l.name} />
                      </label>
                      <label className="field">
                        Type
                        <select name="liabilityType" defaultValue={l.liabilityType}>
                          {Object.entries(LIABILITY_TYPE_LABELS).map(([val, label]) => (
                            <option key={val} value={val}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        Lender / Institution
                        <input
                          name="institution"
                          maxLength={100}
                          defaultValue={l.institution ?? ""}
                        />
                      </label>
                      <label className="field">
                        Original principal
                        <input
                          name="originalPrincipal"
                          inputMode="decimal"
                          defaultValue={l.originalPrincipal ?? ""}
                        />
                      </label>
                      <label className="field sm:col-span-2">
                        Notes (optional)
                        <input name="notes" maxLength={500} defaultValue={l.notes ?? ""} />
                      </label>
                      <div className="flex items-center justify-end gap-2 sm:col-span-2">
                        <InlineEditCancelButton />
                        <Button type="submit" size="sm">
                          Save details
                        </Button>
                      </div>
                    </form>
                  </InlineEditContent>
                  </div>
                  </InlineEditScope>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
  )
}

export default async function NetWorthPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams
  const curMonth = localMonthKey(ctx.timezone)
  const period = query.period || "LAST_6_MONTHS"

  return (
    <div className="space-y-6 outflow-reveal">
      <PageHeader
        title="Net Worth"
        subtitle="Assets minus liabilities across your accounts, investments, and loans."
        actions={
          <>
            <Suspense fallback={null}>
              <MonthlyUpdateHeaderTrigger userId={ctx.userId} timezone={ctx.timezone} />
            </Suspense>
            <form action={recomputeNetWorthSnapshotAction}>
              <input type="hidden" name="month" value={curMonth} />
              <Button type="submit" variant="secondary" size="sm">
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh snapshot
              </Button>
            </form>
          </>
        }
      />

      <StatusBanner saved={query.saved} error={query.error} />

      <Suspense
        fallback={
          <div className="space-y-6">
            <MetricGridSkeleton count={4} />
            <ChartCardSkeleton />
          </div>
        }
      >
        <NetWorthOverviewSection userId={ctx.userId} timezone={ctx.timezone} period={period} />
      </Suspense>

      <Suspense fallback={<ListCardSkeleton rows={4} />}>
        <div className="outflow-reveal">
          <LiabilitiesSection
            userId={ctx.userId}
            timezone={ctx.timezone}
            editLiabilityId={query.editLiability}
          />
        </div>
      </Suspense>
    </div>
  )
}
