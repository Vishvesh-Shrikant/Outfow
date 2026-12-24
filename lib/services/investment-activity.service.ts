import {
  CostBasisStatus,
  InvestmentEventType,
  Prisma,
} from "@prisma/client"
import { db } from "../db"
import { runSerializableMutation, type TxClient } from "../idempotency"
import {
  addDaysStr,
  formatLocalDate,
  fromDbDate,
  localDateTimeToUtc,
  localToday,
  toDbDate,
} from "../timezone"

/**
 * Schedules or consolidates a valuation reminder for an investment.
 * At most one active (PENDING / ALLOTMENT_PENDING / POSTPONED) reminder exists per investment.
 */
export async function upsertContributionValuationReminderTx(
  tx: TxClient,
  params: {
    userId: string
    investmentId: string
    effectiveDateStr: string
    dueOffsetDays?: number
  }
) {
  const dueDateStr = addDaysStr(params.effectiveDateStr, params.dueOffsetDays ?? 1)
  const dueDb = toDbDate(dueDateStr)
  const contribDb = toDbDate(params.effectiveDateStr)

  const existing = await tx.investmentValuationReminder.findFirst({
    where: {
      userId: params.userId,
      investmentId: params.investmentId,
      status: { in: ["PENDING", "ALLOTMENT_PENDING", "POSTPONED"] },
    },
  })

  if (existing) {
    const existingDueStr = fromDbDate(existing.dueDate)
    const existingContribStr = existing.lastContributionDate
      ? fromDbDate(existing.lastContributionDate)
      : null
    const nextDue = dueDateStr < existingDueStr ? dueDb : existing.dueDate
    const nextContrib =
      !existingContribStr || params.effectiveDateStr > existingContribStr
        ? contribDb
        : existing.lastContributionDate

    return tx.investmentValuationReminder.update({
      where: { id: existing.id },
      data: {
        dueDate: nextDue,
        lastContributionDate: nextContrib,
        status: "PENDING",
        postponedUntil: null,
      },
    })
  }

  return tx.investmentValuationReminder.create({
    data: {
      userId: params.userId,
      investmentId: params.investmentId,
      reminderReason: "INVESTMENT_CONTRIBUTION",
      dueDate: dueDb,
      lastContributionDate: contribDb,
      status: "PENDING",
    },
  })
}

/**
 * Atomically increments an investment's currentCostBasis, records InvestmentTransactionDetail,
 * and schedules a day-after valuation reminder. Shared by SIP confirmation, lump-sum
 * contributions, and explicit historical linking.
 */
export async function applyInvestmentContributionTx(
  tx: TxClient,
  params: {
    userId: string
    timezone: string
    investmentId: string
    transactionId: string
    eventType: "SIP_CONTRIBUTION" | "LUMP_SUM_CONTRIBUTION"
    actualInvestedAmount: Prisma.Decimal
    effectiveDateStr: string
    scheduleReminder?: boolean
  }
) {
  if (!params.actualInvestedAmount.isFinite() || params.actualInvestedAmount.lte(0)) {
    throw new Error("Invested amount must be positive.")
  }

  const inv = await tx.investment.findUniqueOrThrow({
    where: { userId_id: { userId: params.userId, id: params.investmentId } },
  })
  if (inv.status === "ARCHIVED") {
    throw new Error("Cannot record contributions against an archived investment.")
  }

  const prevCb = inv.currentCostBasis
  const baseCb = prevCb ?? new Prisma.Decimal(0)
  const nextCb = baseCb.plus(params.actualInvestedAmount)
  const nextStatus: CostBasisStatus =
    inv.costBasisStatus === "NEEDS_REVIEW" && prevCb === null ? "KNOWN" : inv.costBasisStatus

  await tx.investment.update({
    where: { id: inv.id },
    data: {
      currentCostBasis: nextCb,
      costBasisStatus: nextStatus,
    },
  })

  await tx.investmentTransactionDetail.upsert({
    where: { transactionId: params.transactionId },
    create: {
      userId: params.userId,
      transactionId: params.transactionId,
      eventType: params.eventType,
      actualInvestedAmount: params.actualInvestedAmount,
      previousCostBasis: prevCb,
      updatedCostBasis: nextCb,
    },
    update: {
      eventType: params.eventType,
      actualInvestedAmount: params.actualInvestedAmount,
      previousCostBasis: prevCb,
      updatedCostBasis: nextCb,
    },
  })

  if (params.scheduleReminder ?? true) {
    await upsertContributionValuationReminderTx(tx, {
      userId: params.userId,
      investmentId: inv.id,
      effectiveDateStr: params.effectiveDateStr,
      dueOffsetDays: 1,
    })
  }
}

