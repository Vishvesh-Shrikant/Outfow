import {
  CostBasisStatus,
  InvestmentEventType,
  InvestmentStatus,
  InvestmentType,
  Prisma,
  ValuationReminderReason,
  ValuationReminderStatus,
} from "@prisma/client"
import {
  applyInvestmentContributionTx,
  reverseOrAdjustInvestmentTransactionTx,
} from "./investment-activity.service"
import { db } from "../db"
import { runSerializableMutation } from "../idempotency"
import {
  addDaysStr,
  formatLocalDate,
  fromDbDate,
  listMonthsBetween,
  localDateTimeToUtc,
  localMonthKey,
  localToday,
  monthEndStr,
  shiftMonth,
  toDbDate,
} from "../timezone"

export const INVESTMENT_TYPE_LABELS: Record<InvestmentType, string> = {
  MUTUAL_FUND: "Mutual Fund",
  STOCK: "Stock",
  ETF: "ETF",
  FIXED_DEPOSIT: "Fixed Deposit",
  RECURRING_DEPOSIT: "Recurring Deposit",
  PPF: "PPF",
  EPF: "EPF",
  NPS: "NPS",
  GOLD: "Gold",
  SILVER: "Silver",
  REAL_ESTATE: "Real Estate",
  BONDS: "Bonds",
  OTHER: "Other",
}

export const INVESTMENT_TYPE_COLORS: Record<InvestmentType, string> = {
  MUTUAL_FUND: "#10B981",
  STOCK: "#3B82F6",
  ETF: "#6366F1",
  FIXED_DEPOSIT: "#0EA5E9",
  RECURRING_DEPOSIT: "#14B8A6",
  PPF: "#22C55E",
  EPF: "#84CC16",
  NPS: "#8B5CF6",
  GOLD: "#EAB308",
  SILVER: "#94A3B8",
  REAL_ESTATE: "#F97316",
  BONDS: "#EC4899",
  OTHER: "#64748B",
}

function assertValidValuationDate(dateStr: string, timezone: string) {
  const todayStr = localToday(timezone)
  if (dateStr > todayStr) {
    throw new Error(`Valuation date (${dateStr}) cannot be in the future (today: ${todayStr}).`)
  }
}

export async function createInvestment(params: {
  userId: string
  timezone: string
  name: string
  investmentType: InvestmentType
  institution?: string | null
  description?: string | null
  costBasis?: string | null
  marketValue: string
  valuationDateStr?: string | null
  idempotencyKey?: string | null
}) {
  const cleanName = params.name.trim()
  if (!cleanName) throw new Error("Investment name is required.")

  const mv = new Prisma.Decimal(params.marketValue.trim())
  if (!mv.isFinite() || mv.isNegative()) {
    throw new Error("Market value must be zero or positive.")
  }

  const cb = params.costBasis?.trim() ? new Prisma.Decimal(params.costBasis.trim()) : null
  if (cb !== null && (!cb.isFinite() || cb.isNegative())) {
    throw new Error("Cost basis must be zero or positive.")
  }

  const valDateStr = params.valuationDateStr?.trim() || localToday(params.timezone)
  assertValidValuationDate(valDateStr, params.timezone)

  return runSerializableMutation({
    userId: params.userId,
    operation: "investment.create",
    idempotencyKey: params.idempotencyKey,
    requestPayload: {
      name: cleanName,
      investmentType: params.investmentType,
      institution: params.institution?.trim() ?? "",
      costBasis: cb?.toFixed(2) ?? null,
      marketValue: mv.toFixed(2),
      valuationDateStr: valDateStr,
    },
    work: async tx => {
      const valDbDate = toDbDate(valDateStr)
      const inv = await tx.investment.create({
        data: {
          userId: params.userId,
          name: cleanName,
          investmentType: params.investmentType,
          institution: params.institution?.trim() || null,
          description: params.description?.trim() || null,
          status: "ACTIVE",
          currentCostBasis: cb,
          costBasisBaseline: cb,
          costBasisBaselineDate: valDbDate,
          costBasisStatus: cb !== null ? "KNOWN" : "NEEDS_REVIEW",
        },
      })

      const val = await tx.investmentValuation.create({
        data: {
          userId: params.userId,
          investmentId: inv.id,
          marketValue: mv,
          costBasis: cb,
          valuationDate: valDbDate,
          notes: "Initial valuation",
        },
      })

      return {
        resultReference: inv.id,
        response: { id: inv.id, valuationId: val.id },
      }
    },
  })
}

