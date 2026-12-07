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

export function AccountBalanceTrendChart({
  data,
}: {
  data: Array<{ monthKey: string; balance: number; balanceExact: string }>
}) {
  return (
    <div className="h-56 w-full" aria-label="Account monthly balance trend chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="monthKey"
            stroke="var(--chart-axis)"
            fontSize={12}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            stroke="var(--chart-axis)"
            fontSize={11}
            tickLine={false}
            axisLine={false}
            tickFormatter={v => `₹${Math.round(Number(v) / 1000)}k`}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "var(--tooltip-bg)",
              borderColor: "var(--tooltip-border)",
              borderRadius: "0.75rem",
              fontSize: "12px",
            }}
            formatter={(val: unknown) => [formatINR(Number(val ?? 0)), "Balance"]}
          />
          <Line
            type="monotone"
            dataKey="balance"
            stroke="var(--primary)"
            strokeWidth={2.5}
            dot={{ r: 3.5, fill: "var(--primary)" }}
            activeDot={{ r: 5 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
