"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { Sparkles } from "lucide-react"
import { acknowledgeRecapAction } from "@/app/actions"
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/primitives"
import type { MonthlyRecapSnapshot } from "@/lib/services/recaps.service"
import { formatINR } from "@/lib/utils"

export function RecapPopupModal({
  recapId,
  monthKey,
  revision,
  snapshot,
}: {
  recapId: string
  monthKey: string
  revision: number
  snapshot: MonthlyRecapSnapshot
}) {
  const [open, setOpen] = useState(true)
  const [isPending, startTransition] = useTransition()

  function handleDismiss(nextOpen: boolean) {
    if (!nextOpen && open) {
      setOpen(false)
      startTransition(async () => {
        await acknowledgeRecapAction(recapId)
      })
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleDismiss}>
      <DialogContent>
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[var(--primary)]" />
            <DialogTitle>{monthKey} Monthly Financial Recap</DialogTitle>
            {revision > 1 && <Badge tone="delta">Revision {revision}</Badge>}
          </div>
          <DialogDescription>
            Summary of your completed {monthKey} cash flow across {snapshot.transactionCount} recorded transactions.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2.5 rounded-xl bg-[var(--surface-elevated)] p-3.5 text-xs tabular-nums">
            <div>
              <span className="text-[var(--muted)] block">Total Credits</span>
              <strong className="text-[var(--credit)] text-sm">
                {formatINR(snapshot.totalCredits)}
              </strong>
            </div>
            <div>
              <span className="text-[var(--muted)] block">Total Debits</span>
              <strong className="text-[var(--debit)] text-sm">
                {formatINR(snapshot.totalDebits)}
              </strong>
            </div>
            <div>
              <span className="text-[var(--muted)] block">Cash-flow Delta</span>
              <strong className="text-sm">
                {formatINR(snapshot.cashFlowDelta, { signed: true })}
              </strong>
            </div>
          </div>

          {snapshot.netWorthSummary && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 text-xs space-y-2 tabular-nums">
              <div className="flex items-center justify-between">
                <span className="font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Net Worth &amp; Portfolio Snapshot
                </span>
                <Badge tone={snapshot.netWorthSummary.completenessStatus === "COMPLETE" ? "credit" : "delta"}>
                  {snapshot.netWorthSummary.completenessStatus}
                </Badge>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <span className="text-[var(--muted)] block">Closing Net Worth</span>
                  <strong>{formatINR(snapshot.netWorthSummary.closingNetWorth)}</strong>
                </div>
                <div>
                  <span className="text-[var(--muted)] block">Net Worth Change</span>
                  <strong>
                    {snapshot.netWorthSummary.monthlyNetWorthChange
                      ? formatINR(snapshot.netWorthSummary.monthlyNetWorthChange, { signed: true })
                      : "—"}
                  </strong>
                </div>
                <div>
                  <span className="text-[var(--muted)] block">Portfolio Value</span>
                  <strong>{formatINR(snapshot.netWorthSummary.closingPortfolioValue)}</strong>
                </div>
                <div>
                  <span className="text-[var(--muted)] block">Month Contributions</span>
                  <strong>{formatINR(snapshot.netWorthSummary.investmentContributions)}</strong>
                </div>
              </div>
            </div>
          )}

          {snapshot.debitByCategory.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] mb-2">
                Top Debit Categories
              </h3>
              <ul className="divide-y divide-[var(--border)] text-xs">
                {snapshot.debitByCategory.slice(0, 5).map(cat => (
                  <li key={cat.categoryId} className="py-1.5 flex items-center justify-between">
                    <span className="inline-flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: cat.color }}
                      />
                      {cat.name} ({cat.percentage}%)
                    </span>
                    <strong className="tabular-nums">{formatINR(cat.amount)}</strong>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button asChild variant="secondary" size="sm">
              <Link href="/recaps" onClick={() => handleDismiss(false)}>
                All Recaps
              </Link>
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isPending}
              onClick={() => handleDismiss(false)}
            >
              Mark as Viewed
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
