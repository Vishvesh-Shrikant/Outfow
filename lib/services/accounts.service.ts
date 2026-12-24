import { FinancialAccountType, Prisma } from "@prisma/client"
import { db } from "../db"
import { runSerializableMutation, type TxClient } from "../idempotency"
import {
  addDaysStr,
  localDateStartUtc,
  localDateTimeToUtc,
  localMonthKey,
  localToday,
  monthEndStr,
  shiftMonth,
} from "../timezone"

export function tomorrowStartUtc(timezone = "Asia/Kolkata"): Date {
  return localDateStartUtc(addDaysStr(localToday(timezone), 1), timezone)
}

export function defaultIsLiquidForType(type: FinancialAccountType): boolean {
  return type !== "INVESTMENT" && type !== "CREDIT_CARD"
}

/**
 * Computes exact ledger balance for one account inside a transaction,
 * optionally bounded by `asOfDate`.
 */
export async function computeAccountLedgerBalanceTx(
  tx: TxClient,
  userId: string,
  accountId: string,
  asOfDate?: Date
): Promise<{
  openingBalance: Prisma.Decimal
  openingBalanceDate: Date | null
  balanceInitialized: boolean
  credits: Prisma.Decimal
  debits: Prisma.Decimal
  balance: Prisma.Decimal
}> {
  const account = await tx.financialAccount.findUniqueOrThrow({
    where: { userId_id: { userId, id: accountId } },
    select: {
      openingBalance: true,
      openingBalanceDate: true,
      balanceInitializedAt: true,
    },
  })

  const dateFilter: Prisma.DateTimeFilter = {}
  if (account.openingBalanceDate) {
    dateFilter.gte = account.openingBalanceDate
  }
  if (asOfDate) {
    dateFilter.lte = asOfDate
  }

  const grouped = await tx.transaction.groupBy({
    by: ["type"],
    where: {
      userId,
      accountId,
      voidedAt: null,
      ...(Object.keys(dateFilter).length ? { transactionDate: dateFilter } : {}),
    },
    _sum: { amount: true },
  })

  let credits = new Prisma.Decimal(0)
  let debits = new Prisma.Decimal(0)
  for (const g of grouped) {
    if (g.type === "CREDIT") credits = credits.plus(g._sum.amount ?? 0)
    else debits = debits.plus(g._sum.amount ?? 0)
  }

  const balance = account.openingBalance.plus(credits).minus(debits)
  return {
    openingBalance: account.openingBalance,
    openingBalanceDate: account.openingBalanceDate,
    balanceInitialized: Boolean(account.balanceInitializedAt),
    credits,
    debits,
    balance,
  }
}

