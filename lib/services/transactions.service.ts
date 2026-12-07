import { Prisma, TransactionClassification, TransactionSource, TransactionType } from "@prisma/client"
import { resolveTransactionClassification } from "../classification"
import {
  applyInvestmentContributionTx,
  reverseOrAdjustInvestmentTransactionTx,
} from "./investment-activity.service"
import { db } from "../db"
import { runSerializableMutation, type TxClient } from "../idempotency"
import { localDateStartUtc, localDateTimeToUtc, addDaysStr } from "../timezone"

export type TransactionSort = "newest" | "oldest" | "highest" | "lowest"

export interface TransactionCursor {
  sort: TransactionSort
  d: string // ISO timestamp
  a: string // Decimal string
  id: string
}

export function encodeTransactionCursor(c: TransactionCursor): string {
  return Buffer.from(JSON.stringify(c), "utf8").toString("base64url")
}

export function decodeTransactionCursor(raw?: string | null): TransactionCursor | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"))
    if (
      parsed &&
      typeof parsed.d === "string" &&
      typeof parsed.a === "string" &&
      typeof parsed.id === "string" &&
      ["newest", "oldest", "highest", "lowest"].includes(parsed.sort)
    ) {
      return parsed as TransactionCursor
    }
    return null
  } catch {
    return null
  }
}

export interface TransactionFilterInput {
  userId: string
  timezone: string
  type?: TransactionType
  accountId?: string
  categoryId?: string
  subcategoryId?: string
  source?: TransactionSource
  classification?: TransactionClassification
  fundName?: string
  onlyInvestments?: boolean
  startDate?: string // YYYY-MM-DD in user's timezone
  endDate?: string // YYYY-MM-DD inclusive in user's timezone
  minAmount?: string
  maxAmount?: string
  search?: string
  includeVoided?: boolean
  sort?: TransactionSort
  cursor?: string | null
  limit?: number
}

function buildCursorWhere(cursor: TransactionCursor | null, sort: TransactionSort): Prisma.TransactionWhereInput | undefined {
  if (!cursor || cursor.sort !== sort) return undefined
  const cDate = new Date(cursor.d)
  const cAmt = new Prisma.Decimal(cursor.a)

  if (sort === "newest") {
    return {
      OR: [
        { transactionDate: { lt: cDate } },
        { transactionDate: cDate, id: { lt: cursor.id } },
      ],
    }
  }
  if (sort === "oldest") {
    return {
      OR: [
        { transactionDate: { gt: cDate } },
        { transactionDate: cDate, id: { gt: cursor.id } },
      ],
    }
  }
  if (sort === "highest") {
    return {
      OR: [
        { amount: { lt: cAmt } },
        { amount: cAmt, transactionDate: { lt: cDate } },
        { amount: cAmt, transactionDate: cDate, id: { lt: cursor.id } },
      ],
    }
  }
  return {
    OR: [
      { amount: { gt: cAmt } },
      { amount: cAmt, transactionDate: { lt: cDate } },
      { amount: cAmt, transactionDate: cDate, id: { lt: cursor.id } },
    ],
  }
}

function buildOrderBy(sort: TransactionSort): Prisma.TransactionOrderByWithRelationInput[] {
  if (sort === "oldest") return [{ transactionDate: "asc" }, { id: "asc" }]
  if (sort === "highest") return [{ amount: "desc" }, { transactionDate: "desc" }, { id: "desc" }]
  if (sort === "lowest") return [{ amount: "asc" }, { transactionDate: "desc" }, { id: "desc" }]
  return [{ transactionDate: "desc" }, { id: "desc" }]
}