export async function updateInvestmentDetails(params: {
  userId: string
  id: string
  name: string
  investmentType: InvestmentType
  institution?: string | null
  description?: string | null
}) {
  const cleanName = params.name.trim()
  if (!cleanName) throw new Error("Investment name is required.")

  return db.investment.update({
    where: { userId_id: { userId: params.userId, id: params.id } },
    data: {
      name: cleanName,
      investmentType: params.investmentType,
      institution: params.institution?.trim() || null,
      description: params.description?.trim() || null,
    },
  })
}

export async function upsertInvestmentValuation(params: {
  userId: string
  timezone: string
  investmentId: string
  marketValue: string
  costBasis?: string | null
  valuationDateStr: string
  notes?: string | null
  allowOverwrite?: boolean
  idempotencyKey?: string | null
}) {
  const mv = new Prisma.Decimal(params.marketValue.trim())
  if (!mv.isFinite() || mv.isNegative()) {
    throw new Error("Market value must be zero or positive.")
  }

  const cb = params.costBasis?.trim() ? new Prisma.Decimal(params.costBasis.trim()) : null
  if (cb !== null && (!cb.isFinite() || cb.isNegative())) {
    throw new Error("Cost basis must be zero or positive.")
  }

  assertValidValuationDate(params.valuationDateStr, params.timezone)
  const valDateDb = toDbDate(params.valuationDateStr)

  return runSerializableMutation({
    userId: params.userId,
    operation: "investment.valuation.upsert",
    idempotencyKey: params.idempotencyKey,
    requestPayload: params,
    work: async tx => {
      const inv = await tx.investment.findUniqueOrThrow({
        where: { userId_id: { userId: params.userId, id: params.investmentId } },
      })

      const existingOnDate = await tx.investmentValuation.findUnique({
        where: {
          investmentId_valuationDate: {
            investmentId: inv.id,
            valuationDate: valDateDb,
          },
        },
      })

      if (existingOnDate && !params.allowOverwrite) {
        throw new Error(
          `A valuation already exists for ${inv.name} on ${params.valuationDateStr}. Enable correction mode to update it.`
        )
      }

      // If costBasis omitted on a new valuation, inherit currentCostBasis (or latest prior valuation)
      let resolvedCostBasis = cb
      if (resolvedCostBasis === null && !existingOnDate) {
        if (inv.currentCostBasis !== null) {
          resolvedCostBasis = inv.currentCostBasis
        } else {
          const prior = await tx.investmentValuation.findFirst({
            where: {
              userId: params.userId,
              investmentId: inv.id,
              valuationDate: { lt: valDateDb },
              costBasis: { not: null },
            },
            orderBy: { valuationDate: "desc" },
            select: { costBasis: true },
          })
          resolvedCostBasis = prior?.costBasis ?? null
        }
      }

      const saved = existingOnDate
        ? await tx.investmentValuation.update({
            where: { id: existingOnDate.id },
            data: {
              marketValue: mv,
              ...(cb !== null ? { costBasis: cb } : {}),
              notes: params.notes?.trim() || existingOnDate.notes,
            },
          })
        : await tx.investmentValuation.create({
            data: {
              userId: params.userId,
              investmentId: inv.id,
              marketValue: mv,
              costBasis: resolvedCostBasis,
              valuationDate: valDateDb,
              notes: params.notes?.trim() || null,
            },
          })

      // Update currentCostBasis if explicit costBasis was provided on this valuation
      if (cb !== null) {
        await tx.investment.update({
          where: { id: inv.id },
          data: {
            currentCostBasis: cb,
            costBasisStatus: "KNOWN",
          },
        })
      }

      // Resolve any contribution-driven reminder whose covered contribution date <= valuationDateStr
      const activeReminders = await tx.investmentValuationReminder.findMany({
        where: {
          userId: params.userId,
          investmentId: inv.id,
          status: { in: ["PENDING", "ALLOTMENT_PENDING", "POSTPONED"] },
        },
      })
      const coveredRemIds = activeReminders
        .filter(rem => {
          const coveredDate = rem.lastContributionDate ? fromDbDate(rem.lastContributionDate) : null
          return !coveredDate || params.valuationDateStr >= coveredDate
        })
        .map(rem => rem.id)

      if (coveredRemIds.length > 0) {
        await Promise.all([
          tx.investmentValuationReminder.updateMany({
            where: { id: { in: coveredRemIds }, userId: params.userId },
            data: { status: "COMPLETED", completedAt: new Date() },
          }),
          tx.notificationJob.updateMany({
            where: {
              userId: params.userId,
              investmentValuationReminderId: { in: coveredRemIds },
              status: { in: ["PENDING", "RETRY_PENDING"] },
            },
            data: { status: "CANCELLED" },
          }),
        ])
      }

      return {
        resultReference: saved.id,
        response: { id: saved.id, valuationDate: params.valuationDateStr },
      }
    },
  })
}

