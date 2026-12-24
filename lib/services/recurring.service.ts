import { Prisma, RecurrenceFrequency } from "@prisma/client"
import { resolveTransactionClassification } from "../classification"
import { applyInvestmentContributionTx } from "./investment-activity.service"
import { db } from "../db"
import { runSerializableMutation, type TxClient } from "../idempotency"
import {
  boundedNextRecurrenceDate,
  collectDueDatesThrough,
  firstOccurrenceOnOrAfter,
} from "../recurrence-math"
import { fromDbDate, localDateTimeToUtc, localToday, toDbDate } from "../timezone"

function parseReminderTimeToDate(hhmm: string): Date {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim())
  if (!match) throw new Error("Reminder time must be HH:MM (24-hour).")
  return new Date(`1970-01-01T${match[1]}:${match[2]}:00.000Z`)
}

export function formatReminderTime(timeVal: Date): string {
  return timeVal.toISOString().slice(11, 16)
}

async function validateDebitScheduleRefs(
  tx: TxClient,
  userId: string,
  accountId: string,
  subcategoryId: string,
  fundName?: string | null,
  existing?: { accountId: string; categoryId: string; subcategoryId: string }
) {
  const account = await tx.financialAccount.findFirst({
    where: {
      id: accountId,
      userId,
      ...(existing?.accountId === accountId ? {} : { archivedAt: null }),
    },
  })
  if (!account) throw new Error("Choose an active financial account.")

  const subcategory = await tx.subcategory.findFirst({
    where: {
      id: subcategoryId,
      userId,
      ...(existing?.subcategoryId === subcategoryId ? {} : { archivedAt: null }),
    },
    include: { category: true },
  })
  if (!subcategory) throw new Error("Choose an active subcategory.")

  const category = subcategory.category
  if (category.archivedAt && existing?.categoryId !== category.id) {
    throw new Error("Selected category is archived.")
  }
  if (category.direction === "CREDIT") {
    throw new Error("Recurring commitments are debits and cannot use a credit-only category.")
  }
  const cleanFund = fundName?.trim() || null
  if (category.requiresFundName && !cleanFund) {
    throw new Error(`Category "${category.name}" requires a fund name.`)
  }

  return {
    accountId: account.id,
    categoryId: category.id,
    subcategoryId: subcategory.id,
    fundName: cleanFund,
  }
}

async function cancelOpenNotificationsForOccurrences(tx: TxClient, userId: string, occurrenceIds: string[]) {
  if (!occurrenceIds.length) return
  await tx.notificationJob.updateMany({
    where: {
      userId,
      paymentOccurrenceId: { in: occurrenceIds },
      status: { in: ["PENDING", "RETRY_PENDING"] },
    },
    data: { status: "CANCELLED" },
  })
}

/**
 * Materializes any missing occurrences up through `horizonStr` for one ACTIVE
 * RecurringPayment inside an existing transaction. Idempotent via
 * @@unique([recurringPaymentId, dueDate]).
 */
export async function materializeScheduleOccurrencesTx(
  tx: TxClient,
  scheduleId: string,
  userId: string,
  horizonStr: string
) {
  const schedule = await tx.recurringPayment.findUnique({
    where: { userId_id: { userId, id: scheduleId } },
  })
  if (!schedule || schedule.status !== "ACTIVE" || !schedule.nextOccurrenceDate) {
    return 0
  }

  const nextStr = fromDbDate(schedule.nextOccurrenceDate)
  const anchorStr = fromDbDate(schedule.recurrenceAnchor)
  const endStr = schedule.endDate ? fromDbDate(schedule.endDate) : null

  const { dueDates, nextAfter } = collectDueDatesThrough({
    nextOccurrenceStr: nextStr,
    anchorDateStr: anchorStr,
    frequency: schedule.frequency,
    horizonStr,
    endDateStr: endStr,
    maxCount: 60,
  })

  if (dueDates.length === 0) {
    if (endStr && endStr < horizonStr) {
      const pendingCount = await tx.paymentOccurrence.count({
        where: { userId, recurringPaymentId: schedule.id, status: "PENDING" },
      })
      if (pendingCount === 0) {
        await tx.recurringPayment.update({
          where: { userId_id: { userId, id: schedule.id } },
          data: { status: "EXPIRED", nextOccurrenceDate: null, version: { increment: 1 } },
        })
      }
    }
    return 0
  }

  await tx.paymentOccurrence.createMany({
    data: dueDates.map(d => ({
      userId,
      recurringPaymentId: schedule.id,
      accountId: schedule.accountId,
      categoryId: schedule.categoryId,
      subcategoryId: schedule.subcategoryId,
      paymentName: schedule.name,
      fundName: schedule.fundName,
      investmentId: schedule.investmentId,
      expectedAmount: schedule.amount,
      dueDate: toDbDate(d),
      status: "PENDING",
    })),
    skipDuplicates: true,
  })

  await tx.recurringPayment.update({
    where: { userId_id: { userId, id: schedule.id } },
    data: {
      nextOccurrenceDate: nextAfter ? toDbDate(nextAfter) : null,
      version: { increment: 1 },
    },
  })

  return dueDates.length
}

