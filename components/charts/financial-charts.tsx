"use client"

import { useState } from "react"
import Link from "next/link"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import type {
  AnalyticsPreset,
  CategoryBreakdownItem,
  MonthlySeriesPoint,
} from "@/lib/services/analytics.service"
import { formatINR } from "@/lib/utils"

const PRESETS: Array<{ value: AnalyticsPreset; label: string }> = [
  { value: "LAST_3_MONTHS", label: "3M" },
  { value: "LAST_6_MONTHS", label: "6M" },
  { value: "LAST_12_MONTHS", label: "12M" },
  { value: "ALL_TIME", label: "All" },
  { value: "CUSTOM", label: "Custom" },
]

function RangeSelectorBar({
  preset,
  startDate,
  endDate,
  loading,
  onSelectPreset,
  onApplyCustom,
}: {
  preset: AnalyticsPreset
  startDate: string
  endDate: string
  loading: boolean
  onSelectPreset: (next: AnalyticsPreset) => void
  onApplyCustom: (s: string, e: string) => void
}) {
  const [customStart, setCustomStart] = useState(startDate)
  const [customEnd, setCustomEnd] = useState(endDate)

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-0.5">
        {PRESETS.map(p => (
          <button
            key={p.value}
            type="button"
            onClick={() => onSelectPreset(p.value)}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer border-0 transition-colors ${
              preset === p.value
                ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                : "bg-transparent text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {preset === "CUSTOM" && (
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="date"
            aria-label="Start date"
            value={customStart}
            onChange={e => setCustomStart(e.target.value)}
            className="h-8 text-xs py-1 px-2"
          />
          <span className="text-xs text-[var(--muted)]">→</span>
          <input
            type="date"
            aria-label="End date"
            value={customEnd}
            onChange={e => setCustomEnd(e.target.value)}
            className="h-8 text-xs py-1 px-2"
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => onApplyCustom(customStart, customEnd)}
          >
            Apply
          </Button>
        </div>
      )}

      {loading && <RefreshCw className="h-3.5 w-3.5 animate-spin text-[var(--primary)]" />}
    </div>
  )
}

function formatAxisInr(v: number): string {
  const abs = Math.abs(v)
  const sign = v < 0 ? "−" : ""
  if (abs >= 10_000_000) return `${sign}₹${(abs / 10_000_000).toFixed(1)}Cr`
  if (abs >= 100_000) return `${sign}₹${(abs / 100_000).toFixed(1)}L`
  if (abs >= 1_000) return `${sign}₹${(abs / 1_000).toFixed(0)}k`
  return `${sign}₹${abs}`
}

// ---------------- 1. Grouped Monthly Cash-Flow Bar Chart ----------------

export function GroupedCashFlowChartCard({
  initialPreset,
  initialStart,
  initialEnd,
  initialSeries,
  initialHasPartial,
  accountId,
}: {
  initialPreset: AnalyticsPreset
  initialStart: string
  initialEnd: string
  initialSeries: MonthlySeriesPoint[]
  initialHasPartial: boolean
  accountId?: string
}) {
  const [preset, setPreset] = useState<AnalyticsPreset>(initialPreset)
  const [series, setSeries] = useState<MonthlySeriesPoint[]>(initialSeries)
  const [hasPartial, setHasPartial] = useState(initialHasPartial)
  const [loading, setLoading] = useState(false)

  async function fetchIndependent(nextPreset: AnalyticsPreset, s?: string, e?: string) {
    setPreset(nextPreset)
    if (nextPreset === "CUSTOM" && (!s || !e)) return
    setLoading(true)
    try {
      const qs = new URLSearchParams({ scope: "cashflow", preset: nextPreset })
      if (s) qs.set("startDate", s)
      if (e) qs.set("endDate", e)
      if (accountId) qs.set("accountId", accountId)
      const res = await fetch(`/api/analytics?${qs.toString()}`)
      if (res.ok) {
        const json = await res.json()
        setSeries(json.data.series)
        setHasPartial(json.data.hasPartialMonths)
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>Cash flow</CardTitle>
          {hasPartial && <CardDescription>* partial month</CardDescription>}
        </div>
        <RangeSelectorBar
          preset={preset}
          startDate={initialStart}
          endDate={initialEnd}
          loading={loading}
          onSelectPreset={p => fetchIndependent(p)}
          onApplyCustom={(s, e) => fetchIndependent("CUSTOM", s, e)}
        />
      </CardHeader>
      <CardContent>
        <div className="h-64 sm:h-72 lg:h-80 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={series} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="monthLabel" tick={{ fill: "var(--muted)", fontSize: 12 }} />
              <YAxis tickFormatter={formatAxisInr} tick={{ fill: "var(--muted)", fontSize: 12 }} width={68} />
              <ReferenceLine y={0} stroke="var(--muted)" strokeWidth={1} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border)",
                  borderRadius: "0.75rem",
                  color: "var(--text)",
                  fontSize: "12px",
                }}
                formatter={(value, name) => [
                  formatINR(Number(value ?? 0), { signed: name === "Cash-flow Delta" }),
                  String(name),
                ]}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="credits" name="Credit" fill="var(--graph-credit)" radius={[4, 4, 0, 0]} />
              <Bar dataKey="debits" name="Debit" fill="var(--graph-debit)" radius={[4, 4, 0, 0]} />
              <Bar dataKey="delta" name="Cash-flow Delta" fill="var(--graph-delta)" radius={[4, 4, 4, 4]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  )
}

