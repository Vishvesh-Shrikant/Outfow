import { CreditCardStatementStatus, Prisma } from "@prisma/client"
import { db } from "../db"
import { runSerializableMutation, type TxClient } from "../idempotency"
import {
  addDaysStr,
  daysInMonth,
  fromDbDate,
  localDateTimeToUtc,
  localToday,
  toDbDate,
} from "../timezone"
import { computeAccountLedgerBalanceTx, tomorrowStartUtc } from "./accounts.service"
import { createTransfer } from "./transfers.service"

/**
 * Computes clamped statement and due dates for a given (year, month1Based),
 * handling short months (Apr/Jun/Sep/Nov), February, leap years, and year transitions.
 */
export function computeBillingCycleDates(params: {
  year: number
  month: number // 1..12
  statementDay: number
  dueDay?: number | null
  dueDaysAfterStatement?: number
}): {
  cycleStartDateStr: string
  cycleEndDateStr: string
  statementDateStr: string
  dueDateStr: string
} {
  const { year, month, statementDay, dueDay, dueDaysAfterStatement = 20 } = params
  const clampedStmtDay = Math.min(Math.max(statementDay, 1), daysInMonth(year, month))
  const statementDateStr = `${year}-${String(month).padStart(2, "0")}-${String(clampedStmtDay).padStart(2, "0")}`

  // Previous month's statement date + 1 day = cycleStartDate
  const prevYear = month === 1 ? year - 1 : year
  const prevMonth = month === 1 ? 12 : month - 1
  const prevClampedDay = Math.min(Math.max(statementDay, 1), daysInMonth(prevYear, prevMonth))
  const prevStmtStr = `${prevYear}-${String(prevMonth).padStart(2, "0")}-${String(prevClampedDay).padStart(2, "0")}`
  const cycleStartDateStr = addDaysStr(prevStmtStr, 1)

  let dueDateStr: string
  if (dueDay && dueDay >= 1 && dueDay <= 31) {
    // Pick the first occurrence of clamped dueDay that is at least 10 days after statementDate
    const sameMonthDay = Math.min(dueDay, daysInMonth(year, month))
    const sameMonthStr = `${year}-${String(month).padStart(2, "0")}-${String(sameMonthDay).padStart(2, "0")}`
    if (sameMonthStr >= addDaysStr(statementDateStr, 10)) {
      dueDateStr = sameMonthStr
    } else {
      const nextYear = month === 12 ? year + 1 : year
      const nextMonth = month === 12 ? 1 : month + 1
      const nextMonthDay = Math.min(dueDay, daysInMonth(nextYear, nextMonth))
      dueDateStr = `${nextYear}-${String(nextMonth).padStart(2, "0")}-${String(nextMonthDay).padStart(2, "0")}`
    }
  } else {
    dueDateStr = addDaysStr(statementDateStr, dueDaysAfterStatement)
  }

  return {
    cycleStartDateStr,
    cycleEndDateStr: statementDateStr,
    statementDateStr,
    dueDateStr,
  }
}