export async function queryTransactionsPage(input: TransactionFilterInput) {
  const sort: TransactionSort = input.sort ?? "newest"
  const limit = Math.min(Math.max(input.limit ?? 25, 1), 100)
  const decodedCursor = decodeTransactionCursor(input.cursor)
  const cursorWhere = buildCursorWhere(decodedCursor, sort)

  const dateFilter: Prisma.DateTimeFilter = {}
  if (input.startDate) {
    dateFilter.gte = localDateStartUtc(input.startDate, input.timezone)
  }
  if (input.endDate) {
    dateFilter.lt = localDateStartUtc(addDaysStr(input.endDate, 1), input.timezone)
  }

  const amountFilter: Prisma.DecimalFilter = {}
  if (input.minAmount) amountFilter.gte = new Prisma.Decimal(input.minAmount)
  if (input.maxAmount) amountFilter.lte = new Prisma.Decimal(input.maxAmount)

  const q = input.search?.trim().slice(0, 120)

  const andClauses: Prisma.TransactionWhereInput[] = []
  if (cursorWhere) andClauses.push(cursorWhere)
  if (q) {
    andClauses.push({
      OR: [
        { description: { contains: q, mode: "insensitive" } },
        { fundName: { contains: q, mode: "insensitive" } },
      ],
    })
  }

  const where: Prisma.TransactionWhereInput = {
    userId: input.userId,
    ...(input.includeVoided ? {} : { voidedAt: null }),
    ...(input.type ? { type: input.type } : {}),
    ...(input.accountId ? { accountId: input.accountId } : {}),
    ...(input.categoryId ? { categoryId: input.categoryId } : {}),
    ...(input.subcategoryId ? { subcategoryId: input.subcategoryId } : {}),
    ...(input.source ? { source: input.source } : {}),
    ...(input.classification ? { classification: input.classification } : {}),
    ...(input.fundName ? { fundName: input.fundName } : input.onlyInvestments ? { fundName: { not: null } } : {}),
    ...(Object.keys(dateFilter).length ? { transactionDate: dateFilter } : {}),
    ...(Object.keys(amountFilter).length ? { amount: amountFilter } : {}),
    ...(andClauses.length ? { AND: andClauses } : {}),
  }

  const rows = await db.transaction.findMany({
    where,
    orderBy: buildOrderBy(sort),
    take: limit + 1,
    select: {
      id: true,
      type: true,
      source: true,
      classification: true,
      amount: true,
      description: true,
      fundName: true,
      transactionDate: true,
      voidedAt: true,
      voidReason: true,
      version: true,
      accountId: true,
      categoryId: true,
      subcategoryId: true,
      paymentOccurrenceId: true,
      investmentId: true,
      account: { select: { id: true, name: true, type: true } },
      category: { select: { id: true, name: true, color: true, icon: true, excludeFromCashFlow: true, requiresFundName: true } },
      subcategory: { select: { id: true, name: true } },
      debitTransfer: {
        select: {
          id: true,
          destinationAccount: { select: { id: true, name: true, type: true } },
        },
      },
      creditTransfer: {
        select: {
          id: true,
          sourceAccount: { select: { id: true, name: true, type: true } },
        },
      },
    },
  })

  const hasMore = rows.length > limit
  const items = rows.slice(0, limit)
  const last = items.at(-1)

  const nextCursor =
    hasMore && last
      ? encodeTransactionCursor({
          sort,
          d: last.transactionDate.toISOString(),
          a: last.amount.toFixed(2),
          id: last.id,
        })
      : null

  return { items, nextCursor, hasMore }
}

async function resolveActiveReferences(
  tx: TxClient,
  userId: string,
  direction: TransactionType,
  accountId: string,
  subcategoryId: string,
  fundName?: string | null,
  existingIds?: { accountId: string; categoryId: string; subcategoryId: string }
) {
  const account = await tx.financialAccount.findFirst({
    where: {
      id: accountId,
      userId,
      ...(existingIds?.accountId === accountId ? {} : { archivedAt: null }),
    },
  })
  if (!account) throw new Error("Selected financial account is unavailable or archived.")

  const subcategory = await tx.subcategory.findFirst({
    where: {
      id: subcategoryId,
      userId,
      ...(existingIds?.subcategoryId === subcategoryId ? {} : { archivedAt: null }),
    },
    include: { category: true },
  })
  if (!subcategory) throw new Error("Selected subcategory is unavailable or archived.")

  const cat = subcategory.category
  if (cat.archivedAt && existingIds?.categoryId !== cat.id) {
    throw new Error("Selected category is archived.")
  }
  if (cat.direction !== "BOTH" && cat.direction !== direction) {
    throw new Error(`${direction} transactions cannot use a ${cat.direction}-only category.`)
  }
  const cleanFund = fundName?.trim() || null
  if (cat.requiresFundName && !cleanFund) {
    throw new Error(`Category "${cat.name}" requires a fund or instrument name.`)
  }

  return {
    accountId: account.id,
    categoryId: cat.id,
    subcategoryId: subcategory.id,
    fundName: cleanFund,
    excludeFromCashFlow: cat.excludeFromCashFlow,
    requiresFundName: cat.requiresFundName,
  }
}

