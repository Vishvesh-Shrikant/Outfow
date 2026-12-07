import {
  FinancialAccountType,
  InvestmentType,
  NetWorthCompleteness,
  Prisma,
} from "@prisma/client"
import { db } from "../db"
import {
  formatLocalDate,
  fromDbDate,
  localDateTimeToUtc,
  localMonthKey,
  localToday,
  monthEndStr,
  monthStartStr,
  shiftMonth,
  toDbDate,
} from "../timezone"
import { compareAmounts } from "../utils"
import { computeAccountLedgerBalanceTx, tomorrowStartUtc } from "./accounts.service"

export async function setAccountIncludeInNetWorth(
  userId: string,
  accountId: string,
  includeInNetWorth: boolean
) {
  return db.financialAccount.update({
    where: { userId_id: { userId, id: accountId } },
    data: { includeInNetWorth },
  })
}

function classifyInvestmentBucket(type: InvestmentType):
  | "mutualFunds"
  | "stocksAndEtfs"
  | "fixedIncome"
  | "retirement"
  | "other" {
  if (type === "MUTUAL_FUND") return "mutualFunds"
  if (type === "STOCK" || type === "ETF") return "stocksAndEtfs"
  if (type === "FIXED_DEPOSIT" || type === "RECURRING_DEPOSIT" || type === "BONDS") {
    return "fixedIncome"
  }
  if (type === "PPF" || type === "EPF" || type === "NPS") return "retirement"
  return "other"
}

