import type { RecurrenceFrequency } from "@prisma/client"
import { addDaysStr, daysInMonth } from "./timezone"

/**
 * Pure calendar recurrence calculator with original-anchor month-end clamping.
 *
 * Example (anchor = 2026-01-31, MONTHLY):
 *   2026-01-31 -> 2026-02-28 -> 2026-03-31 -> 2026-04-30 -> 2026-05-31
 * Leap year (anchor = 2028-01-31, MONTHLY):
 *   2028-01-31 -> 2028-02-29 -> 2028-03-31
 * Leap day yearly (anchor = 2024-02-29, YEARLY):
 *   2024-02-29 -> 2025-02-28 -> 2026-02-28 -> 2027-02-28 -> 2028-02-29
 */
export function nextRecurrenceDate(
  currentDueStr: string,
  anchorDateStr: string,
  frequency: RecurrenceFrequency
): string {
  if (frequency === "WEEKLY") {
    return addDaysStr(currentDueStr, 7)
  }

  const [curYear, curMonth] = currentDueStr.split("-").map(Number)
  const [, anchorMonth, anchorDay] = anchorDateStr.split("-").map(Number)

  const monthStep =
    frequency === "MONTHLY" ? 1 : frequency === "QUARTERLY" ? 3 : 12

  const targetFirst = new Date(Date.UTC(curYear, curMonth - 1 + monthStep, 1))
  const targetYear = targetFirst.getUTCFullYear()
  const targetMonth =
    frequency === "YEARLY" ? anchorMonth : targetFirst.getUTCMonth() + 1

  const clampedDay = Math.min(anchorDay, daysInMonth(targetYear, targetMonth))
  return `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`
}

/**
 * Advances `nextOccurrenceDate` past `endDateStr` Check: returns null if the
 * candidate exceeds an optional `endDateStr`.
 */
export function boundedNextRecurrenceDate(
  currentDueStr: string,
  anchorDateStr: string,
  frequency: RecurrenceFrequency,
  endDateStr?: string | null
): string | null {
  const candidate = nextRecurrenceDate(currentDueStr, anchorDateStr, frequency)
  if (endDateStr && candidate > endDateStr) return null
  return candidate
}

/**
 * Generates all due dates starting from `firstUnmaterializedStr` up through
 * `horizonStr` (bounded by `endDateStr` and `maxCount` to protect batch work).
 * Used both on schedule creation and by cron missed-execution recovery.
 */
export function collectDueDatesThrough(params: {
  nextOccurrenceStr: string | null
  anchorDateStr: string
  frequency: RecurrenceFrequency
  horizonStr: string
  endDateStr?: string | null
  maxCount?: number
}): { dueDates: string[]; nextAfter: string | null } {
  const {
    nextOccurrenceStr,
    anchorDateStr,
    frequency,
    horizonStr,
    endDateStr = null,
    maxCount = 60,
  } = params

  if (!nextOccurrenceStr) return { dueDates: [], nextAfter: null }
  if (endDateStr && nextOccurrenceStr > endDateStr) {
    return { dueDates: [], nextAfter: null }
  }

  const dueDates: string[] = []
  let cursor: string | null = nextOccurrenceStr

  while (cursor && cursor <= horizonStr && dueDates.length < maxCount) {
    if (endDateStr && cursor > endDateStr) {
      cursor = null
      break
    }
    dueDates.push(cursor)
    cursor = boundedNextRecurrenceDate(cursor, anchorDateStr, frequency, endDateStr)
  }

  return { dueDates, nextAfter: cursor }
}

/**
 * Finds the first occurrence date in the schedule sequence that falls on or
 * after `minDateStr` (used when resuming a paused schedule without changing
 * its recurrence anchor, so dates that fell during the pause are skipped).
 */
export function firstOccurrenceOnOrAfter(params: {
  anchorDateStr: string
  startDateStr: string
  frequency: RecurrenceFrequency
  minDateStr: string
  endDateStr?: string | null
}): string | null {
  const { anchorDateStr, startDateStr, frequency, minDateStr, endDateStr = null } = params
  let cursor: string | null = startDateStr
  let guard = 0
  while (cursor && cursor < minDateStr && guard < 2000) {
    cursor = boundedNextRecurrenceDate(cursor, anchorDateStr, frequency, endDateStr)
    guard++
  }
  if (!cursor) return null
  if (endDateStr && cursor > endDateStr) return null
  return cursor
}
