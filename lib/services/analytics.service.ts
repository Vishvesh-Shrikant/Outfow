import { DashboardPeriod, Prisma, TransactionClassification, TransactionType } from "@prisma/client"
import { db } from "../db"
import {
  fromDbDate,
  localMonthKey,
  localToday,
  monthEndStr,
  monthStartStr,
  shiftMonth,
  splitRangeForHybridAnalytics,
  toDbDate,
} from "../timezone"
import { compareAmounts, type ComparisonMetric } from "../utils"

export type AnalyticsPreset = DashboardPeriod | "CUSTOM"

export interface ResolvedDateRange {
  preset: AnalyticsPreset
  startDateStr: string
  endDateStr: string
  label: string
}

export async function resolveAnalyticsDateRange(params: {
  userId: string
  timezone: string
  preset?: string | null
  customStart?: string | null
  customEnd?: string | null
  fallbackPreset?: DashboardPeriod
}): Promise<ResolvedDateRange> {
  const todayStr = localToday(params.timezone)
  const currentMonth = todayStr.slice(0, 7)

  const rawPreset = params.preset?.toUpperCase()
  const preset: AnalyticsPreset =
    rawPreset === "LAST_3_MONTHS" ||
    rawPreset === "LAST_6_MONTHS" ||
    rawPreset === "LAST_12_MONTHS" ||
    rawPreset === "ALL_TIME" ||
    rawPreset === "CUSTOM"
      ? rawPreset
      : params.fallbackPreset ?? "LAST_6_MONTHS"

  if (
    preset === "CUSTOM" &&
    params.customStart &&
    params.customEnd &&
    /^\d{4}-\d{2}-\d{2}$/.test(params.customStart) &&
    /^\d{4}-\d{2}-\d{2}$/.test(params.customEnd) &&
    params.customStart <= params.customEnd
  ) {
    return {
      preset: "CUSTOM",
      startDateStr: params.customStart,
      endDateStr: params.customEnd,
      label: `${params.customStart} → ${params.customEnd}`,
    }
  }

  if (preset === "ALL_TIME") {
    const earliest = await db.monthlyFinancialSummary.findFirst({
      where: { userId: params.userId },
      orderBy: { monthStart: "asc" },
      select: { monthStart: true },
    })
    const firstMonth = earliest ? fromDbDate(earliest.monthStart).slice(0, 7) : shiftMonth(currentMonth, -5)
    const startMonth = firstMonth <= currentMonth ? firstMonth : currentMonth
    return {
      preset: "ALL_TIME",
      startDateStr: monthStartStr(startMonth),
      endDateStr: todayStr,
      label: "All time",
    }
  }

  const monthsBack = preset === "LAST_3_MONTHS" ? 2 : preset === "LAST_12_MONTHS" ? 11 : 5
  const startMonth = shiftMonth(currentMonth, -monthsBack)
  const label =
    preset === "LAST_3_MONTHS"
      ? "Last 3 months"
      : preset === "LAST_12_MONTHS"
        ? "Last 12 months"
        : "Last 6 months"

  return {
    preset,
    startDateStr: monthStartStr(startMonth),
    // Use full calendar month boundary so MonthlyFinancialSummary serves presets in 1 PK scan;
    // splitRangeForHybridAnalytics still flags the current month as partial when today < monthEnd.
    endDateStr: monthEndStr(currentMonth),
    label,
  }
}

interface AggregatedCell {
  monthKey: string
  type: TransactionType
  classification: TransactionClassification
  categoryId: string
  subcategoryId: string
  accountId: string
  amount: Prisma.Decimal
  count: number
}

/**
 * Hybrid Analytics Reader (V2):
 *   - Uses MonthlyFinancialSummary for complete calendar months.
 *   - Uses parameterized PostgreSQL aggregation over Transaction for partial months.
 *   - Never overlaps complete and partial ranges.
 *   - Always excludes BALANCE_ADJUSTMENT from income, expenditure, and liquid cash flow.
 */