export async function listAccountsWithCashFlow(userId: string, timezone = "Asia/Kolkata") {
  const futureCutoff = tomorrowStartUtc(timezone)
  const [accounts, summaryGroups, futureGroups] = await Promise.all([
    db.financialAccount.findMany({
      where: { userId },
      orderBy: [{ archivedAt: "asc" }, { name: "asc" }],
      include: {
        _count: { select: { transactions: { where: { voidedAt: null } } } },
        creditCardProfile: true,
      },
    }),
    db.monthlyFinancialSummary.groupBy({
      by: ["accountId", "type"],
      where: { userId },
      _sum: { totalAmount: true },
    }),
    db.transaction.groupBy({
      by: ["accountId", "type"],
      where: {
        userId,
        voidedAt: null,
        transactionDate: { gte: futureCutoff },
      },
      _sum: { amount: true },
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

  const futureNetMap = new Map<string, Prisma.Decimal>()
  for (const row of futureGroups) {
    const prev = futureNetMap.get(row.accountId) ?? new Prisma.Decimal(0)
    const amt = row._sum.amount ?? new Prisma.Decimal(0)
    futureNetMap.set(row.accountId, row.type === "CREDIT" ? prev.plus(amt) : prev.minus(amt))
  }

  return accounts.map(acc => {
    const flow = flowMap.get(acc.id) ?? {
      credits: new Prisma.Decimal(0),
      debits: new Prisma.Decimal(0),
    }
    const futureNet = futureNetMap.get(acc.id) ?? new Prisma.Decimal(0)
    const presentBalance = acc.currentBalance.minus(futureNet)

    return {
      ...acc,
      recordedCredits: flow.credits.toFixed(2),
      recordedDebits: flow.debits.toFixed(2),
      recordedDelta: flow.credits.minus(flow.debits).toFixed(2),
      presentBalance: presentBalance.toFixed(2),
      ledgerBalance: acc.currentBalance.toFixed(2),
      isBalanceInitialized: Boolean(acc.balanceInitializedAt),
      isNegativeAsset: acc.type !== "CREDIT_CARD" && presentBalance.isNegative(),
    }
  })
}

export async function getLiquidAndLiabilityTotals(userId: string, timezone = "Asia/Kolkata") {
  const accounts = await listAccountsWithCashFlow(userId, timezone)
  let totalLiquidBalance = new Prisma.Decimal(0)
  let totalCreditCardOutstanding = new Prisma.Decimal(0)

  for (const acc of accounts) {
    if (acc.archivedAt) continue
    const bal = new Prisma.Decimal(acc.presentBalance)
    if (acc.isLiquid && acc.type !== "CREDIT_CARD") {
      totalLiquidBalance = totalLiquidBalance.plus(bal)
    }
    if (acc.type === "CREDIT_CARD" && bal.isNegative()) {
      totalCreditCardOutstanding = totalCreditCardOutstanding.plus(bal.abs())
    }
  }

  return {
    totalLiquidBalance: totalLiquidBalance.toFixed(2),
    totalCreditCardOutstanding: totalCreditCardOutstanding.toFixed(2),
  }
}

export async function createAccount(params: {
  userId: string
  name: string
  type: FinancialAccountType
  institutionName?: string | null
  lastFourDigits?: string | null
  isLiquid?: boolean
  includeInNetWorth?: boolean
  openingBalance?: string | null
  openingBalanceDateStr?: string | null
  timezone?: string
  idempotencyKey?: string | null
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "account.create",
    idempotencyKey: params.idempotencyKey,
    requestPayload: params,
    work: async tx => {
      const hasOpening =
        params.openingBalance !== undefined &&
        params.openingBalance !== null &&
        params.openingBalance.trim() !== ""
      const obAmount = hasOpening ? new Prisma.Decimal(params.openingBalance!.trim()) : new Prisma.Decimal(0)
      const obDate =
        hasOpening && params.openingBalanceDateStr
          ? localDateStartUtc(params.openingBalanceDateStr, params.timezone ?? "Asia/Kolkata")
          : hasOpening
            ? new Date()
            : null

      const isLiquid = params.isLiquid ?? defaultIsLiquidForType(params.type)
      const includeInNetWorth = params.includeInNetWorth ?? params.type !== "INVESTMENT"

      const acc = await tx.financialAccount.create({
        data: {
          userId: params.userId,
          name: params.name.trim(),
          type: params.type,
          institutionName: params.institutionName?.trim() || null,
          lastFourDigits: params.lastFourDigits?.trim() || null,
          currency: "INR",
          isLiquid,
          includeInNetWorth,
          openingBalance: obAmount,
          openingBalanceDate: obDate,
          balanceInitializedAt: hasOpening ? new Date() : null,
          currentBalance: obAmount,
        },
      })

      if (hasOpening && obDate) {
        await tx.accountBalanceAudit.create({
          data: {
            userId: params.userId,
            accountId: acc.id,
            previousOpeningBalance: null,
            newOpeningBalance: obAmount,
            previousOpeningBalanceDate: null,
            newOpeningBalanceDate: obDate,
            reason: "Initial account opening balance",
          },
        })
      }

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
  isLiquid?: boolean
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
          ...(params.isLiquid !== undefined
            ? { isLiquid: params.type === "CREDIT_CARD" ? false : params.isLiquid }
            : {}),
          version: { increment: 1 },
        },
      })
      return { resultReference: acc.id, response: { id: acc.id } }
    },
  })
}

export async function initializeOrUpdateOpeningBalance(params: {
  userId: string
  timezone: string
  accountId: string
  openingBalance: string
  effectiveDateStr: string
  reason?: string | null
  idempotencyKey?: string | null
}) {
  const newOb = new Prisma.Decimal(params.openingBalance.trim())
  if (!newOb.isFinite()) {
    throw new Error("Enter a valid finite opening balance.")
  }
  const newObDate = localDateStartUtc(params.effectiveDateStr, params.timezone)

  return runSerializableMutation({
    userId: params.userId,
    operation: "account.opening_balance",
    idempotencyKey: params.idempotencyKey,
    requestPayload: {
      accountId: params.accountId,
      openingBalance: newOb.toFixed(2),
      effectiveDateStr: params.effectiveDateStr,
      reason: params.reason?.trim() ?? "",
    },
    work: async tx => {
      await tx.$executeRaw`
        SELECT "id" FROM "FinancialAccount"
         WHERE "userId" = ${params.userId} AND "id" = ${params.accountId}
         FOR UPDATE
      `

      const existing = await tx.financialAccount.findUniqueOrThrow({
        where: { userId_id: { userId: params.userId, id: params.accountId } },
      })

      await tx.accountBalanceAudit.create({
        data: {
          userId: params.userId,
          accountId: existing.id,
          previousOpeningBalance: existing.balanceInitializedAt ? existing.openingBalance : null,
          newOpeningBalance: newOb,
          previousOpeningBalanceDate: existing.openingBalanceDate,
          newOpeningBalanceDate: newObDate,
          reason: params.reason?.trim() || "Opening balance updated",
        },
      })

      await tx.financialAccount.update({
        where: { userId_id: { userId: params.userId, id: existing.id } },
        data: {
          openingBalance: newOb,
          openingBalanceDate: newObDate,
          balanceInitializedAt: existing.balanceInitializedAt ?? new Date(),
          version: { increment: 1 },
        },
      })

      const computed = await computeAccountLedgerBalanceTx(tx, params.userId, existing.id)

      await tx.financialAccount.update({
        where: { userId_id: { userId: params.userId, id: existing.id } },
        data: { currentBalance: computed.balance },
      })

      // Flag affected reconciliations for review
      await tx.accountReconciliation.updateMany({
        where: {
          userId: params.userId,
          accountId: existing.id,
          status: { in: ["RECONCILED", "ADJUSTED"] },
          reconciliationDate: { gte: newObDate },
        },
        data: { status: "NEEDS_REVIEW" },
      })

      return {
        resultReference: existing.id,
        response: {
          accountId: existing.id,
          openingBalance: newOb.toFixed(2),
          currentBalance: computed.balance.toFixed(2),
        },
      }
    },
  })
}