export async function createCreditCardAccount(params: {
  userId: string
  name: string
  institutionName?: string | null
  lastFourDigits?: string | null
  creditLimit: string
  statementDay: number
  dueDay?: number | null
  dueDaysAfterStatement?: number
  reminderLeadDays?: number
  remindersEnabled?: boolean
  initialOutstanding?: string | null
  timezone?: string
  idempotencyKey?: string | null
}) {
  const limit = new Prisma.Decimal(params.creditLimit.trim())
  if (!limit.isFinite() || limit.isNegative()) {
    throw new Error("Credit limit must be zero or positive.")
  }
  const initOut = params.initialOutstanding?.trim()
    ? new Prisma.Decimal(params.initialOutstanding.trim())
    : new Prisma.Decimal(0)
  if (!initOut.isFinite() || initOut.isNegative()) {
    throw new Error("Initial outstanding must be zero or positive.")
  }

  // Signed ledger convention: outstanding liability is negative balance
  const openingBalance = initOut.isZero() ? new Prisma.Decimal(0) : initOut.negated()

  return runSerializableMutation({
    userId: params.userId,
    operation: "credit_card.create",
    idempotencyKey: params.idempotencyKey,
    requestPayload: params,
    work: async tx => {
      const now = new Date()
      const account = await tx.financialAccount.create({
        data: {
          userId: params.userId,
          name: params.name.trim(),
          type: "CREDIT_CARD",
          institutionName: params.institutionName?.trim() || null,
          lastFourDigits: params.lastFourDigits?.trim() || null,
          currency: "INR",
          isLiquid: false,
          openingBalance,
          openingBalanceDate: initOut.gt(0) ? now : null,
          balanceInitializedAt: initOut.gt(0) ? now : null,
          currentBalance: openingBalance,
        },
      })

      if (initOut.gt(0)) {
        await tx.accountBalanceAudit.create({
          data: {
            userId: params.userId,
            accountId: account.id,
            previousOpeningBalance: null,
            newOpeningBalance: openingBalance,
            previousOpeningBalanceDate: null,
            newOpeningBalanceDate: now,
            reason: "Initial credit card outstanding balance",
          },
        })
      }

      const profile = await tx.creditCardProfile.create({
        data: {
          userId: params.userId,
          accountId: account.id,
          creditLimit: limit,
          statementDay: params.statementDay,
          dueDay: params.dueDay ?? null,
          dueDaysAfterStatement: params.dueDaysAfterStatement ?? 20,
          reminderLeadDays: params.reminderLeadDays ?? 3,
          remindersEnabled: params.remindersEnabled ?? true,
        },
      })

      return {
        resultReference: profile.id,
        response: { accountId: account.id, profileId: profile.id },
      }
    },
  })
}

export async function updateCreditCardConfig(params: {
  userId: string
  profileId: string
  creditLimit: string
  statementDay: number
  dueDay?: number | null
  dueDaysAfterStatement?: number
  reminderLeadDays?: number
  remindersEnabled?: boolean
}) {
  const limit = new Prisma.Decimal(params.creditLimit.trim())
  if (!limit.isFinite() || limit.isNegative()) {
    throw new Error("Credit limit must be zero or positive.")
  }

  return db.creditCardProfile.update({
    where: { userId_id: { userId: params.userId, id: params.profileId } },
    data: {
      creditLimit: limit,
      statementDay: params.statementDay,
      dueDay: params.dueDay ?? null,
      dueDaysAfterStatement: params.dueDaysAfterStatement ?? 20,
      reminderLeadDays: params.reminderLeadDays ?? 3,
      remindersEnabled: params.remindersEnabled ?? true,
    },
  })
}

/**
 * Generates (idempotently) a CreditCardStatement for a given (year, month) cycle.
 */
