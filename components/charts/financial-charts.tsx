"use client"

import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { Section, SectionHeader } from "@/components/ui/primitives"
import { RankedCategoryList } from "@/components/ui/ranked-category-list"
import { Section, SectionHeader } from "@/components/ui/primitives"
import { RankedCategoryList } from "@/components/ui/ranked-category-list"
import type {
  AnalyticsPreset,
  CategoryBreakdownItem,
  MonthlySeriesPoint,
} from "@/lib/services/analytics.service"
import { formatINR } from "@/lib/utils"

function formatAxisInr(v: number): string {
  const abs = Math.abs(v)
  const sign = v < 0 ? "−" : ""
  if (abs === 0) return "₹0"
  if (abs === 0) return "₹0"
  if (abs >= 10_000_000) return `${sign}₹${(abs / 10_000_000).toFixed(1)}Cr`
  if (abs >= 100_000) return `${sign}₹${(abs / 100_000).toFixed(1)}L`
  if (abs >= 1_000) return `${sign}₹${Math.round(abs / 1_000)}k`
  if (abs >= 1_000) return `${sign}₹${Math.round(abs / 1_000)}k`
  return `${sign}₹${abs}`
}

interface TooltipEntry {
  name?: string
  value?: number
  color?: string
}

function MinimalTooltip({
  active,
  label,
  payload,
  signed = false,
}: {
  active?: boolean
  label?: string
  payload?: TooltipEntry[]
  signed?: boolean
}) {
  if (!active || !payload || payload.length === 0) return null
  const nonZero = payload.filter(p => Number(p.value ?? 0) !== 0).slice(0, 3)
  if (nonZero.length === 0) return null

  return (
    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--tooltip-bg)] px-3 py-2 text-xs">
      {label && <p className="font-medium text-[var(--text)] mb-1.5 mt-0">{label}</p>}
      <div className="space-y-1">
        {nonZero.map(entry => (
          <div key={String(entry.name)} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: entry.color || "var(--primary)" }}
              />
              {entry.name}
            </span>
            <span className="font-medium tabular-nums text-[var(--text)]">
              {formatINR(Number(entry.value ?? 0), { signed })}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------------- 1. Cash Flow Bar Chart (2 muted colors, >= 3 months guard) ----------------
interface TooltipEntry {
  name?: string
  value?: number
  color?: string
}

function MinimalTooltip({
  active,
  label,
  payload,
  signed = false,
}: {
  active?: boolean
  label?: string
  payload?: TooltipEntry[]
  signed?: boolean
}) {
  if (!active || !payload || payload.length === 0) return null
  const nonZero = payload.filter(p => Number(p.value ?? 0) !== 0).slice(0, 3)
  if (nonZero.length === 0) return null

  return (
    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--tooltip-bg)] px-3 py-2 text-xs">
      {label && <p className="font-medium text-[var(--text)] mb-1.5 mt-0">{label}</p>}
      <div className="space-y-1">
        {nonZero.map(entry => (
          <div key={String(entry.name)} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: entry.color || "var(--primary)" }}
              />
              {entry.name}
            </span>
            <span className="font-medium tabular-nums text-[var(--text)]">
              {formatINR(Number(entry.value ?? 0), { signed })}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------------- 1. Cash Flow Bar Chart (2 muted colors, >= 3 months guard) ----------------

export function GroupedCashFlowChartCard({
  initialSeries,
  initialHasPartial,
}: {
  initialPreset?: AnalyticsPreset
  initialStart?: string
  initialEnd?: string
  initialPreset?: AnalyticsPreset
  initialStart?: string
  initialEnd?: string
  initialSeries: MonthlySeriesPoint[]
  initialHasPartial: boolean
  accountId?: string
}) {
  const activeMonths = initialSeries.filter(p => p.credits !== 0 || p.debits !== 0)
  const activeMonths = initialSeries.filter(p => p.credits !== 0 || p.debits !== 0)

  return (
    <Section>
      <SectionHeader
        title="Cash flow"
        subtitle={initialHasPartial ? "* partial month" : undefined}
        actions={
          <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--graph-credit)]" />
              Credit
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--graph-debit)]" />
              Debit
            </span>
          </div>
        }
      />

      {initialSeries.length < 3 || activeMonths.length === 0 ? (
        <div className="py-10 border-t border-b border-[var(--border)] text-center text-sm text-[var(--muted)]">
          Add at least 3 months of transactions to see your cash flow trend.
    <Section>
      <SectionHeader
        title="Cash flow"
        subtitle={initialHasPartial ? "* partial month" : undefined}
        actions={
          <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--graph-credit)]" />
              Credit
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--graph-debit)]" />
              Debit
            </span>
          </div>
        }
      />

      {initialSeries.length < 3 || activeMonths.length === 0 ? (
        <div className="py-10 border-t border-b border-[var(--border)] text-center text-sm text-[var(--muted)]">
          Add at least 3 months of transactions to see your cash flow trend.
        </div>
      ) : (
        <div className="h-64 sm:h-72 w-full min-w-0">
      ) : (
        <div className="h-64 sm:h-72 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={initialSeries}
              barGap={6}
              margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
            >
              <CartesianGrid
                stroke="var(--chart-grid)"
                vertical={false}
              />
              <XAxis
                dataKey="monthLabel"
                tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={formatAxisInr}
                tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                tickCount={4}
                width={56}
              />
            <BarChart
              data={initialSeries}
              barGap={6}
              margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
            >
              <CartesianGrid
                stroke="var(--chart-grid)"
                vertical={false}
              />
              <XAxis
                dataKey="monthLabel"
                tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={formatAxisInr}
                tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                tickCount={4}
                width={56}
              />
              <Tooltip
                cursor={{ fill: "var(--hover-bg)" }}
                content={<MinimalTooltip />}
              />
              <Bar
                dataKey="credits"
                name="Credit"
                fill="var(--graph-credit)"
                radius={[4, 4, 0, 0]}
                maxBarSize={28}
                cursor={{ fill: "var(--hover-bg)" }}
                content={<MinimalTooltip />}
              />
              <Bar
                dataKey="credits"
                name="Credit"
                fill="var(--graph-credit)"
                radius={[4, 4, 0, 0]}
                maxBarSize={28}
              />
              <Bar
                dataKey="debits"
                name="Debit"
                fill="var(--graph-debit)"
                radius={[4, 4, 0, 0]}
                maxBarSize={28}
              />
              <Bar
                dataKey="debits"
                name="Debit"
                fill="var(--graph-debit)"
                radius={[4, 4, 0, 0]}
                maxBarSize={28}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Section>
      )}
    </Section>
  )
}