export async function setAccountArchived(userId: string, id: string, archived: boolean) {
  return db.financialAccount.update({
    where: { userId_id: { userId, id } },
    data: { archivedAt: archived ? new Date() : null },
  })
}

export async function getAccountDetailData(userId: string, accountId: string, timezone: string) {
  const account = await db.financialAccount.findUnique({
    where: { userId_id: { userId, id: accountId } },
    include: {
      creditCardProfile: true,
      balanceAudits: { orderBy: { createdAt: "desc" }, take: 20 },
      reconciliations: { orderBy: { reconciliationDate: "desc" }, take: 20 },
    },
  })
  if (!account) return null

  const curMonth = localMonthKey(timezone)
  const months: string[] = []
  for (let i = 5; i >= 0; i--) {
    months.push(shiftMonth(curMonth, -i))
  }

  const presentCutoff = new Date(tomorrowStartUtc(timezone).getTime() - 1)
  const monthCutoffs = months.map(m => ({
    monthKey: m,
    endUtc: localDateTimeToUtc(addDaysStr(monthEndStr(m), 0), "23:59:59", timezone),
  }))
  const maxCutoff = monthCutoffs.reduce(
    (max, item) => (item.endUtc > max ? item.endUtc : max),
    presentCutoff
  )

  const [ledgerTxns, recentTransactions, transfers] = await Promise.all([
    db.transaction.findMany({
      where: {
        userId,
        accountId,
        voidedAt: null,
        ...(account.openingBalanceDate
          ? { transactionDate: { gte: account.openingBalanceDate, lte: maxCutoff } }
          : { transactionDate: { lte: maxCutoff } }),
      },
      select: { type: true, amount: true, transactionDate: true },
    }),
    db.transaction.findMany({
      where: { userId, accountId, voidedAt: null },
      orderBy: [{ transactionDate: "desc" }, { id: "desc" }],
      take: 25,
      include: {
        category: { select: { name: true, color: true } },
        subcategory: { select: { name: true } },
      },
    }),
    db.transfer.findMany({
      where: {
        userId,
        voidedAt: null,
        OR: [{ sourceAccountId: accountId }, { destinationAccountId: accountId }],
      },
      orderBy: [{ transferDate: "desc" }, { id: "desc" }],
      take: 15,
      include: {
        sourceAccount: { select: { id: true, name: true } },
        destinationAccount: { select: { id: true, name: true } },
      },
    }),
  ])

  const computeAt = (cutoff: Date) => {
    let bal = new Prisma.Decimal(account.openingBalance)
    let credits = new Prisma.Decimal(0)
    let debits = new Prisma.Decimal(0)
    for (const t of ledgerTxns) {
      if (t.transactionDate <= cutoff) {
        if (t.type === "CREDIT") {
          credits = credits.plus(t.amount)
          bal = bal.plus(t.amount)
        } else {
          debits = debits.plus(t.amount)
          bal = bal.minus(t.amount)
        }
      }
    }
    return { balance: bal, credits, debits }
  }

  const trend = monthCutoffs.map(({ monthKey, endUtc }) => {
    const { balance } = computeAt(endUtc)
    return {
      monthKey,
      balance: Number(balance.toFixed(2)),
      balanceExact: balance.toFixed(2),
    }
  })

  const presentRes = computeAt(presentCutoff)

  return {
    account,
    presentBalance: presentRes.balance.toFixed(2),
    creditsTotal: presentRes.credits.toFixed(2),
    debitsTotal: presentRes.debits.toFixed(2),
    trend,
    recentTransactions,
    transfers,
  }
}

export async function rebuildAccountBalancesForUser(userId: string) {
  const discrepancies = await db.$queryRaw<
    Array<{ accountId: string; storedBalance: Prisma.Decimal; computedBalance: Prisma.Decimal }>
  >`SELECT * FROM outflow_reconcile_account_balances(${userId})`

  await db.$executeRaw`SELECT outflow_rebuild_account_balances(${userId})`

  return {
    repairedCount: discrepancies.length,
    accountIds: discrepancies.map(d => d.accountId),
  }
}
