"use client"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { startTransition, useEffect, useRef, useState } from "react"
import { startTransition, useEffect, useRef, useState } from "react"
import {
  ChevronDown,
  ChevronDown,
  FolderKanban,
  Landmark,
  LayoutDashboard,
  LogOut,
  LogOut,
  Moon,
  PieChart,
  ReceiptText,
  Settings,
  Sun,
  TrendingUp,
  WifiOff,
} from "lucide-react"
import { IconCrossfade } from "@/components/ui/primitives"
import { cn } from "@/lib/utils"

export function OfflineBanner() {
  const [online, setOnline] = useState(true)

  useEffect(() => {
    setOnline(navigator.onLine)
    const onOnline = () => setOnline(true)
    const onOffline = () => setOnline(false)
    window.addEventListener("online", onOnline)
    window.addEventListener("offline", onOffline)
    return () => {
      window.removeEventListener("online", onOnline)
      window.removeEventListener("offline", onOffline)
    }
  }, [])

  if (online) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-[var(--debit-bg)] text-[var(--debit)] px-4 py-2 text-xs font-medium flex items-center justify-center gap-2"
      className="bg-[var(--debit-bg)] text-[var(--debit)] px-4 py-2 text-xs font-medium flex items-center justify-center gap-2"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>You&apos;re offline. Reconnect to save changes.</span>
    </div>
  )
}

export interface SubNavItem {
  href: string
  label: string
}

export type NavIconKey = "dashboard" | "transactions" | "accounts" | "wealth" | "insights"

const MOBILE_ICONS = {
  dashboard: LayoutDashboard,
  transactions: ReceiptText,
  accounts: Landmark,
  wealth: TrendingUp,
  insights: PieChart,
} as const

export type NavIconKey = "dashboard" | "transactions" | "accounts" | "wealth" | "insights"

const MOBILE_ICONS = {
  dashboard: LayoutDashboard,
  transactions: ReceiptText,
  accounts: Landmark,
  wealth: TrendingUp,
  insights: PieChart,
} as const

export interface PrimaryNavItem {
  href: string
  label: string
  iconKey: NavIconKey
  subItems?: SubNavItem[]
}

export const SETTINGS_SUB_ITEMS: SubNavItem[] = [
  { href: "/settings", label: "Preferences" },
  { href: "/categories", label: "Categories" },
]

export const SETTINGS_SUB_ITEMS: SubNavItem[] = [
  { href: "/settings", label: "Preferences" },
  { href: "/categories", label: "Categories" },
]

function matchesItem(pathname: string, item: PrimaryNavItem): boolean {
  if (item.href === "/") return pathname === "/"
  if (pathname === item.href || pathname.startsWith(`${item.href}/`)) return true
  if (item.subItems) {
    return item.subItems.some(
      sub => pathname === sub.href || pathname.startsWith(`${sub.href}/`)
    )
  }
  return false
}

export function PrimaryNav({ items }: { items: PrimaryNavItem[] }) {
  const pathname = usePathname()
  const router = useRouter()
  const visitedAtRef = useRef<Map<string, number>>(new Map())

  useEffect(() => {
    const now = Date.now()
    const lastVisited = visitedAtRef.current.get(pathname)
    visitedAtRef.current.set(pathname, now)
    if (lastVisited !== undefined && now - lastVisited > 10_000) {
      startTransition(() => {
        router.refresh()
      })
    }
  }, [pathname, router])

  return (
    <nav
      aria-label="Primary navigation"
      className="hidden md:flex items-center gap-1 h-14"
    >
      className="hidden md:flex items-center gap-1 h-14"
    >
      {items.map(item => {
        const active = matchesItem(pathname, item)
        const active = matchesItem(pathname, item)
        return (
          <Link
            key={item.href}
            href={item.href}
            onMouseEnter={() => router.prefetch(item.href)}
            onFocus={() => router.prefetch(item.href)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative inline-flex items-center h-14 px-3 text-sm font-medium no-underline transition-colors",
              "relative inline-flex items-center h-14 px-3 text-sm font-medium no-underline transition-colors",
              active
                ? "text-[var(--text)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text)]"
                ? "text-[var(--text)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text)]"
            )}
          >
            {item.label}
            {active && (
              <span
                aria-hidden="true"
                className="absolute inset-x-3 bottom-0 h-[2px] bg-[var(--primary)]"
              />
            )}
            {active && (
              <span
                aria-hidden="true"
                className="absolute inset-x-3 bottom-0 h-[2px] bg-[var(--primary)]"
              />
            )}
          </Link>
        )
      })}
    </nav>
  )
}

