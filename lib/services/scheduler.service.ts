import { db } from "../db"
import { addDaysStr, formatLocalDate, fromDbDate, localDateStartUtc, localDateTimeToUtc, localMonthKey, localToday, monthStartStr, shiftMonth, toDbDate } from "../timezone"
import { computeBillingCycleDates, generateCreditCardStatement } from "./credit-cards.service"
import { ensureMonthlyValuationState } from "./monthly-valuation.service"
import { recomputeNetWorthSnapshotForMonth } from "./net-worth.service"
import { processReadyNotificationBatch } from "./notifications.service"
import { ensureOrSyncMonthlyRecap } from "./recaps.service"
import { formatReminderTime, materializeScheduleOccurrencesTx } from "./recurring.service"

/**
 * Server-side scheduled batch processor (Section 18).
 *
 * Processes bounded batches across all users and recovers missed executions:
 *   1. Materializes due & upcoming PaymentOccurrence rows for ACTIVE schedules.
 *   2. Generates previous-month MonthlyRecap snapshots and enqueues recap alerts.
 *   3. Enqueues PAYMENT_DUE and PAYMENT_OVERDUE NotificationJob rows for ACTIVE
 *      schedules (never for PAUSED or CANCELLED schedules).
 *   4. Dispatches ready Web Push notifications with worker leases and retries.
 */
