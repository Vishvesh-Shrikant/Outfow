import Link from "next/link"
import { BarChart3, LogOut } from "lucide-react"
import {
  OfflineBanner,
  PrimaryNav,
  type PrimaryNavItem,
  SectionSubNav,
  ThemeToggleButton,
} from "@/components/app-shell-controls"
import { Button } from "@/components/ui/primitives"

const NAV_ITEMS: PrimaryNavItem[] = [
  { href: "/", label: "Dashboard", iconKey: "dashboard" },
  {
    href: "/transactions",
    label: "Transactions",
    iconKey: "transactions",
    subItems: [
      { href: "/transactions", label: "All" },
      { href: "/recurring", label: "Recurring" },
    ],
  },
  {
    href: "/accounts",
    label: "Accounts",
    iconKey: "accounts",
    subItems: [
      { href: "/accounts", label: "Bank" },
      { href: "/credit-cards", label: "Cards" },
    ],
  },
  {
    href: "/investments",
    label: "Wealth",
    iconKey: "investments",
    subItems: [
      { href: "/investments", label: "Investments" },
      { href: "/net-worth", label: "Net Worth" },
    ],
  },
  {
    href: "/analytics",
    label: "Insights",
    iconKey: "analytics",
    subItems: [
      { href: "/analytics", label: "Analytics" },
      { href: "/recaps", label: "Recap" },
    ],
  },
  {
    href: "/settings",
    label: "Settings",
    iconKey: "settings",
    subItems: [
      { href: "/settings", label: "Preferences" },
      { href: "/categories", label: "Categories" },
    ],
  },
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

          <PrimaryNav items={NAV_ITEMS} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-3 py-5 sm:px-6 sm:py-6 lg:px-8">
        <SectionSubNav items={NAV_ITEMS} />
        <div className="outflow-page-enter">{children}</div>
      </main>
    </div>
  )
}