// ---------------- 2. Monthly Delta Trend Line ----------------
// ---------------- 2. Monthly Delta Trend Line ----------------

export function MonthlyDeltaLineChartCard({
  initialSeries,
  initialAverageNumber,
  initialAverageExact,
}: {
  initialPreset?: AnalyticsPreset
  initialStart?: string
  initialEnd?: string
  initialPreset?: AnalyticsPreset
  initialStart?: string
  initialEnd?: string
  initialSeries: MonthlySeriesPoint[]
  initialAverageNumber: number
  initialAverageExact: string
  accountId?: string
}) {
  if (initialSeries.length < 2) return null

  const chartData = initialSeries.map(point => ({
    ...point,
    avgDelta: initialAverageNumber,
  }))
  if (initialSeries.length < 2) return null

  const chartData = initialSeries.map(point => ({
    ...point,
    avgDelta: initialAverageNumber,
  }))

  return (
    <Section>
      <SectionHeader
        title="Monthly Cash-Flow Delta & Period Average"
        subtitle={`Period avg: ${formatINR(initialAverageExact, { signed: true })}/mo`}
        actions={
          <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--primary)]" />
              Monthly delta
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3 bg-[var(--avg-delta-line)]" />
              Period avg
            </span>
          </div>
        }
      />
      <div className="h-60 w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
            <XAxis
              dataKey="monthLabel"
              tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tickFormatter={formatAxisInr}
              tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              tickCount={4}
              width={56}
            />
            <Tooltip content={<MinimalTooltip signed />} />
            <Line
              type="monotone"
              dataKey="delta"
              name="Monthly delta"
              stroke="var(--primary)"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, fill: "var(--primary)" }}
            />
            <Line
              type="monotone"
              dataKey="avgDelta"
              name="Period avg"
              stroke="var(--avg-delta-line)"
              strokeWidth={1.5}
              strokeDasharray="4 4"
              dot={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Section>
    <Section>
      <SectionHeader
        title="Monthly Cash-Flow Delta & Period Average"
        subtitle={`Period avg: ${formatINR(initialAverageExact, { signed: true })}/mo`}
        actions={
          <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--primary)]" />
              Monthly delta
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3 bg-[var(--avg-delta-line)]" />
              Period avg
            </span>
          </div>
        }
      />
      <div className="h-60 w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
            <XAxis
              dataKey="monthLabel"
              tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tickFormatter={formatAxisInr}
              tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              tickCount={4}
              width={56}
            />
            <Tooltip content={<MinimalTooltip signed />} />
            <Line
              type="monotone"
              dataKey="delta"
              name="Monthly delta"
              stroke="var(--primary)"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, fill: "var(--primary)" }}
            />
            <Line
              type="monotone"
              dataKey="avgDelta"
              name="Period avg"
              stroke="var(--avg-delta-line)"
              strokeWidth={1.5}
              strokeDasharray="4 4"
              dot={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Section>
  )
}

