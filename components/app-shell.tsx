import Link from "next/link"
import {
  BarChart3,
  CalendarClock,
  CreditCard,
  FolderKanban,
  Landmark,
  LayoutDashboard,
  LogOut,
  PieChart,
  ReceiptText,
  Scale,
  Settings,
  Sparkles,
  TrendingUp,
} from "lucide-react"
import { NavLink, OfflineBanner, ThemeToggleButton } from "@/components/app-shell-controls"
import { Button } from "@/components/ui/primitives"

const NAV_ITEMS = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/transactions", label: "Transactions", icon: ReceiptText },
  { href: "/accounts", label: "Accounts", icon: Landmark },
  { href: "/credit-cards", label: "Credit Cards", icon: CreditCard },
  { href: "/recurring", label: "Recurring", icon: CalendarClock },
  { href: "/investments", label: "Investments", icon: TrendingUp },
  { href: "/net-worth", label: "Net Worth", icon: Scale },
  { href: "/analytics", label: "Analytics", icon: PieChart },
  { href: "/recaps", label: "Recap", icon: Sparkles },
  { href: "/categories", label: "Categories", icon: FolderKanban },
  { href: "/settings", label: "Settings", icon: Settings },
]

export function AppShell({
  children,
  userName,
  timezone,
  initialTheme = "LIGHT",
  syncedAtIso,
  logoutAction,
}: {
  children: React.ReactNode
  userName?: string | null
  timezone: string
  initialTheme?: "SYSTEM" | "LIGHT" | "DARK"
  syncedAtIso: string
  logoutAction: () => Promise<void>
}) {
  const syncedFormatted = new Intl.DateTimeFormat("en-IN", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "short",
  }).format(new Date(syncedAtIso))

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)] text-[var(--text)]">
      <OfflineBanner />

      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8">
          <div className="flex h-14 items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Link
                href="/"
                aria-label="Outflow home"
                className="flex items-center no-underline shrink-0"
              >
                <img
                  src="/OutflowLogo.png"
                  alt="Outflow"
                  className="h-9 w-auto max-w-[160px] object-contain"
                />
              </Link>
              <span className="hidden md:inline-flex items-center gap-1.5 text-xs text-[var(--muted)] border border-[var(--border)] rounded-full px-2.5 py-0.5 truncate">
                <BarChart3 className="h-3 w-3 shrink-0 text-[var(--primary)]" />
                Synced {syncedFormatted} ({timezone})
              </span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {userName && (
                <Link
                  href="/settings"
                  title="Edit profile name in Settings"
                  className="hidden sm:inline text-xs font-medium text-[var(--text)] hover:text-[var(--primary)] no-underline truncate max-w-[160px]"
                >
                  {userName}
                </Link>
              )}
              <ThemeToggleButton initialTheme={initialTheme} />
              <form action={logoutAction}>
                <Button type="submit" variant="secondary" size="sm">
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign out</span>
                </Button>
              </form>
            </div>
          </div>

          <nav
            aria-label="Primary navigation"
            className="flex items-center gap-1 overflow-x-auto pb-2.5 pt-0.5 scrollbar-none -mx-1 px-1"
          >
            {NAV_ITEMS.map(item => {
              const Icon = item.icon
              return (
                <NavLink key={item.href} href={item.href}>
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  {item.label}
                </NavLink>
              )
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-3 py-5 sm:px-6 sm:py-6 lg:px-8">
        {children}
      </main>
    </div>
  )
}