export async function transitionInvestmentStatus(params: {
  userId: string
  timezone: string
  investmentId: string
  action: "CLOSE" | "ARCHIVE" | "ACTIVATE"
  closedAtDateStr?: string | null
}) {
  const todayStr = localToday(params.timezone)
  if (params.action === "CLOSE") {
    const closeStr = params.closedAtDateStr?.trim() || todayStr
    if (closeStr > todayStr) {
      throw new Error("Closure date cannot be in the future.")
    }
    return db.investment.update({
      where: { userId_id: { userId: params.userId, id: params.investmentId } },
      data: {
        status: "CLOSED",
        closedAt: toDbDate(closeStr),
        archivedAt: null,
      },
    })
  }

  if (params.action === "ARCHIVE") {
    return db.investment.update({
      where: { userId_id: { userId: params.userId, id: params.investmentId } },
      data: {
        status: "ARCHIVED",
        archivedAt: new Date(),
      },
    })
  }

  return db.investment.update({
    where: { userId_id: { userId: params.userId, id: params.investmentId } },
    data: {
      status: "ACTIVE",
      closedAt: null,
      archivedAt: null,
    },
  })
}

export async function linkTransactionToInvestment(params: {
  userId: string
  timezone?: string
  transactionId: string
  investmentId: string | null
  applyCostBasisAdjustment?: boolean
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "investment.link_tx",
    work: async tx => {
      const existing = await tx.transaction.findFirst({
        where: { id: params.transactionId, userId: params.userId, voidedAt: null },
      })
      if (!existing) throw new Error("Transaction not found or voided.")

      if (params.investmentId) {
        await tx.investment.findUniqueOrThrow({
          where: { userId_id: { userId: params.userId, id: params.investmentId } },
        })
      }

      const tz = params.timezone ?? "Asia/Kolkata"
      const updated = await tx.transaction.update({
        where: { id: existing.id, userId: params.userId, version: existing.version },
        data: {
          investmentId: params.investmentId,
          version: { increment: 1 },
        },
      })

      if (params.applyCostBasisAdjustment) {
        if (existing.investmentId && existing.investmentId !== params.investmentId) {
          await reverseOrAdjustInvestmentTransactionTx(tx, {
            userId: params.userId,
            timezone: tz,
            transactionId: existing.id,
            mode: "VOID",
            oldInvestmentId: existing.investmentId,
          })
        }
        if (params.investmentId && existing.type === "DEBIT") {
          const eventType =
            existing.source === "RECURRING_PAYMENT"
              ? "SIP_CONTRIBUTION"
              : "LUMP_SUM_CONTRIBUTION"
          await applyInvestmentContributionTx(tx, {
            userId: params.userId,
            timezone: tz,
            investmentId: params.investmentId,
            transactionId: existing.id,
            eventType,
            actualInvestedAmount: existing.amount,
            effectiveDateStr: fromDbDate(existing.transactionDate),
            scheduleReminder: false,
          })
        }
      }

      return { resultReference: updated.id, response: { id: updated.id } }
    },
  })
}

