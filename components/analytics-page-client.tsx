"use client"

import Link from "next/link"
import { useCallback, useState } from "react"
import {
  CategoryOverviewChartCard,
  MultiCategoryTrendChart,
} from "@/components/charts/financial-charts"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import { ChartCardSkeleton, LedgerTableSkeleton } from "@/components/ui/skeletons"
import type {
  AnalyticsPreset,
  CategoryBreakdownItem,
} from "@/lib/services/analytics.service"
import { formatINR, type ComparisonMetric } from "@/lib/utils"

const analyticsCache = new Map<string, CategoryAnalyticsPayload>()

export interface CategoryAnalyticsPayload {
  range: {
    preset: AnalyticsPreset
    startDateStr: string
    endDateStr: string
  }
  data: {
    debits: { totalExact: string; items: CategoryBreakdownItem[] }
    credits: { totalExact: string; items: CategoryBreakdownItem[] }
    monthlyCategoryTrends: Array<Record<string, string | number>>
    topDebitCategories: Array<{ id: string; name: string; color: string }>
  }
}

function ComparisonDelta({ metric }: { metric: ComparisonMetric }) {
  if (metric.note === "zero_baseline") {
    return <span className="text-[var(--muted)]">—</span>
  }

  const diffNum = Number(metric.absoluteDiff)
  const isLess = diffNum < 0
  const isMore = diffNum > 0
  const pctNum = metric.percentChange !== null ? Math.abs(Number(metric.percentChange)) : null

  if (isLess) {
    return (
      <span className="inline-flex items-center justify-end gap-1 text-[var(--credit)] font-medium">
        <span>↓ {formatINR(Math.abs(diffNum))}</span>
        {pctNum !== null && <span className="text-[11px]">(↓ {pctNum.toFixed(1)}%)</span>}
      </span>
    )
  }

  if (isMore) {
    return (
      <span className="inline-flex items-center justify-end gap-1 text-[var(--debit)] font-medium">
        <span>↑ {formatINR(diffNum)}</span>
        {pctNum !== null && <span className="text-[11px]">(↑ {pctNum.toFixed(1)}%)</span>}
      </span>
    )
  }

  return (
    <span className="inline-flex items-center justify-end gap-1 text-[var(--muted)]">
      <span>{formatINR(0)}</span>
      {pctNum !== null && <span className="text-[11px]">(0.0%)</span>}
    </span>
  )
}

