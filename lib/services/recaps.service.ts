import { Prisma } from "@prisma/client"
import { db } from "../db"
import { fromDbDate, localMonthKey, shiftMonth, toDbDate } from "../timezone"

export interface MonthlyRecapSnapshot {
  schemaVersion: 1
  monthKey: string
  currency: string
  totalCredits: string
  totalDebits: string
  cashFlowDelta: string
  transactionCount: number
  debitByCategory: Array<{
    categoryId: string
    name: string
    color: string
    amount: string
    percentage: string
  }>
  creditByCategory: Array<{
    categoryId: string
    name: string
    color: string
    amount: string
    percentage: string
  }>
  netWorthSummary?: {
    closingNetWorth: string
    monthlyNetWorthChange: string | null
    totalLiabilities: string
    closingPortfolioValue: string
    investmentContributions: string
    portfolioValueChange: string | null
    contributionAdjustedGain: string | null
    completenessStatus: string
  }
}

async function computeMonthSnapshotFromSummaries(
  userId: string,
  currency: string,
  monthKey: string
): Promise<MonthlyRecapSnapshot> {
  const monthStart = toDbDate(`${monthKey}-01`)
  const rows = await db.monthlyFinancialSummary.findMany({
    where: {
      userId,
      monthStart,
      classification: { in: ["INCOME", "EXPENSE", "EXPENSE_REFUND"] },
      category: { excludeFromCashFlow: false },
    },
    include: {
      category: { select: { id: true, name: true, color: true } },
    },
  })

  let totalCredits = new Prisma.Decimal(0)
  let totalDebits = new Prisma.Decimal(0)
  let txCount = 0

  const debitMap = new Map<string, { name: string; color: string; amount: Prisma.Decimal }>()
  const creditMap = new Map<string, { name: string; color: string; amount: Prisma.Decimal }>()

  for (const r of rows) {
    txCount += r.transactionCount
    if (r.classification === "INCOME") {
      totalCredits = totalCredits.plus(r.totalAmount)
      const cur = creditMap.get(r.categoryId) ?? {
        name: r.category.name,
        color: r.category.color ?? "#22C55E",
        amount: new Prisma.Decimal(0),
      }
      cur.amount = cur.amount.plus(r.totalAmount)
      creditMap.set(r.categoryId, cur)
    } else {
      const signedAmt = r.classification === "EXPENSE_REFUND" ? r.totalAmount.negated() : r.totalAmount
      totalDebits = totalDebits.plus(signedAmt)
      const cur = debitMap.get(r.categoryId) ?? {
        name: r.category.name,
        color: r.category.color ?? "#EF4444",
        amount: new Prisma.Decimal(0),
      }
      cur.amount = cur.amount.plus(signedAmt)
      debitMap.set(r.categoryId, cur)
    }
  }

  const debitByCategory = Array.from(debitMap.entries())
    .sort((a, b) => b[1].amount.comparedTo(a[1].amount))
    .map(([categoryId, v]) => ({
      categoryId,
      name: v.name,
      color: v.color,
      amount: v.amount.toFixed(2),
      percentage: totalDebits.gt(0) ? v.amount.div(totalDebits).mul(100).toFixed(1) : "0.0",
    }))

  const creditByCategory = Array.from(creditMap.entries())
    .sort((a, b) => b[1].amount.comparedTo(a[1].amount))
    .map(([categoryId, v]) => ({
      categoryId,
      name: v.name,
      color: v.color,
      amount: v.amount.toFixed(2),
      percentage: totalCredits.gt(0) ? v.amount.div(totalCredits).mul(100).toFixed(1) : "0.0",
    }))

  const prevMonthKey = shiftMonth(monthKey, -1)
  const prevMonthStart = toDbDate(`${prevMonthKey}-01`)

  const [invContribAgg, curNw, prevNw] = await Promise.all([
    db.monthlyFinancialSummary.aggregate({
      where: {
        userId,
        monthStart,
        classification: "INVESTMENT_CONTRIBUTION",
      },
      _sum: { totalAmount: true },
    }),
    db.netWorthSnapshot.findUnique({
      where: { userId_reportingMonth: { userId, reportingMonth: monthStart } },
    }),
    db.netWorthSnapshot.findUnique({
      where: { userId_reportingMonth: { userId, reportingMonth: prevMonthStart } },
    }),
  ])

  const invContrib = invContribAgg._sum.totalAmount ?? new Prisma.Decimal(0)
  const netWorthSummary = curNw
    ? {
        closingNetWorth: curNw.netWorth.toFixed(2),
        monthlyNetWorthChange: prevNw ? curNw.netWorth.minus(prevNw.netWorth).toFixed(2) : null,
        totalLiabilities: curNw.totalLiabilities.toFixed(2),
        closingPortfolioValue: curNw.investmentAssets.toFixed(2),
        investmentContributions: invContrib.toFixed(2),
        portfolioValueChange: prevNw
          ? curNw.investmentAssets.minus(prevNw.investmentAssets).toFixed(2)
          : null,
        contributionAdjustedGain: prevNw
          ? curNw.investmentAssets.minus(prevNw.investmentAssets).minus(invContrib).toFixed(2)
          : null,
        completenessStatus: curNw.completenessStatus,
      }
    : undefined

  return {
    schemaVersion: 1,
    monthKey,
    currency,
    totalCredits: totalCredits.toFixed(2),
    totalDebits: totalDebits.toFixed(2),
    cashFlowDelta: totalCredits.minus(totalDebits).toFixed(2),
    transactionCount: txCount,
    debitByCategory,
    creditByCategory,
    ...(netWorthSummary ? { netWorthSummary } : {}),
  }
}