export function SectionSubNav({ items }: { items: PrimaryNavItem[] }) {
  const pathname = usePathname()
  const router = useRouter()


  const activeGroup = items.find(item => matchesItem(pathname, item))
  const isSettingsGroup =
    pathname === "/settings" ||
    pathname.startsWith("/settings/") ||
    pathname === "/categories" ||
    pathname.startsWith("/categories/")

  const subItems = isSettingsGroup ? SETTINGS_SUB_ITEMS : activeGroup?.subItems
  const label = isSettingsGroup ? "Settings" : activeGroup?.label
  const isSettingsGroup =
    pathname === "/settings" ||
    pathname.startsWith("/settings/") ||
    pathname === "/categories" ||
    pathname.startsWith("/categories/")

  const subItems = isSettingsGroup ? SETTINGS_SUB_ITEMS : activeGroup?.subItems
  const label = isSettingsGroup ? "Settings" : activeGroup?.label

  if (!subItems || subItems.length === 0) return null

  return (
    <div
      role="navigation"
      aria-label={`${label} sections`}
      className="mb-6 flex items-center gap-1 border-b border-[var(--border)] overflow-x-auto overflow-y-hidden whitespace-nowrap scrollbar-none"
      aria-label={`${label} sections`}
      className="mb-6 flex items-center gap-1 border-b border-[var(--border)] overflow-x-auto overflow-y-hidden whitespace-nowrap scrollbar-none"
    >
      {subItems.map(sub => {
        const active = pathname === sub.href || pathname.startsWith(`${sub.href}/`)
        return (
          <Link
            key={sub.href}
            href={sub.href}
            onMouseEnter={() => router.prefetch(sub.href)}
            onFocus={() => router.prefetch(sub.href)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative inline-flex items-center px-3.5 py-2.5 text-sm font-medium no-underline transition-colors shrink-0",
              "relative inline-flex items-center px-3.5 py-2.5 text-sm font-medium no-underline transition-colors shrink-0",
              active
                ? "text-[var(--text)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text)]"
                ? "text-[var(--text)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text)]"
            )}
          >
            {sub.label}
            {active && (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--primary)]"
              />
            )}
            {active && (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--primary)]"
              />
            )}
          </Link>
        )
      })}
    </div>
  )
}

