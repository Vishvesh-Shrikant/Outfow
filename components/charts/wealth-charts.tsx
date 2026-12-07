"use client"

import {
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { formatINR } from "@/lib/utils"

export function PortfolioHistoryLineChart({
  data,
}: {
  data: Array<{ monthKey: string; marketValue: number; costBasis: number }>
}) {
  return (
    <div className="h-64 w-full" aria-label="Portfolio market value and cost basis history chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="monthKey" stroke="var(--chart-axis)" fontSize={12} tickLine={false} axisLine={false} />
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
            formatter={(val: unknown, name: unknown) => [
              formatINR(Number(val ?? 0)),
              name === "marketValue" ? "Market Value" : "Cost Basis",
            ]}
          />
          <Legend
            formatter={v => (v === "marketValue" ? "Market Value" : "Known Cost Basis")}
          />
          <Line
            type="monotone"
            dataKey="marketValue"
            stroke="var(--graph-credit)"
            strokeWidth={2.5}
            dot={{ r: 3 }}
          />
          <Line
            type="monotone"
            dataKey="costBasis"
            stroke="var(--chart-axis)"
            strokeWidth={2}
            strokeDasharray="4 4"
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
  return (
    <div className="h-64 w-full" aria-label="Investment portfolio allocation by type">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            dataKey="amountNumber"
            nameKey="label"
            innerRadius={56}
            outerRadius={86}
            paddingAngle={2}
          >
            {data.map(entry => (
              <Cell key={entry.type} fill={entry.color} />
            ))}
          </Pie>
          <Tooltip
            contentStyle={{
              backgroundColor: "var(--tooltip-bg)",
              borderColor: "var(--tooltip-border)",
              borderRadius: "0.75rem",
              fontSize: "12px",
            }}
            formatter={(val: unknown) => [formatINR(Number(val ?? 0)), "Value"]}
          />
          <Legend />
        </PieChart>
      </ResponsiveContainer>
    </div>
  )
}

export function NetWorthHistoryLineChart({
  data,
}: {
  data: Array<{ monthKey: string; netWorth: number; totalAssets: number; totalLiabilities: number }>
}) {
  return (
    <div className="h-64 w-full" aria-label="Monthly net worth, assets, and liabilities history chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="monthKey" stroke="var(--chart-axis)" fontSize={12} tickLine={false} axisLine={false} />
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
            formatter={(val: unknown, name: unknown) => [
              formatINR(Number(val ?? 0)),
              name === "netWorth" ? "Net Worth" : name === "totalAssets" ? "Total Assets" : "Total Liabilities",
            ]}
          />
          <Legend
            formatter={v =>
              v === "netWorth" ? "Net Worth" : v === "totalAssets" ? "Total Assets" : "Total Liabilities"
            }
          />
          <Line type="monotone" dataKey="netWorth" stroke="var(--primary)" strokeWidth={2.5} dot={{ r: 3.5 }} />
          <Line type="monotone" dataKey="totalAssets" stroke="var(--graph-credit)" strokeWidth={1.8} dot={false} />
          <Line type="monotone" dataKey="totalLiabilities" stroke="var(--graph-debit)" strokeWidth={1.8} dot={false} />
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
  const hasCostBasis = data.some(d => d.costBasis !== null && d.costBasis !== undefined)
  return (
    <div className="h-64 w-full" aria-label="Investment value over time line chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="dateLabel" stroke="var(--chart-axis)" fontSize={12} tickLine={false} axisLine={false} />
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
            formatter={(val: unknown, name: unknown) => [
              formatINR(Number(val ?? 0)),
              name === "marketValue" ? "Market Value" : "Cost Basis",
            ]}
          />
          <Legend
            formatter={v => (v === "marketValue" ? "Market Value" : "Cost Basis")}
          />
          <Line
            type="monotone"
            dataKey="marketValue"
            stroke="var(--graph-credit)"
            strokeWidth={2.5}
            dot={{ r: 3.5 }}
          />
          {hasCostBasis && (
            <Line
              type="monotone"
              dataKey="costBasis"
              stroke="var(--chart-axis)"
              strokeWidth={2}
              strokeDasharray="4 4"
              dot={{ r: 2.5 }}
              connectNulls
            />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
