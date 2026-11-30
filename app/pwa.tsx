"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { BellRing } from "lucide-react"

/**
 * Registers /sw.js and implements Section 19's Installed PWA Push Subscription
 * Recovery check: if notifications were previously granted on this device,
 * verifies the browser's PushSubscription against PostgreSQL and offers
 * re-registration if iOS/browser evicted or rotated it.
 */
export function Pwa() {
  const [needsReRegistration, setNeedsReRegistration] = useState(false)

  useEffect(() => {
    const onSynced = () => setNeedsReRegistration(false)
    window.addEventListener("outflow:push-synced", onSynced)
    return () => window.removeEventListener("outflow:push-synced", onSynced)
  }, [])

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return

    navigator.serviceWorker
      .register("/sw.js")
      .then(async reg => {
        if (!("PushManager" in window) || !("Notification" in window)) return
        if (Notification.permission !== "granted") return

        const sub = await reg.pushManager.getSubscription()
        if (!sub) {
          setNeedsReRegistration(true)
          return
        }

        const res = await fetch("/api/push/subscription/check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        }).catch(() => null)

        // Only prompt if authenticated (status 200) and subscription is invalid/missing
        if (res && res.status === 200) {
          const data = (await res.json()) as { valid: boolean }
          if (!data.valid) setNeedsReRegistration(true)
        }
      })
      .catch(console.error)
  }, [])

  if (!needsReRegistration) return null

  return (
    <div
      role="status"
      className="fixed bottom-4 right-4 z-40 max-w-sm rounded-xl border border-[var(--primary)]/40 bg-[var(--surface)] p-3.5 shadow-xl text-xs flex items-start gap-3"
    >
      <BellRing className="h-4 w-4 text-[var(--primary)] shrink-0 mt-0.5" />
      <div className="space-y-1.5">
        <p className="font-semibold m-0">Push Subscription Needs Refresh</p>
        <p className="text-[var(--muted)] m-0">
          Your browser rotated or cleared its Web Push token. Re-sync in Settings to keep receiving payment reminders.
        </p>
        <div className="flex items-center gap-3 pt-0.5">
          <Link
            href="/settings"
            onClick={() => setNeedsReRegistration(false)}
            className="font-semibold text-[var(--primary)] hover:underline"
          >
            Open Settings →
          </Link>
          <button
            type="button"
            onClick={() => setNeedsReRegistration(false)}
            className="text-[var(--muted)] hover:text-[var(--text)] bg-transparent border-0 p-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  )
}
