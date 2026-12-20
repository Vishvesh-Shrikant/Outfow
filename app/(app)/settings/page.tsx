import { Suspense } from "react"
import Link from "next/link"
import { Download, KeyRound, ShieldAlert, Smartphone, Trash2 } from "lucide-react"
import {
  deleteAccountAction,
  manageSessionAction,
  revokePushDeviceAction,
  saveUserSettings,
} from "@/app/actions"
import { PushDeviceManager } from "@/components/push-device-manager"
import { StatusBanner } from "@/components/status-banner"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import { ListCardSkeleton } from "@/components/ui/skeletons"
import { listActiveSessions, requireAuthenticatedContext } from "@/lib/services/auth.service"
import { getVapidConfig, listUserPushDevices } from "@/lib/services/notifications.service"
import { formatLocalDate } from "@/lib/timezone"

const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Australia/Sydney",
]

async function DevicesAndSessionsSection({
  userId,
  timezone,
  sessionToken,
  vapidPublicKey,
  vapidConfigured,
}: {
  userId: string
  timezone: string
  sessionToken: string | null
  vapidPublicKey: string
  vapidConfigured: boolean
}) {
  const [sessions, pushDevices] = await Promise.all([
    listActiveSessions(userId),
    listUserPushDevices(userId),
  ])

  return (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-[var(--primary)]" />
                Registered Notification Devices
              </CardTitle>
              <CardDescription>
                Manage push notifications on your browsers and devices.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <PushDeviceManager
                vapidPublicKey={vapidPublicKey}
                vapidConfigured={vapidConfigured}
              />

              {pushDevices.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">No devices registered yet.</p>
              ) : (
                <ul className="divide-y divide-[var(--border)] text-xs">
                  {pushDevices.map(dev => {
                    const revoked = Boolean(dev.revokedAt)
                    return (
                      <li key={dev.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium truncate max-w-[240px]">
                              {dev.userAgent?.slice(0, 56) || "Browser / PWA Device"}
                            </span>
                            {revoked && <Badge tone="debit">Revoked</Badge>}
                          </div>
                          <span className="text-[var(--muted)] block mt-0.5">
                            Added {formatLocalDate(dev.createdAt, timezone)}
                            {dev.lastUsedAt ? ` · Last push ${formatLocalDate(dev.lastUsedAt, timezone)}` : ""}
                          </span>
                        </div>
                        {!revoked && (
                          <form action={revokePushDeviceAction}>
                            <input type="hidden" name="subscriptionId" value={dev.id} />
                            <Button type="submit" variant="ghost" size="sm">
                              Revoke
                            </Button>
                          </form>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-[var(--primary)]" />
                  Active Sessions
                </CardTitle>
                <CardDescription>
                  Sign out other devices anytime.
                </CardDescription>
              </div>
              {sessions.length > 1 && (
                <form action={manageSessionAction}>
                  <input type="hidden" name="intent" value="revoke-others" />
                  <Button type="submit" variant="secondary" size="sm">
                    Revoke Others
                  </Button>
                </form>
              )}
            </CardHeader>
            <CardContent>
              {sessions.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">Only this session is active.</p>
              ) : (
                <ul className="divide-y divide-[var(--border)] text-xs">
                  {sessions.map(s => {
                    const isCurrent = s.sessionToken === sessionToken
                    return (
                      <li key={s.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono">Session ••••{s.id.slice(-6)}</span>
                            {isCurrent && <span className="text-[var(--muted)]">(current)</span>}
                          </div>
                          <span className="text-[var(--muted)] block mt-0.5">
                            Expires {formatLocalDate(s.expires, timezone)}
                          </span>
                        </div>
                        {!isCurrent && (
                          <form action={manageSessionAction}>
                            <input type="hidden" name="intent" value="revoke-one" />
                            <input type="hidden" name="sessionId" value={s.id} />
                            <Button type="submit" variant="ghost" size="sm">
                              Revoke
                            </Button>
                          </form>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
  )
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams
  const vapid = getVapidConfig()

  const timezoneOptions = COMMON_TIMEZONES.includes(ctx.timezone)
    ? COMMON_TIMEZONES
    : [ctx.timezone, ...COMMON_TIMEZONES]

  return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Settings &amp; Preferences</h1>
            <p className="text-sm text-[var(--muted)] mt-1">
              Manage profile, notifications, devices, sessions, and data export.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button asChild variant="secondary" size="sm">
              <Link href="/accounts">Manage Accounts</Link>
            </Button>
            <Button asChild variant="secondary" size="sm">
              <Link href="/categories">Manage Categories</Link>
            </Button>
          </div>
        </div>

        <StatusBanner saved={query.saved} error={query.error} />

        <Card>
          <CardHeader>
            <CardTitle>Profile, Regional &amp; Notification Preferences</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={saveUserSettings} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <label className="field">
                  Display Name
                  <input name="name" maxLength={100} defaultValue={ctx.name ?? ""} placeholder="Your name" />
                </label>
                <label className="field">
                  Email (Account Identity)
                  <input value={ctx.email ?? ""} disabled className="opacity-65" />
                </label>
                <label className="field">
                  Timezone
                  <select name="timezone" defaultValue={ctx.timezone}>
                    {timezoneOptions.map(tz => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Base Currency
                  <input value={ctx.currency} disabled className="opacity-65" />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <label className="field">
                  Appearance
                  <select name="appearance" defaultValue={ctx.preferences.appearance}>
                    <option value="SYSTEM">System default</option>
                    <option value="DARK">Dark</option>
                    <option value="LIGHT">Light</option>
                  </select>
                </label>
                <label className="field">
                  Default Dashboard Period
                  <select
                    name="defaultDashboardPeriod"
                    defaultValue={ctx.preferences.defaultDashboardPeriod}
                  >
                    <option value="LAST_3_MONTHS">Last 3 months</option>
                    <option value="LAST_6_MONTHS">Last 6 months</option>
                    <option value="LAST_12_MONTHS">Last 12 months</option>
                    <option value="ALL_TIME">All time</option>
                  </select>
                </label>
                <label className="field">
                  Lock-Screen Notification Privacy
                  <select
                    name="notificationPrivacy"
                    defaultValue={ctx.preferences.notificationPrivacy}
                  >
                    <option value="HIDE_AMOUNTS">Payment name only (hide ₹ amounts)</option>
                    <option value="SHOW_AMOUNTS">Show payment name and ₹ amount</option>
                    <option value="GENERIC">Generic ("You have a financial reminder")</option>
                  </select>
                </label>
                <label className="field">
                  Overdue Reminder Interval (days, 0 = once)
                  <input
                    name="overdueReminderIntervalDays"
                    type="number"
                    min={0}
                    max={30}
                    defaultValue={ctx.preferences.overdueReminderIntervalDays}
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-6 text-xs text-[var(--muted)]">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    name="paymentReminders"
                    defaultChecked={ctx.preferences.paymentReminders}
                    className="min-h-0 h-4 w-4"
                  />
                  Enable due-date payment reminders
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    name="overdueReminders"
                    defaultChecked={ctx.preferences.overdueReminders}
                    className="min-h-0 h-4 w-4"
                  />
                  Enable overdue payment alerts
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    name="monthlyRecapNotifications"
                    defaultChecked={ctx.preferences.monthlyRecapNotifications}
                    className="min-h-0 h-4 w-4"
                  />
                  Notify when monthly recap is ready
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    name="investmentValuationReminders"
                    defaultChecked={ctx.preferences.investmentValuationReminders}
                    className="min-h-0 h-4 w-4"
                  />
                  Enable monthly investment valuation reminders (1st of month)
                </label>
              </div>

              <Button type="submit">Save Preferences</Button>
            </form>
          </CardContent>
        </Card>

        <Suspense
          fallback={
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <ListCardSkeleton rows={3} />
              <ListCardSkeleton rows={3} />
            </div>
          }
        >
          <DevicesAndSessionsSection
            userId={ctx.userId}
            timezone={ctx.timezone}
            sessionToken={ctx.sessionToken}
            vapidPublicKey={vapid.publicKey}
            vapidConfigured={vapid.configured}
          />
        </Suspense>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Data Export (CSV)</CardTitle>
              <CardDescription>
                Download your complete transaction ledger as CSV.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild variant="secondary">
                <a href="/api/export" download>
                  <Download className="h-4 w-4" />
                  Export Complete Ledger CSV
                </a>
              </Button>
            </CardContent>
          </Card>

          <Card className="border-[var(--debit)]/40">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[var(--debit)]">
                <ShieldAlert className="h-4 w-4" />
                Delete Account Permanently
              </CardTitle>
              <CardDescription>
                Permanently deletes your account and all financial data.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <details>
                <summary className="text-xs font-semibold text-[var(--debit)] cursor-pointer">
                  I want to permanently delete my account and all financial data
                </summary>
                <form action={deleteAccountAction} className="mt-3 flex flex-wrap items-end gap-2">
                  <label className="field flex-1 min-w-[200px]">
                    Type your email ({ctx.email}) to confirm
                    <input
                      name="confirmEmail"
                      type="email"
                      required
                      placeholder={ctx.email ?? "you@example.com"}
                    />
                  </label>
                  <Button type="submit" variant="destructive">
                    <Trash2 className="h-4 w-4" />
                    Confirm Permanent Purge
                  </Button>
                </form>
              </details>
            </CardContent>
          </Card>
        </div>
      </div>
  )
}
