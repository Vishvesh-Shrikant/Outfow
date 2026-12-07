import { db } from "@/lib/db"
import { getAuthenticatedContext } from "@/lib/services/auth.service"
import { formatLocalDate } from "@/lib/timezone"

function cell(value: string) {
  const literal = /^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : value
  return '"' + literal.replaceAll('"', '""') + '"'
}

export async function GET() {
  const ctx = await getAuthenticatedContext()
  if (!ctx) {
    return new Response("Sign in to export your transactions.", { status: 401 })
  }

  const encoder = new TextEncoder()
  let last: string | undefined
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          "Date,Direction,Source,Classification,Amount,Currency,Account,Category,Subcategory,Description,Fund,Status,VoidReason\r\n"
        )
      )
    },
    async pull(controller) {
      const rows = await db.transaction.findMany({
        where: { userId: ctx.userId, ...(last ? { id: { gt: last } } : {}) },
        orderBy: { id: "asc" },
        take: 500,
        include: {
          account: { select: { name: true, currency: true } },
          category: { select: { name: true } },
          subcategory: { select: { name: true } },
        },
      })
      if (!rows.length) return controller.close()
      last = rows.at(-1)?.id
      controller.enqueue(
        encoder.encode(
          rows
            .map(row =>
              [
                formatLocalDate(row.transactionDate, ctx.timezone),
                row.type,
                row.source,
                row.classification,
                row.amount.toFixed(2),
                row.account.currency,
                row.account.name,
                row.category.name,
                row.subcategory.name,
                row.description ?? "",
                row.fundName ?? "",
                row.voidedAt ? "VOIDED" : "POSTED",
                row.voidReason ?? "",
              ]
                .map(cell)
                .join(",")
            )
            .join("\r\n") + "\r\n"
        )
      )
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="outflow-transactions.csv"',
      "Cache-Control": "no-store",
    },
  })
}
