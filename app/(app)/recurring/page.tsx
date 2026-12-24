import { Suspense } from "react"
import { RecurrenceFrequency } from "@prisma/client"
import Link from "next/link"
import { AlertTriangle, CalendarClock, CheckCircle2, Edit3, PauseCircle, PlayCircle, SkipForward, XCircle } from "lucide-react"
import { manageRecurring, saveRecurring } from "@/app/actions"
import { IdempotencyInput } from "@/components/idempotency-input"
import { StatusBanner } from "@/components/status-banner"
import { HoldToConfirmButton } from "@/components/ui/hold-to-confirm-button"
import {
  InlineEditCancelButton,
  InlineEditContent,
  InlineEditScope,
  InlineEditTrigger,
} from "@/components/ui/inline-edit-expand"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives"
import { FormCardSkeleton, ListCardSkeleton } from "@/components/ui/skeletons"
import { db } from "@/lib/db"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { formatReminderTime, listRecurringWorkspace } from "@/lib/services/recurring.service"
import { fromDbDate, localDateStartUtc, localMonthKey, monthStartStr } from "@/lib/timezone"
import { formatINR, formatShortDueDate } from "@/lib/utils"

const FREQ_LABELS: Record<RecurrenceFrequency, string> = {
  WEEKLY: "Weekly",
  MONTHLY: "Monthly",
  QUARTERLY: "Quarterly",
  YEARLY: "Annually",
}