export async function createManualTransaction(params: {
  userId: string
  timezone: string
  type: TransactionType
  amount: string
  accountId: string
  subcategoryId: string
  dateStr: string // YYYY-MM-DD in user's timezone
  description?: string | null
  fundName?: string | null
  investmentId?: string | null
  actualInvestedAmount?: string | null
  classification?: TransactionClassification | null
  idempotencyKey?: string | null
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "transaction.create",
    idempotencyKey: params.idempotencyKey,
    requestPayload: {
      type: params.type,
      amount: params.amount,
      accountId: params.accountId,
      subcategoryId: params.subcategoryId,
      dateStr: params.dateStr,
      description: params.description ?? "",
      fundName: params.fundName ?? "",
      investmentId: params.investmentId ?? "",
      classification: params.classification ?? "",
    },
    work: async tx => {
      const refs = await resolveActiveReferences(
        tx,
        params.userId,
        params.type,
        params.accountId,
        params.subcategoryId,
        params.fundName
      )
      if (params.investmentId) {
        await tx.investment.findUniqueOrThrow({
          where: { userId_id: { userId: params.userId, id: params.investmentId } },
        })
      }
      const txDate = localDateTimeToUtc(params.dateStr, "12:00:00", params.timezone)
      const classification = resolveTransactionClassification({
        type: params.type,
        source: "MANUAL",
        excludeFromCashFlow: refs.excludeFromCashFlow,
        requiresFundName: refs.requiresFundName,
        requestedClassification: params.classification,
      })

      const created = await tx.transaction.create({
        data: {
          userId: params.userId,
          accountId: refs.accountId,
          categoryId: refs.categoryId,
          subcategoryId: refs.subcategoryId,
          investmentId: params.investmentId || null,
          type: params.type,
          source: "MANUAL",
          classification,
          amount: new Prisma.Decimal(params.amount),
          description: params.description?.trim() || null,
          fundName: refs.fundName,
          transactionDate: txDate,
        },
      })

      if (params.investmentId && params.type === "DEBIT") {
        const investedAmt = params.actualInvestedAmount?.trim()
          ? new Prisma.Decimal(params.actualInvestedAmount.trim())
          : new Prisma.Decimal(params.amount)
        await applyInvestmentContributionTx(tx, {
          userId: params.userId,
          timezone: params.timezone,
          investmentId: params.investmentId,
          transactionId: created.id,
          eventType: "LUMP_SUM_CONTRIBUTION",
          actualInvestedAmount: investedAmt,
          effectiveDateStr: params.dateStr,
        })
      }

      return {
        resultReference: created.id,
        response: { id: created.id, version: created.version },
      }
    },
  })
}

export async function updateTransactionRecord(params: {
  userId: string
  timezone: string
  id: string
  expectedVersion: number
  type: TransactionType
  amount: string
  accountId: string
  subcategoryId: string
  dateStr: string
  description?: string | null
  fundName?: string | null
  investmentId?: string | null
  classification?: TransactionClassification | null
  idempotencyKey?: string | null
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "transaction.update",
    idempotencyKey: params.idempotencyKey,
    requestPayload: params,
    work: async tx => {
      const existing = await tx.transaction.findFirst({
        where: { id: params.id, userId: params.userId },
      })
      if (!existing) throw new Error("Transaction not found.")
      if (existing.voidedAt) throw new Error("Voided transactions are immutable.")
      if (existing.source === "TRANSFER") {
        throw new Error("Transfer legs cannot be edited independently. Edit the transfer instead.")
      }
      if (existing.source === "RECONCILIATION_ADJUSTMENT") {
        throw new Error("Reconciliation adjustments cannot be edited directly.")
      }
      if (existing.version !== params.expectedVersion) {
        throw new Prisma.PrismaClientKnownRequestError("Concurrent modification detected", {
          code: "P2034",
          clientVersion: Prisma.prismaVersion.client,
        })
      }
      if (existing.source === "RECURRING_PAYMENT" && params.type !== "DEBIT") {
        throw new Error("Recurring payment transactions must remain DEBIT.")
      }

      const refs = await resolveActiveReferences(
        tx,
        params.userId,
        params.type,
        params.accountId,
        params.subcategoryId,
        params.fundName,
        {
          accountId: existing.accountId,
          categoryId: existing.categoryId,
          subcategoryId: existing.subcategoryId,
        }
      )

      const classification = resolveTransactionClassification({
        type: params.type,
        source: existing.source,
        excludeFromCashFlow: refs.excludeFromCashFlow,
        requiresFundName: refs.requiresFundName,
        requestedClassification: params.classification,
      })

      const nextInvestmentId =
        params.investmentId !== undefined ? params.investmentId || null : existing.investmentId

      if (nextInvestmentId && nextInvestmentId !== existing.investmentId) {
        await tx.investment.findUniqueOrThrow({
          where: { userId_id: { userId: params.userId, id: nextInvestmentId } },
        })
      }

      const updated = await tx.transaction.update({
        where: { id: existing.id, userId: params.userId, version: params.expectedVersion },
        data: {
          accountId: refs.accountId,
          categoryId: refs.categoryId,
          subcategoryId: refs.subcategoryId,
          investmentId: nextInvestmentId,
          type: params.type,
          classification,
          amount: new Prisma.Decimal(params.amount),
          description: params.description?.trim() || null,
          fundName: refs.fundName,
          transactionDate: localDateTimeToUtc(params.dateStr, "12:00:00", params.timezone),
          version: { increment: 1 },
        },
      })

      if (existing.investmentId || nextInvestmentId) {
        await reverseOrAdjustInvestmentTransactionTx(tx, {
          userId: params.userId,
          timezone: params.timezone,
          transactionId: existing.id,
          mode: "EDIT",
          oldInvestmentId: existing.investmentId,
          newInvestmentId: nextInvestmentId,
          newAmount: new Prisma.Decimal(params.amount),
          newDateStr: params.dateStr,
          newSource: existing.source,
        })
      }

      return {
        resultReference: updated.id,
        response: { id: updated.id, version: updated.version },
      }
    },
  })
}