/**
 * Ensures the user's active schedules are caught up through today (and 1 upcoming
 * cycle) even if cron was delayed.
 */
export async function catchUpUserRecurringSchedules(userId: string, timezone: string) {
  const todayStr = localToday(timezone)
  const dueSchedules = await db.recurringPayment.findMany({
    where: {
      userId,
      status: "ACTIVE",
      nextOccurrenceDate: { lte: toDbDate(todayStr) },
    },
    select: { id: true },
    take: 50,
  })

  if (dueSchedules.length === 0) return

  await db.$transaction(async tx => {
    for (const s of dueSchedules) {
      await materializeScheduleOccurrencesTx(tx, s.id, userId, todayStr)
    }
  })
}

export async function createRecurringSchedule(params: {
  userId: string
  timezone: string
  name: string
  amount: string
  frequency: RecurrenceFrequency
  accountId: string
  subcategoryId: string
  startDateStr: string
  endDateStr?: string | null
  fundName?: string | null
  investmentId?: string | null
  reminderTimeStr?: string
  reminderLeadDays?: number
  idempotencyKey?: string | null
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "recurring.create",
    idempotencyKey: params.idempotencyKey,
    requestPayload: params,
    work: async tx => {
      if (params.endDateStr && params.endDateStr < params.startDateStr) {
        throw new Error("End date cannot precede start date.")
      }
      const refs = await validateDebitScheduleRefs(
        tx,
        params.userId,
        params.accountId,
        params.subcategoryId,
        params.fundName
      )
      const reminderTime = parseReminderTimeToDate(params.reminderTimeStr || "09:00")
      const todayStr = localToday(params.timezone)
      // Always materialize at least the initial occurrence (and any historical due dates up to today)
      const horizonStr = params.startDateStr > todayStr ? params.startDateStr : todayStr

      const created = await tx.recurringPayment.create({
        data: {
          userId: params.userId,
          accountId: refs.accountId,
          categoryId: refs.categoryId,
          subcategoryId: refs.subcategoryId,
          name: params.name.trim(),
          amount: new Prisma.Decimal(params.amount),
          frequency: params.frequency,
          status: "ACTIVE",
          startDate: toDbDate(params.startDateStr),
          endDate: params.endDateStr ? toDbDate(params.endDateStr) : null,
          recurrenceAnchor: toDbDate(params.startDateStr),
          nextOccurrenceDate: toDbDate(params.startDateStr),
          fundName: refs.fundName,
          investmentId: params.investmentId || null,
          reminderTime,
          reminderLeadDays: params.reminderLeadDays ?? 1,
        },
      })

      await materializeScheduleOccurrencesTx(tx, created.id, params.userId, horizonStr)
      return { resultReference: created.id, response: { id: created.id } }
    },
  })
}

