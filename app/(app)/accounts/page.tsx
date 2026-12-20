import { Suspense } from "react"
import Link from "next/link"
import { FinancialAccountType } from "@prisma/client"
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeftRight,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Landmark,
  RefreshCw,
  Scale,
} from "lucide-react"
import { archiveAccount, rebuildAccountBalancesAction, saveAccount } from "@/app/actions"
import { IdempotencyInput } from "@/components/idempotency-input"
import { StatusBanner } from "@/components/status-banner"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import { FormCardSkeleton, ListCardSkeleton, MetricGridSkeleton } from "@/components/ui/skeletons"
import { getLiquidAndLiabilityTotals, listAccountsWithCashFlow } from "@/lib/services/accounts.service"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { formatLocalDate, localDateStartUtc, localMonthKey, localToday, monthStartStr } from "@/lib/timezone"
import { formatINR } from "@/lib/utils"

const REGULAR_ACCOUNT_TYPE_LABELS: Record<Exclude<FinancialAccountType, "CREDIT_CARD">, string> = {
  SAVINGS: "Savings Account",
  CURRENT: "Current Account",
  CASH: "Cash",
  WALLET: "Digital Wallet",
  INVESTMENT: "Investment Account",
}

async function AccountsContent({
  userId,
  timezone,
  query,
}: {
  userId: string
  timezone: string
  query: Record<string, string | undefined>
}) {
  const [allAccounts, totals] = await Promise.all([
    listAccountsWithCashFlow(userId),
    getLiquidAndLiabilityTotals(userId),
  ])
  const accounts = allAccounts.filter(a => a.type !== "CREDIT_CARD")
  const editing = query.edit ? accounts.find(a => a.id === query.edit) ?? null : null
  const todayStr = localToday(timezone)
  const curMonth = localMonthKey(timezone)
  const monthStartUtc = localDateStartUtc(monthStartStr(curMonth), timezone)
  const activeSavings = accounts.filter(a => a.type === "SAVINGS" && !a.archivedAt)

  return (
    <>

        {activeSavings.length > 0 && (
          <Card className="border-[var(--primary)]/35 bg-[var(--surface-elevated)]/60">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <CardTitle className="text-sm font-semibold">
                  Permanent Monthly Reminder · 1st of Every Month (Savings Accounts)
                </CardTitle>
              </div>
              <CardDescription>
                Verify each savings account&apos;s monthly opening balance and reconcile against your bank statement for {curMonth}.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {activeSavings.map(sav => {
                const reconciledThisMonth =
                  sav.lastReconciledAt !== null && sav.lastReconciledAt >= monthStartUtc
                const openingUpdatedThisMonth =
                  sav.openingBalanceDate !== null && sav.openingBalanceDate >= monthStartUtc
                const upToDate = reconciledThisMonth && openingUpdatedThisMonth
                return (
                  <div
                    key={sav.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[var(--text)] m-0 truncate">{sav.name}</p>
                      <p className="text-[var(--muted)] m-0 mt-0.5 tabular-nums">
                        {upToDate
                          ? `Verified & reconciled for ${curMonth}`
                          : `Action due: Update ${curMonth} opening balance & reconcile`}
                      </p>
                    </div>
                    <Button asChild size="sm" variant={upToDate ? "secondary" : "default"}>
                      <Link href={`/accounts/${sav.id}`}>
                        {upToDate ? "Review" : "Update & Reconcile →"}
                      </Link>
                    </Button>
                  </div>
                )
              })}
            </CardContent>
          </Card>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Cash balance</CardDescription>
              <CardTitle className="text-xl font-bold tabular-nums text-[var(--credit)]">
                {formatINR(totals.totalLiquidBalance)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-[var(--muted)]">
              Across active liquid accounts
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Credit Card Outstanding</CardDescription>
              <CardTitle className="text-xl font-bold tabular-nums text-[var(--debit)]">
                {formatINR(totals.totalCreditCardOutstanding)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-[var(--muted)]">
              <Link href="/credit-cards" className="text-[var(--primary)] hover:underline">
                Manage credit cards →
              </Link>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{editing ? `Edit Account: ${editing.name}` : "Add Financial Account"}</CardTitle>
            <CardDescription>
              Optional last 4 digits only. Never enter passwords, PINs, or CVVs.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form action={saveAccount} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <IdempotencyInput />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <label className="field">
                Account Name
                <input
                  name="name"
                  required
                  maxLength={100}
                  defaultValue={editing?.name ?? ""}
                  placeholder="e.g. HDFC Savings"
                />
              </label>
              <label className="field">
                Account Type
                <select name="type" defaultValue={editing?.type ?? "SAVINGS"}>
                  {Object.entries(REGULAR_ACCOUNT_TYPE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Institution (optional)
                <input
                  name="institutionName"
                  maxLength={100}
                  defaultValue={editing?.institutionName ?? ""}
                  placeholder="e.g. HDFC Bank, Zerodha"
                />
              </label>
                <label className="field">
                  Last 4 Digits (optional)
                  <input
                    name="lastFourDigits"
                    maxLength={4}
                    pattern="[0-9]{4}"
                    inputMode="numeric"
                    defaultValue={editing?.lastFourDigits ?? ""}
                    placeholder="4821"
                  />
                </label>
                {!editing && (
                  <>
                    <label className="field">
                      Opening Balance (optional)
                      <input
                        name="openingBalance"
                        inputMode="decimal"
                        placeholder="0.00"
                      />
                    </label>
                    <label className="field">
                      Opening Balance Date
                      <input
                        name="openingBalanceDate"
                        type="date"
                        defaultValue={todayStr}
                      />
                    </label>
                  </>
                )}
                <label className="inline-flex items-center gap-2 text-xs text-[var(--muted)] cursor-pointer pb-2">
                  <input
                    type="checkbox"
                    name="isLiquid"
                    defaultChecked={editing ? editing.isLiquid : true}
                    className="min-h-0 h-4 w-4"
                  />
                  Include in Liquid Balance
                </label>
                <div className="flex items-center gap-2">
                <Button type="submit" className="flex-1">
                  {editing ? "Save Changes" : "Add Account"}
                </Button>
                {editing && (
                  <Button asChild variant="secondary">
                    <Link href="/accounts">Cancel</Link>
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        {accounts.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center">
              <Landmark className="h-9 w-9 mx-auto text-[var(--muted)] mb-3" />
              <p className="text-sm font-medium">No financial accounts yet</p>
              <p className="text-xs text-[var(--muted)] mt-1">
                Create at least one account above before logging transactions or recurring payments.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {accounts.map(acc => {
              const isArchived = Boolean(acc.archivedAt)
              return (
                <Card key={acc.id} className={isArchived ? "opacity-70" : ""}>
                  <CardHeader className="flex flex-row items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <CardTitle>{acc.name}</CardTitle>
                        {!acc.isBalanceInitialized && (
                          <Badge tone="delta">Uninitialised</Badge>
                        )}
                        {isArchived && <Badge tone="debit">Archived</Badge>}
                      </div>
                      <CardDescription className="mt-1">
                        {[
                          REGULAR_ACCOUNT_TYPE_LABELS[acc.type as Exclude<FinancialAccountType, "CREDIT_CARD">] ?? acc.type,
                          acc.institutionName,
                          acc.lastFourDigits ? `•••• ${acc.lastFourDigits}` : null,
                          !acc.isLiquid ? "Non-liquid" : null,
                          acc.currency,
                          `${acc._count.transactions} posted txns`,
                          acc.lastReconciledAt
                            ? `Reconciled ${formatLocalDate(acc.lastReconciledAt, timezone)}`
                            : "Not reconciled yet",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </CardDescription>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <span className="text-[11px] text-[var(--muted)] block">
                        {acc.type === "CREDIT_CARD" ? "Ledger Balance" : "Recorded Balance"}
                      </span>
                      <strong
                        className={`text-lg font-bold ${
                          acc.isNegativeAsset ? "text-[var(--debit)]" : "text-[var(--text)]"
                        }`}
                      >
                        {formatINR(acc.presentBalance)}
                      </strong>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {acc.isNegativeAsset && (
                      <div className="flex items-center gap-2 rounded-lg border border-[var(--debit)]/40 bg-[var(--debit-bg)] px-3 py-2 text-xs text-[var(--debit)]">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        <span>Recorded asset balance is negative. Verify opening balance or missing credits.</span>
                      </div>
                    )}
                    <div className="grid grid-cols-3 gap-2 rounded-lg bg-[var(--surface-elevated)] p-3 text-xs tabular-nums">
                      <div>
                        <span className="text-[var(--muted)] block">Recorded Credits</span>
                        <strong className="text-[var(--credit)] text-sm">
                          {formatINR(acc.recordedCredits)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[var(--muted)] block">Recorded Debits</span>
                        <strong className="text-[var(--debit)] text-sm">
                          {formatINR(acc.recordedDebits)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[var(--muted)] block">Recorded Flow Δ</span>
                        <strong className="text-sm">
                          {formatINR(acc.recordedDelta, { signed: true })}
                        </strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button asChild size="sm">
                        <Link href={`/accounts/${acc.id}`}>
                          <Scale className="h-3.5 w-3.5" />
                          Details &amp; Reconcile
                        </Link>
                      </Button>
                      <Button asChild variant="secondary" size="sm">
                        <Link href={`/transactions?from=${acc.id}`}>
                          <ArrowLeftRight className="h-3.5 w-3.5" />
                          Transfer
                        </Link>
                      </Button>
                      <Button asChild variant="secondary" size="sm">
                        <Link href={`/transactions?account=${acc.id}`}>
                          <ExternalLink className="h-3.5 w-3.5" />
                          Transactions
                        </Link>
                      </Button>
                      <Button asChild variant="secondary" size="sm">
                        <Link href={`/analytics?account=${acc.id}`}>Analytics</Link>
                      </Button>
                      <Button asChild variant="ghost" size="sm">
                        <Link href={`/accounts?edit=${acc.id}`}>
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </Link>
                      </Button>
                      <form action={archiveAccount} className="ml-auto">
                        <input type="hidden" name="id" value={acc.id} />
                        <input type="hidden" name="restore" value={isArchived ? "1" : "0"} />
                        <Button type="submit" variant="ghost" size="sm">
                          {isArchived ? (
                            <>
                              <ArchiveRestore className="h-3.5 w-3.5" />
                              Restore
                            </>
                          ) : (
                            <>
                              <Archive className="h-3.5 w-3.5" />
                              Archive
                            </>
                          )}
                        </Button>
                      </form>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        )}
      </>
  )
}

export default async function AccountsPage({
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
          <h1 className="text-2xl font-bold tracking-tight">Financial Accounts &amp; Balances</h1>
          <p className="text-sm text-[var(--muted)] mt-1">
            Manage bank, cash, wallet, and investment accounts.
          </p>
        </div>
        <form action={rebuildAccountBalancesAction}>
          <Button type="submit" variant="secondary" size="sm">
            <RefreshCw className="h-3.5 w-3.5" />
            Rebuild Derived Balances
          </Button>
        </form>
      </div>

      <StatusBanner saved={query.saved} error={query.error} />

      <Suspense
        fallback={
          <div className="space-y-6">
            <MetricGridSkeleton count={2} />
            <FormCardSkeleton fields={4} />
            <ListCardSkeleton rows={4} />
          </div>
        }
      >
        <AccountsContent userId={ctx.userId} timezone={ctx.timezone} query={query} />
      </Suspense>
    </div>
  )
}