export async function voidTransactionRecord(params: {
  userId: string
  timezone?: string
  id: string
  expectedVersion?: number
  reason: string
  reopenOccurrence?: boolean
  reopenClosedInvestment?: boolean
  idempotencyKey?: string | null
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "transaction.void",
    idempotencyKey: params.idempotencyKey,
    requestPayload: {
      id: params.id,
      reason: params.reason.trim(),
      reopenOccurrence: params.reopenOccurrence ?? true,
    },
    work: async tx => {
      const existing = await tx.transaction.findFirst({
        where: { id: params.id, userId: params.userId },
        include: {
          paymentOccurrence: {
            include: { recurringPayment: { select: { status: true } } },
          },
        },
      })
      if (!existing) throw new Error("Transaction not found.")
      if (existing.source === "TRANSFER") {
        throw new Error("Transfer legs cannot be voided independently. Void the transfer instead.")
      }

      // Section 7 Voiding Workflow: If already voided, return existing result idempotently.
      if (existing.voidedAt) {
        return {
          resultReference: existing.id,
          response: { id: existing.id, alreadyVoided: true, version: existing.version },
        }
      }

      if (params.expectedVersion !== undefined && existing.version !== params.expectedVersion) {
        throw new Prisma.PrismaClientKnownRequestError("Concurrent modification detected", {
          code: "P2034",
          clientVersion: Prisma.prismaVersion.client,
        })
      }

      const voided = await tx.transaction.update({
        where: { id: existing.id, userId: params.userId, version: existing.version },
        data: {
          voidedAt: new Date(),
          voidReason: params.reason.trim(),
          version: { increment: 1 },
        },
      })

      if (existing.investmentId) {
        await reverseOrAdjustInvestmentTransactionTx(tx, {
          userId: params.userId,
          timezone: params.timezone ?? "Asia/Kolkata",
          transactionId: existing.id,
          mode: "VOID",
          oldInvestmentId: existing.investmentId,
          reopenClosedInvestment: params.reopenClosedInvestment,
        })
      }

      // Reconcile linked PaymentOccurrence if applicable and parent schedule is not permanently cancelled
      if (
        existing.paymentOccurrenceId &&
        existing.paymentOccurrence &&
        (params.reopenOccurrence ?? true) &&
        existing.paymentOccurrence.recurringPayment.status !== "CANCELLED"
      ) {
        await tx.paymentOccurrence.update({
          where: { userId_id: { userId: params.userId, id: existing.paymentOccurrenceId } },
          data: { status: "PENDING", resolvedAt: null },
        })
      }

      return {
        resultReference: voided.id,
        response: { id: voided.id, alreadyVoided: false, version: voided.version },
      }
    },
  })
}

export async function getTransactionWithAuditTrail(userId: string, transactionId: string) {
  return db.transaction.findFirst({
    where: { userId, id: transactionId },
    include: {
      account: { select: { id: true, name: true, type: true } },
      category: { select: { id: true, name: true, color: true } },
      subcategory: { select: { id: true, name: true } },
      paymentOccurrence: { select: { id: true, dueDate: true, paymentName: true, status: true } },
      debitTransfer: {
        select: {
          id: true,
          sourceAccount: { select: { id: true, name: true } },
          destinationAccount: { select: { id: true, name: true } },
        },
      },
      creditTransfer: {
        select: {
          id: true,
          sourceAccount: { select: { id: true, name: true } },
          destinationAccount: { select: { id: true, name: true } },
        },
      },
      audits: { orderBy: { transactionVersion: "desc" } },
    },
  })
}
