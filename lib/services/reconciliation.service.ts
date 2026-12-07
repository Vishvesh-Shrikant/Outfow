import { Prisma, ReconciliationStatus } from "@prisma/client"
import { db } from "../db"
import { runSerializableMutation } from "../idempotency"
import { localDateTimeToUtc, localToday } from "../timezone"
import { computeAccountLedgerBalanceTx } from "./accounts.service"
import { resolveSystemCategoryTx } from "./transfers.service"

function resolveReconciliationTimestamp(dateStr: string, timezone: string): Date {
  return localDateTimeToUtc(dateStr, "23:59:59", timezone)
}

export async function previewReconciliation(params: {
  userId: string
  accountId: string
  actualBalance: string
  dateStr: string
  timezone: string
}) {
  const actual = new Prisma.Decimal(params.actualBalance.trim())
  if (!actual.isFinite()) {
    throw new Error("Enter a valid finite actual balance.")
  }
  const asOf = resolveReconciliationTimestamp(params.dateStr, params.timezone)

  const result = await db.$transaction(async tx => {
    const account = await tx.financialAccount.findFirst({
      where: { id: params.accountId, userId: params.userId },
      select: { id: true, name: true, type: true, balanceInitializedAt: true },
    })
    if (!account) throw new Error("Account not found.")
    const computed = await computeAccountLedgerBalanceTx(tx, params.userId, account.id, asOf)
    return { account, computed }
  })

  const difference = actual.minus(result.computed.balance)

  return {
    accountId: result.account.id,
    accountName: result.account.name,
    balanceInitialized: result.computed.balanceInitialized,
    reconciliationDate: asOf.toISOString(),
    dateStr: params.dateStr,
    recordedBalance: result.computed.balance.toFixed(2),
    actualBalance: actual.toFixed(2),
    difference: difference.toFixed(2),
    isMatch: difference.isZero(),
  }
}

export async function finalizeReconciliation(params: {
  userId: string
  accountId: string
  actualBalance: string
  expectedRecordedBalance?: string | null
  dateStr: string
  timezone: string
  resolutionMode: "MATCH_OR_PENDING" | "CREATE_ADJUSTMENT"
  notes?: string | null
  idempotencyKey?: string | null
}) {
  const actual = new Prisma.Decimal(params.actualBalance.trim())
  if (!actual.isFinite()) {
    throw new Error("Enter a valid finite actual balance.")
  }
  const asOf = resolveReconciliationTimestamp(params.dateStr, params.timezone)
  const cleanNotes = params.notes?.trim() || null

  if (params.resolutionMode === "CREATE_ADJUSTMENT" && !cleanNotes) {
    throw new Error("Please provide an adjustment reason in notes.")
  }

  return runSerializableMutation<{
    id: string
    status: ReconciliationStatus
    difference?: string
    adjustmentTransactionId?: string
  }>({
    userId: params.userId,
    operation: "reconciliation.finalize",
    idempotencyKey: params.idempotencyKey,
    requestPayload: {
      accountId: params.accountId,
      actualBalance: actual.toFixed(2),
      dateStr: params.dateStr,
      resolutionMode: params.resolutionMode,
      notes: cleanNotes ?? "",
    },
    work: async tx => {
      await tx.$executeRaw`
        SELECT "id" FROM "FinancialAccount"
         WHERE "userId" = ${params.userId} AND "id" = ${params.accountId}
         FOR UPDATE
      `

      const account = await tx.financialAccount.findFirst({
        where: { id: params.accountId, userId: params.userId },
      })
      if (!account) throw new Error("Account not found.")

      const computed = await computeAccountLedgerBalanceTx(tx, params.userId, account.id, asOf)
      const recorded = computed.balance

      if (params.expectedRecordedBalance !== undefined && params.expectedRecordedBalance !== null) {
        const expected = new Prisma.Decimal(params.expectedRecordedBalance)
        if (!recorded.eq(expected)) {
          throw new Error(
            `Ledger balance changed from ₹${expected.toFixed(2)} to ₹${recorded.toFixed(2)} since preview. Please review the updated discrepancy.`
          )
        }
      }

      const difference = actual.minus(recorded)
      const now = new Date()

      if (difference.isZero()) {
        const rec = await tx.accountReconciliation.create({
          data: {
            userId: params.userId,
            accountId: account.id,
            recordedBalance: recorded,
            actualBalance: actual,
            difference,
            reconciliationDate: asOf,
            status: "RECONCILED",
            notes: cleanNotes,
            resolvedAt: now,
          },
        })
        await tx.financialAccount.update({
          where: { userId_id: { userId: params.userId, id: account.id } },
          data: { lastReconciledAt: now },
        })
        return {
          resultReference: rec.id,
          response: { id: rec.id, status: rec.status, difference: "0.00" },
        }
      }

      if (params.resolutionMode === "MATCH_OR_PENDING") {
        const rec = await tx.accountReconciliation.create({
          data: {
            userId: params.userId,
            accountId: account.id,
            recordedBalance: recorded,
            actualBalance: actual,
            difference,
            reconciliationDate: asOf,
            status: "PENDING",
            notes: cleanNotes,
          },
        })
        return {
          resultReference: rec.id,
          response: { id: rec.id, status: rec.status, difference: difference.toFixed(2) },
        }
      }

      // CREATE_ADJUSTMENT
      if (account.archivedAt) {
        throw new Error("Cannot create balance adjustment on an archived account.")
      }
      const sysCat = await resolveSystemCategoryTx(tx, params.userId, "ADJUSTMENT")
      const adjTx = await tx.transaction.create({
        data: {
          userId: params.userId,
          accountId: account.id,
          categoryId: sysCat.categoryId,
          subcategoryId: sysCat.subcategoryId,
          type: difference.gt(0) ? "CREDIT" : "DEBIT",
          source: "RECONCILIATION_ADJUSTMENT",
          classification: "BALANCE_ADJUSTMENT",
          amount: difference.abs(),
          description: `Balance adjustment: ${cleanNotes}`,
          transactionDate: asOf,
        },
      })

      const rec = await tx.accountReconciliation.create({
        data: {
          userId: params.userId,
          accountId: account.id,
          recordedBalance: recorded,
          actualBalance: actual,
          difference,
          reconciliationDate: asOf,
          status: "ADJUSTED",
          adjustmentTransactionId: adjTx.id,
          notes: cleanNotes,
          resolvedAt: now,
        },
      })

      await tx.financialAccount.update({
        where: { userId_id: { userId: params.userId, id: account.id } },
        data: { lastReconciledAt: now },
      })

      return {
        resultReference: rec.id,
        response: {
          id: rec.id,
          status: rec.status,
          adjustmentTransactionId: adjTx.id,
          difference: difference.toFixed(2),
        },
      }
    },
  })
}

