import { RecurrenceFrequency } from "@prisma/client"
import Link from "next/link"
import { AlertTriangle, CalendarClock, CheckCircle2, Edit3, PauseCircle, PlayCircle, SkipForward, XCircle } from "lucide-react"
import { manageRecurring, saveRecurring } from "@/app/actions"
import { IdempotencyInput } from "@/components/idempotency-input"
import { StatusBanner } from "@/components/status-banner"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import { db } from "@/lib/db"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { formatReminderTime, listRecurringWorkspace } from "@/lib/services/recurring.service"
import { fromDbDate, localDateStartUtc, localMonthKey, monthStartStr } from "@/lib/timezone"
import { formatINR } from "@/lib/utils"

const FREQ_LABELS: Record<RecurrenceFrequency, string> = {
  WEEKLY: "Weekly",
  MONTHLY: "Monthly",
  QUARTERLY: "Quarterly",
  YEARLY: "Yearly",
}

export default async function RecurringPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams

  const [accounts, categories, workspace, investments] = await Promise.all([
    db.financialAccount.findMany({
      where: { userId: ctx.userId, archivedAt: null },
      orderBy: { name: "asc" },
    }),
    db.category.findMany({
      where: {
        userId: ctx.userId,
        archivedAt: null,
        direction: { in: ["DEBIT", "BOTH"] },
      },
      orderBy: { name: "asc" },
      include: { subcategories: { where: { archivedAt: null }, orderBy: { name: "asc" } } },
    }),
    listRecurringWorkspace(ctx.userId, ctx.timezone),
    db.investment.findMany({
      where: { userId: ctx.userId, status: "ACTIVE" },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ])

  const ready = accounts.length > 0 && categories.some(c => c.subcategories.length > 0)
  const editing = query.edit
    ? workspace.schedules.find(s => s.id === query.edit && s.status !== "CANCELLED") ?? null
    : null

  const curMonth = localMonthKey(ctx.timezone)
  const monthStartUtc = localDateStartUtc(monthStartStr(curMonth), ctx.timezone)
  const savingsAccounts = accounts.filter(a => a.type === "SAVINGS")

  const actionableOccurrences = [
    ...workspace.overdueOccurrences,
    ...workspace.dueTodayOccurrences,
    ...workspace.upcomingOccurrences,
  ]

  return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Recurring Payments &amp; Reminders</h1>
          <p className="text-sm font-normal text-[var(--muted)] mt-1">
            Manage scheduled bill payments, subscriptions, SIPs, and permanent monthly account reconciliation reminders.
          </p>
        </div>

        <StatusBanner saved={query.saved} error={query.error} />

        {savingsAccounts.length > 0 && (
          <Card className="border-[var(--primary)]/40 bg-[var(--surface-elevated)]/60">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <CardTitle className="text-base font-semibold flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-[var(--primary)]" />
                  Savings Account Monthly Opening Balance &amp; Reconciliation
                </CardTitle>
                <Badge tone="primary">Permanent · 1st of Every Month</Badge>
              </div>
              <CardDescription className="text-xs font-normal">
                Scheduled automatically on the 1st of every month for all active savings accounts to update the monthly opening balance and reconcile with your bank statement.
              </CardDescription>
            </CardHeader>
            <CardContent className="divide-y divide-[var(--border)]">
              {savingsAccounts.map(sav => {
                const reconciledThisMonth =
                  sav.lastReconciledAt !== null && sav.lastReconciledAt >= monthStartUtc
                const openingUpdatedThisMonth =
                  sav.openingBalanceDate !== null && sav.openingBalanceDate >= monthStartUtc
                const upToDate = reconciledThisMonth && openingUpdatedThisMonth
                return (
                  <div key={sav.id} className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-[var(--text)]">{sav.name}</span>
                        <Badge tone={upToDate ? "credit" : "delta"}>
                          {upToDate ? `Completed for ${curMonth}` : `Due for ${curMonth}`}
                        </Badge>
                      </div>
                      <p className="text-xs font-normal text-[var(--muted)] m-0 mt-0.5 tabular-nums">
                        Purpose: Update {curMonth} opening balance &amp; reconcile recorded ledger balance
                      </p>
                    </div>
                    <Button asChild size="sm" variant={upToDate ? "secondary" : "default"}>
                      <Link href={`/accounts/${sav.id}`}>
                        {upToDate ? "View Account" : "Update & Reconcile →"}
                      </Link>
                    </Button>
                  </div>
                )
              })}
            </CardContent>
          </Card>
        )}

        {actionableOccurrences.length > 0 && (
          <Card className="border-[var(--primary)]/40">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-[var(--primary)]" />
                Actionable Payment Occurrences ({actionableOccurrences.length})
              </CardTitle>
              <CardDescription>
                Confirm actual payment amount and date, or skip an occurrence without affecting future cycles. Paused schedules are excluded until resumed.
              </CardDescription>
            </CardHeader>
            <CardContent className="divide-y divide-[var(--border)]">
              {actionableOccurrences.map(occ => (
                <div key={occ.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <strong className="text-sm font-semibold">{occ.paymentName}</strong>
                        <Badge tone="neutral">
                          {occ.fundName ? "Investment SIP Payment" : "Scheduled Bill / Autopay"}
                        </Badge>
                        {occ.derivedState === "OVERDUE" ? (
                          <Badge tone="debit">
                            <AlertTriangle className="h-3 w-3" />
                            Overdue ({occ.dueStr})
                          </Badge>
                        ) : occ.derivedState === "DUE_TODAY" ? (
                          <Badge tone="delta">Due Today ({occ.dueStr})</Badge>
                        ) : (
                          <Badge tone="primary">Upcoming ({occ.dueStr})</Badge>
                        )}
                        {occ.fundName && <Badge tone="primary">{occ.fundName}</Badge>}
                      </div>
                      <span className="text-xs font-normal text-[var(--muted)] block mt-1 tabular-nums">
                        {occ.derivedState === "OVERDUE"
                          ? "Action required: confirm payment or skip"
                          : "Action: confirm when paid"}{" "}
                        · Expected {formatINR(occ.expectedAmount)} from {occ.account.name} ·{" "}
                        {occ.category.name} / {occ.subcategory.name}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <details className="relative">
                        <summary className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] px-3 py-1.5 text-xs font-semibold cursor-pointer list-none">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Confirm Paid
                        </summary>
                        <form
                          action={manageRecurring}
                          className="mt-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 space-y-2.5 w-72 shadow-xl"
                        >
                          <IdempotencyInput />
                          <input type="hidden" name="intent" value="confirm" />
                          <input type="hidden" name="id" value={occ.id} />
                          <label className="field">
                            Actual Paid Amount (INR)
                            <input
                              name="actualAmount"
                              inputMode="decimal"
                              required
                              pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                              defaultValue={occ.expectedAmount.toFixed(2)}
                              className="h-8 text-xs"
                            />
                          </label>
                          <label className="field">
                            Actual Payment Date
                            <input
                              name="actualDate"
                              type="date"
                              required
                              defaultValue={workspace.todayStr}
                              className="h-8 text-xs"
                            />
                          </label>
                          {occ.account.archivedAt && (
                            <label className="field">
                              Active Account (original was archived)
                              <select name="accountId" required className="h-8 text-xs">
                                {accounts.map(a => (
                                  <option key={a.id} value={a.id}>
                                    {a.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                          <Button type="submit" size="sm" className="w-full">
                            Post Actual Debit
                          </Button>
                        </form>
                      </details>

                      <form action={manageRecurring}>
                        <IdempotencyInput />
                        <input type="hidden" name="intent" value="skip" />
                        <input type="hidden" name="id" value={occ.id} />
                        <Button type="submit" variant="secondary" size="sm">
                          <SkipForward className="h-3.5 w-3.5" />
                          Skip
                        </Button>
                      </form>
                    </div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>{editing ? `Edit Schedule: ${editing.name}` : "Create Recurring Schedule"}</CardTitle>
            <CardDescription>
              Month-end dates (29th, 30th, 31st) retain their original recurrence anchor so February automatically clamps to 28/29 and March restores 31st.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!ready && !editing ? (
              <p className="text-sm text-[var(--muted)]">
                Add an active <Link href="/accounts" className="text-[var(--primary)] underline">account</Link> and{" "}
                <Link href="/categories" className="text-[var(--primary)] underline">debit subcategory</Link> first.
              </p>
            ) : (
              <form action={saveRecurring} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                <IdempotencyInput />
                {editing && <input type="hidden" name="id" value={editing.id} />}

                <label className="field">
                  Payment Name
                  <input
                    name="name"
                    required
                    maxLength={100}
                    defaultValue={editing?.name ?? ""}
                    placeholder="e.g. Netflix, Rent, Nifty 50 SIP"
                  />
                </label>

                <label className="field">
                  Expected Amount (INR)
                  <input
                    name="amount"
                    inputMode="decimal"
                    required
                    pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                    defaultValue={editing ? editing.amount.toFixed(2) : ""}
                    placeholder="1500.00"
                  />
                </label>

                <label className="field">
                  Frequency
                  <select name="frequency" defaultValue={editing?.frequency ?? "MONTHLY"}>
                    {Object.entries(FREQ_LABELS).map(([val, label]) => (
                      <option key={val} value={val}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  Financial Account
                  <select name="accountId" defaultValue={editing?.accountId ?? ""} required>
                    <option value="">Select account</option>
                    {accounts.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  Category &amp; Subcategory
                  <select name="subcategoryId" defaultValue={editing?.subcategoryId ?? ""} required>
                    <option value="">Select subcategory</option>
                    {categories.map(cat => (
                      <optgroup
                        key={cat.id}
                        label={`${cat.name}${cat.requiresFundName ? " (fund required)" : ""}`}
                      >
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
                  Link to Investment (if SIP)
                  <select name="investmentId" defaultValue={editing?.investmentId ?? ""}>
                    <option value="">None</option>
                    {investments.map(inv => (
                      <option key={inv.id} value={inv.id}>
                        {inv.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  {editing ? "Recurrence Anchor Date" : "Start / First Due Date"}
                  <input
                    name="date"
                    type="date"
                    required={!editing}
                    defaultValue={
                      editing ? fromDbDate(editing.recurrenceAnchor) : workspace.todayStr
                    }
                  />
                </label>

                <label className="field">
                  End Date (optional)
                  <input
                    name="endDate"
                    type="date"
                    defaultValue={editing?.endDate ? fromDbDate(editing.endDate) : ""}
                  />
                </label>

                <label className="field">
                  Fund Name (optional — for SIPs / Investments)
                  <input
                    name="fundName"
                    maxLength={150}
                    defaultValue={editing?.fundName ?? ""}
                    placeholder="e.g. Mirae Asset Large Cap"
                  />
                </label>

                <label className="field">
                  Reminder Time ({ctx.timezone})
                  <input
                    name="reminderTime"
                    type="time"
                    defaultValue={editing ? formatReminderTime(editing.reminderTime) : "09:00"}
                  />
                </label>

                <label className="field">
                  Lead Reminder (days before due)
                  <input
                    name="reminderLeadDays"
                    type="number"
                    min={0}
                    max={30}
                    defaultValue={editing?.reminderLeadDays ?? 1}
                  />
                </label>

                <div className="flex items-center gap-2 sm:col-span-2">
                  <Button type="submit" className="flex-1">
                    {editing ? "Update Schedule" : "Create Schedule"}
                  </Button>
                  {editing && (
                    <Button asChild variant="secondary">
                      <Link href="/recurring">Cancel</Link>
                    </Button>
                  )}
                </div>
              </form>
            )}
          </CardContent>
        </Card>

        {(() => {
          const visibleSchedules = workspace.schedules.filter(s => s.status !== "CANCELLED")
          return (
            <div className="space-y-4">
              <h2 className="text-base font-semibold">All Recurring Schedules ({visibleSchedules.length})</h2>
              {visibleSchedules.length === 0 ? (
                <Card>
                  <CardContent className="py-10 text-center text-sm text-[var(--muted)]">
                    No recurring schedules created yet.
                  </CardContent>
                </Card>
              ) : (
                visibleSchedules.map(schedule => {
              const anchorDay = fromDbDate(schedule.recurrenceAnchor).slice(8, 10)
              return (
                <Card key={schedule.id}>
                  <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <CardTitle>{schedule.name}</CardTitle>
                        <Badge
                          tone={
                            schedule.status === "ACTIVE"
                              ? "credit"
                              : schedule.status === "PAUSED"
                                ? "delta"
                                : schedule.status === "CANCELLED"
                                  ? "debit"
                                  : "neutral"
                          }
                        >
                          {schedule.status}
                        </Badge>
                        <Badge tone="neutral">{FREQ_LABELS[schedule.frequency]}</Badge>
                        {schedule.fundName && <Badge tone="primary">{schedule.fundName}</Badge>}
                      </div>
                      <CardDescription className="text-xs font-normal tabular-nums">
                        {schedule.fundName ? "Investment SIP schedule" : "Recurring payment schedule"} ·{" "}
                        {formatINR(schedule.amount)} from {schedule.account.name} ({schedule.category.name} /{" "}
                        {schedule.subcategory.name}) · Day {anchorDay} · Reminder at{" "}
                        {formatReminderTime(schedule.reminderTime)} (
                        {schedule.reminderLeadDays === 0
                          ? "on due date"
                          : `${schedule.reminderLeadDays} day${schedule.reminderLeadDays === 1 ? "" : "s"} before due`}
                        )
                        {schedule.endDate ? ` · Ends ${fromDbDate(schedule.endDate)}` : ""}
                      </CardDescription>
                      {schedule.status === "PAUSED" && (
                        <p className="text-xs text-[var(--delta)] m-0">
                          Paused — payment reminders are muted and occurrences cannot be charged until resumed.
                        </p>
                      )}
                    </div>

                    {schedule.status !== "CANCELLED" && schedule.status !== "EXPIRED" && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/recurring?edit=${schedule.id}`}>
                            <Edit3 className="h-3.5 w-3.5" />
                            Edit
                          </Link>
                        </Button>

                        {schedule.status === "ACTIVE" && (
                          <form action={manageRecurring}>
                            <input type="hidden" name="intent" value="pause" />
                            <input type="hidden" name="id" value={schedule.id} />
                            <Button type="submit" variant="secondary" size="sm">
                              <PauseCircle className="h-3.5 w-3.5" />
                              Pause Autopay
                            </Button>
                          </form>
                        )}

                        {schedule.status === "PAUSED" && (
                          <details className="relative">
                            <summary className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] px-3 py-1.5 text-xs font-semibold cursor-pointer list-none">
                              <PlayCircle className="h-3.5 w-3.5" />
                              Resume Autopay
                            </summary>
                            <form
                              action={manageRecurring}
                              className="mt-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 space-y-2.5 w-72 shadow-xl"
                            >
                              <input type="hidden" name="intent" value="resume" />
                              <input type="hidden" name="id" value={schedule.id} />
                              <label className="field">
                                Next Autopay Date (optional — alter schedule date if needed)
                                <input
                                  name="newNextDate"
                                  type="date"
                                  min={workspace.todayStr}
                                  className="h-8 text-xs"
                                />
                              </label>
                              <p className="text-[11px] text-[var(--muted)] m-0">
                                Leave blank to automatically schedule the next cycle on or after today ({workspace.todayStr}).
                              </p>
                              <Button type="submit" size="sm" className="w-full">
                                Resume Schedule
                              </Button>
                            </form>
                          </details>
                        )}

                        <details className="relative">
                          <summary className="inline-flex items-center gap-1 rounded-lg bg-[var(--debit-bg)] text-[var(--debit)] border border-[var(--debit)]/40 px-2.5 py-1.5 text-xs font-semibold cursor-pointer list-none">
                            <XCircle className="h-3.5 w-3.5" />
                            Cancel Permanently
                          </summary>
                          <form
                            action={manageRecurring}
                            className="mt-2 rounded-xl border border-[var(--debit)]/40 bg-[var(--surface-elevated)] p-3.5 space-y-2.5 w-72 shadow-xl"
                          >
                            <input type="hidden" name="intent" value="cancel" />
                            <input type="hidden" name="id" value={schedule.id} />
                            <p className="text-xs text-[var(--muted)] m-0">
                              Cancelling ends this subscription/bill/SIP schedule permanently and cancels all pending occurrences. Historical paid transactions are kept. Note: cancel any bank mandate separately.
                            </p>
                            <Button type="submit" variant="destructive" size="sm" className="w-full">
                              Confirm Permanent Cancellation
                            </Button>
                          </form>
                        </details>
                      </div>
                    )}
                  </CardHeader>

                  <CardContent>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] mb-2">
                      Recent Occurrences
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                      {schedule.occurrences.map(occ => {
                        const dueStr = fromDbDate(occ.dueDate)
                        const linkedTx = occ.transactions[0]
                        const stateLabel =
                          occ.status !== "PENDING"
                            ? occ.status
                            : schedule.status === "PAUSED"
                              ? "ON HOLD (PAUSED)"
                              : dueStr < workspace.todayStr
                                ? "OVERDUE"
                                : dueStr === workspace.todayStr
                                  ? "DUE TODAY"
                                  : "UPCOMING"
                        return (
                          <div
                            key={occ.id}
                            className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-2.5 flex items-center justify-between gap-2"
                          >
                            <div>
                              <span className="font-mono font-medium block">{dueStr}</span>
                              <span className="text-[var(--muted)]">
                                {linkedTx
                                  ? `Paid ${formatINR(linkedTx.amount)}`
                                  : `Expected ${formatINR(occ.expectedAmount)}`}
                              </span>
                            </div>
                            <div className="text-right">
                              <Badge
                                tone={
                                  occ.status === "PAID"
                                    ? "credit"
                                    : stateLabel === "OVERDUE"
                                      ? "debit"
                                      : stateLabel.includes("DUE") || stateLabel.includes("HOLD")
                                        ? "delta"
                                        : "neutral"
                                }
                              >
                                {stateLabel}
                              </Badge>
                              {linkedTx && (
                                <Link
                                  href={`/transactions?inspect=${linkedTx.id}`}
                                  className="block text-[11px] text-[var(--primary)] mt-1 hover:underline"
                                >
                                  Audit →
                                </Link>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </CardContent>
                </Card>
              )
            })
          )}
        </div>
          )
        })()}
      </div>
  )
}