export async function getCurrentNetWorthSummary(userId: string, timezone: string) {
  const futureCutoff = tomorrowStartUtc(timezone)
  const curMonth = localMonthKey(timezone)
  const prevMonthEndStr = monthEndStr(shiftMonth(curMonth, -1))

  const [accounts, futureGroups, investments, latestInvVals, liabilities, latestLiabVals] =
    await Promise.all([
      db.financialAccount.findMany({
        where: { userId, archivedAt: null },
        select: {
          id: true,
          name: true,
          type: true,
          currentBalance: true,
          balanceInitializedAt: true,
          includeInNetWorth: true,
        },
      }),
      db.transaction.groupBy({
        by: ["accountId", "type"],
        where: { userId, voidedAt: null, transactionDate: { gte: futureCutoff } },
        _sum: { amount: true },
      }),
      db.investment.findMany({
        where: { userId, status: { not: "CLOSED" } },
        select: { id: true, investmentType: true, status: true },
      }),
      db.$queryRaw<
        Array<{ investmentId: string; marketValue: Prisma.Decimal; valuationDate: Date }>
      >`
        SELECT DISTINCT ON ("investmentId")
               "investmentId", "marketValue", "valuationDate", "updatedAt"
          FROM "InvestmentValuation"
         WHERE "userId" = ${userId}
         ORDER BY "investmentId", "valuationDate" DESC
      `,
      db.liability.findMany({
        where: { userId, status: "ACTIVE" },
        select: { id: true, liabilityType: true },
      }),
      db.$queryRaw<
        Array<{ liabilityId: string; outstandingAmount: Prisma.Decimal; valuationDate: Date }>
      >`
        SELECT DISTINCT ON ("liabilityId")
               "liabilityId", "outstandingAmount", "valuationDate"
          FROM "LiabilityValuation"
         WHERE "userId" = ${userId}
         ORDER BY "liabilityId", "valuationDate" DESC
      `,
    ])

  const futureNetMap = new Map<string, Prisma.Decimal>()
  for (const g of futureGroups) {
    const prev = futureNetMap.get(g.accountId) ?? new Prisma.Decimal(0)
    const amt = g._sum.amount ?? new Prisma.Decimal(0)
    futureNetMap.set(g.accountId, g.type === "CREDIT" ? prev.plus(amt) : prev.minus(amt))
  }

  let bankBalances = new Prisma.Decimal(0)
  let cashAndWallets = new Prisma.Decimal(0)
  let otherAccountAssets = new Prisma.Decimal(0)
  let creditCardOverpayments = new Prisma.Decimal(0)
  let creditCardLiabilities = new Prisma.Decimal(0)
  let negativeAccountDebt = new Prisma.Decimal(0)
  let uninitializedAccountsCount = 0

  for (const acc of accounts) {
    const present = acc.currentBalance.minus(futureNetMap.get(acc.id) ?? 0)

    if (acc.type === "CREDIT_CARD") {
      if (present.isNegative()) {
        creditCardLiabilities = creditCardLiabilities.plus(present.abs())
      } else if (present.gt(0)) {
        creditCardOverpayments = creditCardOverpayments.plus(present)
      }
      continue
    }

    if (!acc.includeInNetWorth) continue
    if (!acc.balanceInitializedAt) uninitializedAccountsCount++

    if (present.isNegative()) {
      negativeAccountDebt = negativeAccountDebt.plus(present.abs())
    } else if (acc.type === "SAVINGS" || acc.type === "CURRENT") {
      bankBalances = bankBalances.plus(present)
    } else if (acc.type === "CASH" || acc.type === "WALLET") {
      cashAndWallets = cashAndWallets.plus(present)
    } else {
      otherAccountAssets = otherAccountAssets.plus(present)
    }
  }

  const accountAssets = bankBalances
    .plus(cashAndWallets)
    .plus(otherAccountAssets)
    .plus(creditCardOverpayments)

  // Investments breakdown (using estimated value when contributions/withdrawals occurred after latest valuation)
  const invValMap = new Map(
    (latestInvVals as Array<{ investmentId: string; marketValue: Prisma.Decimal; valuationDate: Date; updatedAt: Date }>).map(
      v => [v.investmentId, v]
    )
  )
  const recentInvTxs = investments.length > 0
    ? await db.transaction.findMany({
        where: {
          userId,
          voidedAt: null,
          investmentId: { in: investments.map(i => i.id) },
        },
        select: {
          investmentId: true,
          type: true,
          classification: true,
          amount: true,
          transactionDate: true,
          createdAt: true,
          investmentDetail: {
            select: { actualInvestedAmount: true, grossRedemptionAmount: true },
          },
        },
      })
    : []
  const subsequentInvMap = new Map<string, { contrib: Prisma.Decimal; withdraw: Prisma.Decimal }>()
  for (const t of recentInvTxs) {
    if (!t.investmentId) continue
    const val = invValMap.get(t.investmentId)
    if (val) {
      const txDateStr = formatLocalDate(t.transactionDate, timezone)
      const valDateStr = fromDbDate(val.valuationDate)
      if (txDateStr < valDateStr) continue
      if (txDateStr === valDateStr && t.createdAt <= val.updatedAt) continue
    }
    const bucket = subsequentInvMap.get(t.investmentId) ?? {
      contrib: new Prisma.Decimal(0),
      withdraw: new Prisma.Decimal(0),
    }
    if (t.classification === "INVESTMENT_REDEMPTION") {
      bucket.withdraw = bucket.withdraw.plus(t.investmentDetail?.grossRedemptionAmount ?? t.amount)
    } else if (t.type === "DEBIT") {
      bucket.contrib = bucket.contrib.plus(t.investmentDetail?.actualInvestedAmount ?? t.amount)
    }
    subsequentInvMap.set(t.investmentId, bucket)
  }

  const invBuckets = {
    mutualFunds: new Prisma.Decimal(0),
    stocksAndEtfs: new Prisma.Decimal(0),
    fixedIncome: new Prisma.Decimal(0),
    retirement: new Prisma.Decimal(0),
    other: new Prisma.Decimal(0),
  }
  let investmentAssets = new Prisma.Decimal(0)
  let confirmedInvestmentAssets = new Prisma.Decimal(0)
  let missingInvValuations = 0
  let staleInvValuations = 0
  let hasUnvaluedActivity = false

  for (const inv of investments) {
    const val = invValMap.get(inv.id)
    if (!val) {
      missingInvValuations++
      continue
    }
    const vDateStr = fromDbDate(val.valuationDate)
    if (inv.status === "ACTIVE" && vDateStr < prevMonthEndStr) {
      staleInvValuations++
    }
    const sub = subsequentInvMap.get(inv.id)
    const hasSub = Boolean(sub && (sub.contrib.gt(0) || sub.withdraw.gt(0)))
    if (hasSub) hasUnvaluedActivity = true
    const effectiveVal = hasSub
      ? Prisma.Decimal.max(new Prisma.Decimal(0), val.marketValue.plus(sub!.contrib).minus(sub!.withdraw))
      : val.marketValue

    confirmedInvestmentAssets = confirmedInvestmentAssets.plus(val.marketValue)
    investmentAssets = investmentAssets.plus(effectiveVal)
    const bucket = classifyInvestmentBucket(inv.investmentType)
    invBuckets[bucket] = invBuckets[bucket].plus(effectiveVal)
  }

  // Liabilities breakdown
  const liabValMap = new Map(latestLiabVals.map(v => [v.liabilityId, v]))
  let loansTotal = new Prisma.Decimal(0)
  let otherBorrowedTotal = new Prisma.Decimal(0)
  let missingLiabValuations = 0

  for (const l of liabilities) {
    const val = liabValMap.get(l.id)
    if (!val) {
      missingLiabValuations++
      continue
    }
    if (l.liabilityType === "BORROWED_MONEY" || l.liabilityType === "OTHER") {
      otherBorrowedTotal = otherBorrowedTotal.plus(val.outstandingAmount)
    } else {
      loansTotal = loansTotal.plus(val.outstandingAmount)
    }
  }

  const manualLiabilities = loansTotal.plus(otherBorrowedTotal)
  const totalAssets = accountAssets.plus(investmentAssets)
  const totalLiabilities = creditCardLiabilities.plus(negativeAccountDebt).plus(manualLiabilities)
  const netWorth = totalAssets.minus(totalLiabilities)

  const completenessStatus: NetWorthCompleteness =
    missingInvValuations > 0 || missingLiabValuations > 0
      ? "INCOMPLETE"
      : staleInvValuations > 0 || uninitializedAccountsCount > 0 || hasUnvaluedActivity
        ? "ESTIMATED"
        : "COMPLETE"

  return {
    netWorth: netWorth.toFixed(2),
    totalAssets: totalAssets.toFixed(2),
    totalLiabilities: totalLiabilities.toFixed(2),
    accountAssets: accountAssets.toFixed(2),
    investmentAssets: investmentAssets.toFixed(2),
    confirmedInvestmentAssets: confirmedInvestmentAssets.toFixed(2),
    hasEstimatedInvestments: hasUnvaluedActivity,
    creditCardLiabilities: creditCardLiabilities.toFixed(2),
    negativeAccountDebt: negativeAccountDebt.toFixed(2),
    manualLiabilities: manualLiabilities.toFixed(2),
    completenessStatus,
    staleInvValuations,
    uninitializedAccountsCount,
    assetBreakdown: {
      bankBalances: bankBalances.toFixed(2),
      cashAndWallets: cashAndWallets.toFixed(2),
      otherAccountAssets: otherAccountAssets.plus(creditCardOverpayments).toFixed(2),
      mutualFunds: invBuckets.mutualFunds.toFixed(2),
      stocksAndEtfs: invBuckets.stocksAndEtfs.toFixed(2),
      fixedIncome: invBuckets.fixedIncome.toFixed(2),
      retirement: invBuckets.retirement.toFixed(2),
      otherInvestments: invBuckets.other.toFixed(2),
    },
    liabilityBreakdown: {
      creditCardOutstanding: creditCardLiabilities.toFixed(2),
      loans: loansTotal.toFixed(2),
      otherLiabilities: otherBorrowedTotal.plus(negativeAccountDebt).toFixed(2),
    },
  }
}