async function loadHybridCells(params: {
  userId: string
  timezone: string
  startDateStr: string
  endDateStr: string
  accountId?: string
  categoryId?: string
  includeExcludedTransfers?: boolean
}) {
  const todayStr = localToday(params.timezone)
  const split = splitRangeForHybridAnalytics(
    params.startDateStr,
    params.endDateStr,
    params.timezone,
    todayStr
  )

  const cells: AggregatedCell[] = []

  if (split.completeMonths.length > 0) {
    const monthDates = split.completeMonths.map(m => toDbDate(`${m}-01`))
    const summaryRows = await db.monthlyFinancialSummary.findMany({
      where: {
        userId: params.userId,
        monthStart: { in: monthDates },
        classification: { not: "BALANCE_ADJUSTMENT" },
        ...(params.accountId ? { accountId: params.accountId } : {}),
        ...(params.categoryId ? { categoryId: params.categoryId } : {}),
      },
      select: {
        monthStart: true,
        type: true,
        classification: true,
        categoryId: true,
        subcategoryId: true,
        accountId: true,
        totalAmount: true,
        transactionCount: true,
      },
    })

    for (const r of summaryRows) {
      cells.push({
        monthKey: fromDbDate(r.monthStart).slice(0, 7),
        type: r.type,
        classification: r.classification,
        categoryId: r.categoryId,
        subcategoryId: r.subcategoryId,
        accountId: r.accountId,
        amount: r.totalAmount,
        count: r.transactionCount,
      })
    }
  }

  const partialGroups = await Promise.all(
    split.partialSlices.map(slice =>
      db.transaction
        .groupBy({
          by: ["type", "classification", "categoryId", "subcategoryId", "accountId"],
          where: {
            userId: params.userId,
            voidedAt: null,
            classification: { not: "BALANCE_ADJUSTMENT" },
            transactionDate: {
              gte: slice.startUtc,
              lt: slice.endUtcExclusive,
            },
            ...(params.accountId ? { accountId: params.accountId } : {}),
            ...(params.categoryId ? { categoryId: params.categoryId } : {}),
          },
          _sum: { amount: true },
          _count: { _all: true },
        })
        .then(grouped => ({ slice, grouped }))
    )
  )

  for (const { slice, grouped } of partialGroups) {
    for (const g of grouped) {
      if (!g._sum.amount) continue
      cells.push({
        monthKey: slice.monthKey,
        type: g.type,
        classification: g.classification,
        categoryId: g.categoryId,
        subcategoryId: g.subcategoryId,
        accountId: g.accountId,
        amount: g._sum.amount,
        count: g._count._all,
      })
    }
  }

  return { split, cells }
}

export interface MonthlySeriesPoint {
  monthKey: string
  monthLabel: string
  isPartial: boolean
  credits: number
  debits: number
  delta: number
  creditsExact: string
  debitsExact: string
  deltaExact: string
}

function formatShortMonthLabel(monthKey: string, isPartial: boolean): string {
  const [y, m] = monthKey.split("-").map(Number)
  const label = new Intl.DateTimeFormat("en-IN", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, 1)))
  return isPartial ? `${label}*` : label
}

export async function getCashFlowSeries(params: {
  userId: string
  timezone: string
  startDateStr: string
  endDateStr: string
  accountId?: string
}) {
  const { split, cells } = await loadHybridCells(params)

  const monthMap = new Map<string, { credits: Prisma.Decimal; debits: Prisma.Decimal }>()
  for (const m of split.allMonths) {
    monthMap.set(m, { credits: new Prisma.Decimal(0), debits: new Prisma.Decimal(0) })
  }

  for (const c of cells) {
    const bucket = monthMap.get(c.monthKey)
    if (!bucket) continue
    if (c.classification === "INCOME") {
      bucket.credits = bucket.credits.plus(c.amount)
    } else if (c.classification === "EXPENSE") {
      bucket.debits = bucket.debits.plus(c.amount)
    } else if (c.classification === "EXPENSE_REFUND") {
      bucket.debits = bucket.debits.minus(c.amount)
    }
  }

  let totalCredits = new Prisma.Decimal(0)
  let totalDebits = new Prisma.Decimal(0)
  const series: MonthlySeriesPoint[] = []

  for (const m of split.allMonths) {
    const b = monthMap.get(m)!
    const delta = b.credits.minus(b.debits)
    totalCredits = totalCredits.plus(b.credits)
    totalDebits = totalDebits.plus(b.debits)
    const isPartial = split.partialMonthKeys.has(m)
    series.push({
      monthKey: m,
      monthLabel: formatShortMonthLabel(m, isPartial),
      isPartial,
      credits: Number(b.credits.toFixed(2)),
      debits: Number(b.debits.toFixed(2)),
      delta: Number(delta.toFixed(2)),
      creditsExact: b.credits.toFixed(2),
      debitsExact: b.debits.toFixed(2),
      deltaExact: delta.toFixed(2),
    })
  }

  const cashFlowDelta = totalCredits.minus(totalDebits)
  const monthCount = Math.max(split.allMonths.length, 1)
  const averageMonthlyDelta = cashFlowDelta.div(monthCount)

  return {
    totalCredits: totalCredits.toFixed(2),
    totalDebits: totalDebits.toFixed(2),
    cashFlowDelta: cashFlowDelta.toFixed(2),
    averageMonthlyDelta: averageMonthlyDelta.toFixed(2),
    averageMonthlyDeltaNumber: Number(averageMonthlyDelta.toFixed(2)),
    monthCount: split.allMonths.length,
    hasPartialMonths: split.partialMonthKeys.size > 0,
    series,
  }
}

