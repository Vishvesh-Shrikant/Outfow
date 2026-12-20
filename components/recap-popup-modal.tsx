"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { acknowledgeRecapAction } from "@/app/actions"
import { Money } from "@/components/ui/money"
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/primitives"
import { RankedCategoryList } from "@/components/ui/ranked-category-list"
import type { MonthlyRecapSnapshot } from "@/lib/services/recaps.service"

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

  const topDebitRows = snapshot.debitByCategory.slice(0, 5).map(cat => ({
    id: cat.categoryId,
    name: cat.name,
    amount: cat.amount,
    percentage: cat.percentage,
  }))

  return (
    <Dialog open={open} onOpenChange={handleDismiss}>
      <DialogContent className="max-w-lg p-0 flex flex-col max-h-[90dvh] overflow-hidden">
        {/* Fixed Header + 3-number divider summary */}
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-[var(--border)] shrink-0">
          <DialogHeader className="mb-0">
            <div className="flex items-center gap-2">
              <DialogTitle>{monthKey} recap</DialogTitle>
              {revision > 1 && <Badge tone="delta">Revised</Badge>}
            </div>
            <DialogDescription>
              {snapshot.transactionCount} transactions in {monthKey}.
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 pt-3 border-t border-[var(--border)] grid grid-cols-3 divide-x divide-[var(--border)] text-xs">
            <div className="pr-3">
              <span className="text-[var(--muted)] block">Credit</span>
              <Money value={snapshot.totalCredits} tone="credit" className="text-sm font-semibold mt-0.5 block" />
            </div>
            <div className="px-3">
              <span className="text-[var(--muted)] block">Debit</span>
              <Money value={snapshot.totalDebits} tone="debit" className="text-sm font-semibold mt-0.5 block" />
            </div>
            <div className="pl-3">
              <span className="text-[var(--muted)] block">Net</span>
              <Money
                value={snapshot.cashFlowDelta}
                signed
                tone="auto"
                className="text-sm font-semibold mt-0.5 block"
              />
            </div>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 space-y-6">
          {snapshot.netWorthSummary && (
            <div className="space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-[var(--border)]">
                <h3 className="text-xs font-medium uppercase tracking-wide text-[var(--muted)] m-0">
                  Net worth &amp; portfolio
                </h3>
                {snapshot.netWorthSummary.completenessStatus !== "COMPLETE" && (
                  <span className="text-xs text-[var(--muted)]">est.</span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-[var(--muted)] block">Net worth</span>
                  <Money value={snapshot.netWorthSummary.closingNetWorth} className="text-sm font-semibold mt-0.5 block" />
                </div>
                <div>
                  <span className="text-[var(--muted)] block">Change</span>
                  {snapshot.netWorthSummary.monthlyNetWorthChange ? (
                    <Money
                      value={snapshot.netWorthSummary.monthlyNetWorthChange}
                      signed
                      tone="auto"
                      className="text-sm font-semibold mt-0.5 block"
                    />
                  ) : (
                    <span className="text-sm text-[var(--muted)] mt-0.5 block">—</span>
                  )}
                </div>
                <div>
                  <span className="text-[var(--muted)] block">Portfolio</span>
                  <Money value={snapshot.netWorthSummary.closingPortfolioValue} className="text-sm font-semibold mt-0.5 block" />
                </div>
                <div>
                  <span className="text-[var(--muted)] block">Contributions</span>
                  <Money value={snapshot.netWorthSummary.investmentContributions} className="text-sm font-semibold mt-0.5 block" />
                </div>
              </div>
            </div>
          )}

          {topDebitRows.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-medium uppercase tracking-wide text-[var(--muted)] pb-2 m-0 border-b border-[var(--border)]">
                Top spending categories
              </h3>
              <RankedCategoryList items={topDebitRows} />
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-5 sm:px-6 py-4 border-t border-[var(--border)] bg-[var(--surface-elevated)] flex items-center justify-end gap-2 shrink-0 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-4">
          <Button asChild variant="secondary" size="sm">
            <Link href="/recaps" onClick={() => handleDismiss(false)}>
              All recaps
            </Link>
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={isPending}
            onClick={() => handleDismiss(false)}
          >
            Mark as viewed
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
