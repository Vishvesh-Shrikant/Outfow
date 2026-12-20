import { Prisma } from "@prisma/client"
import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Formats an ISO date string ("YYYY-MM-DD") as "30 Dec".
 */
export function formatShortDueDate(isoDateStr: string): string {
  const parts = isoDateStr.split("-").map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDateStr
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(d)
}

export function toDecimal(value: Prisma.Decimal | string | number | null | undefined): Prisma.Decimal {
  if (value === null || value === undefined) return new Prisma.Decimal(0)
  if (value instanceof Prisma.Decimal) return value
  return new Prisma.Decimal(value)
}

/**
 * Exact Indian numbering format (₹12,34,567.89) without floating-point conversion.
 */
export function formatINR(value: Prisma.Decimal | string | number, opts?: { signed?: boolean; compact?: boolean }): string {
  const dec = toDecimal(value)
  const sign = dec.isNegative() ? "−" : opts?.signed && dec.gt(0) ? "+" : ""
  const abs = dec.abs()

  if (opts?.compact) {
    const cr = new Prisma.Decimal("10000000")
    const lakh = new Prisma.Decimal("100000")
    if (abs.gte(cr)) return `${sign}₹${abs.div(cr).toFixed(2)} Cr`
    if (abs.gte(lakh)) return `${sign}₹${abs.div(lakh).toFixed(2)} L`
  }

  const [whole, fraction] = abs.toFixed(2).split(".")
  const formattedWhole = new Intl.NumberFormat("en-IN").format(BigInt(whole))
  return `${sign}₹${formattedWhole}.${fraction}`
}

export interface ComparisonMetric {
  current: string
  baseline: string
  absoluteDiff: string
  /** Null when baseline <= 0 so callers never display misleading percentages. */
  percentChange: string | null
  note: "ok" | "zero_baseline" | "negative_baseline" | "sign_flip"
}

/**
 * Safe comparison calculator (Section 11):
 *   - Exact Decimal arithmetic
 *   - Handles zero and negative baselines explicitly without misleading % values
 */
export function compareAmounts(
  currentVal: Prisma.Decimal | string,
  baselineVal: Prisma.Decimal | string
): ComparisonMetric {
  const cur = toDecimal(currentVal)
  const base = toDecimal(baselineVal)
  const diff = cur.minus(base)

  if (base.isZero()) {
    return {
      current: cur.toFixed(2),
      baseline: base.toFixed(2),
      absoluteDiff: diff.toFixed(2),
      percentChange: null,
      note: "zero_baseline",
    }
  }

  if (base.isNegative()) {
    return {
      current: cur.toFixed(2),
      baseline: base.toFixed(2),
      absoluteDiff: diff.toFixed(2),
      percentChange: null,
      note: cur.gte(0) ? "sign_flip" : "negative_baseline",
    }
  }

  const pct = diff.div(base).mul(100)
  return {
    current: cur.toFixed(2),
    baseline: base.toFixed(2),
    absoluteDiff: diff.toFixed(2),
    percentChange: pct.toFixed(1),
    note: cur.isNegative() ? "sign_flip" : "ok",
  }
}