export interface CategoryBreakdownItem {
  categoryId: string
  categoryName: string
  color: string
  amountExact: string
  amountNumber: number
  percentage: string
  transactionCount: number
  vsPrevMonth: ComparisonMetric
  vsPrev3Avg: ComparisonMetric
  subcategories: Array<{
    subcategoryId: string
    subcategoryName: string
    amountExact: string
    amountNumber: number
    percentageOfCategory: string
    transactionCount: number
  }>
}

export async function getCategoryAnalytics(params: {
  userId: string
  timezone: string
  startDateStr: string
  endDateStr: string
  accountId?: string
}) {
  const curMonth = localMonthKey(params.timezone)
  const m1 = shiftMonth(curMonth, -1)
  const m2 = shiftMonth(curMonth, -2)
  const m3 = shiftMonth(curMonth, -3)

  const [categories, mainResult, comparisonResult] = await Promise.all([
    db.category.findMany({
      where: { userId: params.userId, excludeFromCashFlow: false },
      include: { subcategories: true },
    }),
    loadHybridCells(params),
    loadHybridCells({
      userId: params.userId,
      timezone: params.timezone,
      startDateStr: monthStartStr(m3),
      endDateStr: localToday(params.timezone),
      accountId: params.accountId,
    }),
  ])

  const catMap = new Map(categories.map(c => [c.id, c]))
  const subNameMap = new Map(
    categories.flatMap(c => c.subcategories.map(s => [s.id, s.name] as const))
  )

  // Compute comparison baselines per (type, categoryId) using recognised income/expense classifications
  const recognisedCells = comparisonResult.cells.filter(
    c => c.classification === "INCOME" || c.classification === "EXPENSE" || c.classification === "EXPENSE_REFUND"
  )
  const compLookup = new Map<string, Map<string, Prisma.Decimal>>()
  for (const cell of recognisedCells) {
    const effectiveType: TransactionType = cell.classification === "INCOME" ? "CREDIT" : "DEBIT"
    const signedAmt = cell.classification === "EXPENSE_REFUND" ? cell.amount.negated() : cell.amount
    const key = `${effectiveType}:${cell.categoryId}`
    const monthTotals = compLookup.get(key) ?? new Map<string, Prisma.Decimal>()
    monthTotals.set(
      cell.monthKey,
      (monthTotals.get(cell.monthKey) ?? new Prisma.Decimal(0)).plus(signedAmt)
    )
    compLookup.set(key, monthTotals)
  }

  function buildDirectionBreakdown(targetType: TransactionType): {
    totalExact: string
    items: CategoryBreakdownItem[]
  } {
    const filtered = mainResult.cells.filter(c =>
      targetType === "CREDIT"
        ? c.classification === "INCOME"
        : c.classification === "EXPENSE" || c.classification === "EXPENSE_REFUND"
    )
    let grandTotal = new Prisma.Decimal(0)

    const byCat = new Map<
      string,
      {
        amount: Prisma.Decimal
        count: number
        subs: Map<string, { amount: Prisma.Decimal; count: number }>
      }
    >()

    for (const c of filtered) {
      const signedAmt = c.classification === "EXPENSE_REFUND" ? c.amount.negated() : c.amount
      grandTotal = grandTotal.plus(signedAmt)
      const entry = byCat.get(c.categoryId) ?? {
        amount: new Prisma.Decimal(0),
        count: 0,
        subs: new Map(),
      }
      entry.amount = entry.amount.plus(signedAmt)
      entry.count += c.count
      const subEntry = entry.subs.get(c.subcategoryId) ?? {
        amount: new Prisma.Decimal(0),
        count: 0,
      }
      subEntry.amount = subEntry.amount.plus(signedAmt)
      subEntry.count += c.count
      entry.subs.set(c.subcategoryId, subEntry)
      byCat.set(c.categoryId, entry)
    }

    const items: CategoryBreakdownItem[] = Array.from(byCat.entries())
      .sort((a, b) => b[1].amount.comparedTo(a[1].amount))
      .map(([categoryId, data]) => {
        const cat = catMap.get(categoryId)
        const pct = grandTotal.gt(0) ? data.amount.div(grandTotal).mul(100).toFixed(1) : "0.0"

        const monthTotals = compLookup.get(`${targetType}:${categoryId}`)
        const curAmt = monthTotals?.get(curMonth) ?? new Prisma.Decimal(0)
        const p1Amt = monthTotals?.get(m1) ?? new Prisma.Decimal(0)
        const p2Amt = monthTotals?.get(m2) ?? new Prisma.Decimal(0)
        const p3Amt = monthTotals?.get(m3) ?? new Prisma.Decimal(0)
        const avg3Amt = p1Amt.plus(p2Amt).plus(p3Amt).div(3)

        const subcategories = Array.from(data.subs.entries())
          .sort((a, b) => b[1].amount.comparedTo(a[1].amount))
          .map(([subcategoryId, s]) => ({
            subcategoryId,
            subcategoryName: subNameMap.get(subcategoryId) ?? "Subcategory",
            amountExact: s.amount.toFixed(2),
            amountNumber: Number(s.amount.toFixed(2)),
            percentageOfCategory: data.amount.gt(0)
              ? s.amount.div(data.amount).mul(100).toFixed(1)
              : "0.0",
            transactionCount: s.count,
          }))

        return {
          categoryId,
          categoryName: cat?.name ?? "Category",
          color: cat?.color ?? "#6366F1",
          amountExact: data.amount.toFixed(2),
          amountNumber: Number(data.amount.toFixed(2)),
          percentage: pct,
          transactionCount: data.count,
          vsPrevMonth: compareAmounts(curAmt, p1Amt),
          vsPrev3Avg: compareAmounts(curAmt, avg3Amt),
          subcategories,
        }
      })

    return { totalExact: grandTotal.toFixed(2), items }
  }

  const debits = buildDirectionBreakdown("DEBIT")
  const credits = buildDirectionBreakdown("CREDIT")

  // Build monthly multi-category debit trend for top 5 debit categories
  const topDebitCats = debits.items.slice(0, 5)
  const monthlyCategoryTrends = mainResult.split.allMonths.map(m => {
    const isPartial = mainResult.split.partialMonthKeys.has(m)
    const row: Record<string, string | number> = {
      monthKey: m,
      monthLabel: formatShortMonthLabel(m, isPartial),
    }
    for (const top of topDebitCats) {
      const sum = mainResult.cells
        .filter(c => c.monthKey === m && c.type === "DEBIT" && c.categoryId === top.categoryId)
        .reduce((acc, c) => acc.plus(c.amount), new Prisma.Decimal(0))
      row[top.categoryName] = Number(sum.toFixed(2))
    }
    return row
  })

  return {
    debits,
    credits,
    topDebitCategories: topDebitCats.map(c => ({
      id: c.categoryId,
      name: c.categoryName,
      color: c.color,
    })),
    monthlyCategoryTrends,
    hasPartialMonths: mainResult.split.partialMonthKeys.size > 0,
  }
}

