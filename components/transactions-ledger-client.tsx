"use client"

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Ban, Edit3, Eye, Filter } from "lucide-react"
import { voidTransaction, voidTransferAction } from "@/app/actions"
import { IdempotencyInput } from "@/components/idempotency-input"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import { LedgerTableSkeleton } from "@/components/ui/skeletons"
import { formatINR } from "@/lib/utils"

const ledgerCache = new Map<string, { items: LedgerRowDto[]; nextCursor: string | null }>()

export interface LedgerFilterState {
  q: string
  type: string
  account: string
  category: string
  subcategory: string
  startDate: string
  endDate: string
  minAmount: string
  maxAmount: string
  source: string
  sort: string
  includeVoided: boolean
}

export interface LedgerRowDto {
  id: string
  version: number
  type: "DEBIT" | "CREDIT"
  source: "MANUAL" | "RECURRING_PAYMENT" | "TRANSFER" | "RECONCILIATION_ADJUSTMENT"
  classification: string
  amount: string
  description: string | null
  fundName: string | null
  formattedDate: string
  voidedAt: string | null
  account: { id: string; name: string }
  category: { id: string; name: string; color: string | null; excludeFromCashFlow: boolean }
  subcategory: { id: string; name: string }
  transferId: string | null
  transferPeerAccountName: string | null
}

const EMPTY_FILTERS: LedgerFilterState = {
  q: "",
  type: "",
  account: "",
  category: "",
  subcategory: "",
  startDate: "",
  endDate: "",
  minAmount: "",
  maxAmount: "",
  source: "",
  sort: "newest",
  includeVoided: false,
}

function buildSearchParams(filters: LedgerFilterState, cursor?: string | null): URLSearchParams {
  const sp = new URLSearchParams()
  if (filters.q.trim()) sp.set("q", filters.q.trim())
  if (filters.type) sp.set("type", filters.type)
  if (filters.account) sp.set("account", filters.account)
  if (filters.category) sp.set("category", filters.category)
  if (filters.subcategory) sp.set("subcategory", filters.subcategory)
  if (filters.startDate) sp.set("startDate", filters.startDate)
  if (filters.endDate) sp.set("endDate", filters.endDate)
  if (filters.minAmount.trim()) sp.set("minAmount", filters.minAmount.trim())
  if (filters.maxAmount.trim()) sp.set("maxAmount", filters.maxAmount.trim())
  if (filters.source) sp.set("source", filters.source)
  if (filters.sort && filters.sort !== "newest") sp.set("sort", filters.sort)
  if (filters.includeVoided) sp.set("includeVoided", "1")
  if (cursor) sp.set("cursor", cursor)
  return sp
}