export async function generateCreditCardStatement(params: {
  userId: string
  profileId: string
  year: number
  month: number
  timezone: string
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "credit_card.statement.generate",
    work: async tx => {
      const profile = await tx.creditCardProfile.findUniqueOrThrow({
        where: { userId_id: { userId: params.userId, id: params.profileId } },
        include: { account: true },
      })

      const dates = computeBillingCycleDates({
        year: params.year,
        month: params.month,
        statementDay: profile.statementDay,
        dueDay: profile.dueDay,
        dueDaysAfterStatement: profile.dueDaysAfterStatement,
      })

      const cycleEndDb = toDbDate(dates.cycleEndDateStr)
      const existing = await tx.creditCardStatement.findUnique({
        where: {
          creditCardProfileId_cycleEndDate: {
            creditCardProfileId: profile.id,
            cycleEndDate: cycleEndDb,
          },
        },
      })
      if (existing) {
        return { resultReference: existing.id, response: { id: existing.id, created: false } }
      }

      const startUtc = localDateTimeToUtc(dates.cycleStartDateStr, "00:00:00", params.timezone)
      const endUtc = localDateTimeToUtc(dates.cycleEndDateStr, "23:59:59", params.timezone)
      const beforeStartUtc = new Date(startUtc.getTime() - 1)

      const openingRes = await computeAccountLedgerBalanceTx(
        tx,
        params.userId,
        profile.accountId,
        beforeStartUtc
      )
      // Outstanding is negative of signed balance
      const openingOutstanding = openingRes.balance.negated()

      const cycleTxns = await tx.transaction.findMany({
        where: {
          userId: params.userId,
          accountId: profile.accountId,
          voidedAt: null,
          transactionDate: { gte: startUtc, lte: endUtc },
        },
        include: { category: { select: { name: true } } },
      })

      let purchases = new Prisma.Decimal(0)
      let fees = new Prisma.Decimal(0)
      let interest = new Prisma.Decimal(0)
      let refunds = new Prisma.Decimal(0)
      let payments = new Prisma.Decimal(0)

      for (const t of cycleTxns) {
        if (t.classification === "CREDIT_CARD_REPAYMENT") {
          payments = payments.plus(t.amount)
        } else if (t.classification === "EXPENSE_REFUND" || (t.type === "CREDIT" && t.classification !== "BALANCE_ADJUSTMENT")) {
          refunds = refunds.plus(t.amount)
        } else if (t.type === "DEBIT" && t.classification === "EXPENSE") {
          const desc = (t.description ?? "").toLowerCase()
          const catName = t.category.name.toLowerCase()
          if (desc.includes("interest") || catName.includes("interest")) {
            interest = interest.plus(t.amount)
          } else if (desc.includes("fee") || catName.includes("fee")) {
            fees = fees.plus(t.amount)
          } else {
            purchases = purchases.plus(t.amount)
          }
        }
      }

      const closingRes = await computeAccountLedgerBalanceTx(
        tx,
        params.userId,
        profile.accountId,
        endUtc
      )
      const closingOutstanding = closingRes.balance.negated()
      const statementAmount = closingOutstanding.gt(0) ? closingOutstanding : new Prisma.Decimal(0)

      const stmt = await tx.creditCardStatement.create({
        data: {
          userId: params.userId,
          creditCardProfileId: profile.id,
          cycleStartDate: toDbDate(dates.cycleStartDateStr),
          cycleEndDate: cycleEndDb,
          statementDate: toDbDate(dates.statementDateStr),
          dueDate: toDbDate(dates.dueDateStr),
          openingOutstanding,
          purchases,
          fees,
          interest,
          refunds,
          payments,
          closingOutstanding,
          statementAmount,
          paidAmount: new Prisma.Decimal(0),
          status: statementAmount.isZero() ? "PAID" : "UNPAID",
        },
      })

      return { resultReference: stmt.id, response: { id: stmt.id, created: true } }
    },
  })
}

export async function confirmCreditCardStatement(params: {
  userId: string
  statementId: string
  statementAmount: string
  minimumAmountDue?: string | null
}) {
  const amt = new Prisma.Decimal(params.statementAmount.trim())
  if (!amt.isFinite() || amt.isNegative()) {
    throw new Error("Statement amount must be zero or positive.")
  }
  const minDue = params.minimumAmountDue?.trim()
    ? new Prisma.Decimal(params.minimumAmountDue.trim())
    : null

  return runSerializableMutation({
    userId: params.userId,
    operation: "credit_card.statement.confirm",
    work: async tx => {
      const existing = await tx.creditCardStatement.findUniqueOrThrow({
        where: { userId_id: { userId: params.userId, id: params.statementId } },
      })

      const status: CreditCardStatementStatus = existing.paidAmount.gte(amt)
        ? "PAID"
        : existing.paidAmount.gt(0)
          ? "PARTIALLY_PAID"
          : amt.isZero()
            ? "PAID"
            : "UNPAID"

      const updated = await tx.creditCardStatement.update({
        where: { userId_id: { userId: params.userId, id: existing.id } },
        data: {
          statementAmount: amt,
          minimumAmountDue: minDue,
          status,
          isConfirmed: true,
          confirmedAt: new Date(),
        },
      })

      return { resultReference: updated.id, response: { id: updated.id, status: updated.status } }
    },
  })
}

/**
 * Allocates a repayment transaction (credit leg on the credit card account)
 * to unpaid/partially paid statements in oldest-dueDate-first order.
 */