export async function getInvestmentContributionAnalytics(params: {
  userId: string
  timezone: string
  startDateStr?: string
  endDateStr?: string
  accountId?: string
}) {
  const dateFilter: Prisma.DateTimeFilter = {}
  if (params.startDateStr) {
    const { localDateStartUtc } = await import("../timezone")
    dateFilter.gte = localDateStartUtc(params.startDateStr, params.timezone)
  }
  if (params.endDateStr) {
    const { localDateStartUtc, addDaysStr } = await import("../timezone")
    dateFilter.lt = localDateStartUtc(addDaysStr(params.endDateStr, 1), params.timezone)
  }

  const grouped = await db.transaction.groupBy({
    by: ["fundName"],
    where: {
      userId: params.userId,
      voidedAt: null,
      type: "DEBIT",
      fundName: { not: null },
      ...(params.accountId ? { accountId: params.accountId } : {}),
      ...(Object.keys(dateFilter).length ? { transactionDate: dateFilter } : {}),
    },
    _sum: { amount: true },
    _count: { _all: true },
  })

  let periodTotal = new Prisma.Decimal(0)
  const funds = grouped
    .filter(g => g.fundName && g._sum.amount)
    .map(g => {
      const amt = g._sum.amount!
      periodTotal = periodTotal.plus(amt)
      return {
        fundName: g.fundName!,
        totalExact: amt.toFixed(2),
        totalNumber: Number(amt.toFixed(2)),
        count: g._count._all,
      }
    })
    .sort((a, b) => new Prisma.Decimal(b.totalExact).comparedTo(a.totalExact))

  return {
    periodTotalExact: periodTotal.toFixed(2),
    funds,
  }
}