const FREQ_ORDER: RecurrenceFrequency[] = ["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]

async function RecurringContent({
  userId,
  timezone,
  query,
}: {
  userId: string
  timezone: string
  query: Record<string, string | undefined>
}) {
  const [accounts, categories, workspace, investments] = await Promise.all([
    db.financialAccount.findMany({
      where: { userId, archivedAt: null },
      orderBy: { name: "asc" },
    }),
    db.category.findMany({
      where: {
        userId,
        archivedAt: null,
        direction: { in: ["DEBIT", "BOTH"] },
      },
      orderBy: { name: "asc" },
      include: { subcategories: { where: { archivedAt: null }, orderBy: { name: "asc" } } },
    }),
    listRecurringWorkspace(userId, timezone),
    db.investment.findMany({
      where: { userId, status: "ACTIVE" },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ])

  const ready = accounts.length > 0 && categories.some(c => c.subcategories.length > 0)
  const editing = query.edit
    ? workspace.schedules.find(s => s.id === query.edit && s.status !== "CANCELLED") ?? null
    : null

  const curMonth = localMonthKey(timezone)
  const monthStartUtc = localDateStartUtc(monthStartStr(curMonth), timezone)
  const savingsAccounts = accounts.filter(a => a.type === "SAVINGS")

  const actionableOccurrences = [
    ...workspace.overdueOccurrences,
    ...workspace.dueTodayOccurrences,
    ...workspace.upcomingOccurrences,
  ]

  return (
    <>

        {savingsAccounts.length > 0 && (
          <Card className="border-[var(--primary)]/40 bg-[var(--surface-elevated)]/60">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <CardTitle className="text-base font-semibold flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-[var(--primary)]" />
                  Savings Account Monthly Opening Balance &amp; Reconciliation
                </CardTitle>
              </div>
              <CardDescription className="text-xs font-normal">
                Check each savings account&apos;s opening balance on the 1st of each month.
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
                        {!upToDate && <Badge tone="delta">Due for {curMonth}</Badge>}
                      </div>
                      <p className="text-xs font-normal text-[var(--muted)] m-0 mt-0.5 tabular-nums">
                        {upToDate
                          ? `Completed for ${curMonth}`
                          : `Update ${curMonth} opening balance & reconcile`}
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
                Confirm the paid amount and date, or skip this cycle.
              </CardDescription>
            </CardHeader>
            <CardContent className="divide-y divide-[var(--border)]">
              {actionableOccurrences.map(occ => (
                <div key={occ.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <strong className="text-sm font-semibold">{occ.paymentName}</strong>
                        {occ.derivedState === "OVERDUE" && (
                          <Badge tone="debit">
                            <AlertTriangle className="h-3 w-3" />
                            OVERDUE
                          </Badge>
                        )}
                      </div>
                      <span className="text-xs font-normal text-[var(--muted)] block mt-1 tabular-nums">
                        {formatShortDueDate(occ.dueStr)} · {formatINR(occ.expectedAmount)}
                      </span>
                    </div>

                    <div className="flex flex-col items-stretch sm:items-end gap-2 w-full sm:w-auto">
                      <details className="w-full sm:w-auto">
                        <summary className="inline-flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-[8px] bg-[var(--primary)] text-[var(--primary-fg)] px-3 py-2 text-xs font-semibold cursor-pointer list-none">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Confirm Paid
                        </summary>
                        <form
                          action={manageRecurring}
                          className="mt-2 rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 space-y-2.5 w-full sm:w-72"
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
                              className="h-9 text-xs"
                            />
                          </label>
                          <label className="field">
                            Actual Payment Date
                            <input
                              name="actualDate"
                              type="date"
                              required
                              defaultValue={workspace.todayStr}
                              className="h-9 text-xs"
                            />
                          </label>
                          {occ.account.archivedAt && (
                            <label className="field">
                              Active Account (original was archived)
                              <select name="accountId" required className="h-9 text-xs">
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

                      <form action={manageRecurring} className="w-full sm:w-auto">
                        <IdempotencyInput />
                        <input type="hidden" name="intent" value="skip" />
                        <input type="hidden" name="id" value={occ.id} />
                        <Button type="submit" variant="secondary" size="sm" className="w-full sm:w-auto">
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
                  Reminder Time ({timezone})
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
          const groupedByFrequency = FREQ_ORDER.map(freq => ({
            frequency: freq,
            label: FREQ_LABELS[freq],
            items: visibleSchedules.filter(s => s.frequency === freq),
          })).filter(group => group.items.length > 0)

          return (
            <div className="space-y-6">
              <h2 className="text-base font-semibold">All Recurring Schedules ({visibleSchedules.length})</h2>
              {groupedByFrequency.length === 0 ? (
                <Card>
                  <CardContent className="py-10 text-center text-sm text-[var(--muted)]">
                    No recurring schedules created yet.
                  </CardContent>
                </Card>
              ) : (
                groupedByFrequency.map(group => (
                  <div key={group.frequency} className="space-y-3">
                    <div className="flex items-center justify-between border-b border-[var(--border)] pb-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] m-0">
                        {group.label}
                      </h3>
                      <span className="text-xs text-[var(--muted)] tabular-nums">
                        {group.items.length}
                      </span>
                    </div>
                    <div className="space-y-4">
                      {group.items.map(schedule => {
              const anchorDay = fromDbDate(schedule.recurrenceAnchor).slice(8, 10)
              return (
                <Card key={schedule.id}>
                  <InlineEditScope defaultOpen={editing?.id === schedule.id}>
                  <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <CardTitle>{schedule.name}</CardTitle>
                        {schedule.status !== "ACTIVE" && (
                          <Badge
                            tone={
                              schedule.status === "PAUSED"
                                ? "delta"
                                : schedule.status === "CANCELLED"
                                  ? "debit"
                                  : "neutral"
                            }
                          >
                            {schedule.status}
                          </Badge>
                        )}
                      </div>
                      <CardDescription className="text-xs font-normal tabular-nums">
                        {FREQ_LABELS[schedule.frequency]} ·{" "}
                        {formatINR(schedule.amount)} from {schedule.account.name} ({schedule.category.name} /{" "}
                        {schedule.subcategory.name}) · Day {anchorDay}
                        {schedule.fundName ? ` · ${schedule.fundName}` : ""}
                        {schedule.endDate ? ` · Ends ${fromDbDate(schedule.endDate)}` : ""}
                      </CardDescription>
                      {schedule.status === "PAUSED" && (
                        <p className="text-xs text-[var(--delta)] m-0">
                          Paused — reminders are muted until resumed.
                        </p>
                      )}
                    </div>

                    {schedule.status !== "CANCELLED" && schedule.status !== "EXPIRED" && (
                      <div className="flex flex-wrap items-center gap-2">
                        <InlineEditTrigger label="Edit" ariaLabel={`Edit ${schedule.name}`} />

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
                                Leave blank to resume on the next due date.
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
                              Ends this schedule permanently. Past paid entries stay intact.
                            </p>
                            <HoldToConfirmButton
                              variant="destructive"
                              size="sm"
                              holdingLabel="Keep holding…"
                              confirmedLabel="Cancelled"
                              className="w-full"
                            >
                              Hold to cancel permanently
                            </HoldToConfirmButton>
                          </form>
                        </details>
                      </div>
                    )}
                  </CardHeader>

                  <CardContent>
                    <InlineEditContent className="pt-0 pb-4">
                      <form
                        action={saveRecurring}
                        className="rounded-[10px] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end"
                      >
                        <input type="hidden" name="id" value={schedule.id} />
                        <label className="field">
                          Name
                          <input name="name" required maxLength={150} defaultValue={schedule.name} />
                        </label>
                        <label className="field">
                          Amount (INR)
                          <input
                            name="amount"
                            required
                            inputMode="decimal"
                            defaultValue={schedule.amount.toFixed(2)}
                          />
                        </label>
                        <label className="field">
                          Frequency
                          <select name="frequency" defaultValue={schedule.frequency}>
                            {Object.entries(FREQ_LABELS).map(([val, label]) => (
                              <option key={val} value={val}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="field">
                          Account
                          <select name="accountId" defaultValue={schedule.accountId} required>
                            {accounts.map(a => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="field">
                          Category &amp; Subcategory
                          <select name="subcategoryId" defaultValue={schedule.subcategoryId} required>
                            {categories.map(cat => (
                              <optgroup key={cat.id} label={cat.name}>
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
                          <select name="investmentId" defaultValue={schedule.investmentId ?? ""}>
                            <option value="">None</option>
                            {investments.map(inv => (
                              <option key={inv.id} value={inv.id}>
                                {inv.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="field">
                          Recurrence Anchor Date
                          <input
                            name="date"
                            type="date"
                            defaultValue={fromDbDate(schedule.recurrenceAnchor)}
                          />
                        </label>
                        <label className="field">
                          End Date (optional)
                          <input
                            name="endDate"
                            type="date"
                            defaultValue={schedule.endDate ? fromDbDate(schedule.endDate) : ""}
                          />
                        </label>
                        <label className="field">
                          Fund Name (optional)
                          <input
                            name="fundName"
                            maxLength={150}
                            defaultValue={schedule.fundName ?? ""}
                          />
                        </label>
                        <label className="field">
                          Reminder Time ({timezone})
                          <input
                            name="reminderTime"
                            type="time"
                            defaultValue={formatReminderTime(schedule.reminderTime)}
                          />
                        </label>
                        <label className="field">
                          Lead Reminder (days)
                          <input
                            name="reminderLeadDays"
                            type="number"
                            min={0}
                            max={30}
                            defaultValue={schedule.reminderLeadDays}
                          />
                        </label>
                        <div className="flex items-center justify-end gap-2 sm:col-span-2 lg:col-span-3">
                          <InlineEditCancelButton />
                          <Button type="submit" size="sm">
                            Save changes
                          </Button>
                        </div>
                      </form>
                    </InlineEditContent>

                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] mb-2">
                      Recent Occurrences
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                      {schedule.occurrences.map(occ => {
                        const dueStr = fromDbDate(occ.dueDate)
                        const linkedTx = occ.transactions[0]
                        const isOverdue =
                          occ.status === "PENDING" &&
                          schedule.status !== "PAUSED" &&
                          dueStr < workspace.todayStr
                        return (
                          <div
                            key={occ.id}
                            className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-2.5 flex items-center justify-between gap-2"
                          >
                            <div>
                              <span className="font-medium block">{formatShortDueDate(dueStr)}</span>
                              <span className="text-[var(--muted)] tabular-nums">
                                {linkedTx
                                  ? `Paid ${formatINR(linkedTx.amount)}`
                                  : formatINR(occ.expectedAmount)}
                              </span>
                            </div>
                            <div className="text-right">
                              {isOverdue ? (
                                <Badge tone="debit">OVERDUE</Badge>
                              ) : occ.status === "PAID" ? (
                                <span className="text-[var(--muted)]">Paid</span>
                              ) : occ.status === "SKIPPED" ? (
                                <span className="text-[var(--muted)]">Skipped</span>
                              ) : schedule.status === "PAUSED" ? (
                                <span className="text-[var(--muted)]">Paused</span>
                              ) : null}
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
                  </InlineEditScope>
                </Card>
              )
            })}
                    </div>
                  </div>
                ))
              )}
            </div>
          )
        })()}
      </>
  )
}

export default async function RecurringPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recurring"
        subtitle="Manage scheduled bills, subscriptions, SIPs, and monthly reminders."
      />

      <StatusBanner saved={query.saved} error={query.error} />

      <Suspense
        fallback={
          <div className="space-y-6">
            <ListCardSkeleton rows={4} />
            <FormCardSkeleton fields={4} />
          </div>
        }
      >
        <div className="space-y-6 outflow-reveal">
          <RecurringContent userId={ctx.userId} timezone={ctx.timezone} query={query} />
        </div>
      </Suspense>
    </div>
  )
}