export async function updateRecurringSchedule(params: {
  userId: string
  id: string
  name: string
  amount: string
  frequency: RecurrenceFrequency
  accountId: string
  subcategoryId: string
  endDateStr?: string | null
  newAnchorDateStr?: string | null
  fundName?: string | null
  investmentId?: string | null
  reminderTimeStr?: string
  reminderLeadDays?: number
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "recurring.update",
    work: async tx => {
      const existing = await tx.recurringPayment.findUniqueOrThrow({
        where: { userId_id: { userId: params.userId, id: params.id } },
      })
      if (existing.status === "CANCELLED") {
        throw new Error("Cancelled recurring schedules are permanently ended and cannot be edited.")
      }

      const startStr = fromDbDate(existing.startDate)
      if (params.endDateStr && params.endDateStr < startStr) {
        throw new Error("End date cannot precede start date.")
      }

      const refs = await validateDebitScheduleRefs(
        tx,
        params.userId,
        params.accountId,
        params.subcategoryId,
        params.fundName,
        {
          accountId: existing.accountId,
          categoryId: existing.categoryId,
          subcategoryId: existing.subcategoryId,
        }
      )

      const anchorStr =
        params.newAnchorDateStr && params.newAnchorDateStr >= startStr
          ? params.newAnchorDateStr
          : fromDbDate(existing.recurrenceAnchor)

      let nextStr = existing.nextOccurrenceDate ? fromDbDate(existing.nextOccurrenceDate) : null
      if (params.endDateStr && nextStr && nextStr > params.endDateStr) {
        nextStr = null
      }

      const updated = await tx.recurringPayment.update({
        where: { userId_id: { userId: params.userId, id: existing.id } },
        data: {
          name: params.name.trim(),
          amount: new Prisma.Decimal(params.amount),
          frequency: params.frequency,
          accountId: refs.accountId,
          categoryId: refs.categoryId,
          subcategoryId: refs.subcategoryId,
          endDate: params.endDateStr ? toDbDate(params.endDateStr) : null,
          recurrenceAnchor: toDbDate(anchorStr),
          nextOccurrenceDate: nextStr ? toDbDate(nextStr) : null,
          fundName: refs.fundName,
          ...(params.investmentId !== undefined ? { investmentId: params.investmentId || null } : {}),
          reminderTime: params.reminderTimeStr
            ? parseReminderTimeToDate(params.reminderTimeStr)
            : existing.reminderTime,
          reminderLeadDays: params.reminderLeadDays ?? existing.reminderLeadDays,
          version: { increment: 1 },
        },
      })

      // Update unresolved future occurrences with updated expected details while preserving resolved history
      await tx.paymentOccurrence.updateMany({
        where: {
          userId: params.userId,
          recurringPaymentId: existing.id,
          status: "PENDING",
        },
        data: {
          paymentName: params.name.trim(),
          expectedAmount: new Prisma.Decimal(params.amount),
          accountId: refs.accountId,
          categoryId: refs.categoryId,
          subcategoryId: refs.subcategoryId,
          fundName: refs.fundName,
        },
      })

      return { resultReference: updated.id, response: { id: updated.id } }
    },
  })
}

/**
 * Pause schedule:
 *   - Pauses all queued payment reminders immediately.
 *   - Blocks occurrence generation and payment confirmation while paused.
 */
export async function pauseRecurringSchedule(userId: string, scheduleId: string) {
  return runSerializableMutation({
    userId,
    operation: "recurring.pause",
    work: async tx => {
      const schedule = await tx.recurringPayment.findUniqueOrThrow({
        where: { userId_id: { userId, id: scheduleId } },
        include: { occurrences: { where: { status: "PENDING" }, select: { id: true } } },
      })
      if (schedule.status !== "ACTIVE") {
        throw new Error(`Only ACTIVE schedules can be paused (current: ${schedule.status}).`)
      }

      await tx.recurringPayment.update({
        where: { userId_id: { userId, id: scheduleId } },
        data: { status: "PAUSED", pausedAt: new Date(), version: { increment: 1 } },
      })

      await cancelOpenNotificationsForOccurrences(
        tx,
        userId,
        schedule.occurrences.map(o => o.id)
      )

      return { resultReference: scheduleId, response: { id: scheduleId, status: "PAUSED" } }
    },
  })
}

/**
 * Resume schedule:
 *   - Cannot resume a CANCELLED schedule (cancelled is permanent).
 *   - Allows altering the next autopay date (`newNextDateStr`).
 *   - Any PENDING occurrences whose due dates fell while paused (or were superseded
 *     by an altered resume date) are marked SKIPPED so paused payments never fire.
 */
