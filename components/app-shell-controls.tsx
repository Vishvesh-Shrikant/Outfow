"use client"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import {
  CalendarClock,
  CreditCard,
  FolderKanban,
  Landmark,
  LayoutDashboard,
  Moon,
  PieChart,
  ReceiptText,
  Scale,
  Settings,
  Sparkles,
  Sun,
  TrendingUp,
  WifiOff,
} from "lucide-react"
import { Button } from "@/components/ui/primitives"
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
      className="bg-[var(--debit-bg)] border-b border-[var(--debit)]/40 text-[var(--debit)] px-4 py-2 text-xs font-medium flex items-center justify-center gap-2"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>You&apos;re offline. Reconnect to save changes.</span>
    </div>
  )
}

export function ThemeToggleButton({
  initialTheme = "LIGHT",
}: {
  initialTheme?: "SYSTEM" | "LIGHT" | "DARK"
}) {
  const [theme, setTheme] = useState<"system" | "light" | "dark">(
    initialTheme.toLowerCase() as "system" | "light" | "dark"
  )

  useEffect(() => {
    const saved = localStorage.getItem("outflow-theme") as "system" | "light" | "dark" | null
    const active = saved ?? (initialTheme.toLowerCase() as "system" | "light" | "dark")
    setTheme(active)
    document.documentElement.setAttribute("data-theme", active)
  }, [initialTheme])

  function cycleTheme() {
    const next = theme === "dark" ? "light" : theme === "light" ? "system" : "dark"
    setTheme(next)
    localStorage.setItem("outflow-theme", next)
    document.documentElement.setAttribute("data-theme", next)
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={cycleTheme}
      title={`Appearance: ${theme} (click to switch)`}
      aria-label={`Switch theme (current: ${theme})`}
    >
      {theme === "light" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      <span className="hidden sm:inline capitalize">{theme}</span>
    </Button>
  )
}

const NAV_ICONS = {
  dashboard: LayoutDashboard,
  transactions: ReceiptText,
  accounts: Landmark,
  "credit-cards": CreditCard,
  recurring: CalendarClock,
  investments: TrendingUp,
  "net-worth": Scale,
  analytics: PieChart,
  recaps: Sparkles,
  categories: FolderKanban,
  settings: Settings,
} as const

export type NavIconKey = keyof typeof NAV_ICONS

export interface SubNavItem {
  href: string
  label: string
}

export interface PrimaryNavItem {
  href: string
  label: string
  iconKey: NavIconKey
  subItems?: SubNavItem[]
}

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
  const [optimisticHref, setOptimisticHref] = useState<string | null>(null)
  const navRef = useRef<HTMLElement | null>(null)
  const itemRefs = useRef<Record<string, HTMLAnchorElement | null>>({})
  const visitedAtRef = useRef<Map<string, number>>(new Map())
  const [pill, setPill] = useState<{
    left: number
    top: number
    width: number
    height: number
    ready: boolean
  }>({ left: 0, top: 0, width: 0, height: 0, ready: false })

  useEffect(() => {
    setOptimisticHref(null)
    const now = Date.now()
    const lastVisited = visitedAtRef.current.get(pathname)
    visitedAtRef.current.set(pathname, now)
    // When returning to a cached tab after >10s, refresh silently in the background
    if (lastVisited !== undefined && now - lastVisited > 10_000) {
      startTransition(() => {
        router.refresh()
      })
    }
  }, [pathname, router])

  const activeHref =
    optimisticHref ??
    items.find(item => matchesItem(pathname, item))?.href ??
    "/"

  const measureActive = useCallback(
    (scrollIntoCenter = false) => {
      const el = itemRefs.current[activeHref]
      if (!el) return
      setPill({
        left: el.offsetLeft,
        top: el.offsetTop,
        width: el.offsetWidth,
        height: el.offsetHeight,
        ready: true,
      })
      if (scrollIntoCenter) {
        el.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" })
      }
    },
    [activeHref]
  )

  useLayoutEffect(() => {
    measureActive(true)
  }, [measureActive])

  useEffect(() => {
    const onResize = () => measureActive(false)
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [measureActive])

  return (
    <nav
      ref={navRef}
      aria-label="Primary navigation"
      className="relative flex items-center gap-1 overflow-x-auto pb-2.5 pt-0.5 scrollbar-none -mx-1 px-1"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 rounded-lg bg-[var(--selected-bg)] border border-[var(--primary)]/30 shadow-xs"
        style={{
          transform: `translate3d(${pill.left}px, ${pill.top}px, 0)`,
          width: `${pill.width}px`,
          height: `${pill.height}px`,
          opacity: pill.ready ? 1 : 0,
          transition:
            "transform 340ms cubic-bezier(0.22, 1, 0.36, 1), width 340ms cubic-bezier(0.22, 1, 0.36, 1), height 340ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease",
        }}
      />
      {items.map(item => {
        const Icon = NAV_ICONS[item.iconKey]
        const active = item.href === activeHref
        return (
          <Link
            key={item.href}
            ref={el => {
              itemRefs.current[item.href] = el
            }}
            href={item.href}
            onMouseEnter={() => router.prefetch(item.href)}
            onFocus={() => router.prefetch(item.href)}
            onClick={() => setOptimisticHref(item.href)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative z-10 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium no-underline transition-colors duration-200 shrink-0",
              active
                ? "text-[var(--selected-text)]"
                : "text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)]/60"
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            {item.label}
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
  const subItems = activeGroup?.subItems

  if (!subItems || subItems.length === 0) return null

  return (
    <div
      role="navigation"
      aria-label={`${activeGroup.label} sections`}
      className="mb-5 flex items-center gap-1 border-b border-[var(--border)]"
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
              "relative -mb-px px-3.5 py-2 text-sm font-medium no-underline border-b-2 transition-colors",
              active
                ? "border-[var(--primary)] text-[var(--text)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--text)] hover:border-[var(--border)]"
            )}
          >
            {sub.label}
          </Link>
        )
      })}
    </div>
  )
}

export function NavLink({
  href,
  children,
}: {
  href: string
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const active = pathname === href || (href !== "/" && pathname.startsWith(href))

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium no-underline transition-colors shrink-0",
        active
          ? "bg-[var(--selected-bg)] text-[var(--selected-text)] border border-[var(--primary)]/30"
          : "text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)]"
      )}
    >
      {children}
    </Link>
  )
}
