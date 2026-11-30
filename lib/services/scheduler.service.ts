import { db } from "../db"
import { addDaysStr, fromDbDate, localDateTimeToUtc, localMonthKey, localToday, shiftMonth, toDbDate } from "../timezone"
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

  // 4. Dispatch ready notification queue
  const pushSummary = await processReadyNotificationBatch(limit)

  // 5. Clean up expired idempotency records opportunistically
  const expiredIdempotency = await db.idempotencyRecord.deleteMany({
    where: { expiresAt: { lt: now } },
  })

  return {
    timestamp: now.toISOString(),
    occurrencesMaterialized,
    recapsCheckedOrGenerated: recapsGenerated,
    jobsEnqueued,
    expiredIdempotencyCleaned: expiredIdempotency.count,
    pushSummary,
  }
}