// ---------------- 2. Monthly Delta & Average Reference Line Chart ----------------

export function MonthlyDeltaLineChartCard({
  initialPreset,
  initialStart,
  initialEnd,
  initialSeries,
  initialAverageNumber,
  initialAverageExact,
  accountId,
}: {
  initialPreset: AnalyticsPreset
  initialStart: string
  initialEnd: string
  initialSeries: MonthlySeriesPoint[]
  initialAverageNumber: number
  initialAverageExact: string
  accountId?: string
}) {
  const [preset, setPreset] = useState<AnalyticsPreset>(initialPreset)
  const [series, setSeries] = useState<MonthlySeriesPoint[]>(initialSeries)
  const [avgNum, setAvgNum] = useState(initialAverageNumber)
  const [avgExact, setAvgExact] = useState(initialAverageExact)
  const [loading, setLoading] = useState(false)

  async function fetchIndependent(nextPreset: AnalyticsPreset, s?: string, e?: string) {
    setPreset(nextPreset)
    if (nextPreset === "CUSTOM" && (!s || !e)) return
    setLoading(true)
    try {
      const qs = new URLSearchParams({ scope: "cashflow", preset: nextPreset })
      if (s) qs.set("startDate", s)
      if (e) qs.set("endDate", e)
      if (accountId) qs.set("accountId", accountId)
      const res = await fetch(`/api/analytics?${qs.toString()}`)
      if (res.ok) {
        const json = await res.json()
        setSeries(json.data.series)
        setAvgNum(json.data.averageMonthlyDeltaNumber)
        setAvgExact(json.data.averageMonthlyDelta)
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>Monthly delta</CardTitle>
          <CardDescription>
            Period avg: {formatINR(avgExact, { signed: true })}/mo
          </CardDescription>
        </div>
        <RangeSelectorBar
          preset={preset}
          startDate={initialStart}
          endDate={initialEnd}
          loading={loading}
          onSelectPreset={p => fetchIndependent(p)}
          onApplyCustom={(s, e) => fetchIndependent("CUSTOM", s, e)}
        />
      </CardHeader>
      <CardContent>
        <div className="h-64 sm:h-72 lg:h-80 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={series.map(point => ({ ...point, avgDelta: avgNum }))}
              margin={{ top: 10, right: 16, left: 4, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="monthLabel" tick={{ fill: "var(--muted)", fontSize: 12 }} />
              <YAxis tickFormatter={formatAxisInr} tick={{ fill: "var(--muted)", fontSize: 12 }} width={68} />
              <ReferenceLine y={0} stroke="var(--border)" />
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border)",
                  borderRadius: "0.75rem",
                  color: "var(--text)",
                  fontSize: "12px",
                }}
                formatter={(value, name) => [
                  formatINR(Number(value ?? 0), { signed: true }),
                  String(name ?? "Cash-flow Delta"),
                ]}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line
                type="monotone"
                dataKey="delta"
                name="Monthly Cash-flow Delta"
                stroke="var(--graph-delta)"
                strokeWidth={2.5}
                dot={{ r: 4, fill: "var(--graph-delta)" }}
              />
              <Line
                type="monotone"
                dataKey="avgDelta"
                name="Avg Monthly Delta"
                stroke="#3B82F6"
                strokeWidth={2}
                strokeDasharray="6 4"
                dot={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  )
}

// ---------------- 3. Independent Category Distribution Card ----------------

export function CategoryOverviewChartCard({
  direction,
  initialPreset,
  initialStart,
  initialEnd,
  initialTotalExact,
  initialItems,
  accountId,
}: {
  direction: "DEBIT" | "CREDIT"
  initialPreset: AnalyticsPreset
  initialStart: string
  initialEnd: string
  initialTotalExact: string
  initialItems: CategoryBreakdownItem[]
  accountId?: string
}) {
  const [preset, setPreset] = useState<AnalyticsPreset>(initialPreset)
  const [items, setItems] = useState<CategoryBreakdownItem[]>(initialItems)
  const [totalExact, setTotalExact] = useState(initialTotalExact)
  const [selectedCatId, setSelectedCatId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function fetchIndependent(nextPreset: AnalyticsPreset, s?: string, e?: string) {
    setPreset(nextPreset)
    if (nextPreset === "CUSTOM" && (!s || !e)) return
    setLoading(true)
    try {
      const qs = new URLSearchParams({ scope: "categories", preset: nextPreset })
      if (s) qs.set("startDate", s)
      if (e) qs.set("endDate", e)
      if (accountId) qs.set("accountId", accountId)
      const res = await fetch(`/api/analytics?${qs.toString()}`)
      if (res.ok) {
        const json = await res.json()
        const bucket = direction === "DEBIT" ? json.data.debits : json.data.credits
        setItems(bucket.items)
        setTotalExact(bucket.totalExact)
        setSelectedCatId(null)
      }
    } finally {
      setLoading(false)
    }
  }

  const drilled = selectedCatId ? items.find(i => i.categoryId === selectedCatId) ?? null : null

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle>{direction === "DEBIT" ? "Debits by category" : "Credits by category"}</CardTitle>
          <CardDescription>Total: {formatINR(totalExact)}</CardDescription>
        </div>
        <RangeSelectorBar
          preset={preset}
          startDate={initialStart}
          endDate={initialEnd}
          loading={loading}
          onSelectPreset={p => fetchIndependent(p)}
          onApplyCustom={(s, e) => fetchIndependent("CUSTOM", s, e)}
        />
      </CardHeader>
      <CardContent className="space-y-4">
        {items.length === 0 ? (
          <p className="py-10 text-center text-xs text-[var(--muted)]">
            No {direction.toLowerCase()} activity in this range.
          </p>
        ) : (
          <>
            <div className="h-52 sm:h-60 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={items}
                    dataKey="amountNumber"
                    nameKey="categoryName"
                    innerRadius={48}
                    outerRadius={80}
                    paddingAngle={2}
                  >
                    {items.map(entry => (
                      <Cell key={entry.categoryId} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--surface)",
                      borderColor: "var(--border)",
                      borderRadius: "0.75rem",
                      color: "var(--text)",
                      fontSize: "12px",
                    }}
                    formatter={(val, name) => [formatINR(Number(val ?? 0)), String(name)]}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>

            <ul className="divide-y divide-[var(--border)] text-xs">
              {items.map(item => {
                const isSelected = selectedCatId === item.categoryId
                return (
                  <li key={item.categoryId} className="py-1">
                    <button
                      type="button"
                      onClick={() => setSelectedCatId(isSelected ? null : item.categoryId)}
                      aria-expanded={isSelected}
                      className="w-full flex items-center justify-between gap-2 bg-transparent border-0 px-2 py-1.5 -mx-2 rounded-md text-left cursor-pointer text-[var(--text)] hover:bg-[var(--hover-bg)]/60 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2 font-medium">
                        <span
                          aria-hidden="true"
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        {item.categoryName}
                        <span className="text-[var(--muted)] tabular-nums">{item.percentage}%</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 shrink-0">
                        <strong className="tabular-nums">{formatINR(item.amountExact)}</strong>
                        {isSelected ? (
                          <ChevronDown className="h-3.5 w-3.5 text-[var(--muted)]" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 text-[var(--muted)]" aria-hidden="true" />
                        )}
                      </span>
                    </button>

                    {isSelected && drilled && (
                      <div className="mt-2 ml-4 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-2.5 space-y-1.5">
                        {drilled.subcategories.map(sub => (
                          <div key={sub.subcategoryId} className="flex items-center justify-between gap-2">
                            <Link
                              href={`/transactions?category=${drilled.categoryId}&subcategory=${sub.subcategoryId}`}
                              className="text-[var(--primary)] hover:underline"
                            >
                              {sub.subcategoryName} ({sub.percentageOfCategory}%)
                            </Link>
                            <span className="tabular-nums">{formatINR(sub.amountExact)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  )
}

// ---------------- 4. Multi-Category Trend Comparison Chart ----------------

export function MultiCategoryTrendChart({
  data,
  categories,
}: {
  data: Array<Record<string, string | number>>
  categories: Array<{ id: string; name: string; color: string }>
}) {
  if (categories.length === 0 || data.length === 0) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle>Top spending categories</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="h-64 sm:h-72 lg:h-80 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="monthLabel" tick={{ fill: "var(--muted)", fontSize: 12 }} />
              <YAxis tickFormatter={formatAxisInr} tick={{ fill: "var(--muted)", fontSize: 12 }} width={68} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border)",
                  borderRadius: "0.75rem",
                  color: "var(--text)",
                  fontSize: "12px",
                }}
                formatter={(v, name) => [formatINR(Number(v ?? 0)), String(name)]}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {categories.map(c => (
                <Line
                  key={c.id}
                  type="monotone"
                  dataKey={c.name}
                  stroke={c.color}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  )
}
