import { Suspense } from "react"
import Link from "next/link"
import { Download, History } from "lucide-react"
import { AddTransactionSheet } from "@/components/add-transaction-sheet"
import { Download, History } from "lucide-react"
import { AddTransactionSheet } from "@/components/add-transaction-sheet"
import { StatusBanner } from "@/components/status-banner"
import { TransactionsLedgerClient } from "@/components/transactions-ledger-client"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives"
import { LedgerTableSkeleton } from "@/components/ui/skeletons"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives"
import { LedgerTableSkeleton } from "@/components/ui/skeletons"
import { db } from "@/lib/db"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { ensureReturnsAndRefundsCategory } from "@/lib/services/categories.service"
import { getTransactionWithAuditTrail } from "@/lib/services/transactions.service"
import { addDaysStr, formatLocalDate, localToday } from "@/lib/timezone"
import { addDaysStr, formatLocalDate, localToday } from "@/lib/timezone"
import { formatINR } from "@/lib/utils"

async function TransactionsWorkspace({
  userId,
  timezone,
  query,
}: {
  userId: string
  timezone: string
  query: Record<string, string | undefined>
}) {
  const todayStr = localToday(timezone)
  const yesterdayStr = addDaysStr(todayStr, -1)
  const yesterdayStr = addDaysStr(todayStr, -1)
  await ensureReturnsAndRefundsCategory(userId)

  const [accounts, categories, editing, editingTransfer, inspected] = await Promise.all([
    db.financialAccount.findMany({ where: { userId }, orderBy: { name: "asc" } }),
    db.category.findMany({
      where: { userId },
      orderBy: { name: "asc" },
      include: { subcategories: { orderBy: { name: "asc" } } },
    }),
    query.edit
      ? db.transaction.findFirst({
          where: {
            userId,
            id: query.edit,
            voidedAt: null,
            source: { notIn: ["TRANSFER", "RECONCILIATION_ADJUSTMENT"] },
          },
          where: {
            userId,
            id: query.edit,
            voidedAt: null,
            source: { notIn: ["TRANSFER", "RECONCILIATION_ADJUSTMENT"] },
          },
        })
      : Promise.resolve(null),
    query.editTransfer
      ? db.transfer.findFirst({
          where: { userId, id: query.editTransfer, voidedAt: null },
        })
      : Promise.resolve(null),
    query.inspect ? getTransactionWithAuditTrail(userId, query.inspect) : Promise.resolve(null),
  ])

  const initialFilters = {
    q: query.q ?? "",
    type: query.type === "DEBIT" || query.type === "CREDIT" ? query.type : "",
    account: query.account ?? "",
    category: query.category ?? "",
    subcategory: query.subcategory ?? "",
    startDate: query.startDate ?? "",
    endDate: query.endDate ?? "",
    minAmount: query.minAmount ?? "",
    maxAmount: query.maxAmount ?? "",
    source:
      query.source === "MANUAL" ||
      query.source === "RECURRING_PAYMENT" ||
      query.source === "TRANSFER" ||
      query.source === "RECONCILIATION_ADJUSTMENT"
        ? query.source
        : "",
    sort:
      query.sort === "oldest" || query.sort === "highest" || query.sort === "lowest"
        ? query.sort
        : "newest",
    includeVoided: query.includeVoided === "1",
  }

  const addTrigger = (
    <AddTransactionSheet
      accounts={accounts.map(a => ({
        id: a.id,
        name: a.name,
        type: a.type,
        archivedAt: a.archivedAt ? a.archivedAt.toISOString() : null,
      }))}
      categories={categories.map(c => ({
        id: c.id,
        name: c.name,
        direction: c.direction,
        requiresFundName: c.requiresFundName,
        archivedAt: c.archivedAt ? c.archivedAt.toISOString() : null,
        subcategories: c.subcategories.map(s => ({
          id: s.id,
          name: s.name,
          archivedAt: s.archivedAt ? s.archivedAt.toISOString() : null,
        })),
      }))}
      todayStr={todayStr}
      defaultOpen={query.add === "1" || Boolean(query.from)}
      defaultFromAccountId={query.from ?? ""}
      editing={
        editing
          ? {
              id: editing.id,
              version: editing.version,
              type: editing.type,
              source: editing.source,
              amount: editing.amount.toFixed(2),
              accountId: editing.accountId,
              categoryId: editing.categoryId,
              subcategoryId: editing.subcategoryId,
              dateStr: formatLocalDate(editing.transactionDate, timezone),
              description: editing.description ?? "",
              fundName: editing.fundName ?? "",
              isRefund: editing.classification === "EXPENSE_REFUND",
            }
          : null
      }
      editingTransfer={
        editingTransfer
          ? {
              id: editingTransfer.id,
              version: editingTransfer.version,
              sourceAccountId: editingTransfer.sourceAccountId,
              destinationAccountId: editingTransfer.destinationAccountId,
              amount: editingTransfer.amount.toFixed(2),
              dateStr: formatLocalDate(editingTransfer.transferDate, timezone),
              description: editingTransfer.description ?? "",
            }
          : null
      }
    />
  )

  const addTrigger = (
    <AddTransactionSheet
      accounts={accounts.map(a => ({
        id: a.id,
        name: a.name,
        type: a.type,
        archivedAt: a.archivedAt ? a.archivedAt.toISOString() : null,
      }))}
      categories={categories.map(c => ({
        id: c.id,
        name: c.name,
        direction: c.direction,
        requiresFundName: c.requiresFundName,
        archivedAt: c.archivedAt ? c.archivedAt.toISOString() : null,
        subcategories: c.subcategories.map(s => ({
          id: s.id,
          name: s.name,
          archivedAt: s.archivedAt ? s.archivedAt.toISOString() : null,
        })),
      }))}
      todayStr={todayStr}
      defaultOpen={query.add === "1" || Boolean(query.from)}
      defaultFromAccountId={query.from ?? ""}
      editing={
        editing
          ? {
              id: editing.id,
              version: editing.version,
              type: editing.type,
              source: editing.source,
              amount: editing.amount.toFixed(2),
              accountId: editing.accountId,
              categoryId: editing.categoryId,
              subcategoryId: editing.subcategoryId,
              dateStr: formatLocalDate(editing.transactionDate, timezone),
              description: editing.description ?? "",
              fundName: editing.fundName ?? "",
              isRefund: editing.classification === "EXPENSE_REFUND",
            }
          : null
      }
      editingTransfer={
        editingTransfer
          ? {
              id: editingTransfer.id,
              version: editingTransfer.version,
              sourceAccountId: editingTransfer.sourceAccountId,
              destinationAccountId: editingTransfer.destinationAccountId,
              amount: editingTransfer.amount.toFixed(2),
              dateStr: formatLocalDate(editingTransfer.transferDate, timezone),
              description: editingTransfer.description ?? "",
            }
          : null
      }
    />
  )

  return (
    <div className="space-y-6 outflow-reveal">
      {inspected && (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <History className="h-4 w-4 text-[var(--primary)]" />
                <CardTitle>Transaction history</CardTitle>
                {inspected.voidedAt && <Badge tone="debit">Voided</Badge>}
              </div>
              <CardDescription className="mt-1">
                {formatLocalDate(inspected.transactionDate, timezone)} · {inspected.account.name} ·{" "}
                {inspected.category.name} / {inspected.subcategory.name} ·{" "}
                {formatINR(inspected.amount)}
              </CardDescription>
            </div>
            <Button asChild variant="secondary" size="sm">
              <Link href="/transactions">Close</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {inspected.voidedAt && (
              <p className="text-xs text-[var(--debit)] mb-3 mt-0">
                Voided on {formatLocalDate(inspected.voidedAt, timezone)} — {inspected.voidReason || "—"}
              </p>
            )}
            <ul className="divide-y divide-[var(--border)] text-xs">
              {inspected.audits.map(audit => {
                const after = audit.afterData as Record<string, unknown>
                const before = audit.beforeData as Record<string, unknown> | null
                return (
                  <li key={audit.id} className="py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[var(--text)] capitalize">
                        {audit.action.toLowerCase()} · v{audit.transactionVersion}
                      </span>
                      <span className="text-[var(--muted)]">
                        {new Intl.DateTimeFormat("en-IN", {
                          timeZone: timezone,
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(audit.createdAt)}
                      </span>
                    </div>
                    <p className="text-[var(--muted)] m-0 font-mono break-all">
                      {before
                        ? `Amount: ₹${String(before.amount)} → ₹${String(after.amount)}`
                        : `Amount: ₹${String(after.amount)}`}
                    </p>
                  </li>
                )
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      <TransactionsLedgerClient
        accounts={accounts.map(a => ({ id: a.id, name: a.name }))}
        categories={categories.map(c => ({
          id: c.id,
          name: c.name,
          subcategories: c.subcategories.map(s => ({ id: s.id, name: s.name })),
        }))}
        initialFilters={initialFilters}
        todayStr={todayStr}
        yesterdayStr={yesterdayStr}
        addTrigger={addTrigger}
      />
    </div>
      <TransactionsLedgerClient
        accounts={accounts.map(a => ({ id: a.id, name: a.name }))}
        categories={categories.map(c => ({
          id: c.id,
          name: c.name,
          subcategories: c.subcategories.map(s => ({ id: s.id, name: s.name })),
        }))}
        initialFilters={initialFilters}
        todayStr={todayStr}
        yesterdayStr={yesterdayStr}
        addTrigger={addTrigger}
      />
    </div>
  )
}

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams

  return (
    <div className="space-y-6 outflow-reveal">
      <PageHeader
        title="Transactions"
        subtitle="Record entries, transfer between accounts, and search your ledger."
        actions={
          <Button asChild variant="secondary" size="sm">
            <a href="/api/export" download>
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </a>
          </Button>
        }
      />

      <StatusBanner saved={query.saved} error={query.error} />

      <Suspense fallback={<LedgerTableSkeleton rows={8} />}>
      <Suspense fallback={<LedgerTableSkeleton rows={8} />}>
        <TransactionsWorkspace userId={ctx.userId} timezone={ctx.timezone} query={query} />
      </Suspense>
    </div>
  )
}
