import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft, ArrowLeftRight, CheckCircle2, History, Scale, ShieldAlert } from "lucide-react"
import {
  finalizeReconciliationAction,
  resolveReconciliationAction,
  updateOpeningBalanceAction,
} from "@/app/actions"
import { AccountBalanceTrendChart } from "@/components/charts/account-balance-chart"
import { IdempotencyInput } from "@/components/idempotency-input"
import { StatusBanner } from "@/components/status-banner"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import { getAccountDetailData } from "@/lib/services/accounts.service"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { previewReconciliation } from "@/lib/services/reconciliation.service"
import { formatLocalDate, localToday } from "@/lib/timezone"
import { formatINR } from "@/lib/utils"

export default async function AccountDetailPage({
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

  const detail = await getAccountDetailData(ctx.userId, id, ctx.timezone)
  if (!detail) notFound()

  const { account, presentBalance, creditsTotal, debitsTotal, trend, recentTransactions, transfers } =
    detail

  const preview =
    query.previewActual !== undefined && query.previewActual !== ""
      ? await previewReconciliation({
          userId: ctx.userId,
          accountId: account.id,
          actualBalance: query.previewActual,
          dateStr: query.previewDate || todayStr,
          timezone: ctx.timezone,
        }).catch(() => null)
      : null

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link
            href="/accounts"
            className="text-xs text-[var(--muted)] hover:text-[var(--text)] inline-flex items-center gap-1 mb-2 no-underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Accounts
          </Link>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight">{account.name}</h1>
            <Badge tone={account.balanceInitializedAt ? "credit" : "delta"}>
              {account.balanceInitializedAt ? "Initialised" : "Uninitialised"}
            </Badge>
            {account.archivedAt && <Badge tone="debit">Archived</Badge>}
          </div>
          <p className="text-sm text-[var(--muted)] mt-1">
            {[
              account.type.replace("_", " "),
              account.institutionName,
              account.lastFourDigits ? `•••• ${account.lastFourDigits}` : null,
              account.lastReconciledAt
                ? `Last reconciled ${formatLocalDate(account.lastReconciledAt, ctx.timezone)}`
                : "Not reconciled yet",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>

        <Button asChild size="sm" variant="secondary">
          <Link href={`/transactions?from=${account.id}`}>
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Transfer from Account
          </Link>
        </Button>
      </div>

      <StatusBanner saved={query.saved} error={query.error} />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Present Recorded Balance</CardDescription>
            <CardTitle className="text-xl font-bold">{formatINR(presentBalance)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[var(--muted)]">
            {account.balanceInitializedAt ? "Ledger-derived from opening balance" : "Estimated (opening balance not set)"}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Opening Balance</CardDescription>
            <CardTitle className="text-xl font-bold">{formatINR(account.openingBalance)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[var(--muted)]">
            {account.openingBalanceDate
              ? `Effective ${formatLocalDate(account.openingBalanceDate, ctx.timezone)}`
              : "Not yet initialised"}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Posted Credits (Since Opening)</CardDescription>
            <CardTitle className="text-xl font-bold text-[var(--credit)]">
              +{formatINR(creditsTotal)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[var(--muted)]">Includes transfers &amp; adjustments</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Posted Debits (Since Opening)</CardDescription>
            <CardTitle className="text-xl font-bold text-[var(--debit)]">
              −{formatINR(debitsTotal)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[var(--muted)]">Excludes voided entries</CardContent>
        </Card>
      </div>

      {/* Balance Trend Chart */}
      <Card>
        <CardHeader>
          <CardTitle>6-Month End-of-Month Balance Trend</CardTitle>
          <CardDescription>Historical ledger balance at each month boundary</CardDescription>
        </CardHeader>
        <CardContent>
          <AccountBalanceTrendChart data={trend} />
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Opening Balance Initialization */}
        <Card>
          <CardHeader>
            <CardTitle>Opening Balance &amp; Boundary</CardTitle>
            <CardDescription>
              Set the verified balance immediately before your ledger tracking start date. Only transactions on or after this date contribute.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form action={updateOpeningBalanceAction} className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <IdempotencyInput />
              <input type="hidden" name="accountId" value={account.id} />
              <label className="field">
                Opening Balance (INR)
                <input
                  name="openingBalance"
                  inputMode="decimal"
                  required
                  defaultValue={account.openingBalance.toFixed(2)}
                />
              </label>
              <label className="field">
                Effective Date
                <input
                  name="effectiveDate"
                  type="date"
                  required
                  defaultValue={
                    account.openingBalanceDate
                      ? formatLocalDate(account.openingBalanceDate, ctx.timezone)
                      : todayStr
                  }
                />
              </label>
              <label className="field sm:col-span-2">
                Audit Reason (optional)
                <input name="reason" maxLength={300} placeholder="Initial bank statement balance" />
              </label>
              <Button type="submit" className="sm:col-span-2">
                Save Opening Balance
              </Button>
            </form>

            {account.balanceAudits.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[var(--border)]">
                <p className="text-xs font-semibold text-[var(--muted)] flex items-center gap-1.5">
                  <History className="h-3.5 w-3.5" />
                  Opening Balance Audit History
                </p>
                {account.balanceAudits.slice(0, 5).map(a => (
                  <div key={a.id} className="text-xs flex justify-between gap-2 text-[var(--muted)]">
                    <span>
                      {a.previousOpeningBalance !== null
                        ? `${formatINR(a.previousOpeningBalance)} → ${formatINR(a.newOpeningBalance)}`
                        : `Initialised to ${formatINR(a.newOpeningBalance)}`}
                      {a.reason ? ` (${a.reason})` : ""}
                    </span>
                    <span className="tabular-nums shrink-0">
                      {formatLocalDate(a.createdAt, ctx.timezone)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Account Reconciliation */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Scale className="h-4 w-4 text-[var(--primary)]" />
              Reconcile with External Statement
            </CardTitle>
            <CardDescription>
              Compare Outflow&apos;s recorded balance against your actual bank, wallet, or cash balance.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form method="GET" action={`/accounts/${account.id}`} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <label className="field">
                Actual Balance (INR)
                <input
                  name="previewActual"
                  inputMode="decimal"
                  required
                  defaultValue={query.previewActual ?? ""}
                  placeholder="83750.00"
                />
              </label>
              <label className="field">
                As of Date
                <input
                  name="previewDate"
                  type="date"
                  required
                  defaultValue={query.previewDate || todayStr}
                />
              </label>
              <Button type="submit" variant="secondary">
                Compare Balance
              </Button>
            </form>

            {preview && (
              <div
                className={`rounded-xl border p-4 space-y-3 text-xs ${
                  preview.isMatch
                    ? "border-[var(--credit)]/40 bg-[var(--credit-bg)]"
                    : "border-[var(--delta)]/40 bg-[var(--delta-bg)]"
                }`}
              >
                <div className="grid grid-cols-3 gap-2 tabular-nums">
                  <div>
                    <span className="text-[var(--muted)] block">Recorded</span>
                    <strong className="text-sm">{formatINR(preview.recordedBalance)}</strong>
                  </div>
                  <div>
                    <span className="text-[var(--muted)] block">Actual</span>
                    <strong className="text-sm">{formatINR(preview.actualBalance)}</strong>
                  </div>
                  <div>
                    <span className="text-[var(--muted)] block">Discrepancy</span>
                    <strong className="text-sm">
                      {formatINR(preview.difference, { signed: true })}
                    </strong>
                  </div>
                </div>

                {preview.isMatch ? (
                  <form action={finalizeReconciliationAction} className="flex items-center justify-between gap-2">
                    <IdempotencyInput />
                    <input type="hidden" name="accountId" value={account.id} />
                    <input type="hidden" name="actualBalance" value={preview.actualBalance} />
                    <input type="hidden" name="expectedRecordedBalance" value={preview.recordedBalance} />
                    <input type="hidden" name="date" value={preview.dateStr} />
                    <input type="hidden" name="resolutionMode" value="MATCH_OR_PENDING" />
                    <span className="text-[var(--credit)] font-medium flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4" />
                      Balances match!
                    </span>
                    <Button type="submit" size="sm">
                      Confirm Reconciliation
                    </Button>
                  </form>
                ) : (
                  <div className="space-y-3 pt-1">
                    <p className="text-[var(--muted)] m-0">
                      Discrepancy detected. Prefer recording missing transactions or editing errors in{" "}
                      <Link href={`/transactions?account=${account.id}`} className="text-[var(--primary)] underline">
                        Transactions
                      </Link>
                      , or save as pending / record an audited balance adjustment below.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <form action={finalizeReconciliationAction}>
                        <IdempotencyInput />
                        <input type="hidden" name="accountId" value={account.id} />
                        <input type="hidden" name="actualBalance" value={preview.actualBalance} />
                        <input type="hidden" name="expectedRecordedBalance" value={preview.recordedBalance} />
                        <input type="hidden" name="date" value={preview.dateStr} />
                        <input type="hidden" name="resolutionMode" value="MATCH_OR_PENDING" />
                        <Button type="submit" variant="secondary" size="sm">
                          Leave Pending
                        </Button>
                      </form>

                      <form action={finalizeReconciliationAction} className="flex flex-wrap items-center gap-2 flex-1">
                        <IdempotencyInput />
                        <input type="hidden" name="accountId" value={account.id} />
                        <input type="hidden" name="actualBalance" value={preview.actualBalance} />
                        <input type="hidden" name="expectedRecordedBalance" value={preview.recordedBalance} />
                        <input type="hidden" name="date" value={preview.dateStr} />
                        <input type="hidden" name="resolutionMode" value="CREATE_ADJUSTMENT" />
                        <input
                          name="notes"
                          required
                          maxLength={500}
                          placeholder="Mandatory adjustment reason"
                          className="flex-1 min-w-[160px] h-8 text-xs"
                        />
                        <Button type="submit" size="sm">
                          Record Adjustment
                        </Button>
                      </form>
                    </div>
                  </div>
                )}
              </div>
            )}

            {account.reconciliations.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[var(--border)]">
                <p className="text-xs font-semibold text-[var(--muted)]">Reconciliation History</p>
                {account.reconciliations.map(r => {
                  const isOk = r.status === "RECONCILED" || r.status === "ADJUSTED"
                  const needsAction = r.status === "PENDING" || r.status === "NEEDS_REVIEW"
                  return (
                    <div
                      key={r.id}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-2.5 text-xs space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <Badge tone={isOk ? "credit" : needsAction ? "delta" : "neutral"}>
                            {r.status}
                          </Badge>
                          <span className="tabular-nums">
                            {formatLocalDate(r.reconciliationDate, ctx.timezone)}
                          </span>
                        </div>
                        <span className="tabular-nums font-medium">
                          Actual {formatINR(r.actualBalance)} · Δ {formatINR(r.difference, { signed: true })}
                        </span>
                      </div>
                      {r.status === "NEEDS_REVIEW" && (
                        <p className="text-[11px] text-[var(--delta-text)] m-0 flex items-center gap-1">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                          A backdated transaction changed the ledger at this boundary. Recalculate to verify.
                        </p>
                      )}
                      {needsAction && (
                        <div className="flex flex-wrap gap-2">
                          <form action={resolveReconciliationAction}>
                            <input type="hidden" name="reconciliationId" value={r.id} />
                            <input type="hidden" name="action" value="RECALCULATE" />
                            <input type="hidden" name="returnTo" value={`/accounts/${account.id}`} />
                            <Button type="submit" size="sm" variant="secondary">
                              Recalculate
                            </Button>
                          </form>
                          {!r.adjustmentTransactionId && !r.difference.isZero() && (
                            <form action={resolveReconciliationAction} className="flex items-center gap-1.5">
                              <IdempotencyInput />
                              <input type="hidden" name="reconciliationId" value={r.id} />
                              <input type="hidden" name="action" value="ADJUST" />
                              <input type="hidden" name="returnTo" value={`/accounts/${account.id}`} />
                              <input
                                name="notes"
                                required
                                maxLength={500}
                                placeholder="Adjustment reason"
                                className="h-8 text-xs w-40"
                              />
                              <Button type="submit" size="sm">
                                Adjust
                              </Button>
                            </form>
                          )}
                          <form action={resolveReconciliationAction}>
                            <input type="hidden" name="reconciliationId" value={r.id} />
                            <input type="hidden" name="action" value="CANCEL" />
                            <input type="hidden" name="returnTo" value={`/accounts/${account.id}`} />
                            <Button type="submit" size="sm" variant="ghost">
                              Cancel
                            </Button>
                          </form>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent Account Transactions & Transfers */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Recent Account Transactions</CardTitle>
          </CardHeader>
          <CardContent>
            {recentTransactions.length === 0 ? (
              <p className="text-xs text-[var(--muted)]">No posted transactions on this account.</p>
            ) : (
              <div className="divide-y divide-[var(--border)] text-xs">
                {recentTransactions.map(t => (
                  <div key={t.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-medium block truncate">
                        {t.description || t.subcategory.name}
                      </span>
                      <span className="text-[var(--muted)]">
                        {formatLocalDate(t.transactionDate, ctx.timezone)} · {t.category.name}
                      </span>
                    </div>
                    <strong
                      className={`tabular-nums shrink-0 ${
                        t.type === "CREDIT" ? "text-[var(--credit)]" : "text-[var(--debit)]"
                      }`}
                    >
                      {t.type === "CREDIT" ? "+" : "−"}
                      {formatINR(t.amount)}
                    </strong>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Account Transfers</CardTitle>
          </CardHeader>
          <CardContent>
            {transfers.length === 0 ? (
              <p className="text-xs text-[var(--muted)]">No transfers involving this account.</p>
            ) : (
              <div className="divide-y divide-[var(--border)] text-xs">
                {transfers.map(tr => {
                  const isOutgoing = tr.sourceAccountId === account.id
                  return (
                    <div key={tr.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-medium block truncate">
                          {isOutgoing
                            ? `To ${tr.destinationAccount.name}`
                            : `From ${tr.sourceAccount.name}`}
                        </span>
                        <span className="text-[var(--muted)]">
                          {formatLocalDate(tr.transferDate, ctx.timezone)}
                          {tr.description ? ` · ${tr.description}` : ""}
                        </span>
                      </div>
                      <strong
                        className={`tabular-nums shrink-0 ${
                          isOutgoing ? "text-[var(--debit)]" : "text-[var(--credit)]"
                        }`}
                      >
                        {isOutgoing ? "−" : "+"}
                        {formatINR(tr.amount)}
                      </strong>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
