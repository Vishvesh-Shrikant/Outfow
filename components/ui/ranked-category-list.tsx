"use client"

import { useState } from "react"
import Link from "next/link"
import { ChevronDown, ChevronRight } from "lucide-react"
import { Money } from "@/components/ui/money"
import { IconCrossfade } from "@/components/ui/primitives"

export interface RankedCategoryRow {
  id: string
  name: string
  amount: string | number
  percentage: string | number
  color?: string
  subcategories?: Array<{
    id: string
    name: string
    amount: string | number
    percentage: string | number
  }>
}

export function RankedCategoryList({
  items,
  maxItems,
  tone = "neutral",
  emptyMessage = "No activity in this period.",
}: {
  items: RankedCategoryRow[]
  maxItems?: number
  tone?: "neutral" | "credit" | "debit"
  emptyMessage?: string
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const visible = maxItems ? items.slice(0, maxItems) : items

  if (visible.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-[var(--muted)] m-0">{emptyMessage}</p>
    )
  }

  const maxPct = Math.max(...visible.map(i => Number(i.percentage) || 0), 1)

  return (
    <ul className="divide-y divide-[var(--border)]">
      {visible.map(item => {
        const pctNum = Number(item.percentage) || 0
        const barWidth = Math.max(2, Math.min(100, (pctNum / maxPct) * 100))
        const hasSubs = Boolean(item.subcategories && item.subcategories.length > 0)
        const isOpen = expandedId === item.id

        return (
          <li key={item.id}>
            <div
              role={hasSubs ? "button" : undefined}
              tabIndex={hasSubs ? 0 : undefined}
              aria-expanded={hasSubs ? isOpen : undefined}
              onClick={hasSubs ? () => setExpandedId(isOpen ? null : item.id) : undefined}
              onKeyDown={
                hasSubs
                  ? e => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault()
                        setExpandedId(isOpen ? null : item.id)
                      }
                    }
                  : undefined
              }
              className={`min-h-[48px] py-2.5 px-2 -mx-2 rounded-[8px] flex flex-col justify-center gap-1.5 ${
                hasSubs ? "cursor-pointer hover:bg-[var(--hover-bg)]" : ""
              }`}
            >
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="font-medium text-[var(--text)] truncate min-w-0">
                  {item.name}
                </span>
                <div className="flex items-center gap-3 shrink-0">
                  <Money value={item.amount} tone={tone} className="font-medium" />
                  <span className="w-10 text-right text-xs text-[var(--muted)] tabular-nums">
                    {pctNum.toFixed(0)}%
                  </span>
                  {hasSubs && (
                    <IconCrossfade
                      showSecond={isOpen}
                      first={<ChevronRight className="h-3.5 w-3.5 text-[var(--muted)]" aria-hidden="true" />}
                      second={<ChevronDown className="h-3.5 w-3.5 text-[var(--muted)]" aria-hidden="true" />}
                    />
                  )}
                </div>
              </div>
              <div className="h-1 w-full rounded-full bg-[var(--surface-elevated)] overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${barWidth}%`,
                    backgroundColor:
                      tone === "credit"
                        ? "var(--credit)"
                        : tone === "debit"
                          ? "var(--debit)"
                          : "var(--primary)",
                    opacity: 0.75,
                  }}
                />
              </div>
            </div>

            {hasSubs && item.subcategories && (
              <div
                aria-hidden={!isOpen}
                className={`grid transition-[grid-template-rows,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                }`}
              >
                <div className="overflow-hidden">
                  <ul className="divide-y divide-[var(--border)]/60 pl-4 pb-2 text-xs">
                    {item.subcategories.map(sub => (
                      <li
                        key={sub.id}
                        className="py-2 flex items-center justify-between gap-3"
                      >
                        <Link
                          href={`/transactions?category=${item.id}&subcategory=${sub.id}`}
                          tabIndex={isOpen ? 0 : -1}
                          className="text-[var(--text-secondary)] hover:text-[var(--text)] no-underline truncate"
                        >
                          {sub.name}
                        </Link>
                        <div className="flex items-center gap-3 shrink-0">
                          <Money value={sub.amount} className="text-xs" />
                          <span className="w-10 text-right text-[var(--muted)] tabular-nums">
                            {Number(sub.percentage).toFixed(0)}%
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