export async function resumeRecurringSchedule(params: {
  userId: string
  timezone: string
  scheduleId: string
  newNextDateStr?: string | null
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "recurring.resume",
    work: async tx => {
      const schedule = await tx.recurringPayment.findUniqueOrThrow({
        where: { userId_id: { userId: params.userId, id: params.scheduleId } },
        include: { occurrences: { where: { status: "PENDING" } } },
      })
      if (schedule.status === "CANCELLED") {
        throw new Error("Cancelled recurring schedules are ended permanently and cannot be resumed.")
      }
      if (schedule.status !== "PAUSED") {
        throw new Error(`Only PAUSED schedules can be resumed (current: ${schedule.status}).`)
      }

      const todayStr = localToday(params.timezone)
      const startStr = fromDbDate(schedule.startDate)
      const endStr = schedule.endDate ? fromDbDate(schedule.endDate) : null
      const alteredDate = params.newNextDateStr?.trim() || null

      if (alteredDate) {
        if (alteredDate < todayStr) {
          throw new Error("Resumed autopay date must be today or in the future.")
        }
        if (endStr && alteredDate > endStr) {
          throw new Error("Resumed autopay date cannot be after the schedule end date.")
        }
      }

      const effectiveAnchorStr =
        alteredDate && alteredDate >= startStr
          ? alteredDate
          : fromDbDate(schedule.recurrenceAnchor)

      // Determine the target next active occurrence date
      const targetDueStr =
        alteredDate ??
        firstOccurrenceOnOrAfter({
          anchorDateStr: effectiveAnchorStr,
          startDateStr: startStr,
          frequency: schedule.frequency,
          minDateStr: todayStr,
          endDateStr: endStr,
        })

      // Skip any pending occurrences from before today or superseded by a date change
      const toSkipIds = schedule.occurrences
        .filter(o => {
          const d = fromDbDate(o.dueDate)
          return alteredDate ? d !== alteredDate : d < todayStr
        })
        .map(o => o.id)

      if (toSkipIds.length > 0) {
        await tx.paymentOccurrence.updateMany({
          where: { userId: params.userId, id: { in: toSkipIds }, status: "PENDING" },
          data: { status: "SKIPPED", resolvedAt: new Date() },
        })
        await cancelOpenNotificationsForOccurrences(tx, params.userId, toSkipIds)
      }

      if (!targetDueStr) {
        await tx.recurringPayment.update({
          where: { userId_id: { userId: params.userId, id: schedule.id } },
          data: {
            status: "EXPIRED",
            pausedAt: null,
            nextOccurrenceDate: null,
            version: { increment: 1 },
          },
        })
        return { resultReference: schedule.id, response: { id: schedule.id, status: "EXPIRED" } }
      }

      // Ensure the target occurrence exists as PENDING (or reopen if previously skipped on same date)
      const existingOnTarget = await tx.paymentOccurrence.findUnique({
        where: {
          recurringPaymentId_dueDate: {
            recurringPaymentId: schedule.id,
            dueDate: toDbDate(targetDueStr),
          },
        },
      })

      if (!existingOnTarget) {
        await tx.paymentOccurrence.create({
          data: {
            userId: params.userId,
            recurringPaymentId: schedule.id,
            accountId: schedule.accountId,
            categoryId: schedule.categoryId,
            subcategoryId: schedule.subcategoryId,
            paymentName: schedule.name,
            fundName: schedule.fundName,
            expectedAmount: schedule.amount,
            dueDate: toDbDate(targetDueStr),
            status: "PENDING",
          },
        })
      } else if (existingOnTarget.status === "SKIPPED") {
        await tx.paymentOccurrence.update({
          where: { id: existingOnTarget.id },
          data: { status: "PENDING", resolvedAt: null },
        })
      }

      const followingStr = boundedNextRecurrenceDate(
        targetDueStr,
        effectiveAnchorStr,
        schedule.frequency,
        endStr
      )

      await tx.recurringPayment.update({
        where: { userId_id: { userId: params.userId, id: schedule.id } },
        data: {
          status: "ACTIVE",
          pausedAt: null,
          startDate: alteredDate && alteredDate < startStr ? toDbDate(alteredDate) : schedule.startDate,
          recurrenceAnchor: toDbDate(effectiveAnchorStr),
          nextOccurrenceDate: followingStr ? toDbDate(followingStr) : null,
          version: { increment: 1 },
        },
      })

      return { resultReference: schedule.id, response: { id: schedule.id, status: "ACTIVE" } }
    },
  })
}

