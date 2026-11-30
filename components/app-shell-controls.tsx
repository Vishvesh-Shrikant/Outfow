"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import { Moon, Sun, WifiOff } from "lucide-react"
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
      <span>
        Offline mode — financial mutations require an active internet connection so records are saved safely.
      </span>
    </div>
  )
}

export function ThemeToggleButton({
  initialTheme = "SYSTEM",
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
