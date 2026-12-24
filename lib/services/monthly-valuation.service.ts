import { InvestmentType, LiabilityType, Prisma, ValuationReminderReason } from "@prisma/client"
import { db } from "../db"
import { runSerializableMutation } from "../idempotency"
import {
  addDaysStr,
  formatLocalDate,
  fromDbDate,
  localMonthKey,
  localToday,
  monthEndStr,
  monthStartStr,
  shiftMonth,
  toDbDate,
} from "../timezone"
import { recomputeAffectedNetWorthSnapshots } from "./net-worth.service"

export interface MonthlyValuationPopupInvestment {
  id: string
  name: string
  investmentType: InvestmentType
  previousMarketValue: string
  previousCostBasis: string | null
  updatedCostBasis: string | null
  previousValuationDateStr: string | null
  updatedForPeriod: boolean
  reminderReasons: ValuationReminderReason[]
  contributionReminderId: string | null
  contributionReminderStatus: string | null
  recentContributionsAmount: string
  recentWithdrawalsAmount: string
}

export interface MonthlyValuationPopupLiability {
  id: string
  name: string
  liabilityType: LiabilityType
  previousOutstanding: string
  previousValuationDateStr: string | null
  updatedForPeriod: boolean
}

export interface MonthlyValuationPopupData {
  reportingMonthKey: string
  targetDateStr: string
  status: string
  investments: MonthlyValuationPopupInvestment[]
  liabilities: MonthlyValuationPopupLiability[]
  previousPortfolioTotal: string
}