export async function runScheduledBatchProcessing(opts?: { batchLimit?: number }) {
  const limit = opts?.batchLimit ?? 50
  const now = new Date()

  // 1. Materialize occurrences across active schedules (look ahead 7 days so lead-day reminders exist)
  const lookaheadUtcDate = new Date(now.getTime() + 8 * 86_400_000)
  const activeSchedules = await db.recurringPayment.findMany({
    where: {
      status: "ACTIVE",
      nextOccurrenceDate: { lte: lookaheadUtcDate },
    },
    include: { user: { select: { timezone: true } } },
    orderBy: [{ nextOccurrenceDate: "asc" }, { id: "asc" }],
    take: limit,
  })

  let occurrencesMaterialized = 0
  for (const s of activeSchedules) {
    const horizon = addDaysStr(localToday(s.user.timezone, now), Math.max(s.reminderLeadDays, 1))
    occurrencesMaterialized += await db.$transaction(tx =>
      materializeScheduleOccurrencesTx(tx, s.id, s.userId, horizon)
    )
  }

  // 2. Generate missing MonthlyRecaps for users with activity in their previous completed month
  const users = await db.user.findMany({
    take: limit,
    include: {
      preferences: true,
      pushSubscriptions: { where: { revokedAt: null } },
    },
  })

  let recapsGenerated = 0
  let jobsEnqueued = 0

  for (const user of users) {
    const prevMonth = shiftMonth(localMonthKey(user.timezone, now), -1)
    const recap = await ensureOrSyncMonthlyRecap({
      userId: user.id,
      currency: user.currency,
      monthKey: prevMonth,
      createEvenIfEmpty: false,
    })

    if (
      recap &&
      (user.preferences?.monthlyRecapNotifications ?? true) &&
      user.pushSubscriptions.length > 0
    ) {
      recapsGenerated++
      const jobsData = user.pushSubscriptions.map(sub => ({
        userId: user.id,
        pushSubscriptionId: sub.id,
        monthlyRecapId: recap.id,
        type: "MONTHLY_RECAP" as const,
        status: "PENDING" as const,
        idempotencyKey: `MONTHLY_RECAP:${recap.id}:${sub.id}`,
        scheduledAt: now,
        nextAttemptAt: now,
      }))
      const created = await db.notificationJob.createMany({
        data: jobsData,
        skipDuplicates: true,
      })
      jobsEnqueued += created.count
    }

    // 2b. V2.1: Recompute previous-month NetWorthSnapshot & enqueue monthly valuation reminder
    const [activeInvCount, activeLiabCount] = await Promise.all([
      db.investment.count({ where: { userId: user.id, status: "ACTIVE" } }),
      db.liability.count({ where: { userId: user.id, status: "ACTIVE" } }),
    ])
    if (activeInvCount > 0 || activeLiabCount > 0) {
      await recomputeNetWorthSnapshotForMonth(user.id, user.timezone, prevMonth)
      if (user.preferences?.investmentValuationReminders ?? true) {
        const valState = await ensureMonthlyValuationState(user.id, prevMonth)
        if (
          (valState.status === "PENDING" || valState.status === "PARTIAL") &&
          user.pushSubscriptions.length > 0
        ) {
          const resVal = await db.notificationJob.createMany({
            data: user.pushSubscriptions.map(sub => ({
              userId: user.id,
              pushSubscriptionId: sub.id,
              monthlyValuationStateId: valState.id,
              type: "INVESTMENT_VALUATION_DUE" as const,
              status: "PENDING" as const,
              idempotencyKey: `INV_VAL_DUE:${valState.id}:${sub.id}`,
              scheduledAt: now,
              nextAttemptAt: now,
            })),
            skipDuplicates: true,
          })
          jobsEnqueued += resVal.count
        }
      }
    }
  }

  // 2c. V2.2: Enqueue due contribution-driven investment valuation reminders (day after SIP/lump-sum)
  const dueInvReminders = await db.investmentValuationReminder.findMany({
    where: {
      status: { in: ["PENDING", "ALLOTMENT_PENDING", "POSTPONED"] },
      dueDate: { lte: lookaheadUtcDate },
      investment: { status: "ACTIVE" },
    },
    include: {
      user: {
        include: {
          preferences: true,
          pushSubscriptions: { where: { revokedAt: null } },
        },
      },
    },
    orderBy: [{ dueDate: "asc" }, { id: "asc" }],
    take: limit,
  })

  for (const rem of dueInvReminders) {
    const subs = rem.user.pushSubscriptions
    if (subs.length === 0) continue
    if (!(rem.user.preferences?.investmentValuationReminders ?? true)) continue

    const tz = rem.user.timezone
    const todayStr = localToday(tz, now)
    const dueStr = fromDbDate(rem.dueDate)
    if (dueStr > todayStr) continue
    if (rem.postponedUntil && fromDbDate(rem.postponedUntil) > todayStr) continue
    if (rem.lastNotifiedAt && formatLocalDate(rem.lastNotifiedAt, tz) === todayStr) continue

    const resRem = await db.notificationJob.createMany({
      data: subs.map(sub => ({
        userId: rem.userId,
        pushSubscriptionId: sub.id,
        investmentValuationReminderId: rem.id,
        type: "INVESTMENT_CONTRIBUTION_VALUATION_DUE" as const,
        status: "PENDING" as const,
        idempotencyKey: `INV_CONTRIB_VAL:${rem.id}:${sub.id}:${todayStr}`,
        scheduledAt: now,
        nextAttemptAt: now,
      })),
      skipDuplicates: true,
    })
    if (resRem.count > 0) {
      jobsEnqueued += resRem.count
      await db.investmentValuationReminder.update({
        where: { id: rem.id },
        data: { lastNotifiedAt: now },
      })
    }
  }

  // 3. Enqueue due & overdue payment reminders strictly for ACTIVE schedules
  const pendingOccurrences = await db.paymentOccurrence.findMany({
    where: {
      status: "PENDING",
      dueDate: { lte: lookaheadUtcDate },
      recurringPayment: { status: "ACTIVE" },
    },
    include: {
      recurringPayment: true,
      user: {
        include: {
          preferences: true,
          pushSubscriptions: { where: { revokedAt: null } },
        },
      },
    },
    orderBy: [{ dueDate: "asc" }, { id: "asc" }],
    take: limit,
  })

  for (const occ of pendingOccurrences) {
    const subs = occ.user.pushSubscriptions
    if (subs.length === 0) continue

    const tz = occ.user.timezone
    const todayStr = localToday(tz, now)
    const dueStr = fromDbDate(occ.dueDate)
    const prefs = occ.user.preferences
    const reminderTimeHhMm = formatReminderTime(occ.recurringPayment.reminderTime)
    const triggerDateStr = addDaysStr(dueStr, -occ.recurringPayment.reminderLeadDays)

    // 3a. Upcoming / Due reminder
    if ((prefs?.paymentReminders ?? true) && todayStr >= triggerDateStr && todayStr <= dueStr) {
      const scheduledUtc = localDateTimeToUtc(triggerDateStr, `${reminderTimeHhMm}:00`, tz)
      if (scheduledUtc <= now) {
        const res = await db.notificationJob.createMany({
          data: subs.map(sub => ({
            userId: occ.userId,
            pushSubscriptionId: sub.id,
            paymentOccurrenceId: occ.id,
            type: "PAYMENT_DUE" as const,
            status: "PENDING" as const,
            idempotencyKey: `PAYMENT_DUE:${occ.id}:${sub.id}`,
            scheduledAt: scheduledUtc,
            nextAttemptAt: now,
          })),
          skipDuplicates: true,
        })
        jobsEnqueued += res.count
      }
    }

    // 3b. Overdue reminder (respects overdueReminders & overdueReminderIntervalDays)
    if ((prefs?.overdueReminders ?? true) && dueStr < todayStr) {
      const intervalDays = prefs?.overdueReminderIntervalDays ?? 1
      const daysOverdue = Math.floor(
        (toDbDate(todayStr).getTime() - toDbDate(dueStr).getTime()) / 86_400_000
      )
      const shouldAlert =
        intervalDays === 0 ? daysOverdue >= 1 : daysOverdue >= 1 && (daysOverdue - 1) % intervalDays === 0

      if (shouldAlert) {
        const bucketKey = intervalDays === 0 ? "ONCE" : todayStr
        const scheduledUtc = localDateTimeToUtc(todayStr, `${reminderTimeHhMm}:00`, tz)
        if (scheduledUtc <= now) {
          const res = await db.notificationJob.createMany({
            data: subs.map(sub => ({
              userId: occ.userId,
              pushSubscriptionId: sub.id,
              paymentOccurrenceId: occ.id,
              type: "PAYMENT_OVERDUE" as const,
              status: "PENDING" as const,
              idempotencyKey: `PAYMENT_OVERDUE:${occ.id}:${sub.id}:${bucketKey}`,
              scheduledAt: scheduledUtc,
              nextAttemptAt: now,
            })),
            skipDuplicates: true,
          })
          jobsEnqueued += res.count
        }
      }
    }
  }

  // 4. V2: Credit card statements & reminders
  let statementsGenerated = 0
  for (const user of users) {
    const todayStr = localToday(user.timezone, now)
    const curMonth = todayStr.slice(0, 7)
    const [curYear, curMonthNum] = curMonth.split("-").map(Number)

    // 4a. Materialize credit card statements if statementDay has passed
    const ccProfiles = await db.creditCardProfile.findMany({
      where: { userId: user.id, account: { archivedAt: null } },
    })
    for (const prof of ccProfiles) {
      const cycle = computeBillingCycleDates({
        year: curYear,
        month: curMonthNum,
        statementDay: prof.statementDay,
        dueDay: prof.dueDay,
        dueDaysAfterStatement: prof.dueDaysAfterStatement,
      })
      if (cycle.statementDateStr <= todayStr) {
        const res = await generateCreditCardStatement({
          userId: user.id,
          profileId: prof.id,
          year: curYear,
          month: curMonthNum,
          timezone: user.timezone,
        })
        if (res.response.created) statementsGenerated++
      }
    }

    if (user.pushSubscriptions.length > 0) {
      // 4c. Credit card due & overdue reminders
      const unpaidStmts = await db.creditCardStatement.findMany({
        where: {
          userId: user.id,
          status: { in: ["UNPAID", "PARTIALLY_PAID"] },
          creditCardProfile: { remindersEnabled: true },
        },
        include: { creditCardProfile: true },
      })
      for (const stmt of unpaidStmts) {
        const dueStr = fromDbDate(stmt.dueDate)
        const triggerStr = addDaysStr(dueStr, -stmt.creditCardProfile.reminderLeadDays)
        if (todayStr >= triggerStr && todayStr <= dueStr) {
          const res = await db.notificationJob.createMany({
            data: user.pushSubscriptions.map(sub => ({
              userId: user.id,
              pushSubscriptionId: sub.id,
              creditCardStatementId: stmt.id,
              type: "CREDIT_CARD_PAYMENT_DUE" as const,
              status: "PENDING" as const,
              idempotencyKey: `CC_DUE:${stmt.id}:${sub.id}`,
              scheduledAt: now,
              nextAttemptAt: now,
            })),
            skipDuplicates: true,
          })
          jobsEnqueued += res.count
        } else if (dueStr < todayStr) {
          const res = await db.notificationJob.createMany({
            data: user.pushSubscriptions.map(sub => ({
              userId: user.id,
              pushSubscriptionId: sub.id,
              creditCardStatementId: stmt.id,
              type: "CREDIT_CARD_PAYMENT_OVERDUE" as const,
              status: "PENDING" as const,
              idempotencyKey: `CC_OVERDUE:${stmt.id}:${sub.id}:${todayStr}`,
              scheduledAt: now,
              nextAttemptAt: now,
            })),
            skipDuplicates: true,
          })
          jobsEnqueued += res.count
        }
      }

      // 4e. Permanent 1st-of-month Savings Account Opening Balance & Reconciliation Reminder
      const monthStartUtc = localDateStartUtc(monthStartStr(curMonth), user.timezone)
      const savingsAccounts = await db.financialAccount.findMany({
        where: { userId: user.id, type: "SAVINGS", archivedAt: null },
        select: { id: true, lastReconciledAt: true, openingBalanceDate: true },
      })
      for (const sav of savingsAccounts) {
        const reconciledThisMonth =
          sav.lastReconciledAt !== null && sav.lastReconciledAt >= monthStartUtc
        const openingUpdatedThisMonth =
          sav.openingBalanceDate !== null && sav.openingBalanceDate >= monthStartUtc
        if (!reconciledThisMonth || !openingUpdatedThisMonth) {
          const res = await db.notificationJob.createMany({
            data: user.pushSubscriptions.map(sub => ({
              userId: user.id,
              pushSubscriptionId: sub.id,
              financialAccountId: sav.id,
              type: "SAVINGS_RECONCILIATION_DUE" as const,
              status: "PENDING" as const,
              idempotencyKey: `SAVINGS_RECONCILE:${sav.id}:${sub.id}:${curMonth}`,
              scheduledAt: monthStartUtc,
              nextAttemptAt: now,
            })),
            skipDuplicates: true,
          })
          jobsEnqueued += res.count
        }
      }
    }
  }

  // 5. Dispatch ready notification queue
  const pushSummary = await processReadyNotificationBatch(limit)

  // 6. Clean up expired idempotency records opportunistically
  const expiredIdempotency = await db.idempotencyRecord.deleteMany({
    where: { expiresAt: { lt: now } },
  })

  return {
    timestamp: now.toISOString(),
    occurrencesMaterialized,
    recapsCheckedOrGenerated: recapsGenerated,
    statementsGenerated,
    jobsEnqueued,
    expiredIdempotencyCleaned: expiredIdempotency.count,
    pushSummary,
  }
}
