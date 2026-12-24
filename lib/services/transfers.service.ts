import { Prisma, TransactionClassification } from "@prisma/client"
import { db } from "../db"
import { runSerializableMutation, type TxClient } from "../idempotency"
import { localDateTimeToUtc } from "../timezone"

/**
 * Finds or creates a system-compatible category & subcategory for transfer legs.
 * Classification (`INTERNAL_TRANSFER` / `CREDIT_CARD_REPAYMENT`) is stored directly
 * on Transaction, so renaming this category never corrupts financial semantics.
 */
export async function resolveSystemCategoryTx(
  tx: TxClient,
  userId: string,
  kind: "TRANSFER" | "CC_REPAYMENT" | "ADJUSTMENT"
): Promise<{ categoryId: string; subcategoryId: string }> {
  const catName =
    kind === "ADJUSTMENT" ? "Balance Adjustments" : "Transfers & Settlements"
  const subName =
    kind === "ADJUSTMENT"
      ? "Reconciliation Adjustment"
      : kind === "CC_REPAYMENT"
        ? "Credit Card Repayment"
        : "Internal Transfer"

  let category = await tx.category.findFirst({
    where: {
      userId,
      archivedAt: null,
      direction: "BOTH",
      excludeFromCashFlow: true,
      name: { equals: catName, mode: "insensitive" },
    },
    include: { subcategories: { where: { archivedAt: null } } },
  })

  if (!category) {
    // Check if an archived category with this exact name exists (case-insensitive unique index)
    const anyExisting = await tx.category.findFirst({
      where: { userId, name: { equals: catName, mode: "insensitive" } },
      include: { subcategories: true },
    })

    if (anyExisting) {
      category = await tx.category.update({
        where: { userId_id: { userId, id: anyExisting.id } },
        data: {
          archivedAt: null,
          direction: "BOTH",
          excludeFromCashFlow: true,
        },
        include: { subcategories: { where: { archivedAt: null } } },
      })
    } else {
      category = await tx.category.create({
        data: {
          userId,
          name: catName,
          direction: "BOTH",
          color: "#64748B",
          icon: kind === "ADJUSTMENT" ? "scale" : "arrow-left-right",
          excludeFromCashFlow: true,
        },
        include: { subcategories: { where: { archivedAt: null } } },
      })
    }
  }

  let sub = category.subcategories.find(
    s => s.name.toLowerCase() === subName.toLowerCase() && !s.archivedAt
  )

  if (!sub) {
    const anySub = await tx.subcategory.findFirst({
      where: {
        userId,
        categoryId: category.id,
        name: { equals: subName, mode: "insensitive" },
      },
    })
    if (anySub) {
      sub = await tx.subcategory.update({
        where: {
          userId_categoryId_id: { userId, categoryId: category.id, id: anySub.id },
        },
        data: { archivedAt: null },
      })
    } else {
      sub = await tx.subcategory.create({
        data: {
          userId,
          categoryId: category.id,
          name: subName,
        },
      })
    }
  }

  return { categoryId: category.id, subcategoryId: sub.id }
}

async function lockAccountsInOrderTx(tx: TxClient, userId: string, accountIds: string[]) {
  const uniqueSorted = Array.from(new Set(accountIds)).sort()
  for (const accId of uniqueSorted) {
    await tx.$executeRaw`
      SELECT "id" FROM "FinancialAccount"
       WHERE "userId" = ${userId} AND "id" = ${accId}
       FOR UPDATE
    `
  }
}

