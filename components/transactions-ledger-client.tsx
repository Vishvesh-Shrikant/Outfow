"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowLeftRight, Filter, MoreHorizontal, Search } from "lucide-react"
import {
  voidTransactionOptimisticAction,
  voidTransferOptimisticAction,
} from "@/app/actions"
import { IdempotencyInput } from "@/components/idempotency-input"
import { emitToast } from "@/components/status-banner"
import { CustomSelect } from "@/components/ui/custom-select"
import { HoldToConfirmButton } from "@/components/ui/hold-to-confirm-button"
import { Money } from "@/components/ui/money"
import { Badge, Button, EmptyState, Toggle } from "@/components/ui/primitives"
import { LedgerTableSkeleton } from "@/components/ui/skeletons"
import { formatShortDueDate } from "@/lib/utils"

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
  _optimistic?: boolean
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

const ledgerCache = new Map<string, { items: LedgerRowDto[]; nextCursor: string | null }>()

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

function formatDateGroupHeader(isoDate: string, todayStr: string, yesterdayStr: string): string {
  if (isoDate === todayStr) return "Today"
  if (isoDate === yesterdayStr) return "Yesterday"
  return formatShortDueDate(isoDate)
}

function RowActionsMenu({
  row,
  preservedFilterQuery,
  onOptimisticVoid,
}: {
  row: LedgerRowDto
  preservedFilterQuery: Record<string, string>
  onOptimisticVoid: (row: LedgerRowDto, formData: FormData, isTransfer: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const [voiding, setVoiding] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const isVoided = Boolean(row.voidedAt)
  const isTransfer = row.source === "TRANSFER" && Boolean(row.transferId)

  useEffect(() => {
    if (!open) return
    function onPointerDown(e: PointerEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false)
        setVoiding(false)
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false)
        setVoiding(false)
      }
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        aria-label="Row actions"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="inline-flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-[8px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)] opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>

      {open && (
        <div className="absolute right-0 top-[calc(100%+4px)] z-40 w-60 max-w-[calc(100vw-2rem)] rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] p-1.5 text-xs">
          {!voiding ? (
            <div className="space-y-0.5">
              <Link
                href={{
                  pathname: "/transactions",
                  query: { ...preservedFilterQuery, inspect: row.id },
                }}
                onClick={() => setOpen(false)}
                className="block rounded-[8px] px-2.5 py-2 text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)] no-underline"
              >
                Inspect history
              </Link>

              {!isVoided && isTransfer && row.transferId && (
                <>
                  <Link
                    href={`/transactions?editTransfer=${row.transferId}`}
                    onClick={() => setOpen(false)}
                    className="block rounded-[8px] px-2.5 py-2 text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)] no-underline"
                  >
                    Edit transfer
                  </Link>
                  <button
                    type="button"
                    onClick={() => setVoiding(true)}
                    className="block w-full text-left rounded-[8px] px-2.5 py-2 text-[var(--debit)] hover:bg-[var(--hover-bg)]"
                  >
                    Void transfer
                  </button>
                </>
              )}

              {!isVoided && !isTransfer && row.source !== "RECONCILIATION_ADJUSTMENT" && (
                <>
                  <Link
                    href={`/transactions?edit=${row.id}`}
                    onClick={() => setOpen(false)}
                    className="block rounded-[8px] px-2.5 py-2 text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)] no-underline"
                  >
                    Edit
                  </Link>
                  <button
                    type="button"
                    onClick={() => setVoiding(true)}
                    className="block w-full text-left rounded-[8px] px-2.5 py-2 text-[var(--debit)] hover:bg-[var(--hover-bg)]"
                  >
                    Void
                  </button>
                </>
              )}
            </div>
          ) : (
            <form
              onSubmit={e => {
                e.preventDefault()
                const fd = new FormData(e.currentTarget)
                setOpen(false)
                setVoiding(false)
                onOptimisticVoid(row, fd, isTransfer)
              }}
              className="p-2 space-y-2.5"
            >
              <IdempotencyInput />
              <input type="hidden" name="id" value={isTransfer ? row.transferId! : row.id} />
              {!isTransfer && <input type="hidden" name="version" value={row.version} />}
              <label className="field">
                Void reason
                <input
                  name="reason"
                  required
                  maxLength={300}
                  placeholder="Duplicate or wrong entry"
                  className="!h-9 text-xs"
                />
              </label>
              {!isTransfer && row.source === "RECURRING_PAYMENT" && (
                <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    name="reopenOccurrence"
                    value="1"
                    defaultChecked
                  />
                  Reopen recurring bill
                </label>
              )}
              <div className="flex items-center gap-1.5">
                <HoldToConfirmButton
                  variant="destructive"
                  size="sm"
                  holdingLabel="Holding…"
                  confirmedLabel="Voided"
                  className="flex-1 w-full"
                >
                  Hold to void
                </HoldToConfirmButton>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setVoiding(false)}
                >
                  Back
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  )
}

export function TransactionsLedgerClient({
  accounts,
  categories,
  initialFilters,
  todayStr,
  yesterdayStr,
  addTrigger,
}: {
  accounts: Array<{ id: string; name: string }>
  categories: Array<{
    id: string
    name: string
    subcategories: Array<{ id: string; name: string }>
  }>
  initialFilters: LedgerFilterState
  todayStr: string
  yesterdayStr: string
  addTrigger?: React.ReactNode
}) {
  const initialCacheKey = buildSearchParams(initialFilters).toString()
  const cachedInitial = ledgerCache.get(initialCacheKey)

  const countActiveFilters = (f: LedgerFilterState) =>
    [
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
  const router = useRouter()
  const abortRef = useRef<AbortController | null>(null)
  const liveSearchTimerRef = useRef<number | null>(null)
  const didMountRef = useRef(false)
  const rollbackSnapshotRef = useRef<LedgerRowDto[] | null>(null)
  const activeFiltersRef = useRef(activeFilters)
  activeFiltersRef.current = activeFilters

  const fetchLedger = useCallback(
    async (targetFilters: LedgerFilterState, cursor?: string | null, append = false) => {
      if (!append) {
        abortRef.current?.abort()
        abortRef.current = new AbortController()
      }
      const signal = !append ? abortRef.current?.signal : undefined

      const sp = buildSearchParams(targetFilters, cursor)
      const cacheKey = sp.toString()
      const hasCached = !append && !cursor && ledgerCache.has(cacheKey)

      if (append) {
        setLoadingMore(true)
      } else if (!hasCached) {
        setLoading(true)
      } else {
        const cached = ledgerCache.get(cacheKey)
        if (cached) {
          setItems(cached.items)
          setNextCursor(cached.nextCursor)
        }
      }
      setError(null)
      try {
        const res = await fetch(`/api/transactions?${cacheKey}`, {
          cache: "no-store",
          signal,
        })
        if (!res.ok) throw new Error("Could not load transactions.")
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
        if (err instanceof DOMException && err.name === "AbortError") return
        if (!hasCached) {
          setError(err instanceof Error ? err.message : "Failed to load transactions.")
        }
      } finally {
        // Ignore aborted older requests so loading skeleton stays visible until the latest request finishes
        if (append) {
          setLoadingMore(false)
        } else if (!signal || abortRef.current?.signal === signal) {
          setLoading(false)
        }
      }
    },
    []
  )

  useEffect(() => {
    fetchLedger(initialFilters, null, false)
  }, [fetchLedger, initialFilters])

  // Optimistic create/edit/revert & cache invalidation listeners
  useEffect(() => {
    function onOptimisticUpsert(e: Event) {
      const detail = (e as CustomEvent<{ row: LedgerRowDto; isEdit: boolean }>).detail
      if (!detail?.row) return
      setItems(prev => {
        rollbackSnapshotRef.current = prev
        if (detail.isEdit) {
          return prev.map(item => (item.id === detail.row.id ? detail.row : item))
        }
        return [detail.row, ...prev]
      })
    }

    function onOptimisticRevert() {
      if (rollbackSnapshotRef.current) {
        setItems(rollbackSnapshotRef.current)
        rollbackSnapshotRef.current = null
      }
    }

    function onInvalidate() {
      rollbackSnapshotRef.current = null
      ledgerCache.clear()
      fetchLedger(activeFiltersRef.current, null, false)
    }

    window.addEventListener("outflow:ledger-optimistic-upsert", onOptimisticUpsert)
    window.addEventListener("outflow:ledger-optimistic-revert", onOptimisticRevert)
    window.addEventListener("outflow:ledger-invalidate", onInvalidate)
    return () => {
      window.removeEventListener("outflow:ledger-optimistic-upsert", onOptimisticUpsert)
      window.removeEventListener("outflow:ledger-optimistic-revert", onOptimisticRevert)
      window.removeEventListener("outflow:ledger-invalidate", onInvalidate)
    }
  }, [fetchLedger])

  async function handleOptimisticVoid(row: LedgerRowDto, fd: FormData, isTransfer: boolean) {
    const snapshot = items
    setItems(prev => {
      if (activeFiltersRef.current.includeVoided) {
        return prev.map(item =>
          item.id === row.id || (isTransfer && row.transferId && item.transferId === row.transferId)
            ? { ...item, voidedAt: new Date().toISOString() }
            : item
        )
      }
      return prev.filter(
        item =>
          item.id !== row.id && !(isTransfer && row.transferId && item.transferId === row.transferId)
      )
    })

    try {
      const res = isTransfer
        ? await voidTransferOptimisticAction(fd)
        : await voidTransactionOptimisticAction(fd)
      if (res.ok) {
        ledgerCache.clear()
        window.dispatchEvent(new CustomEvent("outflow:ledger-invalidate"))
        router.refresh()
        emitToast(res.message, false)
      } else {
        setItems(snapshot)
        emitToast(res.error, true)
      }
    } catch (err) {
      setItems(snapshot)
      emitToast(err instanceof Error ? err.message : "Could not void entry.", true)
    }
  }

  // Live search: filter on every character typed with a brief debounce
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true
      return
    }
    if (liveSearchTimerRef.current) window.clearTimeout(liveSearchTimerRef.current)
    liveSearchTimerRef.current = window.setTimeout(() => {
      const nextFilters: LedgerFilterState = { ...activeFilters, q: filters.q }
      setActiveFilters(nextFilters)
      const qs = buildSearchParams(nextFilters).toString()
      window.history.replaceState(null, "", qs ? `/transactions?${qs}` : "/transactions")
      fetchLedger(nextFilters, null, false)
    }, 180)
    return () => {
      if (liveSearchTimerRef.current) window.clearTimeout(liveSearchTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.q])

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
  const hideAccountName = Boolean(activeFilters.account)

  // Group rows under date headers (preserving order)
  const grouped: Array<{ date: string; rows: LedgerRowDto[] }> = []
  for (const row of items) {
    const last = grouped[grouped.length - 1]
    if (last && last.date === row.formattedDate) {
      last.rows.push(row)
    } else {
      grouped.push({ date: row.formattedDate, rows: [row] })
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Row: Search + Filter button + Primary Add button */}
      <form
        onSubmit={applyFilters}
        className="flex flex-col sm:flex-row sm:items-center gap-2"
      >
        <div className="relative w-full sm:flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--muted)]"
          />
          <input
            name="q"
            type="search"
            value={filters.q}
            onChange={e => setFilters(prev => ({ ...prev, q: e.target.value }))}
            placeholder="Search merchants, notes, or funds…"
            className="!pl-9"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setFiltersOpen(o => !o)}
            aria-expanded={filtersOpen}
            className={activeFilterCount > 0 ? "border-[var(--primary)] text-[var(--text)]" : ""}
          >
            <Filter className="h-3.5 w-3.5" />
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
          </Button>

          {(activeFilterCount > 0 || activeFilters.q.trim()) && (
            <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
              Reset
            </Button>
          )}

          <div className="ml-auto sm:ml-0">{addTrigger}</div>
        </div>
      </form>

      {/* Expandable Filter Panel (merged cleanly above the ledger list) */}
      {filtersOpen && (
        <form
          onSubmit={applyFilters}
          className="rounded-[12px] bg-[var(--surface)] p-5 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="field">
              <span className="text-[13px] font-medium text-[var(--text-secondary)]">Type</span>
              <CustomSelect
                value={filters.type}
                onValueChange={v => setFilters(prev => ({ ...prev, type: v }))}
                options={[
                  { value: "", label: "All types" },
                  { value: "DEBIT", label: "Expense / Investment" },
                  { value: "CREDIT", label: "Income" },
                ]}
              />
            </div>

            <div className="field">
              <span className="text-[13px] font-medium text-[var(--text-secondary)]">Account</span>
              <CustomSelect
                value={filters.account}
                onValueChange={v => setFilters(prev => ({ ...prev, account: v }))}
                options={[
                  { value: "", label: "All accounts" },
                  ...accounts.map(a => ({ value: a.id, label: a.name })),
                ]}
              />
            </div>

            <div className="field">
              <span className="text-[13px] font-medium text-[var(--text-secondary)]">Category</span>
              <CustomSelect
                value={filters.category}
                onValueChange={v => setFilters(prev => ({ ...prev, category: v }))}
                options={[
                  { value: "", label: "All categories" },
                  ...categories.map(c => ({ value: c.id, label: c.name })),
                ]}
              />
            </div>

            <div className="field">
              <span className="text-[13px] font-medium text-[var(--text-secondary)]">Sort</span>
              <CustomSelect
                value={filters.sort}
                onValueChange={v => setFilters(prev => ({ ...prev, sort: v }))}
                options={[
                  { value: "newest", label: "Newest first" },
                  { value: "oldest", label: "Oldest first" },
                  { value: "highest", label: "Highest amount" },
                  { value: "lowest", label: "Lowest amount" },
                ]}
              />
            </div>

            <label className="field">
              From date
              <input
                name="startDate"
                type="date"
                value={filters.startDate}
                onChange={e => setFilters(prev => ({ ...prev, startDate: e.target.value }))}
              />
            </label>

            <label className="field">
              To date
              <input
                name="endDate"
                type="date"
                value={filters.endDate}
                onChange={e => setFilters(prev => ({ ...prev, endDate: e.target.value }))}
              />
            </label>

            <label className="field">
              Min amount (₹)
              <input
                name="minAmount"
                inputMode="decimal"
                value={filters.minAmount}
                onChange={e => setFilters(prev => ({ ...prev, minAmount: e.target.value }))}
                placeholder="0"
              />
            </label>

            <label className="field">
              Max amount (₹)
              <input
                name="maxAmount"
                inputMode="decimal"
                value={filters.maxAmount}
                onChange={e => setFilters(prev => ({ ...prev, maxAmount: e.target.value }))}
                placeholder="Any"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border)]">
            <Toggle
              checked={filters.includeVoided}
              onCheckedChange={checked =>
                setFilters(prev => ({ ...prev, includeVoided: checked }))
              }
              label="Include voided entries"
            />

            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
                Reset
              </Button>
              <Button type="submit" size="sm" disabled={loading}>
                Apply filters
              </Button>
            </div>
          </div>
        </form>
      )}

      {/* Date-grouped Transaction List */}
      {loading ? (
        <LedgerTableSkeleton rows={8} />
      ) : error ? (
        <p className="py-8 text-center text-sm text-[var(--debit)]">{error}</p>
      ) : items.length === 0 ? (
        <EmptyState
          message="No transactions match your filters."
          action={
            activeFilterCount > 0 || activeFilters.q.trim() ? (
              <Button type="button" variant="secondary" size="sm" onClick={resetFilters}>
                Reset filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-6">
          {grouped.map(group => (
            <div key={group.date}>
              <div className="sticky top-14 z-10 bg-[var(--bg)]/95 backdrop-blur-xs py-2 border-b border-[var(--border)]">
                <h3 className="text-xs font-medium uppercase tracking-wide text-[var(--muted)] m-0">
                  {formatDateGroupHeader(group.date, todayStr, yesterdayStr)}
                </h3>
              </div>

              <ul className="divide-y divide-[var(--border)]">
                {group.rows.map(row => {
                  const isVoided = Boolean(row.voidedAt)
                  const isTransfer = row.source === "TRANSFER" && Boolean(row.transferId)
                  const title = row.description || row.fundName || row.subcategory.name
                  const metaParts = [
                    `${row.category.name} · ${row.subcategory.name}`,
                    !hideAccountName ? row.account.name : null,
                    row.transferPeerAccountName
                      ? row.type === "DEBIT"
                        ? `To ${row.transferPeerAccountName}`
                        : `From ${row.transferPeerAccountName}`
                      : null,
                  ].filter(Boolean)

                  return (
                    <li
                      key={row.id}
                      className={`group min-h-[48px] py-2.5 px-2 -mx-2 rounded-[8px] flex items-center justify-between gap-3 hover:bg-[var(--hover-bg)] ${
                        isVoided ? "opacity-50" : row._optimistic ? "opacity-75" : ""
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          {isTransfer && (
                            <ArrowLeftRight
                              className="h-3.5 w-3.5 text-[var(--muted)] shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span
                            className={`text-sm font-medium text-[var(--text)] truncate ${
                              isVoided ? "line-through" : ""
                            }`}
                          >
                            {title}
                          </span>
                          {isVoided && <Badge tone="neutral">Voided</Badge>}
                        </div>
                        <span className="text-xs text-[var(--muted)] block mt-0.5 truncate">
                          {metaParts.join(" · ")}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Money
                          value={row.type === "CREDIT" ? row.amount : `-${row.amount}`}
                          signed={!isTransfer}
                          tone={
                            isVoided || isTransfer
                              ? "neutral"
                              : row.type === "CREDIT"
                                ? "credit"
                                : "debit"
                          }
                          className={`text-sm font-medium ${isVoided ? "line-through" : ""}`}
                        />
                        <RowActionsMenu
                          row={row}
                          preservedFilterQuery={preservedFilterQuery}
                          onOptimisticVoid={handleOptimisticVoid}
                        />
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}

          {nextCursor && (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={loadingMore}
                onClick={() => fetchLedger(activeFilters, nextCursor, true)}
              >
                {loadingMore ? "Loading…" : "Load more"}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