/**
 * Reverses or adjusts investment cost basis and reminder state when a linked
 * transaction is edited, voided, or reassigned between investments.
 */
export async function reverseOrAdjustInvestmentTransactionTx(
  tx: TxClient,
  params: {
    userId: string
    timezone: string
    transactionId: string
    mode: "VOID" | "EDIT"
    oldInvestmentId: string | null
    newInvestmentId?: string | null
    newAmount?: Prisma.Decimal
    newDateStr?: string
    newSource?: "MANUAL" | "RECURRING_PAYMENT" | "TRANSFER" | "RECONCILIATION_ADJUSTMENT"
    reopenClosedInvestment?: boolean
  }
) {
  const detail = await tx.investmentTransactionDetail.findUnique({
    where: { transactionId: params.transactionId },
  })

  if (!params.oldInvestmentId && !params.newInvestmentId) return

  const isContributionEvent = (e?: InvestmentEventType | null) =>
    e === "SIP_CONTRIBUTION" || e === "LUMP_SUM_CONTRIBUTION" || e === "INITIAL_INVESTMENT"
  const isWithdrawalEvent = (e?: InvestmentEventType | null) =>
    e === "PARTIAL_WITHDRAWAL" || e === "FULL_WITHDRAWAL"

  if (params.mode === "VOID") {
    if (!params.oldInvestmentId || !detail) return
    const inv = await tx.investment.findUnique({
      where: { userId_id: { userId: params.userId, id: params.oldInvestmentId } },
    })
    if (!inv) return

    if (isContributionEvent(detail.eventType) && detail.actualInvestedAmount) {
      const prevCb = inv.currentCostBasis ?? new Prisma.Decimal(0)
      const nextCb = Prisma.Decimal.max(new Prisma.Decimal(0), prevCb.minus(detail.actualInvestedAmount))
      await tx.investment.update({
        where: { id: inv.id },
        data: { currentCostBasis: nextCb },
      })

      // Check if any other live unvalued contributions remain after latest valuation
      const [latestVal, remainingContribs] = await Promise.all([
        tx.investmentValuation.findFirst({
          where: { userId: params.userId, investmentId: inv.id },
          orderBy: { valuationDate: "desc" },
        }),
        tx.transaction.count({
          where: {
            userId: params.userId,
            investmentId: inv.id,
            voidedAt: null,
            id: { not: params.transactionId },
          },
        }),
      ])
      if (remainingContribs === 0 || (latestVal && remainingContribs === 0)) {
        const openRems = await tx.investmentValuationReminder.findMany({
          where: {
            userId: params.userId,
            investmentId: inv.id,
            status: { in: ["PENDING", "ALLOTMENT_PENDING", "POSTPONED"] },
          },
          select: { id: true },
        })
        const openRemIds = openRems.map(r => r.id)
        if (openRemIds.length > 0) {
          await Promise.all([
            tx.investmentValuationReminder.updateMany({
              where: { id: { in: openRemIds }, userId: params.userId },
              data: { status: "DISMISSED" },
            }),
            tx.notificationJob.updateMany({
              where: {
                userId: params.userId,
                investmentValuationReminderId: { in: openRemIds },
                status: { in: ["PENDING", "RETRY_PENDING"] },
              },
              data: { status: "CANCELLED" },
            }),
          ])
        }
      }
    } else if (isWithdrawalEvent(detail.eventType)) {
      const prevCb = inv.currentCostBasis ?? new Prisma.Decimal(0)
      const restoredCb = detail.redeemedCostBasis ? prevCb.plus(detail.redeemedCostBasis) : prevCb
      await tx.investment.update({
        where: { id: inv.id },
        data: {
          currentCostBasis: restoredCb,
          ...(params.reopenClosedInvestment && inv.status === "CLOSED"
            ? { status: "ACTIVE", closedAt: null }
            : {}),
        },
      })
    }
    return
  }

  // EDIT mode
  const targetInvId = params.newInvestmentId !== undefined ? params.newInvestmentId : params.oldInvestmentId
  const reassigned = params.oldInvestmentId !== targetInvId

  if (reassigned) {
    // Reverse from old investment
    if (params.oldInvestmentId && detail) {
      await reverseOrAdjustInvestmentTransactionTx(tx, {
        userId: params.userId,
        timezone: params.timezone,
        transactionId: params.transactionId,
        mode: "VOID",
        oldInvestmentId: params.oldInvestmentId,
      })
    }
    // Apply to new investment if contribution
    if (targetInvId && params.newAmount && params.newDateStr) {
      const eventType =
        params.newSource === "RECURRING_PAYMENT" ? "SIP_CONTRIBUTION" : "LUMP_SUM_CONTRIBUTION"
      await applyInvestmentContributionTx(tx, {
        userId: params.userId,
        timezone: params.timezone,
        investmentId: targetInvId,
        transactionId: params.transactionId,
        eventType,
        actualInvestedAmount: params.newAmount,
        effectiveDateStr: params.newDateStr,
      })
    }
    return
  }

  // Same investment edited
  if (targetInvId && detail && params.newAmount) {
    const inv = await tx.investment.findUnique({
      where: { userId_id: { userId: params.userId, id: targetInvId } },
    })
    if (!inv) return

    if (isContributionEvent(detail.eventType) && detail.actualInvestedAmount) {
      const delta = params.newAmount.minus(detail.actualInvestedAmount)
      const prevCb = inv.currentCostBasis ?? new Prisma.Decimal(0)
      const nextCb = Prisma.Decimal.max(new Prisma.Decimal(0), prevCb.plus(delta))
      await tx.investment.update({
        where: { id: inv.id },
        data: { currentCostBasis: nextCb },
      })
      await tx.investmentTransactionDetail.update({
        where: { id: detail.id },
        data: {
          actualInvestedAmount: params.newAmount,
          updatedCostBasis: nextCb,
        },
      })
    } else if (isWithdrawalEvent(detail.eventType)) {
      await tx.investmentTransactionDetail.update({
        where: { id: detail.id },
        data: { grossRedemptionAmount: params.newAmount },
      })
    }
  }
}

