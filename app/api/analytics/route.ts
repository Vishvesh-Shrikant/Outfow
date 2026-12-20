import { NextRequest, NextResponse } from "next/server"
import {
  getCashFlowSeries,
  getCategoryAnalytics,
  resolveAnalyticsDateRange,
} from "@/lib/services/analytics.service"
import { getAuthenticatedContext } from "@/lib/services/auth.service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthenticatedContext()
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const sp = req.nextUrl.searchParams
  const scope = sp.get("scope") || "cashflow"
  const preset = sp.get("preset")
  const startDate = sp.get("startDate")
  const endDate = sp.get("endDate")
  const accountId = sp.get("accountId") || undefined

  const resolved = await resolveAnalyticsDateRange({
    userId: ctx.userId,
    timezone: ctx.timezone,
    preset,
    customStart: startDate,
    customEnd: endDate,
    fallbackPreset: ctx.preferences.defaultDashboardPeriod,
  })

  if (scope === "insights") {
    const [categories, cashFlow] = await Promise.all([
      getCategoryAnalytics({
        userId: ctx.userId,
        timezone: ctx.timezone,
        startDateStr: resolved.startDateStr,
        endDateStr: resolved.endDateStr,
        accountId,
      }),
      getCashFlowSeries({
        userId: ctx.userId,
        timezone: ctx.timezone,
        startDateStr: resolved.startDateStr,
        endDateStr: resolved.endDateStr,
        accountId,
      }),
    ])
    return NextResponse.json({ range: resolved, data: categories, cashFlow })
  }

  if (scope === "categories") {
    const data = await getCategoryAnalytics({
      userId: ctx.userId,
      timezone: ctx.timezone,
      startDateStr: resolved.startDateStr,
      endDateStr: resolved.endDateStr,
      accountId,
    })
    return NextResponse.json({ range: resolved, data })
  }

  const data = await getCashFlowSeries({
    userId: ctx.userId,
    timezone: ctx.timezone,
    startDateStr: resolved.startDateStr,
    endDateStr: resolved.endDateStr,
    accountId,
  })
  return NextResponse.json({ range: resolved, data })
}