export function TransactionsLedgerClient({
  accounts,
  categories,
  initialFilters,
}: {
  accounts: Array<{ id: string; name: string }>
  categories: Array<{
    id: string
    name: string
    subcategories: Array<{ id: string; name: string }>
  }>
  initialFilters: LedgerFilterState
}) {
  const initialCacheKey = buildSearchParams(initialFilters).toString()
  const cachedInitial = ledgerCache.get(initialCacheKey)

  const countActiveFilters = (f: LedgerFilterState) =>
    [
      f.q.trim(),
      f.type,
      f.account,
      f.category,
      f.subcategory,
      f.startDate,
      f.endDate,
      f.minAmount.trim(),
      f.maxAmount.trim(),
      f.source,
      f.sort !== "newest" ? f.sort : "",
      f.includeVoided ? "1" : "",
    ].filter(Boolean).length

  const [filters, setFilters] = useState<LedgerFilterState>(initialFilters)
  const [activeFilters, setActiveFilters] = useState<LedgerFilterState>(initialFilters)
  const [filtersOpen, setFiltersOpen] = useState(() => countActiveFilters(initialFilters) > 0)
  const [items, setItems] = useState<LedgerRowDto[]>(cachedInitial?.items ?? [])
  const [nextCursor, setNextCursor] = useState<string | null>(cachedInitial?.nextCursor ?? null)
  const [loading, setLoading] = useState(!cachedInitial)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const activeFilterCount = countActiveFilters(activeFilters)

  const fetchLedger = useCallback(
    async (targetFilters: LedgerFilterState, cursor?: string | null, append = false) => {
      const sp = buildSearchParams(targetFilters, cursor)
      const cacheKey = sp.toString()
      const hasCached = !append && !cursor && ledgerCache.has(cacheKey)

      if (append) {
        setLoadingMore(true)
      } else if (!hasCached) {
        setLoading(true)
      }
      setError(null)
      try {
        const res = await fetch(`/api/transactions?${cacheKey}`, { cache: "no-store" })
        if (!res.ok) {
          throw new Error("Could not load ledger entries.")
        }
        const json = (await res.json()) as { items: LedgerRowDto[]; nextCursor: string | null }
        setItems(prev => {
          const next = append ? [...prev, ...json.items] : json.items
          if (!append && !cursor) {
            ledgerCache.set(cacheKey, { items: next, nextCursor: json.nextCursor })
          }
          return next
        })
        setNextCursor(json.nextCursor)
      } catch (err) {
        if (!hasCached) {
          setError(err instanceof Error ? err.message : "Failed to load transactions.")
        }
      } finally {
        setLoading(false)
        setLoadingMore(false)
      }
    },
    []
  )

  // Lazy load initial ledger entries after page shell renders
  useEffect(() => {
    fetchLedger(initialFilters, null, false)
  }, [fetchLedger, initialFilters])

  function applyFilters(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setActiveFilters(filters)
    const sp = buildSearchParams(filters)
    const qs = sp.toString()
    window.history.replaceState(null, "", qs ? `/transactions?${qs}` : "/transactions")
    fetchLedger(filters, null, false)
  }

  function resetFilters() {
    setFilters(EMPTY_FILTERS)
    setActiveFilters(EMPTY_FILTERS)
    window.history.replaceState(null, "", "/transactions")
    fetchLedger(EMPTY_FILTERS, null, false)
  }

  const preservedFilterQuery = Object.fromEntries(buildSearchParams(activeFilters).entries())

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Ledger Entries</CardTitle>
          <CardDescription>
            {loading
              ? "Loading transactions..."
              : `Showing ${items.length} transaction${items.length === 1 ? "" : "s"}${
                  activeFilterCount > 0 ? ` · ${activeFilterCount} filter${activeFilterCount === 1 ? "" : "s"} active` : ""
                }.`}
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {activeFilterCount > 0 && (
            <Button type="button" variant="ghost" size="sm" onClick={resetFilters} disabled={loading}>
              Reset
            </Button>
          )}
          <Button
            type="button"
            variant={filtersOpen || activeFilterCount > 0 ? "default" : "secondary"}
            size="sm"
            onClick={() => setFiltersOpen(prev => !prev)}
            aria-expanded={filtersOpen}
          >
            <Filter className="h-3.5 w-3.5" />
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {filtersOpen && (
          <form onSubmit={applyFilters} className="space-y-3 pb-4 border-b border-[var(--border)]">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <label className="field">
                Search Description / Fund
                <input
                  name="q"
                  type="search"
                  value={filters.q}
                  onChange={e => setFilters(prev => ({ ...prev, q: e.target.value }))}
                  placeholder="Keywords..."
                />
              </label>

              <label className="field">
                Direction
                <select
                  name="type"
                  value={filters.type}
                  onChange={e => setFilters(prev => ({ ...prev, type: e.target.value }))}
                >
                  <option value="">All directions</option>
                  <option value="DEBIT">Debit (−)</option>
                  <option value="CREDIT">Credit (+)</option>
                </select>
              </label>

              <label className="field">
                Account
                <select
                  name="account"
                  value={filters.account}
                  onChange={e => setFilters(prev => ({ ...prev, account: e.target.value }))}
                >
                  <option value="">All accounts</option>
                  {accounts.map(a => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                Category
                <select
                  name="category"
                  value={filters.category}
                  onChange={e => setFilters(prev => ({ ...prev, category: e.target.value }))}
                >
                  <option value="">All categories</option>
                  {categories.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                Subcategory
                <select
                  name="subcategory"
                  value={filters.subcategory}
                  onChange={e => setFilters(prev => ({ ...prev, subcategory: e.target.value }))}
                >
                  <option value="">All subcategories</option>
                  {categories.map(c => (
                    <optgroup key={c.id} label={c.name}>
                      {c.subcategories.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
              <label className="field">
                From Date
                <input
                  name="startDate"
                  type="date"
                  value={filters.startDate}
                  onChange={e => setFilters(prev => ({ ...prev, startDate: e.target.value }))}
                />
              </label>
              <label className="field">
                To Date
                <input
                  name="endDate"
                  type="date"
                  value={filters.endDate}
                  onChange={e => setFilters(prev => ({ ...prev, endDate: e.target.value }))}
                />
              </label>
              <label className="field">
                Min Amount (₹)
                <input
                  name="minAmount"
                  inputMode="decimal"
                  value={filters.minAmount}
                  onChange={e => setFilters(prev => ({ ...prev, minAmount: e.target.value }))}
                  placeholder="0"
                />
              </label>
              <label className="field">
                Max Amount (₹)
                <input
                  name="maxAmount"
                  inputMode="decimal"
                  value={filters.maxAmount}
                  onChange={e => setFilters(prev => ({ ...prev, maxAmount: e.target.value }))}
                  placeholder="Any"
                />
              </label>
              <label className="field">
                Source
                <select
                  name="source"
                  value={filters.source}
                  onChange={e => setFilters(prev => ({ ...prev, source: e.target.value }))}
                >
                  <option value="">All sources</option>
                  <option value="MANUAL">Manual entry</option>
                  <option value="RECURRING_PAYMENT">Recurring confirmation</option>
                  <option value="TRANSFER">Internal transfer / repayment</option>
                  <option value="RECONCILIATION_ADJUSTMENT">Balance adjustment</option>
                </select>
              </label>
              <label className="field">
                Sort Order
                <select
                  name="sort"
                  value={filters.sort}
                  onChange={e => setFilters(prev => ({ ...prev, sort: e.target.value }))}
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="highest">Highest amount</option>
                  <option value="lowest">Lowest amount</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--muted)] cursor-pointer">
                <input
                  type="checkbox"
                  name="includeVoided"
                  checked={filters.includeVoided}
                  onChange={e => setFilters(prev => ({ ...prev, includeVoided: e.target.checked }))}
                  className="min-h-0 h-4 w-4"
                />
                Include voided entries in ledger view
              </label>

              <div className="flex items-center gap-2">
                <Button type="submit" size="sm" disabled={loading}>
                  {loading ? "Loading..." : "Apply Filters"}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={resetFilters} disabled={loading}>
                  Reset
                </Button>
              </div>
            </div>
          </form>
        )}

        {loading ? (
            <LedgerTableSkeleton rows={8} />
          ) : error ? (
            <p className="py-8 text-center text-sm text-[var(--debit)]">{error}</p>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-sm text-[var(--muted)]">
              No transactions match the selected filters.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted)]">
                    <th className="py-2.5 pr-3">Date</th>
                    <th className="py-2.5 px-3">Details</th>
                    <th className="py-2.5 px-3">Account</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    <th className="py-2.5 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {items.map(row => {
                    const isVoided = Boolean(row.voidedAt)
                    const isTransfer = row.source === "TRANSFER" && Boolean(row.transferId)
                    return (
                      <tr key={row.id} className={isVoided ? "opacity-55" : ""}>
                        <td className="py-3 pr-3 whitespace-nowrap tabular-nums text-xs">
                          {row.formattedDate}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2 flex-wrap">
                            {isTransfer && (
                              <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--primary)] shrink-0" aria-hidden="true" />
                            )}
                            <span className={isVoided ? "line-through font-medium" : "font-medium"}>
                              {row.description || row.fundName || row.subcategory.name}
                            </span>
                            {row.source === "RECURRING_PAYMENT" && (
                              <Badge tone="primary">Recurring</Badge>
                            )}
                            {row.classification === "CREDIT_CARD_REPAYMENT" && (
                              <Badge tone="delta">Card Repayment</Badge>
                            )}
                            {row.classification === "INTERNAL_TRANSFER" && (
                              <Badge tone="delta">Transfer</Badge>
                            )}
                            {row.classification === "BALANCE_ADJUSTMENT" && (
                              <Badge tone="neutral">Adjustment</Badge>
                            )}
                            {row.classification === "EXPENSE_REFUND" && (
                              <Badge tone="credit">Refund</Badge>
                            )}
                            {isVoided && <Badge tone="neutral">Voided</Badge>}
                          </div>
                          {row.transferPeerAccountName && (
                            <span className="text-xs text-[var(--muted)] block">
                              {row.type === "DEBIT" ? `To: ${row.transferPeerAccountName}` : `From: ${row.transferPeerAccountName}`}
                            </span>
                          )}
                          {row.fundName && row.description && (
                            <span className="text-xs text-[var(--muted)] block">
                              Fund: {row.fundName}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-xs text-[var(--muted)] whitespace-nowrap">
                          {row.account.name}
                        </td>
                        <td className="py-3 px-3 text-xs whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              aria-hidden="true"
                              className="inline-block h-2 w-2 rounded-full"
                              style={{ backgroundColor: row.category.color || "#6366F1" }}
                            />
                            {row.category.name} / {row.subcategory.name}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums font-semibold">
                          <span
                            className={
                              isVoided
                                ? "line-through text-[var(--muted)]"
                                : row.type === "CREDIT"
                                  ? "text-[var(--credit)] inline-flex items-center gap-1"
                                  : "text-[var(--debit)] inline-flex items-center gap-1"
                            }
                          >
                            {row.type === "CREDIT" ? (
                              <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {row.type === "CREDIT" ? "+" : "−"}
                            {formatINR(row.amount)}
                          </span>
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <Link
                              href={{
                                pathname: "/transactions",
                                query: { ...preservedFilterQuery, inspect: row.id },
                              }}
                              className="text-xs text-[var(--muted)] hover:text-[var(--text)] inline-flex items-center gap-1 no-underline"
                              title="View audit trail"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Audit
                            </Link>

                            {!isVoided && isTransfer && row.transferId && (
                              <>
                                <Link
                                  href={`/transactions?editTransfer=${row.transferId}`}
                                  className="text-xs text-[var(--primary)] hover:underline inline-flex items-center gap-1"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                  Edit Transfer
                                </Link>
                                <details className="relative inline-block text-left">
                                  <summary className="text-xs text-[var(--debit)] cursor-pointer inline-flex items-center gap-1 list-none">
                                    <Ban className="h-3.5 w-3.5" />
                                    Void Transfer
                                  </summary>
                                  <form
                                    action={voidTransferAction}
                                    className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3 space-y-2 w-64 shadow-lg"
                                  >
                                    <IdempotencyInput />
                                    <input type="hidden" name="id" value={row.transferId} />
                                    <label className="field text-left">
                                      Void reason (voids both legs)
                                      <input
                                        name="reason"
                                        required
                                        maxLength={300}
                                        placeholder="Duplicate or wrong transfer"
                                        className="h-8 text-xs"
                                      />
                                    </label>
                                    <Button type="submit" variant="destructive" size="sm" className="w-full">
                                      Confirm Void Transfer
                                    </Button>
                                  </form>
                                </details>
                              </>
                            )}

                            {!isVoided && !isTransfer && row.source !== "RECONCILIATION_ADJUSTMENT" && (
                              <>
                                <Link
                                  href={`/transactions?edit=${row.id}`}
                                  className="text-xs text-[var(--primary)] hover:underline inline-flex items-center gap-1"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                  Edit
                                </Link>

                                <details className="relative inline-block text-left">
                                  <summary className="text-xs text-[var(--debit)] cursor-pointer inline-flex items-center gap-1 list-none">
                                    <Ban className="h-3.5 w-3.5" />
                                    Void
                                  </summary>
                                  <form
                                    action={voidTransaction}
                                    className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3 space-y-2 w-64 shadow-lg"
                                  >
                                    <IdempotencyInput />
                                    <input type="hidden" name="id" value={row.id} />
                                    <input type="hidden" name="version" value={row.version} />
                                    <label className="field text-left">
                                      Void reason
                                      <input
                                        name="reason"
                                        required
                                        maxLength={300}
                                        placeholder="Duplicate or wrong entry"
                                        className="h-8 text-xs"
                                      />
                                    </label>
                                    {row.source === "RECURRING_PAYMENT" && (
                                      <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted)] cursor-pointer text-left">
                                        <input
                                          type="checkbox"
                                          name="reopenOccurrence"
                                          value="1"
                                          defaultChecked
                                          className="min-h-0 h-3.5 w-3.5"
                                        />
                                        Reopen linked payment occurrence
                                      </label>
                                    )}
                                    <Button type="submit" variant="destructive" size="sm" className="w-full">
                                      Confirm Void
                                    </Button>
                                  </form>
                                </details>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {!loading && nextCursor && (
            <div className="mt-4 flex justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={loadingMore}
                onClick={() => fetchLedger(activeFilters, nextCursor, true)}
              >
                {loadingMore ? "Loading more..." : "Load More →"}
              </Button>
            </div>
          )}
      </CardContent>
    </Card>
  )
}