async function ensureRedemptionSubcategoryTx(tx: TxClient, userId: string) {
  let category = await tx.category.findFirst({
    where: { userId, name: "Investment Redemption", direction: "CREDIT" },
    include: { subcategories: { take: 1 } },
  })
  if (!category) {
    const createdCat = await tx.category.create({
      data: {
        userId,
        name: "Investment Redemption",
        direction: "CREDIT",
        excludeFromCashFlow: false,
        requiresFundName: false,
      },
    })
    const sub = await tx.subcategory.create({
      data: {
        userId,
        categoryId: createdCat.id,
        name: "Redemption Proceeds",
      },
    })
    return { categoryId: createdCat.id, subcategoryId: sub.id }
  }
  if (category.subcategories.length === 0) {
    const sub = await tx.subcategory.create({
      data: {
        userId,
        categoryId: category.id,
        name: "Redemption Proceeds",
      },
    })
    return { categoryId: category.id, subcategoryId: sub.id }
  }
  return { categoryId: category.id, subcategoryId: category.subcategories[0].id }
}

/**
 * Records a partial or full investment withdrawal / redemption atomically:
 * - Creates a CREDIT Transaction with classification INVESTMENT_REDEMPTION on the destination account
 * - Adjusts currentCostBasis (explicit, proportional estimate, or NEEDS_REVIEW)
 * - Records InvestmentTransactionDetail
 * - For full withdrawal, sets cost basis & market value to 0 and closes the investment
 * - For partial withdrawal, schedules a valuation reminder
 */