/**
 * Permanent cancellation:
 *   - Ends subscription / bill / SIP schedule permanently ("cancelled for good").
 *   - Cancels all PENDING occurrences and open notification jobs.
 *   - Preserves historical PAID occurrences and posted transactions.
 */
export async function cancelRecurringSchedulePermanently(userId: string, scheduleId: string) {
  return runSerializableMutation({
    userId,
    operation: "recurring.cancel",
    work: async tx => {
      const schedule = await tx.recurringPayment.findUniqueOrThrow({
        where: { userId_id: { userId, id: scheduleId } },
        include: { occurrences: { where: { status: "PENDING" }, select: { id: true } } },
      })
      if (schedule.status === "CANCELLED") {
        return { resultReference: scheduleId, response: { id: scheduleId, status: "CANCELLED" } }
      }

      const now = new Date()
      await tx.recurringPayment.update({
        where: { userId_id: { userId, id: scheduleId } },
        data: {
          status: "CANCELLED",
          pausedAt: null,
          cancelledAt: now,
          nextOccurrenceDate: null,
          version: { increment: 1 },
        },
      })

      const pendingIds = schedule.occurrences.map(o => o.id)
      if (pendingIds.length > 0) {
        await tx.paymentOccurrence.updateMany({
          where: { userId, id: { in: pendingIds }, status: "PENDING" },
          data: { status: "CANCELLED", resolvedAt: now },
        })
        await cancelOpenNotificationsForOccurrences(tx, userId, pendingIds)
      }

      return { resultReference: scheduleId, response: { id: scheduleId, status: "CANCELLED" } }
    },
  })
}

export async function skipPaymentOccurrence(params: {
  userId: string
  timezone: string
  occurrenceId: string
  idempotencyKey?: string | null
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "occurrence.skip",
    idempotencyKey: params.idempotencyKey,
    requestPayload: { occurrenceId: params.occurrenceId },
    work: async tx => {
      const occ = await tx.paymentOccurrence.findUniqueOrThrow({
        where: { userId_id: { userId: params.userId, id: params.occurrenceId } },
        include: { recurringPayment: true },
      })
      if (occ.status === "SKIPPED") {
        return { resultReference: occ.id, response: { id: occ.id, status: "SKIPPED" } }
      }
      if (occ.status !== "PENDING") {
        throw new Error(`Occurrence is already ${occ.status}.`)
      }
      if (occ.recurringPayment.status === "PAUSED" || occ.recurringPayment.status === "CANCELLED") {
        throw new Error(`Cannot modify occurrence while schedule is ${occ.recurringPayment.status}.`)
      }

      await tx.paymentOccurrence.update({
        where: { id: occ.id },
        data: { status: "SKIPPED", resolvedAt: new Date() },
      })
      await cancelOpenNotificationsForOccurrences(tx, params.userId, [occ.id])

      // Materialize the next upcoming occurrence if none is currently pending
      await ensureUpcomingOccurrenceExists(tx, occ.recurringPaymentId, params.userId, params.timezone)

      return { resultReference: occ.id, response: { id: occ.id, status: "SKIPPED" } }
    },
  })
}

async function ensureUpcomingOccurrenceExists(
  tx: TxClient,
  scheduleId: string,
  userId: string,
  timezone: string
) {
  const schedule = await tx.recurringPayment.findUnique({
    where: { userId_id: { userId, id: scheduleId } },
  })
  if (!schedule || schedule.status !== "ACTIVE") return

  const pendingCount = await tx.paymentOccurrence.count({
    where: { userId, recurringPaymentId: scheduleId, status: "PENDING" },
  })

  if (pendingCount === 0 && schedule.nextOccurrenceDate) {
    const nextStr = fromDbDate(schedule.nextOccurrenceDate)
    await materializeScheduleOccurrencesTx(tx, scheduleId, userId, nextStr)
  } else if (pendingCount === 0 && !schedule.nextOccurrenceDate) {
    const todayStr = localToday(timezone)
    if (schedule.endDate && fromDbDate(schedule.endDate) <= todayStr) {
      await tx.recurringPayment.update({
        where: { userId_id: { userId, id: scheduleId } },
        data: { status: "EXPIRED", version: { increment: 1 } },
      })
    }
  }
}

