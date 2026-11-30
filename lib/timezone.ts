/**
 * Timezone-aware calendar and period boundaries.
 *
 * All calendar-month analytics, due-date comparisons, and hybrid summary/raw
 * splits are anchored in the authenticated user's configured IANA timezone
 * (default: Asia/Kolkata).
 */

export function isValidTimezone(tz: string): boolean {
  if (!tz || !tz.trim()) return false
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export function formatLocalDate(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date)
  const y = parts.find(p => p.type === "year")!.value
  const m = parts.find(p => p.type === "month")!.value
  const d = parts.find(p => p.type === "day")!.value
  return `${y}-${m}-${d}`
}

export function localToday(timezone: string, now: Date = new Date()): string {
  return formatLocalDate(now, timezone)
}

export function localMonthKey(timezone: string, now: Date = new Date()): string {
  return formatLocalDate(now, timezone).slice(0, 7)
}

export function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate()
}

export function monthStartStr(monthKey: string): string {
  return `${monthKey}-01`
}

export function monthEndStr(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number)
  const last = daysInMonth(y, m)
  return `${monthKey}-${String(last).padStart(2, "0")}`
}

export function shiftMonth(monthKey: string, deltaMonths: number): string {
  const [y, m] = monthKey.split("-").map(Number)
  const d = new Date(Date.UTC(y, m - 1 + deltaMonths, 1))
  return d.toISOString().slice(0, 7)
}

export function addDaysStr(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number)
  const next = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return next.toISOString().slice(0, 10)
}

export function listMonthsBetween(startMonthKey: string, endMonthKey: string): string[] {
  if (startMonthKey > endMonthKey) return []
  const out: string[] = []
  let cursor = startMonthKey
  while (cursor <= endMonthKey) {
    out.push(cursor)
    cursor = shiftMonth(cursor, 1)
  }
  return out
}

function getZoneOffsetMs(utcInstant: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(utcInstant)
  const get = (t: string) => Number(parts.find(p => p.type === t)!.value)
  const hour = get("hour") === 24 ? 0 : get("hour")
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), hour, get("minute"), get("second"))
  const truncatedInstant = Math.floor(utcInstant.getTime() / 1000) * 1000
  return asUtc - truncatedInstant
}

/**
 * Converts a local calendar date ("YYYY-MM-DD") and wall-clock ("HH:MM:SS")
 * in `timezone` into an exact UTC Date (converges cleanly across DST shifts).
 */
export function localDateTimeToUtc(dateStr: string, timeStr: string, timezone: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number)
  const [hh = 0, mm = 0, ss = 0] = timeStr.split(":").map(Number)
  const naiveUtcMs = Date.UTC(y, m - 1, d, hh, mm, ss, 0)
  let guess = naiveUtcMs - getZoneOffsetMs(new Date(naiveUtcMs), timezone)
  guess = naiveUtcMs - getZoneOffsetMs(new Date(guess), timezone)
  return new Date(guess)
}

export function localDateStartUtc(dateStr: string, timezone: string): Date {
  return localDateTimeToUtc(dateStr, "00:00:00", timezone)
}

/** For @db.Date columns stored as UTC midnight calendar dates in PostgreSQL. */
export function toDbDate(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`)
}

export function fromDbDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export interface PartialMonthSlice {
  monthKey: string
  startDateStr: string
  endDateStr: string
  startUtc: Date
  endUtcExclusive: Date
}

export interface HybridRangeSplit {
  allMonths: string[]
  completeMonths: string[]
  partialSlices: PartialMonthSlice[]
  partialMonthKeys: Set<string>
}

/**
 * Splits an inclusive [startDateStr, endDateStr] local range into non-overlapping
 * complete calendar months (served by MonthlyFinancialSummary) and leading/trailing
 * partial-month slices (served by raw Transaction aggregation).
 *
 * Also flags the current in-progress calendar month in `partialMonthKeys` when
 * `todayStr` falls before the end of that month so the UI can clearly label it.
 */
export function splitRangeForHybridAnalytics(
  startDateStr: string,
  endDateStr: string,
  timezone: string,
  todayStr: string = localToday(timezone)
): HybridRangeSplit {
  if (startDateStr > endDateStr) {
    return { allMonths: [], completeMonths: [], partialSlices: [], partialMonthKeys: new Set() }
  }

  const firstMonth = startDateStr.slice(0, 7)
  const lastMonth = endDateStr.slice(0, 7)
  const allMonths = listMonthsBetween(firstMonth, lastMonth)
  const completeMonths: string[] = []
  const partialSlices: PartialMonthSlice[] = []
  const partialMonthKeys = new Set<string>()
  const currentMonth = todayStr.slice(0, 7)

  for (const m of allMonths) {
    const mStart = monthStartStr(m)
    const mEnd = monthEndStr(m)
    const sliceStart = startDateStr > mStart ? startDateStr : mStart
    const sliceEnd = endDateStr < mEnd ? endDateStr : mEnd
    const isFullRangeMonth = sliceStart === mStart && sliceEnd === mEnd

    if (m === currentMonth && todayStr < mEnd) {
      partialMonthKeys.add(m)
    }

    if (isFullRangeMonth) {
      completeMonths.push(m)
    } else {
      partialMonthKeys.add(m)
      partialSlices.push({
        monthKey: m,
        startDateStr: sliceStart,
        endDateStr: sliceEnd,
        startUtc: localDateStartUtc(sliceStart, timezone),
        endUtcExclusive: localDateStartUtc(addDaysStr(sliceEnd, 1), timezone),
      })
    }
  }

  return { allMonths, completeMonths, partialSlices, partialMonthKeys }
}