export async function createTransfer(params: {
  userId: string
  timezone: string
  sourceAccountId: string
  destinationAccountId: string
  amount: string
  dateStr: string
  description?: string | null
  idempotencyKey?: string | null
}) {
  if (params.sourceAccountId === params.destinationAccountId) {
    throw new Error("Source and destination accounts must be different.")
  }

  const decAmount = new Prisma.Decimal(params.amount)
  if (!decAmount.isFinite() || decAmount.lte(0)) {
    throw new Error("Transfer amount must be positive.")
  }

  return runSerializableMutation({
    userId: params.userId,
    operation: "transfer.create",
    idempotencyKey: params.idempotencyKey,
    requestPayload: {
      sourceAccountId: params.sourceAccountId,
      destinationAccountId: params.destinationAccountId,
      amount: decAmount.toFixed(2),
      dateStr: params.dateStr,
      description: params.description?.trim() ?? "",
    },
    work: async tx => {
      await lockAccountsInOrderTx(tx, params.userId, [
        params.sourceAccountId,
        params.destinationAccountId,
      ])

      const [sourceAcc, destAcc] = await Promise.all([
        tx.financialAccount.findFirst({
          where: { id: params.sourceAccountId, userId: params.userId, archivedAt: null },
        }),
        tx.financialAccount.findFirst({
          where: { id: params.destinationAccountId, userId: params.userId, archivedAt: null },
        }),
      ])

      if (!sourceAcc) throw new Error("Source account is unavailable or archived.")
      if (!destAcc) throw new Error("Destination account is unavailable or archived.")
      if (sourceAcc.currency !== destAcc.currency) {
        throw new Error("Source and destination account currencies must match.")
      }

      const isCreditCardRepayment = destAcc.type === "CREDIT_CARD"
      const classification: TransactionClassification = isCreditCardRepayment
        ? "CREDIT_CARD_REPAYMENT"
        : "INTERNAL_TRANSFER"

      const sysCat = await resolveSystemCategoryTx(
        tx,
        params.userId,
        isCreditCardRepayment ? "CC_REPAYMENT" : "TRANSFER"
      )

      const transferDate = localDateTimeToUtc(params.dateStr, "12:00:00", params.timezone)
      const cleanDesc = params.description?.trim() || null

      const debitTx = await tx.transaction.create({
        data: {
          userId: params.userId,
          accountId: sourceAcc.id,
          categoryId: sysCat.categoryId,
          subcategoryId: sysCat.subcategoryId,
          type: "DEBIT",
          source: "TRANSFER",
          classification,
          amount: decAmount,
          description: cleanDesc
            ? `${cleanDesc} (To ${destAcc.name})`
            : `Transfer to ${destAcc.name}`,
          transactionDate: transferDate,
        },
      })

      const creditTx = await tx.transaction.create({
        data: {
          userId: params.userId,
          accountId: destAcc.id,
          categoryId: sysCat.categoryId,
          subcategoryId: sysCat.subcategoryId,
          type: "CREDIT",
          source: "TRANSFER",
          classification,
          amount: decAmount,
          description: cleanDesc
            ? `${cleanDesc} (From ${sourceAcc.name})`
            : `Transfer from ${sourceAcc.name}`,
          transactionDate: transferDate,
        },
      })

      const transfer = await tx.transfer.create({
        data: {
          userId: params.userId,
          sourceAccountId: sourceAcc.id,
          destinationAccountId: destAcc.id,
          debitTransactionId: debitTx.id,
          creditTransactionId: creditTx.id,
          amount: decAmount,
          transferDate,
          description: cleanDesc,
          isCreditCardRepayment,
        },
      })

      return {
        resultReference: transfer.id,
        response: {
          id: transfer.id,
          debitTransactionId: debitTx.id,
          creditTransactionId: creditTx.id,
          isCreditCardRepayment,
        },
      }
    },
  })
}