export async function ensureMonthlyValuationState(userId: string, reportingMonthKey: string) {
  const reportingMonthDb = toDbDate(monthStartStr(reportingMonthKey))
  const existing = await db.monthlyValuationState.findUnique({
    where: { userId_reportingMonth: { userId, reportingMonth: reportingMonthDb } },
  })
  if (existing) return existing

  try {
    return await db.monthlyValuationState.create({
      data: {
        userId,
        reportingMonth: reportingMonthDb,
        status: "PENDING",
      },
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return db.monthlyValuationState.findUniqueOrThrow({
        where: { userId_reportingMonth: { userId, reportingMonth: reportingMonthDb } },
      })
    }
    throw err
  }
}

/**
 * Lightweight check for whether the monthly valuation popup should appear on Dashboard.
 * Avoids loading detailed valuation records unless the popup is actually needed.
 */
export async function getMonthlyValuationPopupData(
  userId: string,
  timezone: string,
  opts?: { forceLoad?: boolean; remindersEnabled?: boolean }
): Promise<MonthlyValuationPopupData | null> {
  if (opts?.remindersEnabled === false && !opts?.forceLoad) {
    return null
  }

  const curMonth = localMonthKey(timezone)
  const todayStr = localToday(timezone)
  const todayDb = toDbDate(todayStr)
  const reportingMonthKey = shiftMonth(curMonth, -1)
  const targetDateStr = monthEndStr(reportingMonthKey)
  const reportingMonthDb = toDbDate(monthStartStr(reportingMonthKey))
  const now = new Date()

  // Lightweight indexed check first
  const [state, activeInvCount, activeLiabCount, dueContribReminders] = await Promise.all([
    db.monthlyValuationState.findUnique({
      where: { userId_reportingMonth: { userId, reportingMonth: reportingMonthDb } },
    }),
    db.investment.count({ where: { userId, status: "ACTIVE" } }),
    db.liability.count({ where: { userId, status: "ACTIVE" } }),
    db.investmentValuationReminder.findMany({
      where: {
        userId,
        status: { in: ["PENDING", "ALLOTMENT_PENDING", "POSTPONED"] },
        dueDate: { lte: todayDb },
        OR: [{ postponedUntil: null }, { postponedUntil: { lte: todayDb } }],
        investment: { status: "ACTIVE" },
      },
    }),
  ])

  if (activeInvCount === 0 && activeLiabCount === 0) {
    return null
  }

  const monthlySuppressed = Boolean(
    state &&
      (state.status === "COMPLETED" ||
        state.status === "SKIPPED" ||
        state.status === "DISMISSED" ||
        (state.postponedUntil && state.postponedUntil > now))
  )

  if (!opts?.forceLoad && monthlySuppressed && dueContribReminders.length === 0) {
    return null
  }

  const ensuredState = state ?? (await ensureMonthlyValuationState(userId, reportingMonthKey))

  const [investments, latestInvVals, liabilities, latestLiabVals] = await Promise.all([
    db.investment.findMany({
      where: { userId, status: "ACTIVE" },
      orderBy: { name: "asc" },
    }),
    db.$queryRaw<
      Array<{
        investmentId: string
        marketValue: Prisma.Decimal
        costBasis: Prisma.Decimal | null
        valuationDate: Date
      }>
    >`
      SELECT DISTINCT ON ("investmentId")
             "investmentId", "marketValue", "costBasis", "valuationDate"
        FROM "InvestmentValuation"
       WHERE "userId" = ${userId}
       ORDER BY "investmentId", "valuationDate" DESC
    `,
    db.liability.findMany({
      where: { userId, status: "ACTIVE" },
      orderBy: { name: "asc" },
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

  const invMap = new Map(latestInvVals.map(v => [v.investmentId, v]))
  const liabMap = new Map(latestLiabVals.map(v => [v.liabilityId, v]))
  const contribRemMap = new Map(dueContribReminders.map(r => [r.investmentId, r]))

  // Grouped recent activity per investment (after latest valuation date)
  const recentTxs = await db.transaction.findMany({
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
      investmentDetail: {
        select: { actualInvestedAmount: true, grossRedemptionAmount: true },
      },
    },
  })
  const recentMap = new Map<string, { contrib: Prisma.Decimal; withdraw: Prisma.Decimal }>()
  for (const t of recentTxs) {
    if (!t.investmentId) continue
    const latest = invMap.get(t.investmentId)
    if (latest && formatLocalDate(t.transactionDate, timezone) <= fromDbDate(latest.valuationDate)) continue
    const bucket = recentMap.get(t.investmentId) ?? {
      contrib: new Prisma.Decimal(0),
      withdraw: new Prisma.Decimal(0),
    }
    if (t.classification === "INVESTMENT_REDEMPTION") {
      bucket.withdraw = bucket.withdraw.plus(t.investmentDetail?.grossRedemptionAmount ?? t.amount)
    } else if (t.type === "DEBIT") {
      bucket.contrib = bucket.contrib.plus(t.investmentDetail?.actualInvestedAmount ?? t.amount)
    }
    recentMap.set(t.investmentId, bucket)
  }

  let previousPortfolioTotal = new Prisma.Decimal(0)
  let anyPending = false

  const popupInvestments: MonthlyValuationPopupInvestment[] = investments.map(inv => {
    const val = invMap.get(inv.id)
    const contribRem = contribRemMap.get(inv.id) ?? null
    const recent = recentMap.get(inv.id)
    const prevDateStr = val ? fromDbDate(val.valuationDate) : null
    const updatedForPeriod = Boolean(prevDateStr && prevDateStr >= targetDateStr) && !contribRem
    const reasons: ValuationReminderReason[] = []
    if (!monthlySuppressed && (!prevDateStr || prevDateStr < targetDateStr)) {
      reasons.push("MONTHLY_VALUATION")
    }
    if (contribRem) {
      reasons.push("INVESTMENT_CONTRIBUTION")
    }
    if (!updatedForPeriod || contribRem) anyPending = true
    if (val) previousPortfolioTotal = previousPortfolioTotal.plus(val.marketValue)

    const currentCb = inv.currentCostBasis ?? val?.costBasis ?? null

    return {
      id: inv.id,
      name: inv.name,
      investmentType: inv.investmentType,
      previousMarketValue: val ? val.marketValue.toFixed(2) : "0.00",
      previousCostBasis: val?.costBasis ? val.costBasis.toFixed(2) : null,
      updatedCostBasis: currentCb ? currentCb.toFixed(2) : null,
      previousValuationDateStr: prevDateStr,
      updatedForPeriod,
      reminderReasons: reasons,
      contributionReminderId: contribRem?.id ?? null,
      contributionReminderStatus: contribRem?.status ?? null,
      recentContributionsAmount: recent ? recent.contrib.toFixed(2) : "0.00",
      recentWithdrawalsAmount: recent ? recent.withdraw.toFixed(2) : "0.00",
    }
  })

  const popupLiabilities: MonthlyValuationPopupLiability[] = liabilities.map(l => {
    const val = liabMap.get(l.id)
    const prevDateStr = val ? fromDbDate(val.valuationDate) : null
    const updatedForPeriod = Boolean(prevDateStr && prevDateStr >= targetDateStr)
    if (!updatedForPeriod) anyPending = true

    return {
      id: l.id,
      name: l.name,
      liabilityType: l.liabilityType,
      previousOutstanding: val ? val.outstandingAmount.toFixed(2) : "0.00",
      previousValuationDateStr: prevDateStr,
      updatedForPeriod,
    }
  })

  if (!anyPending && !opts?.forceLoad) {
    if (ensuredState.status !== "COMPLETED") {
      await db.monthlyValuationState.update({
        where: { id: ensuredState.id },
        data: { status: "COMPLETED", completedAt: now },
      })
    }
    return null
  }

  return {
    reportingMonthKey,
    targetDateStr,
    status: ensuredState.status,
    investments: popupInvestments,
    liabilities: popupLiabilities,
    previousPortfolioTotal: previousPortfolioTotal.toFixed(2),
  }
}

export async function submitMonthlyValuationBatch(params: {
  userId: string
  timezone: string
  reportingMonthKey: string
  investmentUpdates: Array<{
    investmentId: string
    marketValue?: string | null
    confirmUnchanged?: boolean
    valuationDateStr: string
  }>
  liabilityUpdates: Array<{
    liabilityId: string
    outstandingAmount?: string | null
    confirmUnchanged?: boolean
    valuationDateStr: string
  }>
  idempotencyKey?: string | null
}) {
  const todayStr = localToday(params.timezone)
  const targetDateStr = monthEndStr(params.reportingMonthKey)
  const reportingMonthDb = toDbDate(monthStartStr(params.reportingMonthKey))

  for (const u of params.investmentUpdates) {
    if (u.valuationDateStr > todayStr) {
      throw new Error(`Valuation date ${u.valuationDateStr} cannot be in the future.`)
    }
  }
  for (const u of params.liabilityUpdates) {
    if (u.valuationDateStr > todayStr) {
      throw new Error(`Valuation date ${u.valuationDateStr} cannot be in the future.`)
    }
  }

  const res = await runSerializableMutation({
    userId: params.userId,
    operation: "monthly_valuation.batch",
    idempotencyKey: params.idempotencyKey,
    requestPayload: params,
    work: async tx => {
      let updatedCount = 0
      let earliestAffectedDate = targetDateStr

      const activeInvUpdates = params.investmentUpdates.filter(
        item => item.marketValue?.trim() || item.confirmUnchanged
      )
      const activeLiabUpdates = params.liabilityUpdates.filter(
        item => item.outstandingAmount?.trim() || item.confirmUnchanged
      )

      const invIds = activeInvUpdates.map(i => i.investmentId)
      const liabIds = activeLiabUpdates.map(l => l.liabilityId)

      // Batch-fetch all referenced investments, liabilities, latest valuations, and active reminders
      const [invRows, latestInvVals, activeInvRems, liabRows, latestLiabVals] = await Promise.all([
        invIds.length > 0
          ? tx.investment.findMany({ where: { userId: params.userId, id: { in: invIds } } })
          : Promise.resolve([]),
        invIds.length > 0
          ? tx.investmentValuation.findMany({
              where: { userId: params.userId, investmentId: { in: invIds } },
              orderBy: { valuationDate: "desc" },
              distinct: ["investmentId"],
            })
          : Promise.resolve([]),
        invIds.length > 0
          ? tx.investmentValuationReminder.findMany({
              where: {
                userId: params.userId,
                investmentId: { in: invIds },
                status: { in: ["PENDING", "ALLOTMENT_PENDING", "POSTPONED"] },
              },
            })
          : Promise.resolve([]),
        liabIds.length > 0
          ? tx.liability.findMany({ where: { userId: params.userId, id: { in: liabIds } } })
          : Promise.resolve([]),
        liabIds.length > 0
          ? tx.liabilityValuation.findMany({
              where: { userId: params.userId, liabilityId: { in: liabIds } },
              orderBy: { valuationDate: "desc" },
              distinct: ["liabilityId"],
            })
          : Promise.resolve([]),
      ])

      const invMap = new Map(invRows.map(r => [r.id, r]))
      const latestInvValMap = new Map(latestInvVals.map(v => [v.investmentId, v]))
      const remsByInv = new Map<string, typeof activeInvRems>()
      for (const rem of activeInvRems) {
        const list = remsByInv.get(rem.investmentId) ?? []
        list.push(rem)
        remsByInv.set(rem.investmentId, list)
      }
      const liabMap = new Map(liabRows.map(r => [r.id, r]))
      const latestLiabValMap = new Map(latestLiabVals.map(v => [v.liabilityId, v]))

      const completedRemIds: string[] = []

      for (const item of activeInvUpdates) {
        const rawVal = item.marketValue?.trim()
        const inv = invMap.get(item.investmentId)
        if (!inv) throw new Error("Investment not found.")

        const latest = latestInvValMap.get(inv.id) ?? null
        const mv = rawVal
          ? new Prisma.Decimal(rawVal)
          : (latest?.marketValue ?? new Prisma.Decimal(0))
        if (!mv.isFinite() || mv.isNegative()) {
          throw new Error(`Invalid market value for ${inv.name}.`)
        }

        const dateDb = toDbDate(item.valuationDateStr)
        if (item.valuationDateStr < earliestAffectedDate) {
          earliestAffectedDate = item.valuationDateStr
        }

        await tx.investmentValuation.upsert({
          where: {
            investmentId_valuationDate: { investmentId: inv.id, valuationDate: dateDb },
          },
          create: {
            userId: params.userId,
            investmentId: inv.id,
            marketValue: mv,
            costBasis: inv.currentCostBasis ?? latest?.costBasis ?? null,
            valuationDate: dateDb,
            notes: item.confirmUnchanged ? "Confirmed unchanged (monthly update)" : "Monthly valuation update",
          },
          update: {
            marketValue: mv,
            ...(inv.currentCostBasis !== null ? { costBasis: inv.currentCostBasis } : {}),
            notes: item.confirmUnchanged ? "Confirmed unchanged (monthly update)" : "Monthly valuation update",
          },
        })

        for (const rem of remsByInv.get(inv.id) ?? []) {
          const coveredDate = rem.lastContributionDate ? fromDbDate(rem.lastContributionDate) : null
          if (!coveredDate || item.valuationDateStr >= coveredDate) {
            completedRemIds.push(rem.id)
          }
        }
        updatedCount++
      }

      if (completedRemIds.length > 0) {
        await Promise.all([
          tx.investmentValuationReminder.updateMany({
            where: { id: { in: completedRemIds }, userId: params.userId },
            data: { status: "COMPLETED", completedAt: new Date() },
          }),
          tx.notificationJob.updateMany({
            where: {
              userId: params.userId,
              investmentValuationReminderId: { in: completedRemIds },
              status: { in: ["PENDING", "RETRY_PENDING"] },
            },
            data: { status: "CANCELLED" },
          }),
        ])
      }

      for (const item of activeLiabUpdates) {
        const rawVal = item.outstandingAmount?.trim()
        const liab = liabMap.get(item.liabilityId)
        if (!liab) throw new Error("Liability not found.")

        const latest = latestLiabValMap.get(liab.id) ?? null
        const amt = rawVal
          ? new Prisma.Decimal(rawVal)
          : (latest?.outstandingAmount ?? new Prisma.Decimal(0))
        if (!amt.isFinite() || amt.isNegative()) {
          throw new Error(`Invalid outstanding amount for ${liab.name}.`)
        }

        const dateDb = toDbDate(item.valuationDateStr)
        if (item.valuationDateStr < earliestAffectedDate) {
          earliestAffectedDate = item.valuationDateStr
        }

        await tx.liabilityValuation.upsert({
          where: {
            liabilityId_valuationDate: { liabilityId: liab.id, valuationDate: dateDb },
          },
          create: {
            userId: params.userId,
            liabilityId: liab.id,
            outstandingAmount: amt,
            valuationDate: dateDb,
            notes: item.confirmUnchanged ? "Confirmed unchanged (monthly update)" : "Monthly liability update",
          },
          update: {
            outstandingAmount: amt,
            notes: item.confirmUnchanged ? "Confirmed unchanged (monthly update)" : "Monthly liability update",
          },
        })
        updatedCount++
      }

      // Check whether all active investments and liabilities now have a valuation >= targetDateStr
      const targetDb = toDbDate(targetDateStr)
      const [activeInvs, invDone, activeLiabs, liabDone] = await Promise.all([
        tx.investment.count({ where: { userId: params.userId, status: "ACTIVE" } }),
        tx.investment.count({
          where: {
            userId: params.userId,
            status: "ACTIVE",
            valuations: { some: { valuationDate: { gte: targetDb } } },
          },
        }),
        tx.liability.count({ where: { userId: params.userId, status: "ACTIVE" } }),
        tx.liability.count({
          where: {
            userId: params.userId,
            status: "ACTIVE",
            valuations: { some: { valuationDate: { gte: targetDb } } },
          },
        }),
      ])

      const allComplete = invDone >= activeInvs && liabDone >= activeLiabs
      const now = new Date()

      await tx.monthlyValuationState.upsert({
        where: {
          userId_reportingMonth: { userId: params.userId, reportingMonth: reportingMonthDb },
        },
        create: {
          userId: params.userId,
          reportingMonth: reportingMonthDb,
          status: allComplete ? "COMPLETED" : updatedCount > 0 ? "PARTIAL" : "PENDING",
          completedAt: allComplete ? now : null,
        },
        update: {
          status: allComplete ? "COMPLETED" : updatedCount > 0 ? "PARTIAL" : "PENDING",
          completedAt: allComplete ? now : null,
          postponedUntil: null,
        },
      })

      return {
        resultReference: params.reportingMonthKey,
        response: { updatedCount, allComplete, earliestAffectedDate },
      }
    },
  })

  if (!res.replayed && res.response.updatedCount > 0) {
    await recomputeAffectedNetWorthSnapshots(
      params.userId,
      params.timezone,
      res.response.earliestAffectedDate
    )
  }

  return res
}

export async function dismissOrPostponeMonthlyValuation(params: {
  userId: string
  reportingMonthKey: string
  action: "POSTPONE" | "SKIP"
}) {
  const reportingMonthDb = toDbDate(monthStartStr(params.reportingMonthKey))
  const now = new Date()

  if (params.action === "POSTPONE") {
    const tomorrow = new Date(now.getTime() + 24 * 3600_000)
    return db.monthlyValuationState.upsert({
      where: {
        userId_reportingMonth: { userId: params.userId, reportingMonth: reportingMonthDb },
      },
      create: {
        userId: params.userId,
        reportingMonth: reportingMonthDb,
        status: "PENDING",
        postponedUntil: tomorrow,
      },
      update: {
        postponedUntil: tomorrow,
      },
    })
  }

  return db.monthlyValuationState.upsert({
    where: {
      userId_reportingMonth: { userId: params.userId, reportingMonth: reportingMonthDb },
    },
    create: {
      userId: params.userId,
      reportingMonth: reportingMonthDb,
      status: "SKIPPED",
      dismissedAt: now,
    },
    update: {
      status: "SKIPPED",
      dismissedAt: now,
    },
  })
}

export async function handleContributionReminderAction(params: {
  userId: string
  timezone: string
  reminderId: string
  action: "ALLOTMENT_PENDING" | "POSTPONE" | "DISMISS"
}) {
  const todayStr = localToday(params.timezone)
  const tomorrowDb = toDbDate(addDaysStr(todayStr, 1))

  const rem = await db.investmentValuationReminder.findUniqueOrThrow({
    where: { userId_id: { userId: params.userId, id: params.reminderId } },
  })

  if (params.action === "ALLOTMENT_PENDING") {
    return db.investmentValuationReminder.update({
      where: { id: rem.id },
      data: {
        status: "ALLOTMENT_PENDING",
        dueDate: tomorrowDb,
        postponedUntil: tomorrowDb,
      },
    })
  }

  if (params.action === "POSTPONE") {
    return db.investmentValuationReminder.update({
      where: { id: rem.id },
      data: {
        status: "POSTPONED",
        postponedUntil: tomorrowDb,
      },
    })
  }

  return db.investmentValuationReminder.update({
    where: { id: rem.id },
    data: {
      status: "DISMISSED",
    },
  })
}