export type InvestmentValuationStatus =
  | "CURRENT"
  | "UPDATE_REQUIRED"
  | "ALLOTMENT_PENDING"
  | "ESTIMATED"
  | "MISSING"

export interface EnrichedInvestment {
  id: string
  name: string
  investmentType: InvestmentType
  institution: string | null
  description: string | null
  status: InvestmentStatus
  costBasisStatus: CostBasisStatus
  closedAtStr: string | null
  latestMarketValue: string
  estimatedMarketValue: string
  isEstimatedValuation: boolean
  latestCostBasis: string | null
  currentCostBasis: string | null
  latestValuationDateStr: string | null
  previousMarketValue: string | null
  previousValuationDateStr: string | null
  unrealisedGainLoss: string | null
  absoluteReturnPct: string | null
  recentContributionsAmount: string
  recentWithdrawalsAmount: string
  hasContributionsSinceLastValuation: boolean
  isStaleForCurrentMonth: boolean
  valuationStatus: InvestmentValuationStatus
}

/**
 * Single-pass, N+1-free portfolio reader using PostgreSQL DISTINCT ON.
 */
export async function getInvestmentsPortfolioWorkspace(
  userId: string,
  timezone: string,
  opts?: { period?: string | null }
) {
  const todayStr = localToday(timezone)
  const curMonth = localMonthKey(timezone)
  const prevMonthEndStr = monthEndStr(shiftMonth(curMonth, -1))

  const period = opts?.period?.toUpperCase() || "LAST_6_MONTHS"
  const periodMonthsBack =
    period === "LAST_3_MONTHS" ? 2 : period === "LAST_12_MONTHS" ? 11 : period === "ALL_TIME" ? 120 : 5
  const periodStartStr = `${shiftMonth(curMonth, -periodMonthsBack)}-01`

  const [investments, latestVals, prevMonthVals, contribAgg, openReminders, recentInvTxs, withdrawalsPeriodAgg] =
    await Promise.all([
      db.investment.findMany({
        where: { userId },
        orderBy: [{ status: "asc" }, { name: "asc" }],
      }),
      db.$queryRaw<
        Array<{
          investmentId: string
          marketValue: Prisma.Decimal
          costBasis: Prisma.Decimal | null
          valuationDate: Date
          updatedAt: Date
        }>
      >`
        SELECT DISTINCT ON ("investmentId")
               "investmentId", "marketValue", "costBasis", "valuationDate", "updatedAt"
          FROM "InvestmentValuation"
         WHERE "userId" = ${userId}
         ORDER BY "investmentId", "valuationDate" DESC
      `,
      db.$queryRaw<
        Array<{
          investmentId: string
          marketValue: Prisma.Decimal
          valuationDate: Date
        }>
      >`
        SELECT DISTINCT ON ("investmentId")
               "investmentId", "marketValue", "valuationDate"
          FROM "InvestmentValuation"
         WHERE "userId" = ${userId}
           AND "valuationDate" <= ${toDbDate(prevMonthEndStr)}
         ORDER BY "investmentId", "valuationDate" DESC
      `,
      db.transaction.groupBy({
        by: ["investmentId"],
        where: {
          userId,
          voidedAt: null,
          investmentId: { not: null },
        },
        _max: { transactionDate: true },
      }),
      db.investmentValuationReminder.findMany({
        where: {
          userId,
          status: { in: ["PENDING", "ALLOTMENT_PENDING", "POSTPONED"] },
        },
        select: { investmentId: true, status: true, dueDate: true },
      }),
      db.transaction.findMany({
        where: {
          userId,
          voidedAt: null,
          investmentId: { not: null },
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
      }),
      db.transaction.aggregate({
        where: {
          userId,
          voidedAt: null,
          classification: "INVESTMENT_REDEMPTION",
          transactionDate: {
            gte: localDateTimeToUtc(periodStartStr, "00:00:00", timezone),
          },
        },
        _sum: { amount: true },
      }),
    ])

  const latestMap = new Map(latestVals.map(v => [v.investmentId, v]))
  const prevMonthMap = new Map(prevMonthVals.map(v => [v.investmentId, v]))
  const reminderMap = new Map(openReminders.map(r => [r.investmentId, r]))
  const latestContribDateMap = new Map(
    contribAgg
      .filter(c => c.investmentId && c._max.transactionDate)
      .map(c => [c.investmentId!, c._max.transactionDate!])
  )

  const subsequentMap = new Map<string, { contrib: Prisma.Decimal; withdraw: Prisma.Decimal }>()
  for (const t of recentInvTxs) {
    if (!t.investmentId) continue
    const latest = latestMap.get(t.investmentId)
    if (latest) {
      const txDateStr = formatLocalDate(t.transactionDate, timezone)
      const valDateStr = fromDbDate(latest.valuationDate)
      if (txDateStr < valDateStr) continue
      if (txDateStr === valDateStr && t.createdAt <= latest.updatedAt) continue
    }
    const bucket = subsequentMap.get(t.investmentId) ?? {
      contrib: new Prisma.Decimal(0),
      withdraw: new Prisma.Decimal(0),
    }
    if (t.classification === "INVESTMENT_REDEMPTION") {
      bucket.withdraw = bucket.withdraw.plus(t.investmentDetail?.grossRedemptionAmount ?? t.amount)
    } else if (t.type === "DEBIT") {
      bucket.contrib = bucket.contrib.plus(t.investmentDetail?.actualInvestedAmount ?? t.amount)
    }
    subsequentMap.set(t.investmentId, bucket)
  }

  let totalPortfolioValue = new Prisma.Decimal(0)
  let totalEstimatedPortfolioValue = new Prisma.Decimal(0)
  let prevMonthPortfolioValue = new Prisma.Decimal(0)
  let totalKnownCostBasis = new Prisma.Decimal(0)
  let missingCostBasisCount = 0
  let staleCount = 0
  let pendingValuationCount = 0
  let latestValuationOverall: string | null = null

  const typeAllocMap = new Map<InvestmentType, Prisma.Decimal>()

  const items: EnrichedInvestment[] = investments.map(inv => {
    const latest = latestMap.get(inv.id)
    const prevM = prevMonthMap.get(inv.id)
    const rem = reminderMap.get(inv.id)
    const sub = subsequentMap.get(inv.id) ?? {
      contrib: new Prisma.Decimal(0),
      withdraw: new Prisma.Decimal(0),
    }
    const latestDateStr = latest ? fromDbDate(latest.valuationDate) : null
    const prevDateStr = prevM ? fromDbDate(prevM.valuationDate) : null

    const mv = latest ? latest.marketValue : new Prisma.Decimal(0)
    const isEstimatedValuation = sub.contrib.gt(0) || sub.withdraw.gt(0)
    const estMv = isEstimatedValuation
      ? Prisma.Decimal.max(new Prisma.Decimal(0), mv.plus(sub.contrib).minus(sub.withdraw))
      : mv

    const cb = inv.currentCostBasis ?? latest?.costBasis ?? null
    const isOwned = inv.status !== "CLOSED"

    if (latestDateStr && (!latestValuationOverall || latestDateStr > latestValuationOverall)) {
      latestValuationOverall = latestDateStr
    }

    const latestContribUtc = latestContribDateMap.get(inv.id)
    const hasContributionsSinceLastValuation = Boolean(
      isEstimatedValuation || (latestContribUtc && latest && latestContribUtc > latest.valuationDate)
    )
    const isStaleForCurrentMonth =
      inv.status === "ACTIVE" && (!latestDateStr || latestDateStr < prevMonthEndStr)

    const valuationStatus: InvestmentValuationStatus = !latest
      ? "MISSING"
      : rem?.status === "ALLOTMENT_PENDING"
        ? "ALLOTMENT_PENDING"
        : isEstimatedValuation || Boolean(rem)
          ? "UPDATE_REQUIRED"
          : isStaleForCurrentMonth
            ? "ESTIMATED"
            : "CURRENT"

    if (isOwned) {
      totalPortfolioValue = totalPortfolioValue.plus(mv)
      totalEstimatedPortfolioValue = totalEstimatedPortfolioValue.plus(estMv)
      if (prevM) {
        prevMonthPortfolioValue = prevMonthPortfolioValue.plus(prevM.marketValue)
      }
      if (cb !== null) {
        totalKnownCostBasis = totalKnownCostBasis.plus(cb)
      } else {
        missingCostBasisCount++
      }
      if (isStaleForCurrentMonth) staleCount++
      if (inv.status === "ACTIVE" && valuationStatus !== "CURRENT") pendingValuationCount++
      typeAllocMap.set(
        inv.investmentType,
        (typeAllocMap.get(inv.investmentType) ?? new Prisma.Decimal(0)).plus(estMv)
      )
    }

    let unrealisedGainLoss: string | null = null
    let absoluteReturnPct: string | null = null
    if (cb !== null) {
      const gain = mv.minus(cb)
      unrealisedGainLoss = gain.toFixed(2)
      if (cb.gt(0)) {
        absoluteReturnPct = gain.div(cb).mul(100).toFixed(2)
      }
    }

    return {
      id: inv.id,
      name: inv.name,
      investmentType: inv.investmentType,
      institution: inv.institution,
      description: inv.description,
      status: inv.status,
      costBasisStatus: inv.costBasisStatus,
      closedAtStr: inv.closedAt ? fromDbDate(inv.closedAt) : null,
      latestMarketValue: mv.toFixed(2),
      estimatedMarketValue: estMv.toFixed(2),
      isEstimatedValuation,
      latestCostBasis: latest?.costBasis ? latest.costBasis.toFixed(2) : null,
      currentCostBasis: cb ? cb.toFixed(2) : null,
      latestValuationDateStr: latestDateStr,
      previousMarketValue: prevM ? prevM.marketValue.toFixed(2) : null,
      previousValuationDateStr: prevDateStr,
      unrealisedGainLoss,
      absoluteReturnPct,
      recentContributionsAmount: sub.contrib.toFixed(2),
      recentWithdrawalsAmount: sub.withdraw.toFixed(2),
      hasContributionsSinceLastValuation,
      isStaleForCurrentMonth,
      valuationStatus,
    }
  })

  const totalUnrealisedGain =
    missingCostBasisCount === 0 || totalKnownCostBasis.gt(0)
      ? totalPortfolioValue.minus(totalKnownCostBasis)
      : null
  const totalReturnPct =
    totalUnrealisedGain !== null && totalKnownCostBasis.gt(0)
      ? totalUnrealisedGain.div(totalKnownCostBasis).mul(100).toFixed(2)
      : null

  const monthlyValueChange = totalPortfolioValue.minus(prevMonthPortfolioValue)

  const allocationByType = Array.from(typeAllocMap.entries())
    .filter(([, amt]) => amt.gt(0))
    .sort((a, b) => b[1].comparedTo(a[1]))
    .map(([type, amt]) => ({
      type,
      label: INVESTMENT_TYPE_LABELS[type],
      color: INVESTMENT_TYPE_COLORS[type],
      amountExact: amt.toFixed(2),
      amountNumber: Number(amt.toFixed(2)),
      percentage: totalPortfolioValue.gt(0)
        ? amt.div(totalPortfolioValue).mul(100).toFixed(1)
        : "0.0",
    }))

  // Build monthly portfolio history (3M / 6M / 12M / ALL_TIME)
  const earliestVal = await db.investmentValuation.findFirst({
    where: { userId },
    orderBy: { valuationDate: "asc" },
    select: { valuationDate: true },
  })

  let history: Array<{
    monthKey: string
    marketValue: number
    costBasis: number
    marketValueExact: string
    costBasisExact: string
  }> = []

  if (earliestVal) {
    const earliestMonth = fromDbDate(earliestVal.valuationDate).slice(0, 7)
    const monthsBack =
      period === "LAST_3_MONTHS" ? 2 : period === "LAST_12_MONTHS" ? 11 : period === "ALL_TIME" ? 120 : 5
    const candidateStart = shiftMonth(curMonth, -monthsBack)
    const startMonth = candidateStart > earliestMonth ? candidateStart : earliestMonth
    const months = listMonthsBetween(startMonth, curMonth)

    const allVals = await db.investmentValuation.findMany({
      where: { userId },
      orderBy: [{ valuationDate: "asc" }],
      select: {
        investmentId: true,
        marketValue: true,
        costBasis: true,
        valuationDate: true,
      },
    })

    const invStatusMap = new Map(investments.map(i => [i.id, i]))

    history = months.map(m => {
      const endStr = m === curMonth ? todayStr : monthEndStr(m)
      const latestPerInv = new Map<
        string,
        { marketValue: Prisma.Decimal; costBasis: Prisma.Decimal | null }
      >()

      for (const v of allVals) {
        const vStr = fromDbDate(v.valuationDate)
        if (vStr > endStr) break
        latestPerInv.set(v.investmentId, {
          marketValue: v.marketValue,
          costBasis: v.costBasis,
        })
      }

      let mvSum = new Prisma.Decimal(0)
      let cbSum = new Prisma.Decimal(0)
      for (const [invId, val] of latestPerInv.entries()) {
        const inv = invStatusMap.get(invId)
        if (!inv) continue
        if (inv.status === "CLOSED" && inv.closedAt && fromDbDate(inv.closedAt) <= endStr) {
          continue
        }
        mvSum = mvSum.plus(val.marketValue)
        if (val.costBasis) cbSum = cbSum.plus(val.costBasis)
      }

      return {
        monthKey: m,
        marketValue: Number(mvSum.toFixed(2)),
        costBasis: Number(cbSum.toFixed(2)),
        marketValueExact: mvSum.toFixed(2),
        costBasisExact: cbSum.toFixed(2),
      }
    })
  }

  return {
    summary: {
      totalPortfolioValue: totalPortfolioValue.toFixed(2),
      totalEstimatedPortfolioValue: totalEstimatedPortfolioValue.toFixed(2),
      hasEstimatedPortfolioValue: !totalEstimatedPortfolioValue.equals(totalPortfolioValue),
      totalKnownCostBasis: totalKnownCostBasis.toFixed(2),
      missingCostBasisCount,
      unrealisedGainLoss: totalUnrealisedGain ? totalUnrealisedGain.toFixed(2) : null,
      absoluteReturnPct: totalReturnPct,
      monthlyValueChange: monthlyValueChange.toFixed(2),
      totalWithdrawalsInPeriod: (withdrawalsPeriodAgg._sum.amount ?? new Prisma.Decimal(0)).toFixed(2),
      latestValuationDateStr: latestValuationOverall,
      staleCount,
      pendingValuationCount,
      activeCount: investments.filter(i => i.status === "ACTIVE").length,
    },
    items,
    allocationByType,
    history,
  }
}

export async function getInvestmentDetail(userId: string, investmentId: string) {
  const inv = await db.investment.findUnique({
    where: { userId_id: { userId, id: investmentId } },
    include: {
      valuations: { orderBy: { valuationDate: "desc" }, take: 36 },
      transactions: {
        where: { voidedAt: null },
        orderBy: [{ transactionDate: "desc" }, { id: "desc" }],
        take: 25,
        include: { account: { select: { name: true } } },
      },
    },
  })
  return inv
}