export async function updateTransfer(params: {
  userId: string
  timezone: string
  id: string
  expectedVersion: number
  sourceAccountId: string
  destinationAccountId: string
  amount: string
  dateStr: string
  description?: string | null
  idempotencyKey?: string | null
}) {
  if (params.sourceAccountId === params.destinationAccountId) {
    throw new Error("Source and destination accounts must be different.")
  }

  const decAmount = new Prisma.Decimal(params.amount)
  if (!decAmount.isFinite() || decAmount.lte(0)) {
    throw new Error("Transfer amount must be positive.")
  }

  return runSerializableMutation({
    userId: params.userId,
    operation: "transfer.update",
    idempotencyKey: params.idempotencyKey,
    requestPayload: params,
    work: async tx => {
      const existing = await tx.transfer.findFirst({
        where: { id: params.id, userId: params.userId },
        include: {
          debitTransaction: true,
          creditTransaction: true,
        },
      })
      if (!existing) throw new Error("Transfer not found.")
      if (existing.voidedAt) throw new Error("Voided transfers are immutable.")
      if (existing.version !== params.expectedVersion) {
        throw new Prisma.PrismaClientKnownRequestError("Concurrent modification detected", {
          code: "P2034",
          clientVersion: Prisma.prismaVersion.client,
        })
      }

      await lockAccountsInOrderTx(tx, params.userId, [
        existing.sourceAccountId,
        existing.destinationAccountId,
        params.sourceAccountId,
        params.destinationAccountId,
      ])

      const [sourceAcc, destAcc] = await Promise.all([
        tx.financialAccount.findFirst({
          where: {
            id: params.sourceAccountId,
            userId: params.userId,
            ...(params.sourceAccountId === existing.sourceAccountId ? {} : { archivedAt: null }),
          },
        }),
        tx.financialAccount.findFirst({
          where: {
            id: params.destinationAccountId,
            userId: params.userId,
            ...(params.destinationAccountId === existing.destinationAccountId
              ? {}
              : { archivedAt: null }),
          },
        }),
      ])

      if (!sourceAcc) throw new Error("Source account is unavailable or archived.")
      if (!destAcc) throw new Error("Destination account is unavailable or archived.")
      if (sourceAcc.currency !== destAcc.currency) {
        throw new Error("Source and destination account currencies must match.")
      }

      const isCreditCardRepayment = destAcc.type === "CREDIT_CARD"
      const classification: TransactionClassification = isCreditCardRepayment
        ? "CREDIT_CARD_REPAYMENT"
        : "INTERNAL_TRANSFER"
      const transferDate = localDateTimeToUtc(params.dateStr, "12:00:00", params.timezone)
      const cleanDesc = params.description?.trim() || null

      await tx.$executeRaw`SELECT set_config('outflow.allow_transfer_mutation', '1', true)`

      await tx.transaction.update({
        where: {
          id: existing.debitTransactionId,
          userId: params.userId,
          version: existing.debitTransaction.version,
        },
        data: {
          accountId: sourceAcc.id,
          classification,
          amount: decAmount,
          description: cleanDesc
            ? `${cleanDesc} (To ${destAcc.name})`
            : `Transfer to ${destAcc.name}`,
          transactionDate: transferDate,
          version: { increment: 1 },
        },
      })

      await tx.transaction.update({
        where: {
          id: existing.creditTransactionId,
          userId: params.userId,
          version: existing.creditTransaction.version,
        },
        data: {
          accountId: destAcc.id,
          classification,
          amount: decAmount,
          description: cleanDesc
            ? `${cleanDesc} (From ${sourceAcc.name})`
            : `Transfer from ${sourceAcc.name}`,
          transactionDate: transferDate,
          version: { increment: 1 },
        },
      })

      const updated = await tx.transfer.update({
        where: { id: existing.id, userId: params.userId, version: existing.version },
        data: {
          sourceAccountId: sourceAcc.id,
          destinationAccountId: destAcc.id,
          amount: decAmount,
          transferDate,
          description: cleanDesc,
          isCreditCardRepayment,
          version: { increment: 1 },
        },
      })

      return {
        resultReference: updated.id,
        response: { id: updated.id, version: updated.version },
      }
    },
  })
}