/**
 * Single-pass Dashboard analytics loader: fetches MonthlyFinancialSummary and
 * Category metadata in ONE parallel round-trip covering both the selected range
 * and the 3-completed-month comparison window, eliminating 8+ duplicate queries.
 */
export async function getUnifiedDashboardAnalytics(params: {
  userId: string
  timezone: string
  startDateStr: string
  endDateStr: string
}) {
  const curMonth = localMonthKey(params.timezone)
  const m1 = shiftMonth(curMonth, -1)
  const m2 = shiftMonth(curMonth, -2)
  const m3 = shiftMonth(curMonth, -3)
  const compStartStr = monthStartStr(m3)
  const curEndStr = monthEndStr(curMonth)

  const unionStart = params.startDateStr < compStartStr ? params.startDateStr : compStartStr
  const unionEnd = params.endDateStr > curEndStr ? params.endDateStr : curEndStr
  const todayStr = localToday(params.timezone)

  const [categories, accounts, unionData, mainRangeCells] = await Promise.all([
    db.category.findMany({
      where: { userId: params.userId, excludeFromCashFlow: false },
      include: { subcategories: true },
    }),
    db.financialAccount.findMany({
      where: { userId: params.userId },
      select: { id: true, isLiquid: true, type: true },
    }),
    loadHybridCells({
      userId: params.userId,
      timezone: params.timezone,
      startDateStr: unionStart,
      endDateStr: unionEnd,
    }),
    // Only run a separate partial query if custom range has mid-month boundaries
    params.startDateStr.endsWith("-01") &&
    params.endDateStr === monthEndStr(params.endDateStr.slice(0, 7))
      ? Promise.resolve(null)
      : loadHybridCells({
          userId: params.userId,
          timezone: params.timezone,
          startDateStr: params.startDateStr,
          endDateStr: params.endDateStr,
        }),
  ])

  const mainSplit = splitRangeForHybridAnalytics(
    params.startDateStr,
    params.endDateStr,
    params.timezone,
    todayStr
  )
  const mainMonthsSet = new Set(mainSplit.allMonths)
  const mainCells = mainRangeCells
    ? mainRangeCells.cells
    : unionData.cells.filter(c => mainMonthsSet.has(c.monthKey))

  const liquidAccountIds = new Set(
    accounts.filter(a => a.isLiquid && a.type !== "CREDIT_CARD").map(a => a.id)
  )

  // 1. Recognised income/expense series + Liquid Cash-Flow Delta for selected period
  const monthMap = new Map<string, { credits: Prisma.Decimal; debits: Prisma.Decimal }>()
  for (const m of mainSplit.allMonths) {
    monthMap.set(m, { credits: new Prisma.Decimal(0), debits: new Prisma.Decimal(0) })
  }
  let liquidInflows = new Prisma.Decimal(0)
  let liquidOutflows = new Prisma.Decimal(0)
  let investmentTotal = new Prisma.Decimal(0)

  for (const c of mainCells) {
    if (liquidAccountIds.has(c.accountId)) {
      if (c.type === "CREDIT") liquidInflows = liquidInflows.plus(c.amount)
      else liquidOutflows = liquidOutflows.plus(c.amount)
    }
    if (c.classification === "INVESTMENT_CONTRIBUTION") {
      investmentTotal = investmentTotal.plus(c.amount)
    }
    const bucket = monthMap.get(c.monthKey)
    if (!bucket) continue
    if (c.classification === "INCOME") bucket.credits = bucket.credits.plus(c.amount)
    else if (c.classification === "EXPENSE") bucket.debits = bucket.debits.plus(c.amount)
    else if (c.classification === "EXPENSE_REFUND") bucket.debits = bucket.debits.minus(c.amount)
  }

  let totalCredits = new Prisma.Decimal(0)
  let totalDebits = new Prisma.Decimal(0)
  const series: MonthlySeriesPoint[] = []
  for (const m of mainSplit.allMonths) {
    const b = monthMap.get(m)!
    const delta = b.credits.minus(b.debits)
    totalCredits = totalCredits.plus(b.credits)
    totalDebits = totalDebits.plus(b.debits)
    const isPartial = mainSplit.partialMonthKeys.has(m)
    series.push({
      monthKey: m,
      monthLabel: formatShortMonthLabel(m, isPartial),
      isPartial,
      credits: Number(b.credits.toFixed(2)),
      debits: Number(b.debits.toFixed(2)),
      delta: Number(delta.toFixed(2)),
      creditsExact: b.credits.toFixed(2),
      debitsExact: b.debits.toFixed(2),
      deltaExact: delta.toFixed(2),
    })
  }
  const cashFlowDelta = totalCredits.minus(totalDebits)
  const monthCount = Math.max(mainSplit.allMonths.length, 1)
  const averageMonthlyDelta = cashFlowDelta.div(monthCount)

  // 2. Benchmark comparisons (current month vs prev month & prev 3 completed months)
  const compMonths = [m3, m2, m1, curMonth]
  const compTotals = new Map<string, { credits: Prisma.Decimal; debits: Prisma.Decimal }>()
  for (const m of compMonths) {
    compTotals.set(m, { credits: new Prisma.Decimal(0), debits: new Prisma.Decimal(0) })
  }
  for (const c of unionData.cells) {
    const b = compTotals.get(c.monthKey)
    if (!b) continue
    if (c.classification === "INCOME") b.credits = b.credits.plus(c.amount)
    else if (c.classification === "EXPENSE") b.debits = b.debits.plus(c.amount)
    else if (c.classification === "EXPENSE_REFUND") b.debits = b.debits.minus(c.amount)
  }
  const getComp = (m: string) => {
    const b = compTotals.get(m)!
    return { c: b.credits, d: b.debits, net: b.credits.minus(b.debits) }
  }
  const cCur = getComp(curMonth)
  const c1 = getComp(m1)
  const c2 = getComp(m2)
  const c3 = getComp(m3)

  const comparisons = {
    credits: {
      vsPrevMonth: compareAmounts(cCur.c, c1.c),
      vsPrev3Avg: compareAmounts(cCur.c, c1.c.plus(c2.c).plus(c3.c).div(3)),
    },
    debits: {
      vsPrevMonth: compareAmounts(cCur.d, c1.d),
      vsPrev3Avg: compareAmounts(cCur.d, c1.d.plus(c2.d).plus(c3.d).div(3)),
    },
    delta: {
      vsPrevMonth: compareAmounts(cCur.net, c1.net),
      vsPrev3Avg: compareAmounts(cCur.net, c1.net.plus(c2.net).plus(c3.net).div(3)),
    },
  }

  // 3. Category distributions (debits & credits)
  const catMap = new Map(categories.map(c => [c.id, c]))
  const subNameMap = new Map(
    categories.flatMap(c => c.subcategories.map(s => [s.id, s.name] as const))
  )

  const compCatLookup = new Map<string, Map<string, Prisma.Decimal>>()
  for (const cell of unionData.cells) {
    if (!compTotals.has(cell.monthKey)) continue
    if (
      cell.classification !== "INCOME" &&
      cell.classification !== "EXPENSE" &&
      cell.classification !== "EXPENSE_REFUND"
    ) {
      continue
    }
    const effectiveType: TransactionType = cell.classification === "INCOME" ? "CREDIT" : "DEBIT"
    const signedAmt = cell.classification === "EXPENSE_REFUND" ? cell.amount.negated() : cell.amount
    const key = `${effectiveType}:${cell.categoryId}`
    const mt = compCatLookup.get(key) ?? new Map<string, Prisma.Decimal>()
    mt.set(cell.monthKey, (mt.get(cell.monthKey) ?? new Prisma.Decimal(0)).plus(signedAmt))
    compCatLookup.set(key, mt)
  }

  function buildDirection(targetType: TransactionType) {
    const filtered = mainCells.filter(c =>
      targetType === "CREDIT"
        ? c.classification === "INCOME"
        : c.classification === "EXPENSE" || c.classification === "EXPENSE_REFUND"
    )
    let grand = new Prisma.Decimal(0)
    const byCat = new Map<
      string,
      { amount: Prisma.Decimal; count: number; subs: Map<string, { amount: Prisma.Decimal; count: number }> }
    >()
    for (const c of filtered) {
      const signedAmt = c.classification === "EXPENSE_REFUND" ? c.amount.negated() : c.amount
      grand = grand.plus(signedAmt)
      const entry = byCat.get(c.categoryId) ?? { amount: new Prisma.Decimal(0), count: 0, subs: new Map() }
      entry.amount = entry.amount.plus(signedAmt)
      entry.count += c.count
      const se = entry.subs.get(c.subcategoryId) ?? { amount: new Prisma.Decimal(0), count: 0 }
      se.amount = se.amount.plus(signedAmt)
      se.count += c.count
      entry.subs.set(c.subcategoryId, se)
      byCat.set(c.categoryId, entry)
    }

    const items: CategoryBreakdownItem[] = Array.from(byCat.entries())
      .sort((a, b) => b[1].amount.comparedTo(a[1].amount))
      .map(([categoryId, data]) => {
        const cat = catMap.get(categoryId)
        const mt = compCatLookup.get(`${targetType}:${categoryId}`)
        const curA = mt?.get(curMonth) ?? new Prisma.Decimal(0)
        const p1A = mt?.get(m1) ?? new Prisma.Decimal(0)
        const p2A = mt?.get(m2) ?? new Prisma.Decimal(0)
        const p3A = mt?.get(m3) ?? new Prisma.Decimal(0)
        return {
          categoryId,
          categoryName: cat?.name ?? "Category",
          color: cat?.color ?? "#6366F1",
          amountExact: data.amount.toFixed(2),
          amountNumber: Number(data.amount.toFixed(2)),
          percentage: grand.gt(0) ? data.amount.div(grand).mul(100).toFixed(1) : "0.0",
          transactionCount: data.count,
          vsPrevMonth: compareAmounts(curA, p1A),
          vsPrev3Avg: compareAmounts(curA, p1A.plus(p2A).plus(p3A).div(3)),
          subcategories: Array.from(data.subs.entries())
            .sort((a, b) => b[1].amount.comparedTo(a[1].amount))
            .map(([subcategoryId, s]) => ({
              subcategoryId,
              subcategoryName: subNameMap.get(subcategoryId) ?? "Subcategory",
              amountExact: s.amount.toFixed(2),
              amountNumber: Number(s.amount.toFixed(2)),
              percentageOfCategory: data.amount.gt(0) ? s.amount.div(data.amount).mul(100).toFixed(1) : "0.0",
              transactionCount: s.count,
            })),
        }
      })

    return { totalExact: grand.toFixed(2), items }
  }

  const liquidCashFlowDelta = liquidInflows.minus(liquidOutflows)

  return {
    cashFlow: {
      totalCredits: totalCredits.toFixed(2),
      totalDebits: totalDebits.toFixed(2),
      cashFlowDelta: cashFlowDelta.toFixed(2),
      averageMonthlyDelta: averageMonthlyDelta.toFixed(2),
      averageMonthlyDeltaNumber: Number(averageMonthlyDelta.toFixed(2)),
      liquidInflows: liquidInflows.toFixed(2),
      liquidOutflows: liquidOutflows.toFixed(2),
      liquidCashFlowDelta: liquidCashFlowDelta.toFixed(2),
      investmentTotal: investmentTotal.toFixed(2),
      monthCount: mainSplit.allMonths.length,
      hasPartialMonths: mainSplit.partialMonthKeys.size > 0,
      series,
    },
    comparisons,
    categoryAnalytics: {
      debits: buildDirection("DEBIT"),
      credits: buildDirection("CREDIT"),
    },
  }
}
