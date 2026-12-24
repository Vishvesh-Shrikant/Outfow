"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Check, MoreHorizontal, TrendingUp } from "lucide-react"
import {
  contributionValuationReminderAction,
  dismissMonthlyValuationAction,
  submitMonthlyValuationBatchAction,
} from "@/app/actions"
import { Money } from "@/components/ui/money"
import { emitToast } from "@/components/status-banner"
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Toggle,
} from "@/components/ui/primitives"
import type { MonthlyValuationPopupData } from "@/lib/services/monthly-valuation.service"
import { formatINR } from "@/lib/utils"

function ReminderActionsMenu({
  disabled,
  onAction,
}: {
  disabled: boolean
  onAction: (action: "ALLOTMENT_PENDING" | "POSTPONE" | "DISMISS") => void
}) {
  const [open, setOpen] = useState(false)

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        disabled={disabled}
        aria-label="Reminder options"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)]"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>

      {open && (
        <div className="absolute right-0 top-[calc(100%+4px)] z-50 w-44 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-1 text-xs">
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              onAction("ALLOTMENT_PENDING")
            }}
            className="block w-full text-left rounded-[6px] px-2.5 py-2 text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)]"
          >
            Allotment pending
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              onAction("POSTPONE")
            }}
            className="block w-full text-left rounded-[6px] px-2.5 py-2 text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)]"
          >
            Remind tomorrow
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              onAction("DISMISS")
            }}
            className="block w-full text-left rounded-[6px] px-2.5 py-2 text-[var(--text-secondary)] hover:text-[var(--debit)] hover:bg-[var(--hover-bg)]"
          >
            Dismiss for now
          </button>
        </div>
      )}
    </div>
  )
}

