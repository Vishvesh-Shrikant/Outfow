import { Suspense } from "react"
import Link from "next/link"
import { FinancialAccountType } from "@prisma/client"
import { AlertTriangle, Archive, ArchiveRestore, Edit3, Plus, RefreshCw } from "lucide-react"
import { AlertTriangle, Archive, ArchiveRestore, Edit3, Plus, RefreshCw } from "lucide-react"
import { archiveAccount, rebuildAccountBalancesAction, saveAccount } from "@/app/actions"
import { IdempotencyInput } from "@/components/idempotency-input"
import { StatusBanner } from "@/components/status-banner"
import { Money } from "@/components/ui/money"
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
  Section,
  SectionHeader,
  Skeleton,
} from "@/components/ui/primitives"
import { ListRowsSkeleton } from "@/components/ui/skeletons"
import { Money } from "@/components/ui/money"
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
  Section,
  SectionHeader,
  Skeleton,
} from "@/components/ui/primitives"
import { ListRowsSkeleton } from "@/components/ui/skeletons"
import { getLiquidAndLiabilityTotals, listAccountsWithCashFlow } from "@/lib/services/accounts.service"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { formatLocalDate, localDateStartUtc, localMonthKey, localToday, monthStartStr } from "@/lib/timezone"

const REGULAR_ACCOUNT_TYPE_LABELS: Record<Exclude<FinancialAccountType, "CREDIT_CARD">, string> = {
  SAVINGS: "Savings",
  CURRENT: "Current",
  SAVINGS: "Savings",
  CURRENT: "Current",
  CASH: "Cash",
  WALLET: "Wallet",
  INVESTMENT: "Investment",
  WALLET: "Wallet",
  INVESTMENT: "Investment",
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
  const dueSavings = activeSavings.filter(
    sav =>
      !(sav.lastReconciledAt !== null && sav.lastReconciledAt >= monthStartUtc) ||
      !(sav.openingBalanceDate !== null && sav.openingBalanceDate >= monthStartUtc)
  )
  const dueSavings = activeSavings.filter(
    sav =>
      !(sav.lastReconciledAt !== null && sav.lastReconciledAt >= monthStartUtc) ||
      !(sav.openingBalanceDate !== null && sav.openingBalanceDate >= monthStartUtc)
  )

  return (
    <div className="space-y-10 outflow-reveal">
      {/* Headline Cash Balance */}
      <div className="rounded-[12px] bg-[var(--surface)] p-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[13px] font-medium text-[var(--text-secondary)] m-0">Cash balance</p>
          <Money
            value={totals.totalLiquidBalance}
            odometer
            className="text-3xl sm:text-4xl font-semibold tracking-tight mt-1.5 block"
          />
          <p className="text-xs text-[var(--muted)] mt-1 mb-0">
            Across active liquid accounts
          </p>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <div className="text-right">
            <span className="text-xs text-[var(--muted)] block">Credit cards</span>
            <Money
              value={totals.totalCreditCardOutstanding}
              tone={Number(totals.totalCreditCardOutstanding) > 0 ? "debit" : "neutral"}
              className="font-medium"
            />
          </div>
          <Link
            href="/credit-cards"
            className="text-[13px] text-[var(--text-secondary)] hover:text-[var(--text)] no-underline"
          >
            Cards →
          </Link>
        </div>
      </div>

      {/* Monthly Reconciliation Reminder (only if due) */}
      {dueSavings.length > 0 && (
        <Section>
          <SectionHeader
            title={`Reconcile for ${curMonth}`}
            subtitle="Verify savings balances on the 1st of each month."
          />
          <ul className="divide-y divide-[var(--border)]">
            {dueSavings.map(sav => (
              <li
                key={sav.id}
                className="min-h-[48px] py-2.5 flex items-center justify-between gap-3"
              >
                <span className="text-sm font-medium text-[var(--text)]">{sav.name}</span>
                <Button asChild size="sm" variant="secondary">
                  <Link href={`/accounts/${sav.id}`}>Reconcile →</Link>
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* Bank Accounts Plain List (48px rows, row click opens transactions) */}
      <Section>
        <SectionHeader
          title="Bank & cash accounts"
          subtitle="Select an account to view its transactions."
        />
        {accounts.length === 0 ? (
          <EmptyState message="No accounts yet. Add one below." />
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {accounts.map(acc => {
              const isArchived = Boolean(acc.archivedAt)
              const typeLabel =
                REGULAR_ACCOUNT_TYPE_LABELS[acc.type as Exclude<FinancialAccountType, "CREDIT_CARD">] ??
                acc.type
              const meta = [
                typeLabel,
                acc.institutionName,
                acc.lastFourDigits ? `•••• ${acc.lastFourDigits}` : null,
                acc.lastReconciledAt
                  ? `Reconciled ${formatLocalDate(acc.lastReconciledAt, timezone)}`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")

              return (
                <li
                  key={acc.id}
                  className={`group min-h-[48px] py-3 px-2 -mx-2 rounded-[8px] flex flex-wrap items-center justify-between gap-3 hover:bg-[var(--hover-bg)] ${
                    isArchived ? "opacity-55" : ""
                  }`}
                >
                  <Link
                    href={`/transactions?account=${acc.id}`}
                    className="min-w-0 flex-1 no-underline"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-[var(--text)] truncate">
                        {acc.name}
                      </span>
                      {!acc.isBalanceInitialized && <Badge tone="delta">Uninitialised</Badge>}
                      {acc.isNegativeAsset && (
                        <Badge tone="debit">
                          <AlertTriangle className="h-3 w-3" />
                          Negative
                        </Badge>
                      )}
                      {isArchived && <Badge tone="neutral">Archived</Badge>}
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-[var(--text)] truncate">
                        {acc.name}
                      </span>
                      {!acc.isBalanceInitialized && <Badge tone="delta">Uninitialised</Badge>}
                      {acc.isNegativeAsset && (
                        <Badge tone="debit">
                          <AlertTriangle className="h-3 w-3" />
                          Negative
                        </Badge>
                      )}
                      {isArchived && <Badge tone="neutral">Archived</Badge>}
                    </div>
                    <span className="text-xs text-[var(--muted)] block mt-0.5 truncate">
                      {meta}
                    </span>
                  </Link>

                  <div className="flex w-full sm:w-auto items-center justify-between sm:justify-end gap-4 shrink-0">
                    <Money
                      value={acc.presentBalance}
                      tone={acc.isNegativeAsset ? "debit" : "neutral"}
                      odometer
                      className="text-sm font-medium"
                    />
                    <div className="flex items-center gap-1 text-xs">
                      <Link
                        href={`/accounts/${acc.id}`}
                        className="px-2 py-1 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--surface-elevated)] no-underline"
                      >
                        Details
                      </Link>
                      <Link
                        href={`/accounts?edit=${acc.id}#account-form`}
                        aria-label={`Edit ${acc.name}`}
                        className="p-1.5 rounded-[6px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-elevated)]"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </Link>
                      <form action={archiveAccount}>
                        <input type="hidden" name="id" value={acc.id} />
                        <input type="hidden" name="restore" value={isArchived ? "1" : "0"} />
                        <button
                          type="submit"
                          aria-label={isArchived ? `Restore ${acc.name}` : `Archive ${acc.name}`}
                          className="p-1.5 rounded-[6px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-elevated)] bg-transparent border-0"
                        >
                          {isArchived ? (
                            <ArchiveRestore className="h-3.5 w-3.5" />
                          ) : (
                            <Archive className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </form>
                    </div>
                      <form action={archiveAccount}>
                        <input type="hidden" name="id" value={acc.id} />
                        <input type="hidden" name="restore" value={isArchived ? "1" : "0"} />
                        <button
                          type="submit"
                          aria-label={isArchived ? `Restore ${acc.name}` : `Archive ${acc.name}`}
                          className="p-1.5 rounded-[6px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-elevated)] bg-transparent border-0"
                        >
                          {isArchived ? (
                            <ArchiveRestore className="h-3.5 w-3.5" />
                          ) : (
                            <Archive className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </form>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
                </li>
              )
            })}
          </ul>
        )}
      </Section>

      {/* Add / Edit Account Form */}
      <Card id="account-form">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Plus className="h-4 w-4 text-[var(--primary)]" />
            {editing ? `Edit ${editing.name}` : "Add account"}
          </CardTitle>
          <CardDescription>
            Optional last 4 digits only. Never enter passwords or PINs.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={saveAccount} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <IdempotencyInput />
            {editing && <input type="hidden" name="id" value={editing.id} />}
            <label className="field">
              Account name
              <input
                name="name"
                required
                maxLength={100}
                defaultValue={editing?.name ?? ""}
                placeholder="e.g. HDFC Savings"
              />
            </label>
            <label className="field">
              Type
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
                placeholder="e.g. HDFC Bank"
              />
            </label>
            <label className="field">
              Last 4 digits (optional)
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
                  Opening balance (optional)
                  <input name="openingBalance" inputMode="decimal" placeholder="0.00" />
                </label>
                <label className="field">
                  Opening date
                  <input name="openingBalanceDate" type="date" defaultValue={todayStr} />
                </label>
              </>
            )}
            <label className="inline-flex items-center gap-2 text-[13px] text-[var(--text-secondary)] cursor-pointer pb-2.5">
              <input
                type="checkbox"
                name="isLiquid"
                defaultChecked={editing ? editing.isLiquid : true}
              />
              Include in cash balance
            </label>
            <div className="flex items-center gap-2">
              <Button type="submit" className="flex-1">
                {editing ? "Save changes" : "Add account"}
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
    </div>
      </Section>

      {/* Add / Edit Account Form */}
      <Card id="account-form">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Plus className="h-4 w-4 text-[var(--primary)]" />
            {editing ? `Edit ${editing.name}` : "Add account"}
          </CardTitle>
          <CardDescription>
            Optional last 4 digits only. Never enter passwords or PINs.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={saveAccount} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <IdempotencyInput />
            {editing && <input type="hidden" name="id" value={editing.id} />}
            <label className="field">
              Account name
              <input
                name="name"
                required
                maxLength={100}
                defaultValue={editing?.name ?? ""}
                placeholder="e.g. HDFC Savings"
              />
            </label>
            <label className="field">
              Type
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
                placeholder="e.g. HDFC Bank"
              />
            </label>
            <label className="field">
              Last 4 digits (optional)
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
                  Opening balance (optional)
                  <input name="openingBalance" inputMode="decimal" placeholder="0.00" />
                </label>
                <label className="field">
                  Opening date
                  <input name="openingBalanceDate" type="date" defaultValue={todayStr} />
                </label>
              </>
            )}
            <label className="inline-flex items-center gap-2 text-[13px] text-[var(--text-secondary)] cursor-pointer pb-2.5">
              <input
                type="checkbox"
                name="isLiquid"
                defaultChecked={editing ? editing.isLiquid : true}
              />
              Include in cash balance
            </label>
            <div className="flex items-center gap-2">
              <Button type="submit" className="flex-1">
                {editing ? "Save changes" : "Add account"}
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
    </div>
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
    <div className="space-y-8">
      <PageHeader
        title="Accounts"
        subtitle="Manage bank, cash, wallet, and investment accounts."
        actions={
          <form action={rebuildAccountBalancesAction}>
            <Button type="submit" variant="secondary" size="sm">
              <RefreshCw className="h-3.5 w-3.5" />
              Rebuild balances
            </Button>
          </form>
        }
      />
    <div className="space-y-8">
      <PageHeader
        title="Accounts"
        subtitle="Manage bank, cash, wallet, and investment accounts."
        actions={
          <form action={rebuildAccountBalancesAction}>
            <Button type="submit" variant="secondary" size="sm">
              <RefreshCw className="h-3.5 w-3.5" />
              Rebuild balances
            </Button>
          </form>
        }
      />

      <StatusBanner saved={query.saved} error={query.error} />

      <Suspense
        fallback={
          <div className="space-y-8">
            <Skeleton className="h-28 w-full rounded-[12px]" />
            <ListRowsSkeleton rows={5} />
          <div className="space-y-8">
            <Skeleton className="h-28 w-full rounded-[12px]" />
            <ListRowsSkeleton rows={5} />
          </div>
        }
      >
        <AccountsContent userId={ctx.userId} timezone={ctx.timezone} query={query} />
      </Suspense>
    </div>
  )
}