export function AnalyticsPageClient({
  accounts,
  initialRange,
  initialAnalytics,
  initialAccountId = "",
}: {
  accounts: Array<{ id: string; name: string }>
  initialRange: {
    preset: AnalyticsPreset
    startDateStr: string
    endDateStr: string
  }
  initialAnalytics: CategoryAnalyticsPayload["data"]
  initialAccountId?: string
}) {
  const [preset, setPreset] = useState<AnalyticsPreset>(initialRange.preset)
  const [startDate, setStartDate] = useState(initialRange.startDateStr)
  const [endDate, setEndDate] = useState(initialRange.endDateStr)
  const [accountId, setAccountId] = useState(initialAccountId)

  const [range, setRange] = useState(initialRange)
  const [analytics, setAnalytics] = useState(initialAnalytics)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchAnalytics = useCallback(
    async (nextPreset: AnalyticsPreset, nextStart: string, nextEnd: string, nextAccountId: string) => {
      if (nextPreset === "CUSTOM" && (!nextStart || !nextEnd)) return
      const qs = new URLSearchParams({ scope: "categories", preset: nextPreset })
      if (nextPreset === "CUSTOM") {
        qs.set("startDate", nextStart)
        qs.set("endDate", nextEnd)
      }
      if (nextAccountId) qs.set("accountId", nextAccountId)
      const cacheKey = qs.toString()

      const cached = analyticsCache.get(cacheKey)
      if (cached) {
        setRange(cached.range)
        setAnalytics(cached.data)
      } else {
        setLoading(true)
      }
      setError(null)
      try {
        const res = await fetch(`/api/analytics?${cacheKey}`, { cache: "no-store" })
        if (!res.ok) throw new Error("Failed to refresh analytics.")
        const json = (await res.json()) as CategoryAnalyticsPayload
        analyticsCache.set(cacheKey, json)
        setRange(json.range)
        setAnalytics(json.data)

        const urlParams = new URLSearchParams()
        urlParams.set("period", nextPreset)
        if (nextPreset === "CUSTOM") {
          urlParams.set("startDate", nextStart)
          urlParams.set("endDate", nextEnd)
        }
        if (nextAccountId) urlParams.set("account", nextAccountId)
        window.history.replaceState(null, "", `/analytics?${urlParams.toString()}`)
      } catch (err) {
        if (!cached) {
          setError(err instanceof Error ? err.message : "Failed to load analytics.")
        }
      } finally {
        setLoading(false)
      }
    },
    []
  )

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    fetchAnalytics(preset, startDate, endDate, accountId)
  }

  function handlePresetQuickChange(nextPreset: AnalyticsPreset) {
    setPreset(nextPreset)
    if (nextPreset !== "CUSTOM") {
      fetchAnalytics(nextPreset, startDate, endDate, accountId)
    }
  }

  const chartKeySuffix = `${range.preset}-${range.startDateStr}-${range.endDateStr}-${accountId}`

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight">
            Category &amp; Subcategory Analytics
          </h1>
          <p className="text-sm text-[var(--muted)] mt-1">
            Category breakdown, trends, and month-over-month comparisons.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-2">
          <label className="field">
            Period
            <select
              name="period"
              value={preset}
              onChange={e => handlePresetQuickChange(e.target.value as AnalyticsPreset)}
            >
              <option value="LAST_3_MONTHS">Last 3 months</option>
              <option value="LAST_6_MONTHS">Last 6 months</option>
              <option value="LAST_12_MONTHS">Last 12 months</option>
              <option value="ALL_TIME">All time</option>
              <option value="CUSTOM">Custom range</option>
            </select>
          </label>
          {preset === "CUSTOM" && (
            <>
              <label className="field">
                Start Date
                <input
                  type="date"
                  value={startDate}
                  onChange={e => setStartDate(e.target.value)}
                />
              </label>
              <label className="field">
                End Date
                <input
                  type="date"
                  value={endDate}
                  onChange={e => setEndDate(e.target.value)}
                />
              </label>
            </>
          )}
          <label className="field">
            Account Filter
            <select
              name="account"
              value={accountId}
              onChange={e => {
                const nextAcc = e.target.value
                setAccountId(nextAcc)
                if (preset !== "CUSTOM") {
                  fetchAnalytics(preset, startDate, endDate, nextAcc)
                }
              }}
            >
              <option value="">All accounts</option>
              {accounts.map(a => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" size="sm" disabled={loading}>
            {loading ? "Updating..." : "Apply"}
          </Button>
        </form>
      </div>

      {error && (
        <p className="text-sm text-[var(--debit)] m-0">{error}</p>
      )}

      {loading ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ChartCardSkeleton height="h-56" />
            <ChartCardSkeleton height="h-56" />
          </div>
          <Card>
            <CardContent className="pt-5">
              <LedgerTableSkeleton rows={6} />
            </CardContent>
          </Card>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <CategoryOverviewChartCard
              key={`DEBIT-${chartKeySuffix}`}
              direction="DEBIT"
              initialPreset={range.preset}
              initialStart={range.startDateStr}
              initialEnd={range.endDateStr}
              initialTotalExact={analytics.debits.totalExact}
              initialItems={analytics.debits.items}
              accountId={accountId || undefined}
            />
            <CategoryOverviewChartCard
              key={`CREDIT-${chartKeySuffix}`}
              direction="CREDIT"
              initialPreset={range.preset}
              initialStart={range.startDateStr}
              initialEnd={range.endDateStr}
              initialTotalExact={analytics.credits.totalExact}
              initialItems={analytics.credits.items}
              accountId={accountId || undefined}
            />
          </div>

          <MultiCategoryTrendChart
            data={analytics.monthlyCategoryTrends}
            categories={analytics.topDebitCategories}
          />

          <Card>
            <CardHeader>
              <CardTitle>Category comparison</CardTitle>
              <CardDescription>
                {range.startDateStr} to {range.endDateStr}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {analytics.debits.items.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--muted)]">
                  No debit category data for the selected range.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-left text-[var(--muted)]">
                        <th className="py-2 pr-3">Category</th>
                        <th className="py-2 px-3 text-right">Period Total</th>
                        <th className="py-2 px-3 text-right">Share</th>
                        <th className="py-2 px-3 text-right">Curr Mo vs Prev Mo</th>
                        <th className="py-2 px-3 text-right">Curr Mo vs Prev 3M Avg</th>
                        <th className="py-2 pl-3">Subcategory Breakdown</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {analytics.debits.items.map(cat => (
                        <tr key={cat.categoryId}>
                          <td className="py-3 pr-3 font-semibold whitespace-nowrap">
                            <Link
                              href={`/transactions?category=${cat.categoryId}`}
                              className="inline-flex items-center gap-2 text-[var(--text)] hover:text-[var(--primary)] no-underline"
                            >
                              <span
                                aria-hidden="true"
                                className="h-2.5 w-2.5 rounded-full"
                                style={{ backgroundColor: cat.color }}
                              />
                              {cat.categoryName}
                            </Link>
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums font-semibold">
                            {formatINR(cat.amountExact)}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums">{cat.percentage}%</td>
                          <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                            <ComparisonDelta metric={cat.vsPrevMonth} />
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                            <ComparisonDelta metric={cat.vsPrev3Avg} />
                          </td>
                          <td className="py-3 pl-3">
                            <div className="flex flex-wrap gap-1.5">
                              {cat.subcategories.map(sub => (
                                <Link
                                  key={sub.subcategoryId}
                                  href={`/transactions?category=${cat.categoryId}&subcategory=${sub.subcategoryId}`}
                                  className="no-underline"
                                >
                                  <Badge tone="neutral">
                                    {sub.subcategoryName}: {formatINR(sub.amountExact)} ({sub.percentageOfCategory}%)
                                  </Badge>
                                </Link>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-[var(--border)] pt-3 text-xs text-[var(--muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-[var(--credit)]" />
                  Green is reduced cost compared to previous month.
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-[var(--debit)]" />
                  Red is increased cost compared to previous month.
                </span>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