export function MonthlyValuationModal({
  data,
  autoOpen = true,
  triggerLabel,
}: {
  data: MonthlyValuationPopupData
  autoOpen?: boolean
  triggerLabel?: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(autoOpen)
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const todayLocalIso = new Date().toISOString().slice(0, 10)
  const [invInputs, setInvInputs] = useState<
    Record<string, { value: string; date: string; unchanged: boolean }>
  >(() =>
    Object.fromEntries(
      data.investments.map(i => [
        i.id,
        {
          value: "",
          date: i.reminderReasons.includes("INVESTMENT_CONTRIBUTION")
            ? todayLocalIso
            : data.targetDateStr,
          unchanged: false,
        },
      ])
    )
  )

  const [liabInputs, setLiabInputs] = useState<
    Record<string, { value: string; date: string; unchanged: boolean }>
  >(() =>
    Object.fromEntries(
      data.liabilities.map(l => [
        l.id,
        { value: "", date: data.targetDateStr, unchanged: false },
      ])
    )
  )

  const summary = useMemo(() => {
    let prevTotal = 0
    let nextTotal = 0
    let updatedCount = 0

    for (const inv of data.investments) {
      const prev = Number(inv.previousMarketValue)
      prevTotal += prev
      const st = invInputs[inv.id]
      if (st?.unchanged) {
        nextTotal += prev
        updatedCount++
      } else if (st?.value.trim() && Number.isFinite(Number(st.value))) {
        nextTotal += Number(st.value)
        updatedCount++
      } else {
        nextTotal += prev
      }
    }

    for (const l of data.liabilities) {
      const st = liabInputs[l.id]
      if (st?.unchanged || (st?.value.trim() && Number.isFinite(Number(st.value)))) {
        updatedCount++
      }
    }

    const totalItems = data.investments.length + data.liabilities.length
    return {
      prevTotal,
      nextTotal,
      delta: nextTotal - prevTotal,
      updatedCount,
      totalItems,
    }
  }, [data, invInputs, liabInputs])

  function handleSave() {
    setError(null)
    startTransition(async () => {
      try {
        await submitMonthlyValuationBatchAction({
          reportingMonthKey: data.reportingMonthKey,
          investmentUpdates: data.investments.map(i => ({
            investmentId: i.id,
            marketValue: invInputs[i.id]?.value || null,
            confirmUnchanged: invInputs[i.id]?.unchanged ?? false,
            valuationDateStr: invInputs[i.id]?.date || data.targetDateStr,
          })),
          liabilityUpdates: data.liabilities.map(l => ({
            liabilityId: l.id,
            outstandingAmount: liabInputs[l.id]?.value || null,
            confirmUnchanged: liabInputs[l.id]?.unchanged ?? false,
            valuationDateStr: liabInputs[l.id]?.date || data.targetDateStr,
          })),
          idempotencyKey: `batch-${data.reportingMonthKey}-${summary.updatedCount}-${summary.nextTotal.toFixed(2)}`,
        })
        setOpen(false)
        emitToast("Monthly valuations saved.")
        router.refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to save monthly valuations.")
      }
    })
  }

  function handleDismiss(action: "POSTPONE" | "SKIP") {
    setOpen(false)
    startTransition(async () => {
      await dismissMonthlyValuationAction(data.reportingMonthKey, action)
      router.refresh()
    })
  }

  function handleContributionAction(
    reminderId: string,
    action: "ALLOTMENT_PENDING" | "POSTPONE" | "DISMISS"
  ) {
    startTransition(async () => {
      try {
        await contributionValuationReminderAction(reminderId, action)
        router.refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update reminder.")
      }
    })
  }

  return (
    <>
      {triggerLabel && (
        <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(true)}>
          <TrendingUp className="h-3.5 w-3.5" />
          {triggerLabel}
        </Button>
      )}

      <Dialog open={open} onOpenChange={next => (!next ? handleDismiss("POSTPONE") : setOpen(true))}>
        <DialogContent className="max-w-2xl p-0 flex flex-col overflow-hidden">
          {/* Header */}
          <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-[var(--border)] shrink-0">
            <DialogHeader className="mb-0">
              <DialogTitle>Monthly valuations</DialogTitle>
              <DialogDescription>
                {data.reportingMonthKey} · Target date {data.targetDateStr}
              </DialogDescription>
            </DialogHeader>

            {/* 3-number divider summary row (matches Dashboard & Recap) */}
            {data.investments.length > 0 && (
              <div className="mt-4 pt-3 border-t border-[var(--border)] grid grid-cols-3 divide-x divide-[var(--border)] text-xs">
                <div className="pr-3">
                  <span className="text-[var(--muted)] block">Previous</span>
                  <Money value={summary.prevTotal} className="text-sm font-semibold mt-0.5 block" />
                </div>
                <div className="px-3">
                  <span className="text-[var(--muted)] block">Updated</span>
                  <Money value={summary.nextTotal} className="text-sm font-semibold mt-0.5 block" />
                </div>
                <div className="pl-3">
                  <span className="text-[var(--muted)] block">Change</span>
                  <Money value={summary.delta} signed tone="auto" className="text-sm font-semibold mt-0.5 block" />
                </div>
              </div>
            )}

            {error && (
              <p className="mt-3 rounded-[8px] bg-[var(--debit-bg)] px-3 py-2 text-xs text-[var(--debit)] m-0">
                {error}
              </p>
            )}
          </div>

          {/* Scrollable flat divider list */}
          <div className="flex-1 overflow-y-auto overscroll-contain px-5 sm:px-6 py-2 space-y-6">
            {data.investments.length > 0 && (
              <div>
                <h3 className="text-xs font-medium uppercase tracking-wide text-[var(--muted)] py-2 m-0 border-b border-[var(--border)]">
                  Investments ({data.investments.length})
                </h3>
                <ul className="divide-y divide-[var(--border)]">
                  {data.investments.map(inv => {
                    const st = invInputs[inv.id]
                    const meta = [
                      inv.investmentType.toLowerCase().replace("_", " "),
                      inv.updatedCostBasis ? `Cost ${formatINR(inv.updatedCostBasis)}` : null,
                      Number(inv.recentContributionsAmount) > 0
                        ? `+${formatINR(inv.recentContributionsAmount)} added`
                        : null,
                      Number(inv.recentWithdrawalsAmount) > 0
                        ? `-${formatINR(inv.recentWithdrawalsAmount)} withdrawn`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")

                    return (
                      <li key={inv.id} className="py-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-medium text-[var(--text)]">
                                {inv.name}
                              </span>
                              {inv.reminderReasons.includes("INVESTMENT_CONTRIBUTION") && (
                                <Badge tone="delta">Action due</Badge>
                              )}
                              {inv.contributionReminderStatus === "ALLOTMENT_PENDING" && (
                                <Badge tone="neutral">Pending</Badge>
                              )}
                            </div>
                            <p className="text-xs text-[var(--muted)] mt-0.5 mb-0 capitalize">
                              {meta}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <div className="text-right">
                              <Money value={inv.previousMarketValue} className="text-sm font-medium" />
                              {inv.updatedForPeriod && (
                                <span className="inline-flex items-center gap-0.5 text-[11px] text-[var(--credit)] block">
                                  <Check className="h-3 w-3 inline" /> Updated
                                </span>
                              )}
                            </div>
                            {inv.contributionReminderId && (
                              <ReminderActionsMenu
                                disabled={isPending}
                                onAction={action =>
                                  handleContributionAction(inv.contributionReminderId!, action)
                                }
                              />
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                          <div className="relative sm:col-span-5">
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[var(--muted)]"
                            >
                              ₹
                            </span>
                            <input
                              inputMode="decimal"
                              placeholder="New value"
                              disabled={st.unchanged}
                              value={st.unchanged ? inv.previousMarketValue : st.value}
                              onChange={e =>
                                setInvInputs(prev => ({
                                  ...prev,
                                  [inv.id]: { ...prev[inv.id], value: e.target.value },
                                }))
                              }
                              className="!pl-7 tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-4">
                            <input
                              type="date"
                              value={st.date}
                              onChange={e =>
                                setInvInputs(prev => ({
                                  ...prev,
                                  [inv.id]: { ...prev[inv.id], date: e.target.value },
                                }))
                              }
                            />
                          </div>
                          <div className="sm:col-span-3 sm:justify-self-end">
                            <Toggle
                              checked={st.unchanged}
                              onCheckedChange={checked =>
                                setInvInputs(prev => ({
                                  ...prev,
                                  [inv.id]: { ...prev[inv.id], unchanged: checked },
                                }))
                              }
                              label="Unchanged"
                            />
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}

            {data.liabilities.length > 0 && (
              <div>
                <h3 className="text-xs font-medium uppercase tracking-wide text-[var(--muted)] py-2 m-0 border-b border-[var(--border)]">
                  Liabilities ({data.liabilities.length})
                </h3>
                <ul className="divide-y divide-[var(--border)]">
                  {data.liabilities.map(l => {
                    const st = liabInputs[l.id]
                    return (
                      <li key={l.id} className="py-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <span className="text-sm font-medium text-[var(--text)] block">
                              {l.name}
                            </span>
                            <span className="text-xs text-[var(--muted)] capitalize">
                              {l.liabilityType.toLowerCase().replace("_", " ")}
                            </span>
                          </div>
                          <div className="text-right shrink-0">
                            <Money
                              value={l.previousOutstanding}
                              tone={Number(l.previousOutstanding) > 0 ? "debit" : "neutral"}
                              className="text-sm font-medium"
                            />
                            {l.updatedForPeriod && (
                              <span className="inline-flex items-center gap-0.5 text-[11px] text-[var(--credit)] block">
                                <Check className="h-3 w-3 inline" /> Updated
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                          <div className="relative sm:col-span-5">
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[var(--muted)]"
                            >
                              ₹
                            </span>
                            <input
                              inputMode="decimal"
                              placeholder="New balance"
                              disabled={st.unchanged}
                              value={st.unchanged ? l.previousOutstanding : st.value}
                              onChange={e =>
                                setLiabInputs(prev => ({
                                  ...prev,
                                  [l.id]: { ...prev[l.id], value: e.target.value },
                                }))
                              }
                              className="!pl-7 tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-4">
                            <input
                              type="date"
                              value={st.date}
                              onChange={e =>
                                setLiabInputs(prev => ({
                                  ...prev,
                                  [l.id]: { ...prev[l.id], date: e.target.value },
                                }))
                              }
                            />
                          </div>
                          <div className="sm:col-span-3 sm:justify-self-end">
                            <Toggle
                              checked={st.unchanged}
                              onCheckedChange={checked =>
                                setLiabInputs(prev => ({
                                  ...prev,
                                  [l.id]: { ...prev[l.id], unchanged: checked },
                                }))
                              }
                              label="Unchanged"
                            />
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </div>

          {/* Sticky Footer */}
          <div className="px-5 sm:px-6 py-4 border-t border-[var(--border)] bg-[var(--surface-elevated)] flex flex-wrap items-center justify-between gap-3 shrink-0 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-4">
            <span className="text-xs text-[var(--muted)] tabular-nums">
              {summary.updatedCount} of {summary.totalItems} updated
            </span>
            <div className="flex items-center gap-2 ml-auto">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isPending}
                onClick={() => handleDismiss("SKIP")}
              >
                Skip
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isPending}
                onClick={() => handleDismiss("POSTPONE")}
              >
                Later
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={isPending || summary.updatedCount === 0}
                onClick={handleSave}
              >
                {isPending ? "Saving…" : "Save updates"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