export async function allocateRepaymentTx(
  tx: TxClient,
  params: {
    userId: string
    creditCardProfileId: string
    repaymentTransactionId: string
    repaymentAmount: Prisma.Decimal
    targetStatementId?: string | null
  }
) {
  // Check how much of this repayment transaction is already allocated
  const alreadyAllocatedAgg = await tx.creditCardStatementPayment.aggregate({
    where: { userId: params.userId, repaymentTransactionId: params.repaymentTransactionId },
    _sum: { amount: true },
  })
  let remainingToAllocate = params.repaymentAmount.minus(
    alreadyAllocatedAgg._sum.amount ?? new Prisma.Decimal(0)
  )
  if (remainingToAllocate.lte(0)) return

  const statements = await tx.creditCardStatement.findMany({
    where: {
      userId: params.userId,
      creditCardProfileId: params.creditCardProfileId,
      status: { in: ["UNPAID", "PARTIALLY_PAID"] },
      ...(params.targetStatementId ? { id: params.targetStatementId } : {}),
    },
    orderBy: [{ dueDate: "asc" }, { statementDate: "asc" }],
  })

  for (const stmt of statements) {
    if (remainingToAllocate.lte(0)) break
    const unpaid = stmt.statementAmount.minus(stmt.paidAmount)
    if (unpaid.lte(0)) continue

    const alloc = Prisma.Decimal.min(remainingToAllocate, unpaid)

    await tx.creditCardStatementPayment.upsert({
      where: {
        statementId_repaymentTransactionId: {
          statementId: stmt.id,
          repaymentTransactionId: params.repaymentTransactionId,
        },
      },
      create: {
        userId: params.userId,
        statementId: stmt.id,
        repaymentTransactionId: params.repaymentTransactionId,
        amount: alloc,
      },
      update: {
        amount: { increment: alloc },
      },
    })

    const newPaid = stmt.paidAmount.plus(alloc)
    const newStatus: CreditCardStatementStatus = newPaid.gte(stmt.statementAmount)
      ? "PAID"
      : "PARTIALLY_PAID"

    await tx.creditCardStatement.update({
      where: { userId_id: { userId: params.userId, id: stmt.id } },
      data: { paidAmount: newPaid, status: newStatus },
    })

    remainingToAllocate = remainingToAllocate.minus(alloc)
  }
}

export async function recordCreditCardRepayment(params: {
  userId: string
  timezone: string
  sourceAccountId: string
  creditCardAccountId: string
  amount: string
  dateStr: string
  description?: string | null
  targetStatementId?: string | null
  idempotencyKey?: string | null
}) {
  const transferRes = await createTransfer({
    userId: params.userId,
    timezone: params.timezone,
    sourceAccountId: params.sourceAccountId,
    destinationAccountId: params.creditCardAccountId,
    amount: params.amount,
    dateStr: params.dateStr,
    description: params.description?.trim() || "Credit card repayment",
    idempotencyKey: params.idempotencyKey,
  })

  if (!transferRes.replayed) {
    const profile = await db.creditCardProfile.findUnique({
      where: {
        userId_accountId: { userId: params.userId, accountId: params.creditCardAccountId },
      },
    })
    if (profile) {
      await db.$transaction(tx =>
        allocateRepaymentTx(tx, {
          userId: params.userId,
          creditCardProfileId: profile.id,
          repaymentTransactionId: transferRes.response.creditTransactionId,
          repaymentAmount: new Prisma.Decimal(params.amount),
          targetStatementId: params.targetStatementId,
        })
      )
    }
  }

  return transferRes
}