/**
 * Concurrency-safe, idempotent manual payment confirmation (Section 14):
 *   - Rejects confirmation when parent schedule is PAUSED or CANCELLED.
 *   - Supports custom actual payment amount and actual payment date.
 *   - Repeated confirmations return the existing linked Transaction without duplicating.
 */
export async function confirmOccurrencePayment(params: {
  userId: string
  timezone: string
  occurrenceId: string
  actualAmount?: string | null
  actualInvestedAmount?: string | null
  actualDateStr?: string | null
  accountIdOverride?: string | null
  description?: string | null
  idempotencyKey?: string | null
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "occurrence.confirm",
    idempotencyKey: params.idempotencyKey,
    requestPayload: {
      occurrenceId: params.occurrenceId,
      actualAmount: params.actualAmount ?? null,
      actualDateStr: params.actualDateStr ?? null,
      accountIdOverride: params.accountIdOverride ?? null,
    },
    work: async tx => {
      const occ = await tx.paymentOccurrence.findUniqueOrThrow({
        where: { userId_id: { userId: params.userId, id: params.occurrenceId } },
        include: {
          recurringPayment: true,
          transactions: { where: { voidedAt: null }, take: 1 },
        },
      })

      if (occ.status === "PAID" && occ.transactions[0]) {
        return {
          resultReference: occ.transactions[0].id,
          response: {
            occurrenceId: occ.id,
            transactionId: occ.transactions[0].id,
            alreadyPaid: true,
          },
        }
      }

      if (occ.status !== "PENDING") {
        throw new Error(`Occurrence cannot be confirmed because its status is ${occ.status}.`)
      }
      if (occ.recurringPayment.status === "PAUSED") {
        throw new Error("This autopay schedule is paused. Resume the schedule before confirming payments.")
      }
      if (occ.recurringPayment.status === "CANCELLED") {
        throw new Error("This autopay schedule has been permanently cancelled.")
      }

      const paidAmount = params.actualAmount?.trim()
        ? new Prisma.Decimal(params.actualAmount.trim())
        : occ.expectedAmount

      const paidDateStr = params.actualDateStr?.trim() || localToday(params.timezone)
      const txTimestamp = localDateTimeToUtc(paidDateStr, "12:00:00", params.timezone)
      const targetAccountId = params.accountIdOverride?.trim() || occ.accountId

      const now = new Date()
      await tx.paymentOccurrence.update({
        where: { id: occ.id, status: "PENDING" },
        data: { status: "PAID", resolvedAt: now },
      })

      const cat = await tx.category.findUnique({
        where: { userId_id: { userId: params.userId, id: occ.categoryId } },
        select: { excludeFromCashFlow: true, requiresFundName: true },
      })
      const classification = resolveTransactionClassification({
        type: "DEBIT",
        source: "RECURRING_PAYMENT",
        excludeFromCashFlow: cat?.excludeFromCashFlow,
        requiresFundName: cat?.requiresFundName,
      })

      const effectiveInvestmentId = occ.investmentId ?? occ.recurringPayment.investmentId

      const createdTx = await tx.transaction.create({
        data: {
          userId: params.userId,
          accountId: targetAccountId,
          categoryId: occ.categoryId,
          subcategoryId: occ.subcategoryId,
          paymentOccurrenceId: occ.id,
          investmentId: effectiveInvestmentId,
          type: "DEBIT",
          source: "RECURRING_PAYMENT",
          classification,
          amount: paidAmount,
          description: params.description?.trim() || occ.paymentName,
          fundName: occ.fundName,
          transactionDate: txTimestamp,
        },
      })

      if (effectiveInvestmentId) {
        const investedAmt = params.actualInvestedAmount?.trim()
          ? new Prisma.Decimal(params.actualInvestedAmount.trim())
          : paidAmount
        await applyInvestmentContributionTx(tx, {
          userId: params.userId,
          timezone: params.timezone,
          investmentId: effectiveInvestmentId,
          transactionId: createdTx.id,
          eventType: "SIP_CONTRIBUTION",
          actualInvestedAmount: investedAmt,
          effectiveDateStr: paidDateStr,
        })
      }

      await cancelOpenNotificationsForOccurrences(tx, params.userId, [occ.id])
      await ensureUpcomingOccurrenceExists(tx, occ.recurringPaymentId, params.userId, params.timezone)

      return {
        resultReference: createdTx.id,
        response: {
          occurrenceId: occ.id,
          transactionId: createdTx.id,
          alreadyPaid: false,
        },
      }
    },
  })
}