export function MobileBottomNav({ items }: { items: PrimaryNavItem[] }) {
  const pathname = usePathname()
  const router = useRouter()

  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--bg)]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-cols-5 h-16">
        {items.map(item => {
          const active = matchesItem(pathname, item)
          const Icon = MOBILE_ICONS[item.iconKey]
          return (
            <Link
              key={item.href}
              href={item.href}
              onTouchStart={() => router.prefetch(item.href)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex flex-col items-center justify-center gap-1 text-[11px] font-medium no-underline transition-colors active:opacity-75",
                active ? "text-[var(--primary)]" : "text-[var(--muted)] hover:text-[var(--text)]"
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}

export function UserMenu({
  userName,
  syncedTimeLabel,
  initialTheme = "DARK",
  logoutAction,
}: {
  userName: string
  syncedTimeLabel: string
  initialTheme?: "SYSTEM" | "LIGHT" | "DARK"
  logoutAction: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [theme, setTheme] = useState<"system" | "light" | "dark">(
    initialTheme.toLowerCase() as "system" | "light" | "dark"
  )
  const menuRef = useRef<HTMLDivElement | null>(null)
export function MobileBottomNav({ items }: { items: PrimaryNavItem[] }) {
  const pathname = usePathname()
  const router = useRouter()

  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--bg)]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-cols-5 h-16">
        {items.map(item => {
          const active = matchesItem(pathname, item)
          const Icon = MOBILE_ICONS[item.iconKey]
          return (
            <Link
              key={item.href}
              href={item.href}
              onTouchStart={() => router.prefetch(item.href)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex flex-col items-center justify-center gap-1 text-[11px] font-medium no-underline transition-colors active:opacity-75",
                active ? "text-[var(--primary)]" : "text-[var(--muted)] hover:text-[var(--text)]"
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}

export function UserMenu({
  userName,
  syncedTimeLabel,
  initialTheme = "DARK",
  logoutAction,
}: {
  userName: string
  syncedTimeLabel: string
  initialTheme?: "SYSTEM" | "LIGHT" | "DARK"
  logoutAction: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [theme, setTheme] = useState<"system" | "light" | "dark">(
    initialTheme.toLowerCase() as "system" | "light" | "dark"
  )
  const menuRef = useRef<HTMLDivElement | null>(null)
  const pathname = usePathname()

  useEffect(() => {
    const saved = localStorage.getItem("outflow-theme") as "system" | "light" | "dark" | null
    const active = saved ?? (initialTheme.toLowerCase() as "system" | "light" | "dark")
    setTheme(active)
    document.documentElement.setAttribute("data-theme", active)
  }, [initialTheme])

  useEffect(() => {
    setOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!open) return
    function onPointerDown(e: PointerEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  function cycleTheme(e: React.MouseEvent<HTMLButtonElement>) {
    const next = theme === "dark" ? "light" : theme === "light" ? "system" : "dark"
    const apply = () => {
      setTheme(next)
      localStorage.setItem("outflow-theme", next)
      document.documentElement.setAttribute("data-theme", next)
    }

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (reducedMotion) {
      apply()
      return
    }

    const rect = e.currentTarget.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    )

    const docWithTransition = document as Document & {
      startViewTransition?: (cb: () => void) => { ready: Promise<void> }
    }

    if (typeof docWithTransition.startViewTransition === "function") {
      const transition = docWithTransition.startViewTransition(() => {
        apply()
      })
      transition.ready
        .then(() => {
          document.documentElement.animate(
            {
              clipPath: [
                `circle(0px at ${x}px ${y}px)`,
                `circle(${endRadius}px at ${x}px ${y}px)`,
              ],
            },
            {
              duration: 360,
              easing: "cubic-bezier(0.22, 1, 0.36, 1)",
              pseudoElement: "::view-transition-new(root)",
            }
          )
        })
        .catch(() => {})
    } else {
      const overlay = document.createElement("div")
      overlay.className = "outflow-theme-wipe-fallback"
      document.body.appendChild(overlay)
      window.setTimeout(apply, 140)
      window.setTimeout(() => overlay.remove(), 380)
    }
  }

  const initial = userName.trim().charAt(0).toUpperCase() || "A"

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center gap-2 h-9 px-2.5 rounded-[8px] text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)] transition-colors"
      >
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--surface-elevated)] text-xs font-semibold text-[var(--text)]">
          {initial}
        </span>
        <span className="hidden sm:inline max-w-[120px] truncate text-[13px] text-[var(--text)]">
          {userName}
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-[var(--muted)]" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+6px)] z-50 w-56 rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] p-1.5"
        >
          <div className="px-2.5 py-2 border-b border-[var(--border)]">
            <p className="text-[13px] font-medium text-[var(--text)] truncate m-0">{userName}</p>
            <p className="text-[11px] text-[var(--muted)] m-0 mt-0.5">Synced {syncedTimeLabel}</p>
          </div>

          <div className="py-1">
            <Link
              href="/categories"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)] no-underline"
            >
              <FolderKanban className="h-3.5 w-3.5 text-[var(--muted)]" />
              Categories
            </Link>
            <Link
              href="/settings"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)] no-underline"
            >
              <Settings className="h-3.5 w-3.5 text-[var(--muted)]" />
              Settings
            </Link>
            <button
              type="button"
              role="menuitem"
              onClick={cycleTheme}
              className="flex w-full items-center justify-between gap-2.5 rounded-[8px] px-2.5 py-2 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)] text-left"
            >
              <span className="inline-flex items-center gap-2.5">
                <IconCrossfade
                  showSecond={theme === "light"}
                  first={<Moon className="h-3.5 w-3.5 text-[var(--muted)]" />}
                  second={<Sun className="h-3.5 w-3.5 text-[var(--muted)]" />}
                />
                Theme
              </span>
              <span className="text-xs capitalize text-[var(--muted)]">{theme}</span>
            </button>
          </div>

          <div className="pt-1 border-t border-[var(--border)]">
            <form action={logoutAction}>
              <button
                type="submit"
                role="menuitem"
                className="flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-[13px] text-[var(--text-secondary)] hover:text-[var(--debit)] hover:bg-[var(--hover-bg)] text-left"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