/**
 * Computes and upserts an accurate point-in-time NetWorthSnapshot for `monthKey`
 * without using present-day account balances for historical months.
 */
export async function recomputeNetWorthSnapshotForMonth(
  userId: string,
  timezone: string,
  monthKey: string
) {
  const todayStr = localToday(timezone)
  const curMonth = todayStr.slice(0, 7)
  const effectiveDateStr = monthKey === curMonth ? todayStr : monthEndStr(monthKey)
  const reportingMonthDb = toDbDate(monthStartStr(monthKey))
  const effectiveDateDb = toDbDate(effectiveDateStr)
  const boundaryUtc = localDateTimeToUtc(effectiveDateStr, "23:59:59", timezone)

  const [accounts, investments, invVals, liabilities, liabVals] = await Promise.all([
    db.financialAccount.findMany({
      where: {
        userId,
        OR: [{ archivedAt: null }, { archivedAt: { gt: boundaryUtc } }],
      },
      select: {
        id: true,
        type: true,
        includeInNetWorth: true,
        openingBalanceDate: true,
        balanceInitializedAt: true,
        createdAt: true,
      },
    }),
    db.investment.findMany({
      where: { userId },
      select: { id: true, status: true, closedAt: true, createdAt: true },
    }),
    db.$queryRaw<
      Array<{ investmentId: string; marketValue: Prisma.Decimal; valuationDate: Date }>
    >`
      SELECT DISTINCT ON ("investmentId")
             "investmentId", "marketValue", "valuationDate"
        FROM "InvestmentValuation"
       WHERE "userId" = ${userId}
         AND "valuationDate" <= ${effectiveDateDb}
       ORDER BY "investmentId", "valuationDate" DESC
    `,
    db.liability.findMany({
      where: { userId },
      select: { id: true, status: true, settledAt: true, createdAt: true },
    }),
    db.$queryRaw<
      Array<{ liabilityId: string; outstandingAmount: Prisma.Decimal; valuationDate: Date }>
    >`
      SELECT DISTINCT ON ("liabilityId")
             "liabilityId", "outstandingAmount", "valuationDate"
        FROM "LiabilityValuation"
       WHERE "userId" = ${userId}
         AND "valuationDate" <= ${effectiveDateDb}
       ORDER BY "liabilityId", "valuationDate" DESC
    `,
  ])

  let accountAssets = new Prisma.Decimal(0)
  let creditCardLiabilities = new Prisma.Decimal(0)
  let negativeAccountDebt = new Prisma.Decimal(0)
  let hasEstimated = false

  await db.$transaction(async tx => {
    for (const acc of accounts) {
      if (acc.openingBalanceDate) {
        if (acc.openingBalanceDate > boundaryUtc) continue
      } else if (acc.createdAt > boundaryUtc) {
        continue
      }
      if (acc.type !== "CREDIT_CARD" && !acc.includeInNetWorth) continue
      if (acc.type !== "CREDIT_CARD" && !acc.balanceInitializedAt) hasEstimated = true

      const bal = await computeAccountLedgerBalanceTx(tx, userId, acc.id, boundaryUtc)
      if (acc.type === "CREDIT_CARD") {
        if (bal.balance.isNegative()) {
          creditCardLiabilities = creditCardLiabilities.plus(bal.balance.abs())
        } else if (bal.balance.gt(0)) {
          accountAssets = accountAssets.plus(bal.balance)
        }
      } else {
        if (bal.balance.isNegative()) {
          negativeAccountDebt = negativeAccountDebt.plus(bal.balance.abs())
        } else {
          accountAssets = accountAssets.plus(bal.balance)
        }
      }
    }
  })

  const invValMap = new Map(invVals.map(v => [v.investmentId, v]))
  let investmentAssets = new Prisma.Decimal(0)
  let missingCount = 0

  for (const inv of investments) {
    if (inv.status === "CLOSED" && inv.closedAt && fromDbDate(inv.closedAt) <= effectiveDateStr) {
      continue
    }
    const val = invValMap.get(inv.id)
    if (!val) {
      if (inv.createdAt <= boundaryUtc) missingCount++
      continue
    }
    investmentAssets = investmentAssets.plus(val.marketValue)
    if (fromDbDate(val.valuationDate) < monthStartStr(monthKey)) {
      hasEstimated = true
    }
  }

  const liabValMap = new Map(liabVals.map(v => [v.liabilityId, v]))
  let otherLiabilities = new Prisma.Decimal(0)

  for (const l of liabilities) {
    if (l.status === "SETTLED" && l.settledAt && fromDbDate(l.settledAt) <= effectiveDateStr) {
      continue
    }
    const val = liabValMap.get(l.id)
    if (!val) {
      if (l.createdAt <= boundaryUtc) missingCount++
      continue
    }
    otherLiabilities = otherLiabilities.plus(val.outstandingAmount)
  }

  otherLiabilities = otherLiabilities.plus(negativeAccountDebt)
  const totalAssets = accountAssets.plus(investmentAssets)
  const totalLiabilities = creditCardLiabilities.plus(otherLiabilities)
  const netWorth = totalAssets.minus(totalLiabilities)

  const completenessStatus: NetWorthCompleteness =
    missingCount > 0 ? "INCOMPLETE" : hasEstimated ? "ESTIMATED" : "COMPLETE"

  const existing = await db.netWorthSnapshot.findUnique({
    where: { userId_reportingMonth: { userId, reportingMonth: reportingMonthDb } },
  })

  if (!existing) {
    return db.netWorthSnapshot.create({
      data: {
        userId,
        reportingMonth: reportingMonthDb,
        effectiveDate: effectiveDateDb,
        accountAssets,
        investmentAssets,
        creditCardLiabilities,
        otherLiabilities,
        totalAssets,
        totalLiabilities,
        netWorth,
        completenessStatus,
      },
    })
  }

  return db.netWorthSnapshot.update({
    where: { id: existing.id },
    data: {
      effectiveDate: effectiveDateDb,
      accountAssets,
      investmentAssets,
      creditCardLiabilities,
      otherLiabilities,
      totalAssets,
      totalLiabilities,
      netWorth,
      completenessStatus,
      revisedAt: new Date(),
    },
  })
}