export async function recordInvestmentWithdrawal(params: {
  userId: string
  timezone: string
  investmentId: string
  destinationAccountId: string
  withdrawalAmount: string
  actualReceivedAmount?: string | null
  withdrawalDateStr: string
  isFullWithdrawal: boolean
  confirmFullWithdrawal?: boolean
  redeemedCostBasis?: string | null
  useProportionalEstimate?: boolean
  description?: string | null
  idempotencyKey?: string | null
}) {
  const grossAmt = new Prisma.Decimal(params.withdrawalAmount.trim())
  if (!grossAmt.isFinite() || grossAmt.lte(0)) {
    throw new Error("Withdrawal amount must be positive.")
  }
  const actualReceived = params.actualReceivedAmount?.trim()
    ? new Prisma.Decimal(params.actualReceivedAmount.trim())
    : grossAmt
  if (!actualReceived.isFinite() || actualReceived.lte(0)) {
    throw new Error("Actual received amount must be positive.")
  }

  const todayStr = localToday(params.timezone)
  if (params.withdrawalDateStr > todayStr) {
    throw new Error("Withdrawal date cannot be in the future.")
  }
  if (params.isFullWithdrawal && !params.confirmFullWithdrawal) {
    throw new Error("Please confirm full withdrawal before closing the investment.")
  }

  return runSerializableMutation({
    userId: params.userId,
    operation: "investment.withdrawal",
    idempotencyKey: params.idempotencyKey,
    requestPayload: params,
    work: async tx => {
      const inv = await tx.investment.findUniqueOrThrow({
        where: { userId_id: { userId: params.userId, id: params.investmentId } },
      })
      if (inv.status !== "ACTIVE") {
        throw new Error(`Cannot withdraw from an investment with status ${inv.status}.`)
      }

      const destAcc = await tx.financialAccount.findFirst({
        where: { id: params.destinationAccountId, userId: params.userId, archivedAt: null },
      })
      if (!destAcc) {
        throw new Error("Destination financial account not found or archived.")
      }

      const { categoryId, subcategoryId } = await ensureRedemptionSubcategoryTx(tx, params.userId)
      const txDate = localDateTimeToUtc(params.withdrawalDateStr, "12:00:00", params.timezone)

      const createdTx = await tx.transaction.create({
        data: {
          userId: params.userId,
          accountId: destAcc.id,
          categoryId,
          subcategoryId,
          investmentId: inv.id,
          type: "CREDIT",
          source: "MANUAL",
          classification: "INVESTMENT_REDEMPTION",
          amount: actualReceived,
          description:
            params.description?.trim() ||
            `${params.isFullWithdrawal ? "Full redemption" : "Partial withdrawal"}: ${inv.name}`,
          fundName: inv.name,
          transactionDate: txDate,
        },
      })

      const prevCb = inv.currentCostBasis
      let redeemedCb: Prisma.Decimal | null = null
      let nextCb: Prisma.Decimal | null = prevCb
      let isEstimated = false
      let nextStatus: CostBasisStatus = inv.costBasisStatus

      if (params.isFullWithdrawal) {
        redeemedCb = prevCb ?? new Prisma.Decimal(0)
        nextCb = new Prisma.Decimal(0)
        nextStatus = "KNOWN"

        await tx.investment.update({
          where: { id: inv.id },
          data: {
            currentCostBasis: nextCb,
            costBasisStatus: nextStatus,
            status: "CLOSED",
            closedAt: toDbDate(params.withdrawalDateStr),
          },
        })

        // Set latest/closing valuation to 0.00
        const valDateDb = toDbDate(params.withdrawalDateStr)
        await tx.investmentValuation.upsert({
          where: { investmentId_valuationDate: { investmentId: inv.id, valuationDate: valDateDb } },
          create: {
            userId: params.userId,
            investmentId: inv.id,
            marketValue: new Prisma.Decimal(0),
            costBasis: new Prisma.Decimal(0),
            valuationDate: valDateDb,
            notes: "Full withdrawal / redemption",
          },
          update: {
            marketValue: new Prisma.Decimal(0),
            costBasis: new Prisma.Decimal(0),
            notes: "Full withdrawal / redemption",
          },
        })

        // Close any active reminders in a single batch
        const openRems = await tx.investmentValuationReminder.findMany({
          where: {
            userId: params.userId,
            investmentId: inv.id,
            status: { in: ["PENDING", "ALLOTMENT_PENDING", "POSTPONED"] },
          },
          select: { id: true },
        })
        const openRemIds = openRems.map(r => r.id)
        if (openRemIds.length > 0) {
          await Promise.all([
            tx.investmentValuationReminder.updateMany({
              where: { id: { in: openRemIds }, userId: params.userId },
              data: { status: "COMPLETED", completedAt: new Date() },
            }),
            tx.notificationJob.updateMany({
              where: {
                userId: params.userId,
                investmentValuationReminderId: { in: openRemIds },
                status: { in: ["PENDING", "RETRY_PENDING"] },
              },
              data: { status: "CANCELLED" },
            }),
          ])
        }
      } else {
        // Partial withdrawal
        if (params.redeemedCostBasis?.trim()) {
          const parsedCb = new Prisma.Decimal(params.redeemedCostBasis.trim())
          if (!parsedCb.isFinite() || parsedCb.isNegative()) {
            throw new Error("Redeemed cost basis must be zero or positive.")
          }
          if (prevCb !== null && parsedCb.gt(prevCb)) {
            throw new Error("Redeemed cost basis cannot exceed the current cost basis.")
          }
          redeemedCb = parsedCb
          nextCb = prevCb !== null ? prevCb.minus(parsedCb) : null
          nextStatus = prevCb !== null ? "KNOWN" : inv.costBasisStatus
        } else if (params.useProportionalEstimate) {
          const latestVal = await tx.investmentValuation.findFirst({
            where: { userId: params.userId, investmentId: inv.id },
            orderBy: { valuationDate: "desc" },
          })
          if (!latestVal || latestVal.marketValue.lte(0) || !prevCb || prevCb.lte(0)) {
            throw new Error(
              "Proportional cost basis estimate requires a positive market value and cost basis."
            )
          }
          const rawEst = prevCb
            .mul(grossAmt)
            .div(latestVal.marketValue)
            .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
          redeemedCb = Prisma.Decimal.min(prevCb, rawEst)
          nextCb = prevCb.minus(redeemedCb)
          isEstimated = true
          nextStatus = "ESTIMATED"
        } else {
          // Unknown redeemed cost basis: allow withdrawal while flagging review
          redeemedCb = null
          nextCb = prevCb
          nextStatus = "NEEDS_REVIEW"
        }

        await tx.investment.update({
          where: { id: inv.id },
          data: {
            currentCostBasis: nextCb,
            costBasisStatus: nextStatus,
          },
        })

        // Mark valuation as requiring update immediately (dueOffsetDays = 0)
        await upsertContributionValuationReminderTx(tx, {
          userId: params.userId,
          investmentId: inv.id,
          effectiveDateStr: params.withdrawalDateStr,
          dueOffsetDays: 0,
        })
      }

      await tx.investmentTransactionDetail.create({
        data: {
          userId: params.userId,
          transactionId: createdTx.id,
          eventType: params.isFullWithdrawal ? "FULL_WITHDRAWAL" : "PARTIAL_WITHDRAWAL",
          grossRedemptionAmount: grossAmt,
          redeemedCostBasis: redeemedCb,
          isCostBasisEstimated: isEstimated,
          previousCostBasis: prevCb,
          updatedCostBasis: nextCb,
        },
      })

      return {
        resultReference: createdTx.id,
        response: {
          transactionId: createdTx.id,
          remainingCostBasis: nextCb ? nextCb.toFixed(2) : null,
          redeemedCostBasis: redeemedCb ? redeemedCb.toFixed(2) : null,
          isCostBasisEstimated: isEstimated,
          closed: params.isFullWithdrawal,
        },
      }
    },
  })
}

