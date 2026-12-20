import { Suspense } from "react"
import { Sparkles } from "lucide-react"
import { acknowledgeRecapAction } from "@/app/actions"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import { ListCardSkeleton } from "@/components/ui/skeletons"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { getDashboardRecapState } from "@/lib/services/recaps.service"
import { formatLocalDate, shiftMonth } from "@/lib/timezone"
import { compareAmounts, formatINR } from "@/lib/utils"

async function RecapsContent({
  userId,
  timezone,
  currency,
}: {
  userId: string
  timezone: string
  currency: string
}) {
  const state = await getDashboardRecapState(userId, timezone, currency, {
    forceSync: true,
  })

  return (
    <>

        {state.recaps.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center">
              <Sparkles className="h-9 w-9 mx-auto text-[var(--muted)] mb-3" />
              <p className="text-sm font-medium">No completed monthly recaps yet</p>
              <p className="text-xs text-[var(--muted)] mt-1">
                Recaps are generated automatically on the 1st of each month for the preceding completed month.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {(() => {
              const recapByMonth = new Map(state.recaps.map(r => [r.monthKey, r]))
              return state.recaps.map(recap => {
                const s = recap.snapshot
                const prev1Key = shiftMonth(recap.monthKey, -1)
                const prev2Key = shiftMonth(recap.monthKey, -2)
                const prev1 = recapByMonth.get(prev1Key)
                const prev2 = recapByMonth.get(prev2Key)
                const prev1Debits = prev1 ? Number(prev1.snapshot.totalDebits) : null
                const prev2Debits = prev2 ? Number(prev2.snapshot.totalDebits) : null
                const prev2Avg =
                  prev1Debits !== null && prev2Debits !== null
                    ? (prev1Debits + prev2Debits) / 2
                    : prev1Debits ?? prev2Debits
                const vsPrev1 = prev1 ? compareAmounts(s.totalDebits, prev1.snapshot.totalDebits) : null
                const vsPrev2 = prev2 ? compareAmounts(s.totalDebits, prev2.snapshot.totalDebits) : null
                const vsPrev2Avg = prev2Avg !== null ? compareAmounts(s.totalDebits, prev2Avg.toFixed(2)) : null

                const renderSpendDelta = (metric: ReturnType<typeof compareAmounts> | null) => {
                  if (!metric) return <span className="text-[var(--muted)]">No data</span>
                  const diff = Number(metric.absoluteDiff)
                  const pct = metric.percentChange !== null ? Math.abs(Number(metric.percentChange)).toFixed(1) : null
                  if (diff < 0) {
                    return (
                      <span className="text-[var(--credit)] font-medium">
                        ↓ {formatINR(Math.abs(diff))} {pct !== null ? `(↓ ${pct}%)` : ""}
                      </span>
                    )
                  }
                  if (diff > 0) {
                    return (
                      <span className="text-[var(--debit)] font-medium">
                        ↑ {formatINR(diff)} {pct !== null ? `(↑ ${pct}%)` : ""}
                      </span>
                    )
                  }
                  return <span className="text-[var(--muted)]">{formatINR(0)} (0.0%)</span>
                }

                return (
                <Card key={recap.id}>
                  <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <CardTitle className="text-lg">{recap.monthKey} Recap</CardTitle>
                        {!recap.viewedAt && <Badge tone="primary">Unviewed</Badge>}
                        {recap.revision > 1 && (
                          <Badge tone="delta">Revision {recap.revision}</Badge>
                        )}
                      </div>
                      <CardDescription className="mt-1">
                        {s.transactionCount} transactions
                        {recap.viewedAt ? ` · Viewed ${formatLocalDate(recap.viewedAt, timezone)}` : ""}
                        {recap.revisedAt
                          ? ` · Revised ${formatLocalDate(recap.revisedAt, timezone)}`
                          : ""}
                      </CardDescription>
                    </div>

                    {!recap.viewedAt && (
                      <form
                        action={async () => {
                          "use server"
                          await acknowledgeRecapAction(recap.id)
                        }}
                      >
                        <Button type="submit" size="sm" variant="secondary">
                          Mark Viewed
                        </Button>
                      </form>
                    )}
                  </CardHeader>

                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl bg-[var(--surface-elevated)] p-4 text-xs tabular-nums">
                      <div>
                        <span className="text-[var(--muted)] block">Total Credits</span>
                        <strong className="text-base text-[var(--credit)]">
                          {formatINR(s.totalCredits)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[var(--muted)] block">Total Debits</span>
                        <strong className="text-base text-[var(--debit)]">
                          {formatINR(s.totalDebits)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[var(--muted)] block">Cash-Flow Delta</span>
                        <strong className="text-base">
                          {formatINR(s.cashFlowDelta, { signed: true })}
                        </strong>
                      </div>
                    </div>

                    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-xs space-y-2.5">
                      <h3 className="font-semibold uppercase tracking-wide text-[var(--muted)] m-0">
                        Spending Comparison vs Previous 2 Months
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
                        <div>
                          <span className="text-[var(--muted)] block">vs {prev1Key}</span>
                          <span className="text-[var(--muted)] block">
                            Spent: {prev1 ? formatINR(prev1.snapshot.totalDebits) : "—"}
                          </span>
                          {renderSpendDelta(vsPrev1)}
                        </div>
                        <div>
                          <span className="text-[var(--muted)] block">vs {prev2Key}</span>
                          <span className="text-[var(--muted)] block">
                            Spent: {prev2 ? formatINR(prev2.snapshot.totalDebits) : "—"}
                          </span>
                          {renderSpendDelta(vsPrev2)}
                        </div>
                        <div>
                          <span className="text-[var(--muted)] block">vs 2-Month Avg</span>
                          <span className="text-[var(--muted)] block">
                            Avg: {prev2Avg !== null ? formatINR(prev2Avg.toFixed(2)) : "—"}
                          </span>
                          {renderSpendDelta(vsPrev2Avg)}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div>
                        <h3 className="font-semibold uppercase tracking-wide text-[var(--muted)] mb-2">
                          Debit Breakdown
                        </h3>
                        {s.debitByCategory.length === 0 ? (
                          <p className="text-[var(--muted)]">No debits recorded.</p>
                        ) : (
                          <ul className="divide-y divide-[var(--border)]">
                            {s.debitByCategory.map(c => (
                              <li key={c.categoryId} className="py-1.5 flex justify-between">
                                <span>
                                  {c.name} ({c.percentage}%)
                                </span>
                                <strong className="tabular-nums">{formatINR(c.amount)}</strong>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div>
                        <h3 className="font-semibold uppercase tracking-wide text-[var(--muted)] mb-2">
                          Credit Breakdown
                        </h3>
                        {s.creditByCategory.length === 0 ? (
                          <p className="text-[var(--muted)]">No credits recorded.</p>
                        ) : (
                          <ul className="divide-y divide-[var(--border)]">
                            {s.creditByCategory.map(c => (
                              <li key={c.categoryId} className="py-1.5 flex justify-between">
                                <span>
                                  {c.name} ({c.percentage}%)
                                </span>
                                <strong className="tabular-nums">{formatINR(c.amount)}</strong>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )
            })
            })()}
          </div>
        )}
    </>
  )
}

export default async function RecapsPage() {
  const ctx = await requireAuthenticatedContext()

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Monthly Financial Recaps</h1>
        <p className="text-sm text-[var(--muted)] mt-1">
          Monthly cash-flow summaries for completed calendar months.
        </p>
      </div>

      <Suspense fallback={<ListCardSkeleton rows={6} />}>
        <RecapsContent userId={ctx.userId} timezone={ctx.timezone} currency={ctx.currency} />
      </Suspense>
    </div>
  )
}
