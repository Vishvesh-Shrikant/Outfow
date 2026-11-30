import Link from "next/link"
import { FinancialAccountType } from "@prisma/client"
import { Archive, ArchiveRestore, Edit3, ExternalLink, Landmark } from "lucide-react"
import { archiveAccount, saveAccount } from "@/app/actions"
import { IdempotencyInput } from "@/components/idempotency-input"
import { StatusBanner } from "@/components/status-banner"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import { listAccountsWithCashFlow } from "@/lib/services/accounts.service"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { formatINR } from "@/lib/utils"

const ACCOUNT_TYPE_LABELS: Record<FinancialAccountType, string> = {
  SAVINGS: "Savings Account",
  CURRENT: "Current Account",
  CASH: "Cash",
  WALLET: "Digital Wallet",
  INVESTMENT: "Investment Account",
}

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams
  const accounts = await listAccountsWithCashFlow(ctx.userId)
  const editing = query.edit ? accounts.find(a => a.id === query.edit) ?? null : null

  return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Financial Accounts</h1>
            <p className="text-sm text-[var(--muted)] mt-1">
              Manage savings, current, cash, wallet, and investment accounts. Figures reflect recorded cash flow, not live bank balances.
            </p>
          </div>
        </div>

        <StatusBanner saved={query.saved} error={query.error} />

        <Card>
          <CardHeader>
            <CardTitle>{editing ? `Edit Account: ${editing.name}` : "Add Financial Account"}</CardTitle>
            <CardDescription>
              Never enter banking passwords, PINs, CVVs, or full card numbers — only optional last 4 digits for visual identification.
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
                  {Object.entries(ACCOUNT_TYPE_LABELS).map(([value, label]) => (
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
                        <Badge tone={isArchived ? "neutral" : "primary"}>
                          {ACCOUNT_TYPE_LABELS[acc.type]}
                        </Badge>
                        {isArchived && <Badge tone="debit">Archived</Badge>}
                      </div>
                      <CardDescription className="mt-1">
                        {[
                          acc.institutionName,
                          acc.lastFourDigits ? `•••• ${acc.lastFourDigits}` : null,
                          acc.currency,
                          `${acc._count.transactions} posted txns`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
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
      </div>
  )
}