export async function voidTransfer(params: {
  userId: string
  id: string
  expectedVersion?: number
  reason: string
  idempotencyKey?: string | null
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "transfer.void",
    idempotencyKey: params.idempotencyKey,
    requestPayload: { id: params.id, reason: params.reason.trim() },
    work: async tx => {
      const existing = await tx.transfer.findFirst({
        where: { id: params.id, userId: params.userId },
        include: {
          debitTransaction: true,
          creditTransaction: true,
        },
      })
      if (!existing) throw new Error("Transfer not found.")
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

      await lockAccountsInOrderTx(tx, params.userId, [
        existing.sourceAccountId,
        existing.destinationAccountId,
      ])

      const now = new Date()
      const cleanReason = params.reason.trim()

      await tx.$executeRaw`SELECT set_config('outflow.allow_transfer_mutation', '1', true)`

      if (!existing.debitTransaction.voidedAt) {
        await tx.transaction.update({
          where: {
            id: existing.debitTransactionId,
            userId: params.userId,
            version: existing.debitTransaction.version,
          },
          data: {
            voidedAt: now,
            voidReason: cleanReason,
            version: { increment: 1 },
          },
        })
      }

      if (!existing.creditTransaction.voidedAt) {
        await tx.transaction.update({
          where: {
            id: existing.creditTransactionId,
            userId: params.userId,
            version: existing.creditTransaction.version,
          },
          data: {
            voidedAt: now,
            voidReason: cleanReason,
            version: { increment: 1 },
          },
        })
      }

      // Reverse any credit card statement payment allocations linked to the credit leg
      const allocations = await tx.creditCardStatementPayment.findMany({
        where: { userId: params.userId, repaymentTransactionId: existing.creditTransactionId },
      })
      if (allocations.length > 0) {
        const affectedStmtIds = Array.from(new Set(allocations.map(a => a.statementId)))
        await tx.creditCardStatementPayment.deleteMany({
          where: { userId: params.userId, repaymentTransactionId: existing.creditTransactionId },
        })
        const [remainingGroups, affectedStmts] = await Promise.all([
          tx.creditCardStatementPayment.groupBy({
            by: ["statementId"],
            where: { userId: params.userId, statementId: { in: affectedStmtIds } },
            _sum: { amount: true },
          }),
          tx.creditCardStatement.findMany({
            where: { userId: params.userId, id: { in: affectedStmtIds } },
          }),
        ])
        const remainingMap = new Map(
          remainingGroups.map(g => [g.statementId, g._sum.amount ?? new Prisma.Decimal(0)])
        )
        for (const stmt of affectedStmts) {
          const paid = remainingMap.get(stmt.id) ?? new Prisma.Decimal(0)
          const status = paid.lte(0)
            ? "UNPAID"
            : paid.gte(stmt.statementAmount)
              ? "PAID"
              : "PARTIALLY_PAID"
          await tx.creditCardStatement.update({
            where: { userId_id: { userId: params.userId, id: stmt.id } },
            data: { paidAmount: paid, status },
          })
        }
      }

      const voided = await tx.transfer.update({
        where: { id: existing.id, userId: params.userId, version: existing.version },
        data: {
          voidedAt: now,
          voidReason: cleanReason,
          version: { increment: 1 },
        },
      })

      return {
        resultReference: voided.id,
        response: { id: voided.id, alreadyVoided: false, version: voided.version },
      }
    },
  })
}

export async function listTransfers(params: {
  userId: string
  accountId?: string
  includeVoided?: boolean
  limit?: number
}) {
  return db.transfer.findMany({
    where: {
      userId: params.userId,
      ...(params.includeVoided ? {} : { voidedAt: null }),
      ...(params.accountId
        ? {
            OR: [
              { sourceAccountId: params.accountId },
              { destinationAccountId: params.accountId },
            ],
          }
        : {}),
    },
    orderBy: [{ transferDate: "desc" }, { id: "desc" }],
    take: params.limit ?? 50,
    include: {
      sourceAccount: { select: { id: true, name: true, type: true } },
      destinationAccount: { select: { id: true, name: true, type: true } },
    },
  })
}

export async function getTransferDetails(userId: string, transferId: string) {
  return db.transfer.findFirst({
    where: { userId, id: transferId },
    include: {
      sourceAccount: { select: { id: true, name: true, type: true } },
      destinationAccount: { select: { id: true, name: true, type: true } },
      debitTransaction: {
        include: { audits: { orderBy: { transactionVersion: "desc" } } },
      },
      creditTransaction: {
        include: { audits: { orderBy: { transactionVersion: "desc" } } },
      },
    },
  })
}
