import { FinancialAccountType, Prisma } from "@prisma/client"
import { db } from "../db"
import { runSerializableMutation } from "../idempotency"

export async function listAccountsWithCashFlow(userId: string) {
  const [accounts, summaryGroups] = await Promise.all([
    db.financialAccount.findMany({
      where: { userId },
      orderBy: [{ archivedAt: "asc" }, { name: "asc" }],
      include: {
        _count: { select: { transactions: { where: { voidedAt: null } } } },
      },
    }),
    db.monthlyFinancialSummary.groupBy({
      by: ["accountId", "type"],
      where: { userId },
      _sum: { totalAmount: true },
    }),
  ])

  const flowMap = new Map<string, { credits: Prisma.Decimal; debits: Prisma.Decimal }>()
  for (const row of summaryGroups) {
    const entry = flowMap.get(row.accountId) ?? {
      credits: new Prisma.Decimal(0),
      debits: new Prisma.Decimal(0),
    }
    if (row.type === "CREDIT") {
      entry.credits = entry.credits.plus(row._sum.totalAmount ?? 0)
    } else {
      entry.debits = entry.debits.plus(row._sum.totalAmount ?? 0)
    }
    flowMap.set(row.accountId, entry)
  }

  return accounts.map(acc => {
    const flow = flowMap.get(acc.id) ?? {
      credits: new Prisma.Decimal(0),
      debits: new Prisma.Decimal(0),
    }
    return {
      ...acc,
      recordedCredits: flow.credits.toFixed(2),
      recordedDebits: flow.debits.toFixed(2),
      recordedDelta: flow.credits.minus(flow.debits).toFixed(2),
    }
  })
}

export async function createAccount(params: {
  userId: string
  name: string
  type: FinancialAccountType
  institutionName?: string | null
  lastFourDigits?: string | null
  idempotencyKey?: string | null
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "account.create",
    idempotencyKey: params.idempotencyKey,
    requestPayload: params,
    work: async tx => {
      const acc = await tx.financialAccount.create({
        data: {
          userId: params.userId,
          name: params.name.trim(),
          type: params.type,
          institutionName: params.institutionName?.trim() || null,
          lastFourDigits: params.lastFourDigits?.trim() || null,
          currency: "INR",
        },
      })
      return { resultReference: acc.id, response: { id: acc.id } }
    },
  })
}

export async function updateAccount(params: {
  userId: string
  id: string
  name: string
  type: FinancialAccountType
  institutionName?: string | null
  lastFourDigits?: string | null
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "account.update",
    work: async tx => {
      const acc = await tx.financialAccount.update({
        where: { userId_id: { userId: params.userId, id: params.id } },
        data: {
          name: params.name.trim(),
          type: params.type,
          institutionName: params.institutionName?.trim() || null,
          lastFourDigits: params.lastFourDigits?.trim() || null,
        },
      })
      return { resultReference: acc.id, response: { id: acc.id } }
    },
  })
}

export async function setAccountArchived(userId: string, id: string, archived: boolean) {
  return db.financialAccount.update({
    where: { userId_id: { userId, id } },
    data: { archivedAt: archived ? new Date() : null },
  })
}