export async function listRecurringWorkspace(userId: string, timezone: string) {
  await catchUpUserRecurringSchedules(userId, timezone)
  const todayStr = localToday(timezone)

  const [schedules, pendingOccurrences] = await Promise.all([
    db.recurringPayment.findMany({
      where: { userId },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      include: {
        account: { select: { id: true, name: true, archivedAt: true } },
        category: { select: { id: true, name: true, color: true, requiresFundName: true } },
        subcategory: { select: { id: true, name: true } },
        occurrences: {
          orderBy: { dueDate: "desc" },
          take: 12,
          include: {
            transactions: {
              where: { voidedAt: null },
              select: { id: true, amount: true, transactionDate: true },
              take: 1,
            },
          },
        },
      },
    }),
    db.paymentOccurrence.findMany({
      where: {
        userId,
        status: "PENDING",
        recurringPayment: { status: { in: ["ACTIVE", "EXPIRED"] } },
      },
      orderBy: [{ dueDate: "asc" }, { id: "asc" }],
      take: 50,
      include: {
        account: { select: { id: true, name: true, archivedAt: true } },
        category: { select: { id: true, name: true, color: true } },
        subcategory: { select: { id: true, name: true } },
        recurringPayment: { select: { id: true, status: true, frequency: true } },
      },
    }),
  ])

  const classifiedOccurrences = pendingOccurrences.map(occ => {
    const dueStr = fromDbDate(occ.dueDate)
    const derivedState: "OVERDUE" | "DUE_TODAY" | "UPCOMING" =
      dueStr < todayStr ? "OVERDUE" : dueStr === todayStr ? "DUE_TODAY" : "UPCOMING"
    return { ...occ, dueStr, derivedState }
  })

  return {
    todayStr,
    schedules,
    overdueOccurrences: classifiedOccurrences.filter(o => o.derivedState === "OVERDUE"),
    dueTodayOccurrences: classifiedOccurrences.filter(o => o.derivedState === "DUE_TODAY"),
    upcomingOccurrences: classifiedOccurrences.filter(o => o.derivedState === "UPCOMING"),
  }
}

/**
 * Fast single-query commitment reader for the main Dashboard (avoids loading
 * nested 12-occurrence history for every schedule).
 */
export async function listDashboardCommitments(userId: string, timezone: string) {
  const todayStr = localToday(timezone)
  const pendingOccurrences = await db.paymentOccurrence.findMany({
    where: {
      userId,
      status: "PENDING",
      recurringPayment: { status: { in: ["ACTIVE", "EXPIRED"] } },
    },
    orderBy: [{ dueDate: "asc" }, { id: "asc" }],
    take: 8,
    select: {
      id: true,
      paymentName: true,
      expectedAmount: true,
      dueDate: true,
      account: { select: { name: true } },
    },
  })

  const items = pendingOccurrences.map(occ => {
    const dueStr = fromDbDate(occ.dueDate)
    const derivedState: "OVERDUE" | "DUE_TODAY" | "UPCOMING" =
      dueStr < todayStr ? "OVERDUE" : dueStr === todayStr ? "DUE_TODAY" : "UPCOMING"
    return { ...occ, dueStr, derivedState }
  })

  return {
    overdueCount: items.filter(i => i.derivedState === "OVERDUE").length,
    items,
  }
}
