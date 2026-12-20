import { Suspense } from "react"
import type { DashboardPeriod } from "@prisma/client"
import { AnalyticsPageClient } from "@/components/analytics-page-client"
import { Card, CardContent } from "@/components/ui/primitives"
import { ChartCardSkeleton, LedgerTableSkeleton, PageHeaderSkeleton } from "@/components/ui/skeletons"
import { db } from "@/lib/db"
import {
  getCashFlowSeries,
  getCategoryAnalytics,
  resolveAnalyticsDateRange,
} from "@/lib/services/analytics.service"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"

async function AnalyticsContent({
  userId,
  timezone,
  defaultPeriod,
  query,
}: {
  userId: string
  timezone: string
  defaultPeriod: DashboardPeriod
  query: Record<string, string | undefined>
}) {
  const [accounts, resolved] = await Promise.all([
    db.financialAccount.findMany({ where: { userId }, orderBy: { name: "asc" } }),
    resolveAnalyticsDateRange({
      userId,
      timezone,
      preset: query.period,
      customStart: query.startDate,
      customEnd: query.endDate,
      fallbackPreset: defaultPeriod,
    }),
  ])

  const [analytics, cashFlow] = await Promise.all([
    getCategoryAnalytics({
      userId,
      timezone,
      startDateStr: resolved.startDateStr,
      endDateStr: resolved.endDateStr,
      accountId: query.account || undefined,
    }),
    getCashFlowSeries({
      userId,
      timezone,
      startDateStr: resolved.startDateStr,
      endDateStr: resolved.endDateStr,
      accountId: query.account || undefined,
    }),
  ])

  return (
    <AnalyticsPageClient
      accounts={accounts.map(a => ({ id: a.id, name: a.name }))}
      initialRange={{
        preset: resolved.preset,
        startDateStr: resolved.startDateStr,
        endDateStr: resolved.endDateStr,
      }}
      initialAnalytics={analytics}
      initialCashFlow={{
        series: cashFlow.series,
        averageMonthlyDeltaNumber: cashFlow.averageMonthlyDeltaNumber,
        averageMonthlyDelta: cashFlow.averageMonthlyDelta,
      }}
      initialAccountId={query.account ?? ""}
    />
  )
}

export default async function CategoryAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams

  return (
    <Suspense
      fallback={
        <div className="space-y-6">
          <PageHeaderSkeleton />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ChartCardSkeleton height="h-56" />
            <ChartCardSkeleton height="h-56" />
          </div>
          <Card>
            <CardContent className="pt-5">
              <LedgerTableSkeleton rows={6} />
            </CardContent>
          </Card>
        </div>
      }
    >
      <AnalyticsContent
        userId={ctx.userId}
        timezone={ctx.timezone}
        defaultPeriod={ctx.preferences.defaultDashboardPeriod}
        query={query}
      />
    </Suspense>
  )
}
