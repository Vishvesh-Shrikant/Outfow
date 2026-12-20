import Link from "next/link"
import {
  MobileBottomNav,
  MobileBottomNav,
  OfflineBanner,
  PrimaryNav,
  type PrimaryNavItem,
  SectionSubNav,
  UserMenu,
  UserMenu,
} from "@/components/app-shell-controls"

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
    iconKey: "wealth",
    iconKey: "wealth",
    subItems: [
      { href: "/investments", label: "Investments" },
      { href: "/net-worth", label: "Net Worth" },
    ],
  },
  {
    href: "/analytics",
    label: "Insights",
    iconKey: "insights",
    iconKey: "insights",
    subItems: [
      { href: "/analytics", label: "Analytics" },
      { href: "/recaps", label: "Recap" },
    ],
  },
]

export function AppShell({
  children,
  userName,
  timezone,
  initialTheme = "DARK",
  initialTheme = "DARK",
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
  const syncedTimeLabel = new Intl.DateTimeFormat("en-IN", {
  const syncedTimeLabel = new Intl.DateTimeFormat("en-IN", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    hour12: true,
  }).format(new Date(syncedAtIso))

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)] text-[var(--text)]">
      <OfflineBanner />

      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)] pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-6 min-w-0">
            <Link
              href="/"
              aria-label="Outflow home"
              className="flex items-center gap-2 no-underline shrink-0"
            >
              <img
                src="/OutflowLogo-Metadata.png"
                alt=""
                className="h-6 w-6 rounded-[6px] object-contain"
              />
              <span className="text-[15px] font-semibold tracking-tight text-[var(--text)]">
                Outflow
              </span>
            </Link>

            <PrimaryNav items={NAV_ITEMS} />
            </Link>

            <PrimaryNav items={NAV_ITEMS} />
          </div>

          <UserMenu
            userName={userName || "Account"}
            syncedTimeLabel={syncedTimeLabel}
            initialTheme={initialTheme}
            logoutAction={logoutAction}
          />
          <UserMenu
            userName={userName || "Account"}
            syncedTimeLabel={syncedTimeLabel}
            initialTheme={initialTheme}
            logoutAction={logoutAction}
          />
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 md:pb-12">
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 md:pb-12">
        <SectionSubNav items={NAV_ITEMS} />
        {children}
        {children}
      </main>

      <MobileBottomNav items={NAV_ITEMS} />

      <MobileBottomNav items={NAV_ITEMS} />
    </div>
  )
}