/**
 * Recomputes only affected snapshots from `effectiveDateStr` forward.
 */
export async function recomputeAffectedNetWorthSnapshots(
  userId: string,
  timezone: string,
  effectiveDateStr: string
) {
  const curMonth = localMonthKey(timezone)
  const startMonth = effectiveDateStr.slice(0, 7)
  if (startMonth > curMonth) return

  const existingMonths = await db.netWorthSnapshot.findMany({
    where: {
      userId,
      reportingMonth: { gte: toDbDate(monthStartStr(startMonth)) },
    },
    select: { reportingMonth: true },
  })

  const monthsToUpdate = new Set(existingMonths.map(s => fromDbDate(s.reportingMonth).slice(0, 7)))
  monthsToUpdate.add(startMonth)
  monthsToUpdate.add(curMonth)

  for (const m of Array.from(monthsToUpdate).sort()) {
    await recomputeNetWorthSnapshotForMonth(userId, timezone, m)
  }
}

export async function getNetWorthWorkspace(
  userId: string,
  timezone: string,
  opts?: { period?: string | null }
) {
  const curMonth = localMonthKey(timezone)
  const prevMonth = shiftMonth(curMonth, -1)

  // Ensure current and previous completed month snapshots exist
  const [curSnap, prevSnap] = await Promise.all([
    db.netWorthSnapshot.findUnique({
      where: { userId_reportingMonth: { userId, reportingMonth: toDbDate(monthStartStr(curMonth)) } },
    }),
    db.netWorthSnapshot.findUnique({
      where: { userId_reportingMonth: { userId, reportingMonth: toDbDate(monthStartStr(prevMonth)) } },
    }),
  ])

  if (!curSnap) {
    await recomputeNetWorthSnapshotForMonth(userId, timezone, curMonth)
  }
  if (!prevSnap) {
    await recomputeNetWorthSnapshotForMonth(userId, timezone, prevMonth)
  }

  const period = opts?.period?.toUpperCase() || "LAST_6_MONTHS"
  const monthsBack =
    period === "LAST_3_MONTHS" ? 3 : period === "LAST_12_MONTHS" ? 12 : period === "ALL_TIME" ? 120 : 6
  const startCutoff = toDbDate(monthStartStr(shiftMonth(curMonth, -(monthsBack - 1))))

  const [current, snapshots] = await Promise.all([
    getCurrentNetWorthSummary(userId, timezone),
    db.netWorthSnapshot.findMany({
      where: {
        userId,
        ...(period === "ALL_TIME" ? {} : { reportingMonth: { gte: startCutoff } }),
      },
      orderBy: { reportingMonth: "asc" },
    }),
  ])

  const prevCompleted = snapshots.find(s => fromDbDate(s.reportingMonth).slice(0, 7) === prevMonth) ?? null
  const monthlyChange = prevCompleted
    ? compareAmounts(current.netWorth, prevCompleted.netWorth.toFixed(2))
    : null

  const chartSeries = snapshots.map(s => ({
    monthKey: fromDbDate(s.reportingMonth).slice(0, 7),
    netWorth: Number(s.netWorth.toFixed(2)),
    totalAssets: Number(s.totalAssets.toFixed(2)),
    totalLiabilities: Number(s.totalLiabilities.toFixed(2)),
  }))

  const historyRows = [...snapshots].reverse().map((s, idx, arr) => {
    const older = arr[idx + 1]
    const change = older ? compareAmounts(s.netWorth.toFixed(2), older.netWorth.toFixed(2)) : null
    return {
      id: s.id,
      monthKey: fromDbDate(s.reportingMonth).slice(0, 7),
      effectiveDateStr: fromDbDate(s.effectiveDate),
      totalAssets: s.totalAssets.toFixed(2),
      totalLiabilities: s.totalLiabilities.toFixed(2),
      netWorth: s.netWorth.toFixed(2),
      completenessStatus: s.completenessStatus,
      change,
    }
  })

  return {
    current,
    latestCompletedSnapshot: prevCompleted
      ? {
          monthKey: prevMonth,
          netWorth: prevCompleted.netWorth.toFixed(2),
          completenessStatus: prevCompleted.completenessStatus,
        }
      : null,
    monthlyChange,
    chartSeries,
    historyRows,
  }
}