export async function listCreditCardsWithMetrics(userId: string, timezone: string) {
  const todayStr = localToday(timezone)
  const futureCutoff = tomorrowStartUtc(timezone)

  const profiles = await db.creditCardProfile.findMany({
    where: { userId },
    include: {
      account: true,
      statements: {
        orderBy: [{ statementDate: "desc" }],
        take: 12,
      },
    },
    orderBy: { account: { name: "asc" } },
  })

  if (profiles.length === 0) {
    return {
      cards: [],
      totalOutstanding: "0.00",
      totalCreditLimit: "0.00",
      totalUpcomingDue: "0.00",
    }
  }

  const accountIds = profiles.map(p => p.accountId)
  const futureGroups = await db.transaction.groupBy({
    by: ["accountId", "type"],
    where: {
      userId,
      accountId: { in: accountIds },
      voidedAt: null,
      transactionDate: { gte: futureCutoff },
    },
    _sum: { amount: true },
  })
  const futureNetMap = new Map<string, Prisma.Decimal>()
  for (const g of futureGroups) {
    const prev = futureNetMap.get(g.accountId) ?? new Prisma.Decimal(0)
    const amt = g._sum.amount ?? new Prisma.Decimal(0)
    futureNetMap.set(g.accountId, g.type === "CREDIT" ? prev.plus(amt) : prev.minus(amt))
  }

  const recentTxns = await db.transaction.findMany({
    where: { userId, accountId: { in: accountIds }, voidedAt: null },
    orderBy: [{ transactionDate: "desc" }, { id: "desc" }],
    take: 40,
    include: {
      category: { select: { name: true, color: true } },
      subcategory: { select: { name: true } },
    },
  })

  let totalOutstanding = new Prisma.Decimal(0)
  let totalCreditLimit = new Prisma.Decimal(0)
  let totalUpcomingDue = new Prisma.Decimal(0)

  const cards = profiles.map(p => {
    const futureNet = futureNetMap.get(p.accountId) ?? new Prisma.Decimal(0)
    const presentBalance = p.account.currentBalance.minus(futureNet)
    const outstanding = presentBalance.isNegative() ? presentBalance.abs() : new Prisma.Decimal(0)
    const overpaymentCredit = presentBalance.gt(0) ? presentBalance : new Prisma.Decimal(0)
    const availableCredit = p.creditLimit.gt(0)
      ? Prisma.Decimal.max(0, p.creditLimit.plus(presentBalance))
      : new Prisma.Decimal(0)
    const utilisationPct = p.creditLimit.gt(0)
      ? outstanding.div(p.creditLimit).mul(100)
      : new Prisma.Decimal(0)

    let billedOutstanding = new Prisma.Decimal(0)
    const statementsWithStatus = p.statements.map(s => {
      const remaining = Prisma.Decimal.max(0, s.statementAmount.minus(s.paidAmount))
      if (s.status !== "PAID") {
        billedOutstanding = billedOutstanding.plus(remaining)
      }
      const dueStr = fromDbDate(s.dueDate)
      const isOverdue = s.status !== "PAID" && remaining.gt(0) && dueStr < todayStr
      return {
        ...s,
        remainingExact: remaining.toFixed(2),
        isOverdue,
        statementDateStr: fromDbDate(s.statementDate),
        dueDateStr: dueStr,
        cycleStartStr: fromDbDate(s.cycleStartDate),
        cycleEndStr: fromDbDate(s.cycleEndDate),
      }
    })

    const unbilledAmount = Prisma.Decimal.max(0, outstanding.minus(billedOutstanding))

    if (!p.account.archivedAt) {
      totalOutstanding = totalOutstanding.plus(outstanding)
      totalCreditLimit = totalCreditLimit.plus(p.creditLimit)
      totalUpcomingDue = totalUpcomingDue.plus(billedOutstanding)
    }

    return {
      profile: p,
      account: p.account,
      outstandingExact: outstanding.toFixed(2),
      overpaymentCreditExact: overpaymentCredit.toFixed(2),
      availableCreditExact: availableCredit.toFixed(2),
      utilisationPct: utilisationPct.toFixed(1),
      isOverLimit: p.creditLimit.gt(0) && outstanding.gt(p.creditLimit),
      billedOutstandingExact: billedOutstanding.toFixed(2),
      unbilledAmountExact: unbilledAmount.toFixed(2),
      statements: statementsWithStatus,
      recentTransactions: recentTxns.filter(t => t.accountId === p.accountId).slice(0, 10),
    }
  })

  return {
    cards,
    totalOutstanding: totalOutstanding.toFixed(2),
    totalCreditLimit: totalCreditLimit.toFixed(2),
    totalUpcomingDue: totalUpcomingDue.toFixed(2),
  }
}