/**
 * Ensures the recap for a completed calendar month exists, and if backdated
 * transaction edits/voids changed that month's totals, revises the snapshot
 * while preserving `viewedAt` (Sections 16 & 31).
 */
export async function ensureOrSyncMonthlyRecap(params: {
  userId: string
  currency?: string
  monthKey: string
  createEvenIfEmpty?: boolean
}) {
  const monthStart = toDbDate(`${params.monthKey}-01`)
  const currency = params.currency ?? "INR"
  const freshSnapshot = await computeMonthSnapshotFromSummaries(params.userId, currency, params.monthKey)

  const existing = await db.monthlyRecap.findUnique({
    where: { userId_monthStart: { userId: params.userId, monthStart } },
  })

  if (!existing) {
    if (!params.createEvenIfEmpty && freshSnapshot.transactionCount === 0) {
      return null
    }
    try {
      return await db.monthlyRecap.create({
        data: {
          userId: params.userId,
          monthStart,
          snapshot: freshSnapshot as unknown as Prisma.InputJsonValue,
          revision: 1,
        },
      })
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        return db.monthlyRecap.findUnique({
          where: { userId_monthStart: { userId: params.userId, monthStart } },
        })
      }
      throw err
    }
  }

  const prev = existing.snapshot as unknown as MonthlyRecapSnapshot
  const hasChanged =
    prev.totalCredits !== freshSnapshot.totalCredits ||
    prev.totalDebits !== freshSnapshot.totalDebits ||
    prev.transactionCount !== freshSnapshot.transactionCount

  if (!hasChanged) return existing

  return db.monthlyRecap.update({
    where: { id: existing.id },
    data: {
      snapshot: freshSnapshot as unknown as Prisma.InputJsonValue,
      revision: { increment: 1 },
      revisedAt: new Date(),
      // Deliberately preserve `viewedAt` per Section 31 specification.
    },
  })
}

/**
 * Recovers missed cron recap generation for the previous completed calendar month
 * when the user had financial activity in that month.
 */
export async function getDashboardRecapState(
  userId: string,
  timezone: string,
  currency = "INR",
  opts?: { forceSync?: boolean }
) {
  const currentMonth = localMonthKey(timezone)
  const prevCompletedMonth = shiftMonth(currentMonth, -1)

  let recentRecaps = await db.monthlyRecap.findMany({
    where: { userId },
    orderBy: { monthStart: "desc" },
    take: 12,
  })

  const hasPrevRecap = recentRecaps.some(
    r => fromDbDate(r.monthStart).slice(0, 7) === prevCompletedMonth
  )

  if (!hasPrevRecap || opts?.forceSync) {
    const synced = await ensureOrSyncMonthlyRecap({
      userId,
      currency,
      monthKey: prevCompletedMonth,
      createEvenIfEmpty: false,
    })
    if (synced && !hasPrevRecap) {
      recentRecaps = [synced, ...recentRecaps].slice(0, 12)
    } else if (synced && opts?.forceSync) {
      recentRecaps = recentRecaps.map(r => (r.id === synced.id ? synced : r))
    }
  }

  const unviewedRecap = recentRecaps.find(r => !r.viewedAt) ?? null

  return {
    previousCompletedMonth: prevCompletedMonth,
    unviewedRecap: unviewedRecap
      ? {
          id: unviewedRecap.id,
          monthKey: fromDbDate(unviewedRecap.monthStart).slice(0, 7),
          revision: unviewedRecap.revision,
          generatedAt: unviewedRecap.generatedAt,
          revisedAt: unviewedRecap.revisedAt,
          viewedAt: unviewedRecap.viewedAt,
          snapshot: unviewedRecap.snapshot as unknown as MonthlyRecapSnapshot,
        }
      : null,
    recaps: recentRecaps.map(r => ({
      id: r.id,
      monthKey: fromDbDate(r.monthStart).slice(0, 7),
      revision: r.revision,
      generatedAt: r.generatedAt,
      revisedAt: r.revisedAt,
      viewedAt: r.viewedAt,
      snapshot: r.snapshot as unknown as MonthlyRecapSnapshot,
    })),
  }
}

export async function markMonthlyRecapViewed(userId: string, recapId: string) {
  return db.monthlyRecap.updateMany({
    where: { id: recapId, userId, viewedAt: null },
    data: { viewedAt: new Date() },
  })
}
