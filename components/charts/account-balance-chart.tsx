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

export function AccountBalanceTrendChart({
  data,
}: {
  data: Array<{ monthKey: string; balance: number; balanceExact: string }>
}) {
  if (data.length < 2) {
    return (
      <p className="py-8 text-center text-sm text-[var(--muted)] m-0">
        Not enough history yet.
      </p>
    )
  }

  return (
    <div className="h-56 w-full" aria-label="Account monthly balance history">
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
          <Tooltip
            contentStyle={{
              backgroundColor: "var(--tooltip-bg)",
              borderColor: "var(--tooltip-border)",
              borderRadius: "8px",
              fontSize: "12px",
            }}
            formatter={(val: unknown) => [formatINR(Number(val ?? 0)), "Balance"]}
          />
          <Line
            type="monotone"
            dataKey="balance"
            stroke="var(--primary)"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, fill: "var(--primary)" }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
