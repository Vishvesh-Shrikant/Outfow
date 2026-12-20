"use client"

import Link from "next/link"
import { useCallback, useState } from "react"
import {
  CategoryOverviewChartCard,
  MonthlyDeltaLineChartCard,
  MonthlyDeltaLineChartCard,
  MultiCategoryTrendChart,
} from "@/components/charts/financial-charts"
import { CustomSelect } from "@/components/ui/custom-select"
import { Money } from "@/components/ui/money"
import {
  Button,
  EmptyState,
  PageHeader,
  Section,
  SectionHeader,
  Skeleton,
} from "@/components/ui/primitives"
import { LedgerTableSkeleton } from "@/components/ui/skeletons"
import { CustomSelect } from "@/components/ui/custom-select"
import { Money } from "@/components/ui/money"
import {
  Button,
  EmptyState,
  PageHeader,
  Section,
  SectionHeader,
  Skeleton,
} from "@/components/ui/primitives"
import { LedgerTableSkeleton } from "@/components/ui/skeletons"
import type {
  AnalyticsPreset,
  CategoryBreakdownItem,
  MonthlySeriesPoint,
  MonthlySeriesPoint,
} from "@/lib/services/analytics.service"
import { formatINR, type ComparisonMetric } from "@/lib/utils"

export interface CashFlowDeltaPayload {
  series: MonthlySeriesPoint[]
  averageMonthlyDeltaNumber: number
  averageMonthlyDelta: string
}
export interface CashFlowDeltaPayload {
  series: MonthlySeriesPoint[]
  averageMonthlyDeltaNumber: number
  averageMonthlyDelta: string
}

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
  cashFlow?: CashFlowDeltaPayload
  cashFlow?: CashFlowDeltaPayload
}

const analyticsCache = new Map<string, CategoryAnalyticsPayload>()

const analyticsCache = new Map<string, CategoryAnalyticsPayload>()