// ---------------- 3. Category Distribution (Ranked Bar List, replaces donut) ----------------
// ---------------- 3. Category Distribution (Ranked Bar List, replaces donut) ----------------

export function CategoryOverviewChartCard({
  direction,
  initialTotalExact,
  initialItems,
}: {
  direction: "DEBIT" | "CREDIT"
  initialPreset?: AnalyticsPreset
  initialStart?: string
  initialEnd?: string
  initialPreset?: AnalyticsPreset
  initialStart?: string
  initialEnd?: string
  initialTotalExact: string
  initialItems: CategoryBreakdownItem[]
  accountId?: string
}) {
  const rows = initialItems.map(item => ({
    id: item.categoryId,
    name: item.categoryName,
    amount: item.amountExact,
    percentage: item.percentage,
    color: item.color,
    subcategories: item.subcategories.map(sub => ({
      id: sub.subcategoryId,
      name: sub.subcategoryName,
      amount: sub.amountExact,
      percentage: sub.percentageOfCategory,
    })),
  }))
  const rows = initialItems.map(item => ({
    id: item.categoryId,
    name: item.categoryName,
    amount: item.amountExact,
    percentage: item.percentage,
    color: item.color,
    subcategories: item.subcategories.map(sub => ({
      id: sub.subcategoryId,
      name: sub.subcategoryName,
      amount: sub.amountExact,
      percentage: sub.percentageOfCategory,
    })),
  }))

  return (
    <Section>
      <SectionHeader
        title={direction === "DEBIT" ? "Spending by category" : "Income by category"}
        subtitle={`Total ${formatINR(initialTotalExact)}`}
      />
      <RankedCategoryList
        items={rows}
        tone={direction === "DEBIT" ? "neutral" : "credit"}
        emptyMessage={`No ${direction === "DEBIT" ? "spending" : "income"} in this period.`}
      />
    </Section>
  )
}

// ---------------- 4. Trend Over Time (single clean chart) ----------------
    <Section>
      <SectionHeader
        title={direction === "DEBIT" ? "Spending by category" : "Income by category"}
        subtitle={`Total ${formatINR(initialTotalExact)}`}
      />
      <RankedCategoryList
        items={rows}
        tone={direction === "DEBIT" ? "neutral" : "credit"}
        emptyMessage={`No ${direction === "DEBIT" ? "spending" : "income"} in this period.`}
      />
    </Section>
  )
}

// ---------------- 4. Trend Over Time (single clean chart) ----------------

export function MultiCategoryTrendChart({
  data,
  categories,
}: {
  data: Array<Record<string, string | number>>
  categories: Array<{ id: string; name: string; color: string }>
}) {
  if (categories.length === 0 || data.length < 2) return null

  // Combine into total spending per month for a clean single-line trend
  const trendData = data.map(row => {
    let total = 0
    for (const c of categories) {
      total += Number(row[c.name] ?? 0)
    }
    return {
      monthLabel: String(row.monthLabel ?? ""),
      spending: Number(total.toFixed(2)),
    }
  })

  if (categories.length === 0 || data.length < 2) return null

  // Combine into total spending per month for a clean single-line trend
  const trendData = data.map(row => {
    let total = 0
    for (const c of categories) {
      total += Number(row[c.name] ?? 0)
    }
    return {
      monthLabel: String(row.monthLabel ?? ""),
      spending: Number(total.toFixed(2)),
    }
  })

  return (
    <Section>
      <SectionHeader title="Spending trend" />
      <div className="h-64 w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={trendData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
            <XAxis
              dataKey="monthLabel"
              tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tickFormatter={formatAxisInr}
              tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              tickCount={4}
              width={56}
            />
            <Tooltip cursor={{ fill: "var(--hover-bg)" }} content={<MinimalTooltip />} />
            <Bar
              dataKey="spending"
              name="Debit"
              fill="var(--graph-debit)"
              radius={[4, 4, 0, 0]}
              maxBarSize={36}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Section>
  )
}
