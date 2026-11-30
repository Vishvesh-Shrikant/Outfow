import { AnalyticsPageClient } from "@/components/analytics-page-client"
import { db } from "@/lib/db"
import {
  getCategoryAnalytics,
  resolveAnalyticsDateRange,
} from "@/lib/services/analytics.service"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"

export default async function CategoryAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams

  const [accounts, resolved] = await Promise.all([
    db.financialAccount.findMany({ where: { userId: ctx.userId }, orderBy: { name: "asc" } }),
    resolveAnalyticsDateRange({
      userId: ctx.userId,
      timezone: ctx.timezone,
      preset: query.period,
      customStart: query.startDate,
      customEnd: query.endDate,
      fallbackPreset: ctx.preferences.defaultDashboardPeriod,
    }),
  ])

  const analytics = await getCategoryAnalytics({
    userId: ctx.userId,
    timezone: ctx.timezone,
    startDateStr: resolved.startDateStr,
    endDateStr: resolved.endDateStr,
    accountId: query.account || undefined,
  })

  return (
    <AnalyticsPageClient
      accounts={accounts.map(a => ({ id: a.id, name: a.name }))}
      initialRange={{
        preset: resolved.preset,
        startDateStr: resolved.startDateStr,
        endDateStr: resolved.endDateStr,
      }}
      initialAnalytics={analytics}
      initialAccountId={query.account ?? ""}
    />
  )
}
