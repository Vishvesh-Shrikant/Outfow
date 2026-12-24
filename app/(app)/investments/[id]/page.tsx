import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowDownLeft, ArrowLeft, History, TrendingUp } from "lucide-react"
import {
  recordInvestmentWithdrawalAction,
  transitionInvestmentAction,
  updateInvestmentValuationAction,
} from "@/app/actions"
import { InvestmentValuationLineChart } from "@/components/charts/wealth-charts"
import { IdempotencyInput } from "@/components/idempotency-input"
import { StatusBanner } from "@/components/status-banner"
import { HoldToConfirmButton } from "@/components/ui/hold-to-confirm-button"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import { db } from "@/lib/db"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import {
  getInvestmentHistoryPage,
  InvestmentHistoryFilter,
} from "@/lib/services/investment-activity.service"
import { getInvestmentDetail, INVESTMENT_TYPE_LABELS } from "@/lib/services/investments.service"
import { formatLocalDate, fromDbDate, localToday } from "@/lib/timezone"
import { formatINR } from "@/lib/utils"

export default async function InvestmentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const { id } = await params
  const query = await searchParams
  const todayStr = localToday(ctx.timezone)

  const historyFilter = (query.filter as InvestmentHistoryFilter) || "ALL"
  const historyPageNum = Math.max(1, Number(query.page ?? "1") || 1)

  const [inv, accounts, history] = await Promise.all([
    getInvestmentDetail(ctx.userId, id),
    db.financialAccount.findMany({
      where: { userId: ctx.userId, archivedAt: null, type: { not: "CREDIT_CARD" } },
      orderBy: { name: "asc" },
    }),
    getInvestmentHistoryPage({
      userId: ctx.userId,
      timezone: ctx.timezone,
      investmentId: id,
      filter: historyFilter,
      startDate: query.startDate || undefined,
      endDate: query.endDate || undefined,
      page: historyPageNum,
      limit: 15,
    }),
  ])
  if (!inv) notFound()

  const latest = inv.valuations[0] ?? null
  const prev = inv.valuations[1] ?? null
  const change = latest && prev ? latest.marketValue.minus(prev.marketValue) : null
  const effectiveCostBasis = inv.currentCostBasis ?? latest?.costBasis ?? null

  const chartData = [...inv.valuations].reverse().map(v => {
    const iso = fromDbDate(v.valuationDate)
    const dateLabel = new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "2-digit",
      timeZone: "UTC",
    })
    return {
      dateLabel,
      marketValue: Number(v.marketValue.toFixed(2)),
      costBasis: v.costBasis ? Number(v.costBasis.toFixed(2)) : null,
    }
  })

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/investments"
          className="text-xs text-[var(--muted)] hover:text-[var(--text)] inline-flex items-center gap-1 mb-2 no-underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Investments
        </Link>
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="text-2xl font-bold tracking-tight">{inv.name}</h1>
          {inv.status !== "ACTIVE" && <Badge tone="neutral">{inv.status}</Badge>}
        </div>
        <p className="text-sm text-[var(--muted)] mt-1">
          {[INVESTMENT_TYPE_LABELS[inv.investmentType], inv.institution, inv.description]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>

      <StatusBanner saved={query.saved} error={query.error} />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 tabular-nums">
        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Latest Market Value</CardDescription>
            <CardTitle className="text-xl font-bold text-[var(--credit)]">
              {latest ? formatINR(latest.marketValue) : "₹0.00"}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[var(--muted)]">
            {latest ? `As of ${fromDbDate(latest.valuationDate)}` : "No valuations yet"}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Current Cost Basis</CardDescription>
            <CardTitle className="text-xl font-bold">
              {effectiveCostBasis ? formatINR(effectiveCostBasis) : "Unavailable"}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[var(--muted)]">
            {inv.costBasisStatus === "KNOWN" ? (
              <span>Known</span>
            ) : (
              <Badge tone="delta">{inv.costBasisStatus.replace("_", " ")}</Badge>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Last Valuation Change</CardDescription>
            <CardTitle className="text-xl font-bold">
              {change ? formatINR(change, { signed: true }) : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[var(--muted)]">
            {prev ? `Compared to ${fromDbDate(prev.valuationDate)}` : "Need 2+ valuations"}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Record Valuation Update</CardTitle>
          <CardDescription>
            One effective valuation per calendar date. Use &ldquo;Allow correction&rdquo; to revise an existing date.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={updateInvestmentValuationAction} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <IdempotencyInput />
            <input type="hidden" name="investmentId" value={inv.id} />
            <input type="hidden" name="returnTo" value={`/investments/${inv.id}`} />
            <label className="field">
              New Market Value (INR)
              <input name="marketValue" inputMode="decimal" required defaultValue={latest ? latest.marketValue.toFixed(2) : ""} />
            </label>
            <label className="field">
              Cost Basis (optional)
              <input name="costBasis" inputMode="decimal" defaultValue={effectiveCostBasis ? effectiveCostBasis.toFixed(2) : ""} />
            </label>
            <label className="field">
              Valuation Date
              <input name="valuationDate" type="date" required defaultValue={todayStr} />
            </label>
            <label className="field">
              Notes (optional)
              <input name="notes" maxLength={300} placeholder="Monthly portfolio check" />
            </label>
            <div className="space-y-1.5">
              <label className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] cursor-pointer">
                <input type="checkbox" name="allowOverwrite" className="min-h-0 h-4 w-4" />
                Allow correction
              </label>
              <Button type="submit" className="w-full">Save Valuation</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-[var(--primary)]" />
            Value Over Time
          </CardTitle>
          <CardDescription>
            Market value and cost basis progression across months and years.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {chartData.length === 0 ? (
            <p className="text-xs text-[var(--muted)]">Record at least one valuation to display the value chart.</p>
          ) : (
            <InvestmentValuationLineChart data={chartData} />
          )}
        </CardContent>
      </Card>

      {inv.status === "ACTIVE" && accounts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ArrowDownLeft className="h-4 w-4 text-[var(--debit)]" />
              Withdraw / Redeem Holding
            </CardTitle>
            <CardDescription>
              Converts investment value into liquid funds on the destination account without inflating ordinary income.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form action={recordInvestmentWithdrawalAction} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <IdempotencyInput />
              <input type="hidden" name="investmentId" value={inv.id} />
              <input type="hidden" name="returnTo" value={`/investments/${inv.id}`} />
              <label className="field">
                Destination Account
                <select name="destinationAccountId" required>
                  {accounts.map(a => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.type})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Withdrawal Amount (INR)
                <input name="withdrawalAmount" inputMode="decimal" required placeholder="25000.00" />
              </label>
              <label className="field">
                Actual Received (if different)
                <input name="actualReceivedAmount" inputMode="decimal" placeholder="Defaults to withdrawal amount" />
              </label>
              <label className="field">
                Withdrawal Date
                <input name="withdrawalDate" type="date" required defaultValue={todayStr} />
              </label>
              <label className="field">
                Redeemed Cost Basis (optional)
                <input name="redeemedCostBasis" inputMode="decimal" placeholder="Leave blank if unknown" />
              </label>
              <label className="field">
                Description (optional)
                <input name="description" maxLength={500} placeholder="Partial redemption" />
              </label>
              <div className="space-y-1.5 text-xs text-[var(--muted)]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" name="useProportionalEstimate" className="min-h-0 h-4 w-4" />
                  Use proportional cost basis estimate if blank
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" name="isFullWithdrawal" className="min-h-0 h-4 w-4" />
                  Full withdrawal (set remaining value to ₹0)
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--debit)]">
                  <input type="checkbox" name="confirmFullWithdrawal" className="min-h-0 h-4 w-4" />
                  Confirm closing investment on full withdrawal
                </label>
              </div>
              <Button type="submit" variant="secondary">Record Withdrawal</Button>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="h-4 w-4 text-[var(--primary)]" />
            Investment History ({history.totalCount})
          </CardTitle>
          <CardDescription>
            Chronological log of contributions, withdrawals, valuation updates, and cost basis changes.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form method="get" className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <label className="field">
              Event Filter
              <select name="filter" defaultValue={historyFilter}>
                <option value="ALL">All Activity</option>
                <option value="CONTRIBUTIONS">Contributions</option>
                <option value="WITHDRAWALS">Withdrawals</option>
                <option value="VALUATIONS">Valuation Updates</option>
                <option value="COST_BASIS_CORRECTIONS">Cost Basis Corrections</option>
              </select>
            </label>
            <label className="field">
              Start Date
              <input name="startDate" type="date" defaultValue={query.startDate ?? ""} />
            </label>
            <label className="field">
              End Date
              <input name="endDate" type="date" defaultValue={query.endDate ?? ""} />
            </label>
            <Button type="submit" variant="secondary">Filter History</Button>
          </form>

          {history.items.length === 0 ? (
            <p className="text-xs text-[var(--muted)]">No matching history events found.</p>
          ) : (
            <div className="divide-y divide-[var(--border)] text-xs tabular-nums">
              {history.items.map(item => (
                <div
                  key={item.id}
                  className={`py-2.5 flex flex-wrap items-center justify-between gap-3 ${
                    item.status === "VOIDED" ? "opacity-55" : ""
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge
                        tone={
                          item.tone === "contribution"
                            ? "credit"
                            : item.tone === "withdrawal"
                              ? "debit"
                              : item.tone === "correction"
                                ? "delta"
                                : item.tone === "valuation"
                                  ? "primary"
                                  : "neutral"
                        }
                      >
                        {item.eventType}
                      </Badge>
                      <span className="font-medium text-[var(--text)]">{item.dateStr}</span>
                      {item.accountName && <span className="text-[var(--muted)]">· {item.accountName}</span>}
                      {item.status === "VOIDED" && <Badge tone="neutral">Voided</Badge>}
                      {item.status === "ESTIMATED_CB" && <Badge tone="delta">Estimated CB</Badge>}
                    </div>
                    <div className="text-[var(--muted)] flex flex-wrap gap-x-3 gap-y-0.5">
                      {item.previousCostBasis !== null || item.updatedCostBasis !== null ? (
                        <span>
                          Cost Basis: {item.previousCostBasis ? formatINR(item.previousCostBasis) : "—"} →{" "}
                          {item.updatedCostBasis ? formatINR(item.updatedCostBasis) : "—"}
                        </span>
                      ) : null}
                      {item.previousMarketValue !== null || item.updatedMarketValue !== null ? (
                        <span>
                          Market Value: {item.previousMarketValue ? formatINR(item.previousMarketValue) : "—"} →{" "}
                          {item.updatedMarketValue ? formatINR(item.updatedMarketValue) : "—"}
                        </span>
                      ) : null}
                      {item.description && <span>{item.description}</span>}
                    </div>
                  </div>
                  <div className="text-right font-semibold">
                    {item.amount ? (
                      <span className={item.tone === "withdrawal" ? "text-[var(--debit)]" : "text-[var(--credit)]"}>
                        {item.tone === "withdrawal" ? "-" : "+"}
                        {formatINR(item.amount)}
                      </span>
                    ) : item.updatedMarketValue ? (
                      <span>{formatINR(item.updatedMarketValue)}</span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}

          {history.totalPages > 1 && (
            <div className="flex items-center justify-between text-xs pt-2">
              <span className="text-[var(--muted)]">
                Page {history.page} of {history.totalPages}
              </span>
              <div className="flex gap-2">
                {history.page > 1 && (
                  <Button asChild variant="secondary" size="sm">
                    <Link
                      href={`/investments/${inv.id}?filter=${historyFilter}&page=${history.page - 1}${query.startDate ? `&startDate=${query.startDate}` : ""}${query.endDate ? `&endDate=${query.endDate}` : ""}`}
                    >
                      Previous
                    </Link>
                  </Button>
                )}
                {history.page < history.totalPages && (
                  <Button asChild variant="secondary" size="sm">
                    <Link
                      href={`/investments/${inv.id}?filter=${historyFilter}&page=${history.page + 1}${query.startDate ? `&startDate=${query.startDate}` : ""}${query.endDate ? `&endDate=${query.endDate}` : ""}`}
                    >
                      Next
                    </Link>
                  </Button>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="hidden">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <History className="h-4 w-4 text-[var(--primary)]" />
              Valuation History
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="divide-y divide-[var(--border)] text-xs tabular-nums">
              {inv.valuations.map(v => (
                <div key={v.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <strong className="text-sm">{formatINR(v.marketValue)}</strong>
                    <span className="text-[var(--muted)] block">
                      {fromDbDate(v.valuationDate)}
                      {v.costBasis ? ` · Cost ${formatINR(v.costBasis)}` : ""}
                      {v.notes ? ` · ${v.notes}` : ""}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Linked Contributions ({inv.transactions.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {inv.transactions.length === 0 ? (
              <p className="text-xs text-[var(--muted)]">No contributions linked to this investment yet.</p>
            ) : (
              <div className="divide-y divide-[var(--border)] text-xs tabular-nums">
                {inv.transactions.map(t => (
                  <div key={t.id} className="py-2 flex items-center justify-between gap-2">
                    <span>
                      {formatLocalDate(t.transactionDate, ctx.timezone)} · {t.account.name}
                      {t.description ? ` · ${t.description}` : ""}
                    </span>
                    <strong className="text-[var(--debit)]">{formatINR(t.amount)}</strong>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {inv.status === "ACTIVE" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Lifecycle Actions</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            <form action={transitionInvestmentAction} className="flex items-center gap-2">
              <input type="hidden" name="investmentId" value={inv.id} />
              <input type="hidden" name="action" value="CLOSE" />
              <input name="closedAt" type="date" defaultValue={todayStr} className="h-8 text-xs" />
              <Button type="submit" size="sm" variant="secondary">Close (Matured / Disposed)</Button>
            </form>
            <form action={transitionInvestmentAction}>
              <input type="hidden" name="investmentId" value={inv.id} />
              <input type="hidden" name="action" value="ARCHIVE" />
              <HoldToConfirmButton variant="ghost" size="sm" holdingLabel="Holding…" confirmedLabel="Archived">
                Hold to archive
              </HoldToConfirmButton>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
