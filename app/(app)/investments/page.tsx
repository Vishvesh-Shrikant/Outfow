import Link from "next/link"
import { ExternalLink, TrendingUp } from "lucide-react"
import { saveTransaction } from "@/app/actions"
import { IdempotencyInput } from "@/components/idempotency-input"
import { StatusBanner } from "@/components/status-banner"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"
import { db } from "@/lib/db"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { catchUpUserRecurringSchedules } from "@/lib/services/recurring.service"
import { queryTransactionsPage } from "@/lib/services/transactions.service"
import { formatLocalDate, fromDbDate, localToday } from "@/lib/timezone"
import { formatINR } from "@/lib/utils"

export default async function InvestmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams
  const todayStr = localToday(ctx.timezone)

  await catchUpUserRecurringSchedules(ctx.userId, ctx.timezone)

  const [accounts, investmentCategories, sipOccurrences, distinctFunds, historyPage] =
    await Promise.all([
      db.financialAccount.findMany({
        where: { userId: ctx.userId, archivedAt: null },
        orderBy: { name: "asc" },
      }),
      db.category.findMany({
        where: { userId: ctx.userId, archivedAt: null, requiresFundName: true },
        orderBy: { name: "asc" },
        include: { subcategories: { where: { archivedAt: null }, orderBy: { name: "asc" } } },
      }),
      db.paymentOccurrence.findMany({
        where: {
          userId: ctx.userId,
          status: "PENDING",
          category: { requiresFundName: true },
          recurringPayment: { status: "ACTIVE" },
        },
        orderBy: [{ dueDate: "asc" }, { id: "asc" }],
        take: 20,
        include: { account: { select: { name: true } } },
      }),
      db.transaction.findMany({
        where: {
          userId: ctx.userId,
          voidedAt: null,
          fundName: { not: null },
          category: { requiresFundName: true },
        },
        distinct: ["fundName"],
        select: { fundName: true },
        orderBy: { fundName: "asc" },
      }),
      queryTransactionsPage({
        userId: ctx.userId,
        timezone: ctx.timezone,
        type: "DEBIT",
        onlyInvestments: true,
        fundName: query.fund || undefined,
        accountId: query.account || undefined,
        startDate: query.startDate || undefined,
        endDate: query.endDate || undefined,
        cursor: query.cursor || null,
        limit: 20,
      }),
    ])

  const ready =
    accounts.length > 0 && investmentCategories.some(c => c.subcategories.length > 0)

  const filterParams: Record<string, string> = {}
  for (const k of ["fund", "account", "startDate", "endDate"]) {
    if (query[k]) filterParams[k] = query[k]!
  }

  return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Investments &amp; SIP Contributions</h1>
            <p className="text-sm text-[var(--muted)] mt-1">
              Track mutual fund SIPs, stock/FD/PPF/NPS contributions, and period totals. Live NAV, XIRR, and portfolio valuation are handled externally on MFCentral.
            </p>
          </div>
          <Button asChild>
            <a href="https://www.mfcentral.com/" target="_blank" rel="noreferrer">
              Open MFCentral
              <ExternalLink className="h-4 w-4" />
            </a>
          </Button>
        </div>

        <StatusBanner saved={query.saved} error={query.error} />

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Upcoming &amp; Overdue SIP Commitments</CardTitle>
                <CardDescription>
                  Active recurring investment schedules awaiting confirmation.
                </CardDescription>
              </div>
              <Button asChild variant="secondary" size="sm">
                <Link href="/recurring">Manage SIP Schedules →</Link>
              </Button>
            </CardHeader>
            <CardContent>
              {sipOccurrences.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">No pending SIP occurrences right now.</p>
              ) : (
                <ul className="divide-y divide-[var(--border)] text-xs">
                  {sipOccurrences.map(occ => {
                    const dueStr = fromDbDate(occ.dueDate)
                    const isOverdue = dueStr < todayStr
                    return (
                      <li key={occ.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold">{occ.fundName || occ.paymentName}</span>
                          <span className="text-[var(--muted)] block">
                            Due {dueStr} · {occ.account.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge tone={isOverdue ? "debit" : dueStr === todayStr ? "delta" : "primary"}>
                            {isOverdue ? "Overdue" : dueStr === todayStr ? "Due Today" : "Upcoming"}
                          </Badge>
                          <strong className="tabular-nums">{formatINR(occ.expectedAmount)}</strong>
                          <Button asChild variant="secondary" size="sm">
                            <Link href="/recurring">Confirm</Link>
                          </Button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

        <Card>
          <CardHeader>
            <CardTitle>Log Manual Investment Contribution</CardTitle>
          </CardHeader>
          <CardContent>
            {!ready ? (
              <p className="text-sm text-[var(--muted)]">
                Configure an active <Link href="/accounts" className="text-[var(--primary)] underline">account</Link> and an{" "}
                <Link href="/categories" className="text-[var(--primary)] underline">Investments category</Link> first.
              </p>
            ) : (
              <form action={saveTransaction} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
                <IdempotencyInput />
                <input type="hidden" name="type" value="DEBIT" />
                <input type="hidden" name="returnTo" value="/investments" />

                <label className="field lg:col-span-2">
                  Fund / Instrument Name
                  <input
                    name="fundName"
                    required
                    maxLength={150}
                    placeholder="e.g. UTI Nifty 50 Index Fund"
                  />
                </label>

                <label className="field">
                  Amount (INR)
                  <input
                    name="amount"
                    inputMode="decimal"
                    required
                    pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                    placeholder="10000.00"
                  />
                </label>

                <label className="field">
                  Account
                  <select name="accountId" required>
                    <option value="">Select account</option>
                    {accounts.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  Asset Subcategory
                  <select name="subcategoryId" required>
                    {investmentCategories.map(cat => (
                      <optgroup key={cat.id} label={cat.name}>
                        {cat.subcategories.map(sub => (
                          <option key={sub.id} value={sub.id}>
                            {sub.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>

                <label className="field">
                  Date
                  <input name="date" type="date" required defaultValue={todayStr} />
                </label>

                <label className="field sm:col-span-2 lg:col-span-4">
                  Note / Description (optional)
                  <input name="description" maxLength={500} placeholder="Monthly SIP or lump-sum top-up" />
                </label>

                <div className="sm:col-span-2">
                  <Button type="submit" className="w-full">
                    <TrendingUp className="h-4 w-4" />
                    Record Contribution
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Historical Investment Contributions</CardTitle>
          </CardHeader>
            <CardContent className="space-y-4">
              <form method="GET" action="/investments" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
                <label className="field">
                  Fund Filter
                  <select name="fund" defaultValue={query.fund ?? ""}>
                    <option value="">All funds</option>
                    {distinctFunds.map(f => (
                      <option key={f.fundName!} value={f.fundName!}>
                        {f.fundName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Account
                  <select name="account" defaultValue={query.account ?? ""}>
                    <option value="">All accounts</option>
                    {accounts.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  From Date
                  <input name="startDate" type="date" defaultValue={query.startDate ?? ""} />
                </label>
                <label className="field">
                  To Date
                  <input name="endDate" type="date" defaultValue={query.endDate ?? ""} />
                </label>
                <div className="flex items-center gap-2">
                  <Button type="submit" size="sm">
                    Filter
                  </Button>
                  <Button asChild variant="ghost" size="sm">
                    <Link href="/investments">Reset</Link>
                  </Button>
                </div>
              </form>

              {historyPage.items.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--muted)]">
                  No investment transactions match your filters.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-left text-[var(--muted)]">
                        <th className="py-2 pr-2">Date</th>
                        <th className="py-2 px-2">Fund</th>
                        <th className="py-2 px-2">Subcategory</th>
                        <th className="py-2 px-2">Account</th>
                        <th className="py-2 pl-2 text-right">Contribution</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {historyPage.items.map(row => (
                        <tr key={row.id}>
                          <td className="py-2.5 pr-2 tabular-nums">
                            {formatLocalDate(row.transactionDate, ctx.timezone)}
                          </td>
                          <td className="py-2.5 px-2 font-medium">{row.fundName}</td>
                          <td className="py-2.5 px-2 text-[var(--muted)]">{row.subcategory.name}</td>
                          <td className="py-2.5 px-2 text-[var(--muted)]">{row.account.name}</td>
                          <td className="py-2.5 pl-2 text-right tabular-nums font-semibold">
                            {formatINR(row.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {historyPage.nextCursor && (
                <div className="flex justify-end">
                  <Button asChild variant="secondary" size="sm">
                    <Link
                      href={{
                        pathname: "/investments",
                        query: { ...filterParams, cursor: historyPage.nextCursor },
                      }}
                    >
                      Next Page →
                    </Link>
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
      </div>
  )
}