export type InvestmentHistoryFilter =
  | "ALL"
  | "CONTRIBUTIONS"
  | "WITHDRAWALS"
  | "VALUATIONS"
  | "COST_BASIS_CORRECTIONS"

export interface InvestmentHistoryItem {
  id: string
  kind: "TRANSACTION" | "VALUATION"
  eventType: string
  dateStr: string
  sortTimestamp: number
  amount: string | null
  grossAmount: string | null
  accountName: string | null
  previousCostBasis: string | null
  updatedCostBasis: string | null
  previousMarketValue: string | null
  updatedMarketValue: string | null
  description: string | null
  status: "CONFIRMED" | "VOIDED" | "ESTIMATED_CB"
  tone: "contribution" | "withdrawal" | "valuation" | "correction" | "voided"
}

export async function getInvestmentHistoryPage(params: {
  userId: string
  timezone: string
  investmentId: string
  filter?: InvestmentHistoryFilter
  startDate?: string
  endDate?: string
  page?: number
  limit?: number
}) {
  const filter = params.filter ?? "ALL"
  const page = Math.max(1, params.page ?? 1)
  const limit = Math.min(50, Math.max(5, params.limit ?? 15))

  const [txs, vals] = await Promise.all([
    filter === "VALUATIONS"
      ? Promise.resolve([])
      : db.transaction.findMany({
          where: {
            userId: params.userId,
            investmentId: params.investmentId,
            ...(params.startDate || params.endDate
              ? {
                  transactionDate: {
                    ...(params.startDate
                      ? { gte: localDateTimeToUtc(params.startDate, "00:00:00", params.timezone) }
                      : {}),
                    ...(params.endDate
                      ? { lte: localDateTimeToUtc(params.endDate, "23:59:59", params.timezone) }
                      : {}),
                  },
                }
              : {}),
          },
          include: {
            account: { select: { name: true } },
            investmentDetail: true,
          },
          orderBy: [{ transactionDate: "desc" }, { id: "desc" }],
        }),
    filter === "CONTRIBUTIONS" || filter === "WITHDRAWALS"
      ? Promise.resolve([])
      : db.investmentValuation.findMany({
          where: {
            userId: params.userId,
            investmentId: params.investmentId,
            ...(params.startDate || params.endDate
              ? {
                  valuationDate: {
                    ...(params.startDate ? { gte: toDbDate(params.startDate) } : {}),
                    ...(params.endDate ? { lte: toDbDate(params.endDate) } : {}),
                  },
                }
              : {}),
          },
          orderBy: [{ valuationDate: "asc" }],
        }),
  ])

  const items: InvestmentHistoryItem[] = []

  // Build valuation events with previous market value / cost basis context
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i]
    const prev = i > 0 ? vals[i - 1] : null
    const dateStr = fromDbDate(v.valuationDate)
    const isInitial = i === 0 && v.notes === "Initial valuation"
    const cbChanged =
      prev &&
      v.costBasis !== null &&
      (prev.costBasis === null || !v.costBasis.equals(prev.costBasis))
    const isCorrection = Boolean(cbChanged && prev && v.marketValue.equals(prev.marketValue))

    if (filter === "COST_BASIS_CORRECTIONS" && !isCorrection && !cbChanged) continue

    items.push({
      id: `val-${v.id}`,
      kind: "VALUATION",
      eventType: isInitial
        ? "Initial Investment"
        : isCorrection
          ? "Cost Basis Correction"
          : "Manual Valuation Update",
      dateStr,
      sortTimestamp: v.valuationDate.getTime(),
      amount: null,
      grossAmount: null,
      accountName: null,
      previousCostBasis: prev?.costBasis ? prev.costBasis.toFixed(2) : null,
      updatedCostBasis: v.costBasis ? v.costBasis.toFixed(2) : null,
      previousMarketValue: prev ? prev.marketValue.toFixed(2) : null,
      updatedMarketValue: v.marketValue.toFixed(2),
      description: v.notes,
      status: "CONFIRMED",
      tone: isInitial ? "contribution" : isCorrection ? "correction" : "valuation",
    })
  }

  for (const t of txs) {
    const detail = t.investmentDetail
    const isWithdrawal =
      t.classification === "INVESTMENT_REDEMPTION" ||
      detail?.eventType === "PARTIAL_WITHDRAWAL" ||
      detail?.eventType === "FULL_WITHDRAWAL"
    if (filter === "CONTRIBUTIONS" && isWithdrawal) continue
    if (filter === "WITHDRAWALS" && !isWithdrawal) continue
    if (filter === "COST_BASIS_CORRECTIONS" && detail?.eventType !== "COST_BASIS_CORRECTION") continue

    const dateStr = formatLocalDate(t.transactionDate, params.timezone)
    const eventLabel = detail
      ? detail.eventType === "SIP_CONTRIBUTION"
        ? "SIP Contribution"
        : detail.eventType === "LUMP_SUM_CONTRIBUTION"
          ? "Lump-Sum Contribution"
          : detail.eventType === "PARTIAL_WITHDRAWAL"
            ? "Partial Withdrawal"
            : detail.eventType === "FULL_WITHDRAWAL"
              ? "Full Withdrawal"
              : detail.eventType === "COST_BASIS_CORRECTION"
                ? "Cost Basis Correction"
                : "Initial Investment"
      : isWithdrawal
        ? "Withdrawal"
        : t.source === "RECURRING_PAYMENT"
          ? "SIP Contribution"
          : "Lump-Sum Contribution"

    items.push({
      id: `tx-${t.id}`,
      kind: "TRANSACTION",
      eventType: eventLabel,
      dateStr,
      sortTimestamp: t.transactionDate.getTime(),
      amount: t.amount.toFixed(2),
      grossAmount: detail?.grossRedemptionAmount ? detail.grossRedemptionAmount.toFixed(2) : null,
      accountName: t.account.name,
      previousCostBasis: detail?.previousCostBasis ? detail.previousCostBasis.toFixed(2) : null,
      updatedCostBasis: detail?.updatedCostBasis ? detail.updatedCostBasis.toFixed(2) : null,
      previousMarketValue: null,
      updatedMarketValue: null,
      description: t.description ?? t.voidReason,
      status: t.voidedAt ? "VOIDED" : detail?.isCostBasisEstimated ? "ESTIMATED_CB" : "CONFIRMED",
      tone: t.voidedAt ? "voided" : isWithdrawal ? "withdrawal" : "contribution",
    })
  }

  items.sort((a, b) => b.sortTimestamp - a.sortTimestamp || b.id.localeCompare(a.id))

  const totalCount = items.length
  const totalPages = Math.max(1, Math.ceil(totalCount / limit))
  const safePage = Math.min(page, totalPages)
  const slice = items.slice((safePage - 1) * limit, safePage * limit)

  return {
    items: slice,
    page: safePage,
    totalPages,
    totalCount,
  }
}
