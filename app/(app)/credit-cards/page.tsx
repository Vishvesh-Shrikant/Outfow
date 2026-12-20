import { Suspense } from "react"
import Link from "next/link"
import { CreditCard } from "lucide-react"
import {
  confirmStatementAction,
  generateStatementAction,
  recordCardRepaymentAction,
  saveCreditCardAction,
} from "@/app/actions"
import { IdempotencyInput } from "@/components/idempotency-input"
import { StatusBanner } from "@/components/status-banner"
import { Money } from "@/components/ui/money"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives"
import { Money } from "@/components/ui/money"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives"
import { FormCardSkeleton, ListCardSkeleton, MetricGridSkeleton } from "@/components/ui/skeletons"
import { db } from "@/lib/db"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { listCreditCardsWithMetrics } from "@/lib/services/credit-cards.service"
import { formatLocalDate, localMonthKey, localToday } from "@/lib/timezone"
import { formatINR } from "@/lib/utils"

async function CreditCardsContent({
  userId,
  timezone,
}: {
  userId: string
  timezone: string
}) {
  const todayStr = localToday(timezone)
  const curMonth = localMonthKey(timezone)

  const [ccData, assetAccounts] = await Promise.all([
    listCreditCardsWithMetrics(userId, timezone),
    db.financialAccount.findMany({
      where: {
        userId,
        archivedAt: null,
        type: { in: ["SAVINGS", "CURRENT", "CASH", "WALLET"] },
      },
      orderBy: { name: "asc" },
    }),
  ])

  return (
    <>

      <Card className="border-[var(--primary)]/30 bg-[var(--surface-elevated)]/60">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">How Credit Card Debits &amp; Repayments Work</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-[var(--muted)]">
          <div className="space-y-1">
            <p className="font-semibold text-[var(--text)] m-0">1. Recording Card Purchases &amp; Fees (Debits)</p>
            <p className="m-0">
              Go to{" "}
              <Link href="/transactions" className="text-[var(--primary)] underline">
                Transactions
              </Link>{" "}
              and record a <strong>Debit</strong> with your credit card selected as the{" "}
              <strong>Financial Account</strong>. This increases your outstanding card liability and
              counts toward recognised expenditure without reducing your bank balance. For merchant
              refunds, record a <strong>Credit</strong> on the card with{" "}
              <em>Mark Credit as Expense Refund</em> checked.
            </p>
          </div>
          <div className="space-y-1">
            <p className="font-semibold text-[var(--text)] m-0">2. Recording Card Repayments (Transfers)</p>
            <p className="m-0">
              Use <strong>Record Card Repayment (Transfer)</strong> on this page (or{" "}
              <Link href="/transactions" className="text-[var(--primary)] underline">
                Transfer Between Accounts
              </Link>{" "}
              from your bank account to the card). Repayments are recorded as transfers—not new
              expenses—so your bank balance and card liability both decrease without double-counting
              spending, and open statements are paid oldest-first.
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="rounded-[12px] bg-[var(--surface)] p-6 space-y-5">
        <div>
          <p className="text-[13px] font-medium text-[var(--text-secondary)] m-0">Total outstanding</p>
          <Money
            value={ccData.totalOutstanding}
            tone={Number(ccData.totalOutstanding) > 0 ? "debit" : "neutral"}
            odometer
            className="text-3xl sm:text-4xl font-semibold tracking-tight mt-1.5 block"
          />
        </div>
        <div className="pt-4 border-t border-[var(--border)] flex flex-wrap items-center gap-x-8 gap-y-2 text-sm">
          <div className="flex items-baseline gap-2">
            <span className="text-[13px] text-[var(--muted)]">Billed unpaid</span>
            <Money value={ccData.totalUpcomingDue} className="font-medium" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-[13px] text-[var(--muted)]">Combined limit</span>
            <Money value={ccData.totalCreditLimit} className="font-medium" />
          </div>
        </div>
      </div>

      {/* Add Credit Card */}
      <Card>
        <CardHeader>
          <CardTitle>Add Credit Card</CardTitle>
          <CardDescription>
            Optional last 4 digits only. Never enter full numbers, CVV, or PIN.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={saveCreditCardAction} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <IdempotencyInput />
            <label className="field">
              Card Name
              <input name="name" required maxLength={100} placeholder="e.g. HDFC Regalia" />
            </label>
            <label className="field">
              Issuer (optional)
              <input name="institutionName" maxLength={100} placeholder="e.g. HDFC Bank" />
            </label>
            <label className="field">
              Last 4 Digits (optional)
              <input name="lastFourDigits" maxLength={4} pattern="[0-9]{4}" inputMode="numeric" placeholder="9012" />
            </label>
            <label className="field">
              Credit Limit (INR)
              <input name="creditLimit" required inputMode="decimal" placeholder="200000.00" />
            </label>
            <label className="field">
              Statement Day (1–31)
              <input name="statementDay" type="number" min={1} max={31} required defaultValue={15} />
            </label>
            <label className="field">
              Due Days After Statement
              <input name="dueDaysAfterStatement" type="number" min={1} max={45} defaultValue={20} />
            </label>
            <label className="field">
              Initial Outstanding (optional)
              <input name="initialOutstanding" inputMode="decimal" placeholder="0.00" />
            </label>
            <div className="flex items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--muted)] cursor-pointer">
                <input type="checkbox" name="remindersEnabled" defaultChecked className="min-h-0 h-4 w-4" />
                Reminders
              </label>
              <Button type="submit">Add Card</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {ccData.cards.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <CreditCard className="h-9 w-9 mx-auto text-[var(--muted)] mb-3" />
            <p className="text-sm font-medium">No credit cards configured</p>
            <p className="text-xs text-[var(--muted)] mt-1">
              Add a credit card above to track utilisation, billing cycles, statements, and repayments.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {ccData.cards.map(card => {
            const utilNum = Number(card.utilisationPct)
            const barTone =
              utilNum >= 75 ? "bg-[var(--debit)]" : utilNum >= 30 ? "bg-[var(--delta)]" : "bg-[var(--credit)]"
            return (
              <Card key={card.profile.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-4 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <CardTitle>{card.account.name}</CardTitle>
                      {card.isOverLimit && <Badge tone="debit">Over Limit</Badge>}
                      {Number(card.overpaymentCreditExact) > 0 && (
                        <Badge tone="credit">
                          Credit Balance: {formatINR(card.overpaymentCreditExact)}
                        </Badge>
                      )}
                    </div>
                    <CardDescription className="mt-1">
                      {card.account.lastFourDigits ? `•••• ${card.account.lastFourDigits} · ` : ""}
                      Statement day {card.profile.statementDay} · Due {card.profile.dueDaysAfterStatement} days after statement · Limit {formatINR(card.profile.creditLimit)}
                    </CardDescription>
                  </div>
                  <div className="text-right tabular-nums">
                    <span className="text-[11px] text-[var(--muted)] block">Recorded Outstanding</span>
                    <strong className="text-xl font-bold text-[var(--debit)]">
                      {formatINR(card.outstandingExact)}
                    </strong>
                  </div>
                </CardHeader>

                <CardContent className="space-y-5">
                  {/* Utilisation bar */}
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs tabular-nums">
                      <span>Credit Utilisation: <strong>{card.utilisationPct}%</strong></span>
                      <span className="text-[var(--muted)]">
                        Est. Available Credit: <strong>{formatINR(card.availableCreditExact)}</strong>
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-[var(--surface-elevated)] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${barTone}`}
                        style={{ width: `${Math.min(utilNum, 100)}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap gap-4 text-xs text-[var(--muted)] tabular-nums pt-1">
                      <span>Billed Unpaid: <strong className="text-[var(--text)]">{formatINR(card.billedOutstandingExact)}</strong></span>
                      <span>Unbilled Estimate: <strong className="text-[var(--text)]">{formatINR(card.unbilledAmountExact)}</strong></span>
                    </div>
                  </div>

                  {/* Repayment & Statement Generation */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <form
                      action={recordCardRepaymentAction}
                      className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 space-y-3"
                    >
                      <IdempotencyInput />
                      <input type="hidden" name="creditCardAccountId" value={card.account.id} />
                      <p className="text-xs font-semibold m-0">Record Card Repayment (Transfer)</p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <label className="field">
                          From Bank Account
                          <select name="sourceAccountId" required className="h-9 text-xs">
                            <option value="">Select bank</option>
                            {assetAccounts.map(a => (
                              <option key={a.id} value={a.id}>
                                {a.name}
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
                            defaultValue={Number(card.outstandingExact) > 0 ? card.outstandingExact : ""}
                            className="h-9 text-xs"
                          />
                        </label>
                        <label className="field">
                          Repayment Date
                          <input name="date" type="date" required defaultValue={todayStr} className="h-9 text-xs" />
                        </label>
                      </div>
                      <Button type="submit" size="sm">Record &amp; Allocate Repayment</Button>
                    </form>

                    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 space-y-3">
                      <p className="text-xs font-semibold m-0">Generate Statement Cycle</p>
                      <form action={generateStatementAction} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="profileId" value={card.profile.id} />
                        <label className="field flex-1">
                          Cycle Month (YYYY-MM)
                          <input name="month" type="month" required defaultValue={curMonth} className="h-9 text-xs" />
                        </label>
                        <Button type="submit" size="sm" variant="secondary">
                          Generate Statement
                        </Button>
                      </form>
                      <p className="text-[11px] text-[var(--muted)] m-0">
                        Generated statements are estimates from recorded ledger entries until you confirm the issuer amount.
                      </p>
                    </div>
                  </div>

                  {/* Statements table */}
                  {card.statements.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-[var(--muted)] m-0">Statements</p>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs border-collapse tabular-nums">
                          <thead>
                            <tr className="border-b border-[var(--border)] text-left text-[var(--muted)]">
                              <th className="py-2 pr-3">Cycle</th>
                              <th className="py-2 px-3">Due Date</th>
                              <th className="py-2 px-3 text-right">Statement</th>
                              <th className="py-2 px-3 text-right">Paid</th>
                              <th className="py-2 px-3 text-right">Remaining</th>
                              <th className="py-2 px-3">Status</th>
                              <th className="py-2 pl-3 text-right">Confirm Issuer</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border)]">
                            {card.statements.map(s => (
                              <tr key={s.id}>
                                <td className="py-2 pr-3 whitespace-nowrap">
                                  {s.cycleStartStr} → {s.cycleEndStr}
                                </td>
                                <td className="py-2 px-3 whitespace-nowrap">{s.dueDateStr}</td>
                                <td className="py-2 px-3 text-right font-medium">
                                  {formatINR(s.statementAmount)}
                                  {!s.isConfirmed && (
                                    <span className="text-[10px] text-[var(--muted)] block">Est.</span>
                                  )}
                                </td>
                                <td className="py-2 px-3 text-right text-[var(--credit)]">
                                  {formatINR(s.paidAmount)}
                                </td>
                                <td className="py-2 px-3 text-right font-semibold">
                                  {formatINR(s.remainingExact)}
                                </td>
                                <td className="py-2 px-3">
                                  {s.isOverdue ? (
                                    <Badge tone="debit">OVERDUE</Badge>
                                  ) : (
                                    <span className="text-[var(--muted)] capitalize">
                                      {s.status.toLowerCase()}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 pl-3 text-right">
                                  {!s.isConfirmed ? (
                                    <form action={confirmStatementAction} className="inline-flex items-center gap-1">
                                      <input type="hidden" name="statementId" value={s.id} />
                                      <input
                                        name="statementAmount"
                                        inputMode="decimal"
                                        defaultValue={s.statementAmount.toFixed(2)}
                                        className="w-24 h-7 text-xs"
                                      />
                                      <Button type="submit" size="sm" variant="secondary">
                                        Confirm
                                      </Button>
                                    </form>
                                  ) : (
                                    <span className="text-[var(--credit)]">Confirmed</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Recent Card Transactions */}
                  {card.recentTransactions.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-[var(--border)]">
                      <p className="text-xs font-semibold text-[var(--muted)] m-0">Recent Card Activity</p>
                      <div className="divide-y divide-[var(--border)] text-xs">
                        {card.recentTransactions.slice(0, 5).map(t => (
                          <div key={t.id} className="py-1.5 flex items-center justify-between gap-2">
                            <span>
                              {formatLocalDate(t.transactionDate, timezone)} ·{" "}
                              <strong>{t.description || t.subcategory.name}</strong> ({t.category.name})
                            </span>
                            <strong
                              className={`tabular-nums ${
                                t.type === "CREDIT" ? "text-[var(--credit)]" : "text-[var(--debit)]"
                              }`}
                            >
                              {t.type === "CREDIT" ? "−" : "+"}
                              {formatINR(t.amount)}
                            </strong>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </>
  )
}

export default async function CreditCardsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams

  return (
    <div className="space-y-6">
      <PageHeader
        title="Credit Cards"
        subtitle="Track balances, billing cycles, statements, and repayments."
        actions={
          <Button asChild size="sm">
            <Link href="/transactions?add=1">Record purchase</Link>
          </Button>
        }
      />
      <PageHeader
        title="Credit Cards"
        subtitle="Track balances, billing cycles, statements, and repayments."
        actions={
          <Button asChild size="sm">
            <Link href="/transactions?add=1">Record purchase</Link>
          </Button>
        }
      />

      <StatusBanner saved={query.saved} error={query.error} />

      <Suspense
        fallback={
          <div className="space-y-6">
            <MetricGridSkeleton count={3} />
            <FormCardSkeleton fields={4} />
            <ListCardSkeleton rows={4} />
          </div>
        }
      >
        <div className="space-y-6 outflow-reveal">
          <CreditCardsContent userId={ctx.userId} timezone={ctx.timezone} />
        </div>
      </Suspense>
    </div>
  )
}
