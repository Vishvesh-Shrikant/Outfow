"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { TrendingUp } from "lucide-react"
import {
  contributionValuationReminderAction,
  dismissMonthlyValuationAction,
  submitMonthlyValuationBatchAction,
} from "@/app/actions"
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/primitives"
import type { MonthlyValuationPopupData } from "@/lib/services/monthly-valuation.service"
import { formatINR } from "@/lib/utils"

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
      remainingCount: Math.max(0, totalItems - updatedCount),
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
        <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-center gap-2 flex-wrap">
              <TrendingUp className="h-5 w-5 text-[var(--primary)]" />
              <DialogTitle>Monthly Portfolio &amp; Liability Valuation ({data.reportingMonthKey})</DialogTitle>
              <Badge tone="delta">Target: {data.targetDateStr}</Badge>
            </div>
            <DialogDescription>
              Update your market values and outstanding liabilities to keep your net worth history accurate. Blank entries remain pending; partial updates are saved.
            </DialogDescription>
          </DialogHeader>

          {error && (
            <p className="rounded-lg border border-[var(--debit)]/40 bg-[var(--debit-bg)] px-3 py-2 text-xs text-[var(--debit)] m-0">
              {error}
            </p>
          )}

          <div className="space-y-4">
            {data.investments.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] m-0">
                  Investments ({data.investments.length})
                </h3>
                {data.investments.map(inv => {
                  const st = invInputs[inv.id]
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
                    <div
                      key={inv.id}
                      className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <strong className="text-sm">{inv.name}</strong>
                            {inv.reminderReasons.includes("INVESTMENT_CONTRIBUTION") && (
                              <Badge tone="delta">Contribution Due</Badge>
                            )}
                            {inv.reminderReasons.includes("MONTHLY_VALUATION") && (
                              <Badge tone="neutral">Monthly</Badge>
                            )}
                            {inv.contributionReminderStatus === "ALLOTMENT_PENDING" && (
                              <Badge tone="neutral">Allotment Pending</Badge>
                            )}
                          </div>
                          <span className="text-[var(--muted)] block tabular-nums">
                            {inv.investmentType.replace("_", " ")} · Previous:{" "}
                            {formatINR(inv.previousMarketValue)}
                            {inv.previousValuationDateStr ? ` (${inv.previousValuationDateStr})` : ""}
                            {inv.updatedCostBasis ? ` · Cost Basis: ${formatINR(inv.updatedCostBasis)}` : ""}
                          </span>
                          {(Number(inv.recentContributionsAmount) > 0 ||
                            Number(inv.recentWithdrawalsAmount) > 0) && (
                            <span className="text-[11px] text-[var(--primary)] block tabular-nums mt-0.5">
                              {Number(inv.recentContributionsAmount) > 0
                                ? `Recent contributions: +${formatINR(inv.recentContributionsAmount)}`
                                : ""}
                              {Number(inv.recentContributionsAmount) > 0 &&
                              Number(inv.recentWithdrawalsAmount) > 0
                                ? " · "
                                : ""}
                              {Number(inv.recentWithdrawalsAmount) > 0
                                ? `Recent withdrawals: -${formatINR(inv.recentWithdrawalsAmount)}`
                                : ""}
                            </span>
                          )}
                        </div>
                        {inv.updatedForPeriod && <Badge tone="credit">Updated</Badge>}
                      </div>

                      {inv.contributionReminderId && (
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={isPending}
                            onClick={() =>
                              handleContributionAction(inv.contributionReminderId!, "ALLOTMENT_PENDING")
                            }
                          >
                            Allotment Pending
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={isPending}
                            onClick={() =>
                              handleContributionAction(inv.contributionReminderId!, "POSTPONE")
                            }
                          >
                            Remind Tomorrow
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={isPending}
                            onClick={() =>
                              handleContributionAction(inv.contributionReminderId!, "DISMISS")
                            }
                          >
                            Dismiss for Now
                          </Button>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                        <input
                          inputMode="decimal"
                          placeholder="Enter updated ₹ value"
                          disabled={st.unchanged}
                          value={st.unchanged ? inv.previousMarketValue : st.value}
                          onChange={e =>
                            setInvInputs(prev => ({
                              ...prev,
                              [inv.id]: { ...prev[inv.id], value: e.target.value },
                            }))
                          }
                          className="h-8 text-xs"
                        />
                        <input
                          type="date"
                          value={st.date}
                          onChange={e =>
                            setInvInputs(prev => ({
                              ...prev,
                              [inv.id]: { ...prev[inv.id], date: e.target.value },
                            }))
                          }
                          className="h-8 text-xs"
                        />
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={st.unchanged}
                            onChange={e =>
                              setInvInputs(prev => ({
                                ...prev,
                                [inv.id]: { ...prev[inv.id], unchanged: e.target.checked },
                              }))
                            }
                            className="min-h-0 h-3.5 w-3.5"
                          />
                          Confirm unchanged
                        </label>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {data.liabilities.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] m-0">
                  Outstanding Liabilities ({data.liabilities.length})
                </h3>
                {data.liabilities.map(l => {
                  const st = liabInputs[l.id]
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
                    <div
                      key={l.id}
                      className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div>
                          <strong className="text-sm">{l.name}</strong>
                          <span className="text-[var(--muted)] block tabular-nums">
                            {l.liabilityType.replace("_", " ")} · Previous:{" "}
                            {formatINR(l.previousOutstanding)}
                            {l.previousValuationDateStr ? ` (${l.previousValuationDateStr})` : ""}
                          </span>
                        </div>
                        {l.updatedForPeriod && <Badge tone="credit">Updated</Badge>}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                        <input
                          inputMode="decimal"
                          placeholder="Updated outstanding ₹"
                          disabled={st.unchanged}
                          value={st.unchanged ? l.previousOutstanding : st.value}
                          onChange={e =>
                            setLiabInputs(prev => ({
                              ...prev,
                              [l.id]: { ...prev[l.id], value: e.target.value },
                            }))
                          }
                          className="h-8 text-xs"
                        />
                        <input
                          type="date"
                          value={st.date}
                          onChange={e =>
                            setLiabInputs(prev => ({
                              ...prev,
                              [l.id]: { ...prev[l.id], date: e.target.value },
                            }))
                          }
                          className="h-8 text-xs"
                        />
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={st.unchanged}
                            onChange={e =>
                              setLiabInputs(prev => ({
                                ...prev,
                                [l.id]: { ...prev[l.id], unchanged: e.target.checked },
                              }))
                            }
                            className="min-h-0 h-3.5 w-3.5"
                          />
                          Confirm unchanged
                        </label>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
              <div>
                <span className="text-[var(--muted)] block">Previous Portfolio</span>
                <strong>{formatINR(summary.prevTotal)}</strong>
              </div>
              <div>
                <span className="text-[var(--muted)] block">Updated Portfolio</span>
                <strong>{formatINR(summary.nextTotal)}</strong>
              </div>
              <div>
                <span className="text-[var(--muted)] block">Portfolio Change</span>
                <strong className={summary.delta >= 0 ? "text-[var(--credit)]" : "text-[var(--debit)]"}>
                  {formatINR(summary.delta, { signed: true })}
                </strong>
              </div>
              <div>
                <span className="text-[var(--muted)] block">Progress</span>
                <strong>
                  {summary.updatedCount} updated · {summary.remainingCount} left
                </strong>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" size="sm" disabled={isPending} onClick={() => handleDismiss("SKIP")}>
                Skip for Now
              </Button>
              <Button type="button" variant="secondary" size="sm" disabled={isPending} onClick={() => handleDismiss("POSTPONE")}>
                Remind Me Later
              </Button>
              <Button type="button" size="sm" disabled={isPending || summary.updatedCount === 0} onClick={handleSave}>
                {isPending ? "Saving..." : "Save Updates"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
