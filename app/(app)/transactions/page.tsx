import { Suspense } from "react"
import Link from "next/link"
import { ArrowLeftRight, Download, Edit3, History } from "lucide-react"
import { saveTransaction, saveTransferAction } from "@/app/actions"
import { IdempotencyInput } from "@/components/idempotency-input"
import { StatusBanner } from "@/components/status-banner"
import { TransactionsLedgerClient } from "@/components/transactions-ledger-client"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import { FormCardSkeleton, LedgerTableSkeleton } from "@/components/ui/skeletons"
import { db } from "@/lib/db"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { ensureReturnsAndRefundsCategory } from "@/lib/services/categories.service"
import { getTransactionWithAuditTrail } from "@/lib/services/transactions.service"
import { formatLocalDate, localToday } from "@/lib/timezone"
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
          where: { userId, id: query.edit, voidedAt: null, source: { notIn: ["TRANSFER", "RECONCILIATION_ADJUSTMENT"] } },
        })
      : Promise.resolve(null),
    query.editTransfer
      ? db.transfer.findFirst({
          where: { userId, id: query.editTransfer, voidedAt: null },
        })
      : Promise.resolve(null),
    query.inspect ? getTransactionWithAuditTrail(userId, query.inspect) : Promise.resolve(null),
  ])

  const activeAccounts = accounts.filter(a => !a.archivedAt)
  const activeCategories = categories.filter(c => !c.archivedAt)
  const canCreate =
    activeAccounts.length > 0 && activeCategories.some(c => c.subcategories.some(s => !s.archivedAt))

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

  return (
    <>

        {inspected && (
          <Card className="border-[var(--primary)]/50">
            <CardHeader className="flex flex-row items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <History className="h-4 w-4 text-[var(--primary)]" />
                  <CardTitle>Transaction Details &amp; Audit History</CardTitle>
                  <Badge tone={inspected.voidedAt ? "neutral" : inspected.type === "CREDIT" ? "credit" : "debit"}>
                    {inspected.voidedAt ? "VOIDED" : inspected.type}
                  </Badge>
                  <Badge tone="neutral">v{inspected.version}</Badge>
                </div>
                <CardDescription className="mt-1">
                  {formatLocalDate(inspected.transactionDate, timezone)} · {inspected.account.name} ·{" "}
                  {inspected.category.name} / {inspected.subcategory.name} ·{" "}
                  {formatINR(inspected.amount)}
                  {inspected.fundName ? ` · Fund: ${inspected.fundName}` : ""}
                  {inspected.debitTransfer
                    ? ` · Transfer to ${inspected.debitTransfer.destinationAccount.name}`
                    : inspected.creditTransfer
                      ? ` · Transfer from ${inspected.creditTransfer.sourceAccount.name}`
                      : ""}
                </CardDescription>
              </div>
              <Button asChild variant="secondary" size="sm">
                <Link href="/transactions">Close</Link>
              </Button>
            </CardHeader>
            <CardContent className="space-y-3">
              {inspected.voidedAt && (
                <p className="text-xs text-[var(--debit)] m-0">
                  Voided on {formatLocalDate(inspected.voidedAt, timezone)} — Reason: {inspected.voidReason || "—"}
                </p>
              )}
              <div className="space-y-2">
                {inspected.audits.map(audit => {
                  const after = audit.afterData as Record<string, unknown>
                  const before = audit.beforeData as Record<string, unknown> | null
                  return (
                    <div
                      key={audit.id}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge
                            tone={
                              audit.action === "CREATED"
                                ? "credit"
                                : audit.action === "VOIDED"
                                  ? "debit"
                                  : "delta"
                            }
                          >
                            {audit.action}
                          </Badge>
                          <span className="font-mono">Version {audit.transactionVersion}</span>
                        </div>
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
                          ? `Amount: ₹${String(before.amount)} → ₹${String(after.amount)} | Desc: "${String(before.description ?? "")}" → "${String(after.description ?? "")}"`
                          : `Initial snapshot — Amount: ₹${String(after.amount)} | Source: ${String(after.source)}`}
                      </p>
                    </div>
                  )
                })}
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>{editing ? "Edit Transaction" : "Record Transaction"}</CardTitle>
            <CardDescription>
              For credit card purchases, choose Debit and select the card.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!canCreate && !editing ? (
              <p className="text-sm text-[var(--muted)]">
                Add an active <Link href="/accounts" className="text-[var(--primary)] underline">financial account</Link> and{" "}
                <Link href="/categories" className="text-[var(--primary)] underline">category/subcategory</Link> first.
              </p>
            ) : (
              <form action={saveTransaction} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                <IdempotencyInput />
                {editing && <input type="hidden" name="id" value={editing.id} />}
                {editing && <input type="hidden" name="version" value={editing.version} />}

                <label className="field">
                  Direction
                  <select name="type" defaultValue={editing?.type ?? "DEBIT"}>
                    <option value="DEBIT">Debit (− Outflow / Expense / SIP)</option>
                    {editing?.source !== "RECURRING_PAYMENT" && (
                      <option value="CREDIT">Credit (+ Inflow / Income)</option>
                    )}
                  </select>
                </label>

                <label className="field">
                  Amount (INR)
                  <input
                    name="amount"
                    inputMode="decimal"
                    required
                    pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                    defaultValue={editing ? editing.amount.toFixed(2) : ""}
                    placeholder="0.00"
                  />
                </label>

                <label className="field">
                  Financial Account
                  <select name="accountId" defaultValue={editing?.accountId ?? ""} required>
                    <option value="">Select account</option>
                    {accounts
                      .filter(a => !a.archivedAt || a.id === editing?.accountId)
                      .map(a => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.type.toLowerCase().replace("_", " ")})
                        </option>
                      ))}
                  </select>
                </label>

                <label className="field">
                  Category &amp; Subcategory
                  <select name="subcategoryId" defaultValue={editing?.subcategoryId ?? ""} required>
                    <option value="">Select subcategory</option>
                    {categories
                      .filter(c => !c.archivedAt || c.id === editing?.categoryId)
                      .map(cat => (
                        <optgroup
                          key={cat.id}
                          label={`${cat.name} (${cat.direction.toLowerCase()}${cat.requiresFundName ? ", fund req." : ""})`}
                        >
                          {cat.subcategories
                            .filter(s => !s.archivedAt || s.id === editing?.subcategoryId)
                            .map(sub => (
                              <option key={sub.id} value={sub.id}>
                                {sub.name}
                              </option>
                            ))}
                        </optgroup>
                      ))}
                  </select>
                </label>

                <label className="field">
                  Transaction Date
                  <input
                    name="date"
                    type="date"
                    required
                    defaultValue={
                      editing ? formatLocalDate(editing.transactionDate, timezone) : todayStr
                    }
                  />
                </label>

                <label className="field">
                  Description (optional)
                  <input
                    name="description"
                    maxLength={500}
                    defaultValue={editing?.description ?? ""}
                    placeholder="Merchant, note, or reference"
                  />
                </label>

                <label className="field">
                  Fund / Instrument Name (if Investment)
                  <input
                    name="fundName"
                    maxLength={150}
                    defaultValue={editing?.fundName ?? ""}
                    placeholder="e.g. Parag Parikh Flexi Cap"
                  />
                </label>

                <label className="inline-flex items-center gap-2 text-xs text-[var(--muted)] cursor-pointer pb-2">
                  <input
                    type="checkbox"
                    name="isRefund"
                    defaultChecked={editing?.classification === "EXPENSE_REFUND"}
                    className="min-h-0 h-4 w-4"
                  />
                  Mark Credit as Expense Refund (reduces recognised spending)
                </label>

                <div className="flex items-center gap-2 lg:col-span-4 justify-end">
                  <Button type="submit" className="min-w-[160px]">
                    {editing ? "Save Changes" : "Add Transaction"}
                  </Button>
                  {editing && (
                    <Button asChild variant="secondary">
                      <Link href="/transactions">Cancel</Link>
                    </Button>
                  )}
                </div>
              </form>
            )}
          </CardContent>
        </Card>

        {activeAccounts.length >= 2 && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ArrowLeftRight className="h-4 w-4 text-[var(--primary)]" />
                {editingTransfer ? "Edit Internal Transfer" : "Transfer Between Accounts"}
              </CardTitle>
              <CardDescription>
                Move money between accounts or repay a credit card.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form action={saveTransferAction} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
                <IdempotencyInput />
                <input type="hidden" name="returnTo" value="/transactions" />
                {editingTransfer && <input type="hidden" name="id" value={editingTransfer.id} />}
                {editingTransfer && <input type="hidden" name="version" value={editingTransfer.version} />}

                <label className="field">
                  From Account
                  <select
                    name="sourceAccountId"
                    required
                    defaultValue={editingTransfer?.sourceAccountId ?? query.from ?? ""}
                  >
                    <option value="">Select source</option>
                    {accounts
                      .filter(a => !a.archivedAt || a.id === editingTransfer?.sourceAccountId)
                      .map(a => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </select>
                </label>

                <label className="field">
                  To Account
                  <select
                    name="destinationAccountId"
                    required
                    defaultValue={editingTransfer?.destinationAccountId ?? ""}
                  >
                    <option value="">Select destination</option>
                    {accounts
                      .filter(a => !a.archivedAt || a.id === editingTransfer?.destinationAccountId)
                      .map(a => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.type.toLowerCase().replace("_", " ")})
                        </option>
                      ))}
                  </select>
                </label>

                <label className="field">
                  Amount (INR)
                  <input
                    name="amount"
                    inputMode="decimal"
                    required
                    pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                    defaultValue={editingTransfer ? editingTransfer.amount.toFixed(2) : ""}
                    placeholder="10000.00"
                  />
                </label>

                <label className="field">
                  Transfer Date
                  <input
                    name="date"
                    type="date"
                    required
                    defaultValue={
                      editingTransfer ? formatLocalDate(editingTransfer.transferDate, timezone) : todayStr
                    }
                  />
                </label>

                <label className="field">
                  Description (optional)
                  <input
                    name="description"
                    maxLength={500}
                    defaultValue={editingTransfer?.description ?? ""}
                    placeholder="Monthly fund allocation"
                  />
                </label>

                <div className="flex items-center gap-2">
                  <Button type="submit" className="flex-1">
                    {editingTransfer ? "Save Transfer" : "Record Transfer"}
                  </Button>
                  {editingTransfer && (
                    <Button asChild variant="secondary">
                      <Link href="/transactions">Cancel</Link>
                    </Button>
                  )}
                </div>
              </form>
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
        />
    </>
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Transactions &amp; Audit Ledger</h1>
          <p className="text-sm text-[var(--muted)] mt-1">
            Record debits, credits, transfers, and search your ledger.
          </p>
        </div>
        <Button asChild variant="secondary" size="sm">
          <a href="/api/export" download>
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </a>
        </Button>
      </div>

      <StatusBanner saved={query.saved} error={query.error} />

      <Suspense
        fallback={
          <div className="space-y-6">
            <FormCardSkeleton fields={4} />
            <Card>
              <CardContent className="pt-5">
                <LedgerTableSkeleton rows={8} />
              </CardContent>
            </Card>
          </div>
        }
      >
        <TransactionsWorkspace userId={ctx.userId} timezone={ctx.timezone} query={query} />
      </Suspense>
    </div>
  )
}