function ComparisonDelta({ metric }: { metric: ComparisonMetric }) {
  if (metric.note === "zero_baseline") {
    return <span className="text-[var(--muted)]">—</span>
  }

  const diffNum = Number(metric.absoluteDiff)
  const pctNum = metric.percentChange !== null ? Math.abs(Number(metric.percentChange)) : null

  if (diffNum < 0) {
  if (diffNum < 0) {
    return (
      <span className="inline-flex items-center justify-end gap-1 text-[var(--credit)] font-medium">
        <span>↓ {formatINR(Math.abs(diffNum))}</span>
        {pctNum !== null && <span className="text-[11px]">({pctNum.toFixed(0)}%)</span>}
        {pctNum !== null && <span className="text-[11px]">({pctNum.toFixed(0)}%)</span>}
      </span>
    )
  }

  if (diffNum > 0) {
  if (diffNum > 0) {
    return (
      <span className="inline-flex items-center justify-end gap-1 text-[var(--debit)] font-medium">
        <span>↑ {formatINR(diffNum)}</span>
        {pctNum !== null && <span className="text-[11px]">({pctNum.toFixed(0)}%)</span>}
        {pctNum !== null && <span className="text-[11px]">({pctNum.toFixed(0)}%)</span>}
      </span>
    )
  }

  return <span className="text-[var(--muted)]">—</span>
}

const PRESETS: Array<{ value: AnalyticsPreset; label: string }> = [
  { value: "LAST_3_MONTHS", label: "3M" },
  { value: "LAST_6_MONTHS", label: "6M" },
  { value: "LAST_12_MONTHS", label: "12M" },
  { value: "ALL_TIME", label: "All" },
  { value: "CUSTOM", label: "Custom" },
]
  return <span className="text-[var(--muted)]">—</span>
}

const PRESETS: Array<{ value: AnalyticsPreset; label: string }> = [
  { value: "LAST_3_MONTHS", label: "3M" },
  { value: "LAST_6_MONTHS", label: "6M" },
  { value: "LAST_12_MONTHS", label: "12M" },
  { value: "ALL_TIME", label: "All" },
  { value: "CUSTOM", label: "Custom" },
]

export function AnalyticsPageClient({
  accounts,
  initialRange,
  initialAnalytics,
  initialCashFlow,
  initialCashFlow,
  initialAccountId = "",
}: {
  accounts: Array<{ id: string; name: string }>
  initialRange: {
    preset: AnalyticsPreset
    startDateStr: string
    endDateStr: string
  }
  initialAnalytics: CategoryAnalyticsPayload["data"]
  initialCashFlow: CashFlowDeltaPayload
  initialCashFlow: CashFlowDeltaPayload
  initialAccountId?: string
}) {
  const [preset, setPreset] = useState<AnalyticsPreset>(initialRange.preset)
  const [startDate, setStartDate] = useState(initialRange.startDateStr)
  const [endDate, setEndDate] = useState(initialRange.endDateStr)
  const [accountId, setAccountId] = useState(initialAccountId)

  const [range, setRange] = useState(initialRange)
  const [analytics, setAnalytics] = useState(initialAnalytics)
  const [cashFlow, setCashFlow] = useState<CashFlowDeltaPayload>(initialCashFlow)
  const [cashFlow, setCashFlow] = useState<CashFlowDeltaPayload>(initialCashFlow)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchAnalytics = useCallback(
    async (nextPreset: AnalyticsPreset, nextStart: string, nextEnd: string, nextAccountId: string) => {
      if (nextPreset === "CUSTOM" && (!nextStart || !nextEnd)) return
      const qs = new URLSearchParams({ scope: "insights", preset: nextPreset })
      const qs = new URLSearchParams({ scope: "insights", preset: nextPreset })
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
        if (cached.cashFlow) setCashFlow(cached.cashFlow)
        if (cached.cashFlow) setCashFlow(cached.cashFlow)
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
        if (json.cashFlow) setCashFlow(json.cashFlow)
        if (json.cashFlow) setCashFlow(json.cashFlow)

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

  function handlePresetSelect(nextPreset: AnalyticsPreset) {
  function handlePresetSelect(nextPreset: AnalyticsPreset) {
    setPreset(nextPreset)
    if (nextPreset !== "CUSTOM") {
      fetchAnalytics(nextPreset, startDate, endDate, accountId)
    }
  }

  return (
    <div className="space-y-10">
      <PageHeader
        title="Insights"
        subtitle={`${range.startDateStr} to ${range.endDateStr}`}
        actions={
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
            <div className="inline-flex items-center justify-between sm:justify-start rounded-[8px] bg-[var(--surface)] p-1 border border-[var(--border)] overflow-x-auto scrollbar-none">
              {PRESETS.map(p => {
                const active = preset === p.value
                return (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => handlePresetSelect(p.value)}
                    className={`rounded-[6px] px-2.5 py-1.5 sm:py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? "bg-[var(--surface-elevated)] text-[var(--text)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text)]"
                    }`}
                  >
                    {p.label}
                  </button>
                )
              })}
            </div>
    <div className="space-y-10">
      <PageHeader
        title="Insights"
        subtitle={`${range.startDateStr} to ${range.endDateStr}`}
        actions={
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
            <div className="inline-flex items-center justify-between sm:justify-start rounded-[8px] bg-[var(--surface)] p-1 border border-[var(--border)] overflow-x-auto scrollbar-none">
              {PRESETS.map(p => {
                const active = preset === p.value
                return (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => handlePresetSelect(p.value)}
                    className={`rounded-[6px] px-2.5 py-1.5 sm:py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? "bg-[var(--surface-elevated)] text-[var(--text)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text)]"
                    }`}
                  >
                    {p.label}
                  </button>
                )
              })}
            </div>

            <div className="w-full sm:w-44">
              <CustomSelect
                value={accountId}
                onValueChange={nextAcc => {
                  setAccountId(nextAcc)
                  if (preset !== "CUSTOM") {
                    fetchAnalytics(preset, startDate, endDate, nextAcc)
                  }
                }}
                options={[
                  { value: "", label: "All accounts" },
                  ...accounts.map(a => ({ value: a.id, label: a.name })),
                ]}
              />
            </div>
          </div>
        }
      />

      {preset === "CUSTOM" && (
        <form
          onSubmit={e => {
            e.preventDefault()
            fetchAnalytics("CUSTOM", startDate, endDate, accountId)
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <label className="field flex-1 sm:flex-none sm:w-44">
            Start date
            <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} />
          </label>
          <label className="field flex-1 sm:flex-none sm:w-44">
            End date
            <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} />
            <div className="w-full sm:w-44">
              <CustomSelect
                value={accountId}
                onValueChange={nextAcc => {
                  setAccountId(nextAcc)
                  if (preset !== "CUSTOM") {
                    fetchAnalytics(preset, startDate, endDate, nextAcc)
                  }
                }}
                options={[
                  { value: "", label: "All accounts" },
                  ...accounts.map(a => ({ value: a.id, label: a.name })),
                ]}
              />
            </div>
          </div>
        }
      />

      {preset === "CUSTOM" && (
        <form
          onSubmit={e => {
            e.preventDefault()
            fetchAnalytics("CUSTOM", startDate, endDate, accountId)
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <label className="field flex-1 sm:flex-none sm:w-44">
            Start date
            <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} />
          </label>
          <label className="field flex-1 sm:flex-none sm:w-44">
            End date
            <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} />
          </label>
          <Button type="submit" size="sm" disabled={loading}>
            Apply
            Apply
          </Button>
        </form>
      )}

      {error && <p className="text-sm text-[var(--debit)] m-0">{error}</p>}

      {error && <p className="text-sm text-[var(--debit)] m-0">{error}</p>}

      {loading ? (
        <div className="space-y-8">
          <Skeleton className="h-64 w-full" />
          <LedgerTableSkeleton rows={6} />
        <div className="space-y-8">
          <Skeleton className="h-64 w-full" />
          <LedgerTableSkeleton rows={6} />
        </div>
      ) : (
        <div className="space-y-10 outflow-reveal">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
            <CategoryOverviewChartCard
              direction="DEBIT"
              initialTotalExact={analytics.debits.totalExact}
              initialItems={analytics.debits.items}
            />
            <CategoryOverviewChartCard
              direction="CREDIT"
              initialTotalExact={analytics.credits.totalExact}
              initialItems={analytics.credits.items}
            />
          </div>

          <MonthlyDeltaLineChartCard
            initialSeries={cashFlow.series}
            initialAverageNumber={cashFlow.averageMonthlyDeltaNumber}
            initialAverageExact={cashFlow.averageMonthlyDelta}
          />

          <MonthlyDeltaLineChartCard
            initialSeries={cashFlow.series}
            initialAverageNumber={cashFlow.averageMonthlyDeltaNumber}
            initialAverageExact={cashFlow.averageMonthlyDelta}
          />

          <MultiCategoryTrendChart
            data={analytics.monthlyCategoryTrends}
            categories={analytics.topDebitCategories}
          />

          <Section>
            <SectionHeader title="Category comparison" />
            {analytics.debits.items.length === 0 ? (
              <EmptyState
                message="No spending data for this period."
                action={
                  <Button asChild size="sm">
                    <Link href="/transactions?add=1">Add transaction</Link>
                  </Button>
                }
              />
            ) : (
              <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
                <table className="w-full text-sm border-collapse">
                  <thead className="sticky top-0 bg-[var(--bg)]">
                    <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted)]">
                      <th className="py-2.5 pr-4 font-medium">Category</th>
                      <th className="py-2.5 px-4 text-right font-medium">Total</th>
                      <th className="py-2.5 px-4 text-right font-medium">Share</th>
                      <th className="py-2.5 px-4 text-right font-medium">vs Prev mo</th>
                      <th className="py-2.5 pl-4 text-right font-medium">vs Prev 3M avg</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {analytics.debits.items.map(cat => (
                      <tr key={cat.categoryId} className="hover:bg-[var(--hover-bg)]">
                        <td className="py-3 pr-4 font-medium whitespace-nowrap">
                          <Link
                            href={`/transactions?category=${cat.categoryId}`}
                            className="text-[var(--text)] hover:text-[var(--primary)] no-underline"
                          >
                            {cat.categoryName}
                          </Link>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <Money value={cat.amountExact} className="font-medium" />
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums text-[var(--muted)]">
                          {Number(cat.percentage).toFixed(0)}%
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums text-xs whitespace-nowrap">
                          <ComparisonDelta metric={cat.vsPrevMonth} />
                        </td>
                        <td className="py-3 pl-4 text-right tabular-nums text-xs whitespace-nowrap">
                          <ComparisonDelta metric={cat.vsPrev3Avg} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>
      )}
    </div>
  )
}
