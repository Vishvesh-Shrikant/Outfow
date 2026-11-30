import { NextRequest, NextResponse } from "next/server"
import { TransactionSource, TransactionType } from "@prisma/client"
import { getAuthenticatedContext } from "@/lib/services/auth.service"
import { queryTransactionsPage, type TransactionSort } from "@/lib/services/transactions.service"
import { formatLocalDate } from "@/lib/timezone"

export async function GET(req: NextRequest) {
  const ctx = await getAuthenticatedContext()
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const sp = req.nextUrl.searchParams
  const rawType = sp.get("type")
  const rawSource = sp.get("source")
  const rawSort = sp.get("sort")

  const type: TransactionType | undefined =
    rawType === "DEBIT" || rawType === "CREDIT" ? rawType : undefined
  const source: TransactionSource | undefined =
    rawSource === "MANUAL" || rawSource === "RECURRING_PAYMENT" ? rawSource : undefined
  const sort: TransactionSort =
    rawSort === "oldest" || rawSort === "highest" || rawSort === "lowest" ? rawSort : "newest"

  const limitParam = Number(sp.get("limit") || 25)
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 100) : 25

  const page = await queryTransactionsPage({
    userId: ctx.userId,
    timezone: ctx.timezone,
    type,
    accountId: sp.get("account") || undefined,
    categoryId: sp.get("category") || undefined,
    subcategoryId: sp.get("subcategory") || undefined,
    source,
    startDate: sp.get("startDate") || undefined,
    endDate: sp.get("endDate") || undefined,
    minAmount: sp.get("minAmount") || undefined,
    maxAmount: sp.get("maxAmount") || undefined,
    search: sp.get("q") || undefined,
    includeVoided: sp.get("includeVoided") === "1",
    sort,
    cursor: sp.get("cursor") || null,
    limit,
  })

  return NextResponse.json({
    items: page.items.map(row => ({
      id: row.id,
      version: row.version,
      type: row.type,
      source: row.source,
      amount: row.amount.toString(),
      description: row.description,
      fundName: row.fundName,
      formattedDate: formatLocalDate(row.transactionDate, ctx.timezone),
      voidedAt: row.voidedAt ? row.voidedAt.toISOString() : null,
      account: { id: row.account.id, name: row.account.name },
      category: {
        id: row.category.id,
        name: row.category.name,
        color: row.category.color,
        excludeFromCashFlow: row.category.excludeFromCashFlow,
      },
      subcategory: { id: row.subcategory.id, name: row.subcategory.name },
    })),
    nextCursor: page.nextCursor,
  })
}