export async function resolveExistingReconciliation(params: {
  userId: string
  reconciliationId: string
  action: "RECALCULATE" | "ADJUST" | "CANCEL"
  notes?: string | null
  idempotencyKey?: string | null
}) {
  return runSerializableMutation<{
    id: string
    status: ReconciliationStatus
    difference?: string
    adjustmentTransactionId?: string
  }>({
    userId: params.userId,
    operation: `reconciliation.${params.action.toLowerCase()}`,
    idempotencyKey: params.idempotencyKey,
    requestPayload: params,
    work: async tx => {
      const rec = await tx.accountReconciliation.findUniqueOrThrow({
        where: { userId_id: { userId: params.userId, id: params.reconciliationId } },
      })

      if (rec.status === "CANCELLED") {
        throw new Error("Cancelled reconciliations cannot be modified.")
      }

      if (params.action === "CANCEL") {
        if (rec.status === "ADJUSTED") {
          throw new Error("Adjusted reconciliations cannot be cancelled.")
        }
        const updated = await tx.accountReconciliation.update({
          where: { userId_id: { userId: params.userId, id: rec.id } },
          data: { status: "CANCELLED", resolvedAt: new Date() },
        })
        return { resultReference: updated.id, response: { id: updated.id, status: updated.status } }
      }

      await tx.$executeRaw`
        SELECT "id" FROM "FinancialAccount"
         WHERE "userId" = ${params.userId} AND "id" = ${rec.accountId}
         FOR UPDATE
      `

      const computed = await computeAccountLedgerBalanceTx(
        tx,
        params.userId,
        rec.accountId,
        rec.reconciliationDate
      )
      const recorded = computed.balance
      const difference = rec.actualBalance.minus(recorded)
      const now = new Date()

      if (params.action === "RECALCULATE") {
        const nextStatus: ReconciliationStatus = difference.isZero()
          ? "RECONCILED"
          : rec.status === "NEEDS_REVIEW"
            ? "NEEDS_REVIEW"
            : "PENDING"
        const updated = await tx.accountReconciliation.update({
          where: { userId_id: { userId: params.userId, id: rec.id } },
          data: {
            recordedBalance: recorded,
            difference,
            status: nextStatus,
            resolvedAt: difference.isZero() ? now : null,
          },
        })
        if (difference.isZero()) {
          await tx.financialAccount.update({
            where: { userId_id: { userId: params.userId, id: rec.accountId } },
            data: { lastReconciledAt: now },
          })
        }
        return {
          resultReference: updated.id,
          response: { id: updated.id, status: updated.status, difference: difference.toFixed(2) },
        }
      }

      // ADJUST
      if (rec.adjustmentTransactionId) {
        throw new Error("An adjustment has already been created for this reconciliation.")
      }
      if (difference.isZero()) {
        throw new Error("Balances already match; no adjustment is needed.")
      }
      const reason = params.notes?.trim() || rec.notes?.trim()
      if (!reason) {
        throw new Error("Please provide an adjustment reason.")
      }

      const sysCat = await resolveSystemCategoryTx(tx, params.userId, "ADJUSTMENT")
      const adjTx = await tx.transaction.create({
        data: {
          userId: params.userId,
          accountId: rec.accountId,
          categoryId: sysCat.categoryId,
          subcategoryId: sysCat.subcategoryId,
          type: difference.gt(0) ? "CREDIT" : "DEBIT",
          source: "RECONCILIATION_ADJUSTMENT",
          classification: "BALANCE_ADJUSTMENT",
          amount: difference.abs(),
          description: `Balance adjustment: ${reason}`,
          transactionDate: rec.reconciliationDate,
        },
      })

      const updated = await tx.accountReconciliation.update({
        where: { userId_id: { userId: params.userId, id: rec.id } },
        data: {
          recordedBalance: recorded,
          difference,
          status: "ADJUSTED",
          adjustmentTransactionId: adjTx.id,
          notes: reason,
          resolvedAt: now,
        },
      })

      await tx.financialAccount.update({
        where: { userId_id: { userId: params.userId, id: rec.accountId } },
        data: { lastReconciledAt: now },
      })

      return {
        resultReference: updated.id,
        response: {
          id: updated.id,
          status: updated.status,
          adjustmentTransactionId: adjTx.id,
        },
      }
    },
  })
}

export async function listReconciliations(userId: string, accountId?: string) {
  return db.accountReconciliation.findMany({
    where: {
      userId,
      ...(accountId ? { accountId } : {}),
    },
    orderBy: [{ reconciliationDate: "desc" }, { createdAt: "desc" }],
    take: 50,
    include: {
      account: { select: { id: true, name: true, type: true } },
    },
  })
}
