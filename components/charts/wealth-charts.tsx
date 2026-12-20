"use client"

import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { RankedCategoryList } from "@/components/ui/ranked-category-list"
import { formatINR } from "@/lib/utils"

function formatAxisInr(v: number): string {
  const abs = Math.abs(v)
  const sign = v < 0 ? "−" : ""
  if (abs === 0) return "₹0"
  if (abs >= 10_000_000) return `${sign}₹${(abs / 10_000_000).toFixed(1)}Cr`
  if (abs >= 100_000) return `${sign}₹${(abs / 100_000).toFixed(1)}L`
  if (abs >= 1_000) return `${sign}₹${Math.round(abs / 1_000)}k`
  return `${sign}₹${abs}`
}

function WealthTooltip({
  active,
  label,
  payload,
}: {
  active?: boolean
  label?: string
  payload?: Array<{ name?: string; value?: number; color?: string }>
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
              {formatINR(Number(entry.value ?? 0))}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function PortfolioHistoryLineChart({
  data,
}: {
  data: Array<{ monthKey: string; marketValue: number; costBasis: number }>
}) {
  if (data.length < 2) {
    return (
      <p className="py-8 text-center text-sm text-[var(--muted)] m-0">
        Add valuations across 2+ months to see portfolio history.
      </p>
    )
  }

  return (
    <div className="h-64 w-full" aria-label="Portfolio market value and cost basis history">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis
            dataKey="monthKey"
            tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            tickCount={4}
            width={56}
            tickFormatter={formatAxisInr}
          />
          <Tooltip content={<WealthTooltip />} />
          <Line
            type="monotone"
            dataKey="marketValue"
            name="Market value"
            stroke="var(--graph-credit)"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, fill: "var(--graph-credit)" }}
          />
          <Line
            type="monotone"
            dataKey="costBasis"
            name="Cost basis"
            stroke="var(--chart-axis)"
            strokeWidth={1.5}
            dot={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

export function PortfolioAllocationDonutChart({
  data,
}: {
  data: Array<{ type: string; label: string; color: string; amountNumber: number; percentage: string }>
}) {
  const rows = data.map(d => ({
    id: d.type,
    name: d.label,
    amount: d.amountNumber,
    percentage: d.percentage,
    color: d.color,
  }))

  return <RankedCategoryList items={rows} emptyMessage="No valued holdings yet." />
}

export function NetWorthHistoryLineChart({
  data,
}: {
  data: Array<{ monthKey: string; netWorth: number; totalAssets: number; totalLiabilities: number }>
}) {
  if (data.length < 2) {
    return (
      <p className="py-8 text-center text-sm text-[var(--muted)] m-0">
        Add snapshots across 2+ months to see net worth history.
      </p>
    )
  }

  return (
    <div className="h-64 w-full" aria-label="Monthly net worth history">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis
            dataKey="monthKey"
            tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            tickCount={4}
            width={56}
            tickFormatter={formatAxisInr}
          />
          <Tooltip content={<WealthTooltip />} />
          <Line
            type="monotone"
            dataKey="netWorth"
            name="Net worth"
            stroke="var(--primary)"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, fill: "var(--primary)" }}
          />
          <Line
            type="monotone"
            dataKey="totalLiabilities"
            name="Liabilities"
            stroke="var(--graph-debit)"
            strokeWidth={1.5}
            dot={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

export function InvestmentValuationLineChart({
  data,
}: {
  data: Array<{ dateLabel: string; marketValue: number; costBasis: number | null }>
}) {
  if (data.length < 2) {
    return (
      <p className="py-8 text-center text-sm text-[var(--muted)] m-0">
        Record 2+ valuations to see the trend.
      </p>
    )
  }

  const hasCostBasis = data.some(d => d.costBasis !== null && d.costBasis !== undefined)
  return (
    <div className="h-64 w-full" aria-label="Investment value over time">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis
            dataKey="dateLabel"
            tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            tickCount={4}
            width={56}
            tickFormatter={formatAxisInr}
          />
          <Tooltip content={<WealthTooltip />} />
          <Line
            type="monotone"
            dataKey="marketValue"
            name="Market value"
            stroke="var(--graph-credit)"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, fill: "var(--graph-credit)" }}
          />
          {hasCostBasis && (
            <Line
              type="monotone"
              dataKey="costBasis"
              name="Cost basis"
              stroke="var(--chart-axis)"
              strokeWidth={1.5}
              dot={false}
              connectNulls
            />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
