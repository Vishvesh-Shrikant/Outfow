"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Bell, BellOff, RefreshCw, Smartphone } from "lucide-react"
import { Button, Badge } from "@/components/ui/primitives"

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/")
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

export function PushDeviceManager({
  vapidPublicKey,
  vapidConfigured,
}: {
  vapidPublicKey: string
  vapidConfigured: boolean
}) {
  const router = useRouter()
  const [supported, setSupported] = useState(false)
  const [permission, setPermission] = useState<NotificationPermission>("default")
  const [subscribed, setSubscribed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    const ok =
      typeof window !== "undefined" &&
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window
    setSupported(ok)
    if (!ok) return
    setPermission(Notification.permission)

    navigator.serviceWorker.ready
      .then(reg => reg.pushManager.getSubscription())
      .then(async sub => {
        if (!sub) {
          setSubscribed(false)
          return
        }
        const res = await fetch("/api/push/subscription/check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        }).catch(() => null)
        if (res && res.ok) {
          const data = (await res.json()) as { valid: boolean }
          setSubscribed(Boolean(data.valid))
        }
      })
      .catch(() => undefined)
  }, [])

  async function enableOnThisDevice() {
    if (!supported || !vapidConfigured) return
    setBusy(true)
    setMessage(null)
    try {
      const perm = await Notification.requestPermission()
      setPermission(perm)
      if (perm !== "granted") {
        setMessage("Notification permission was not granted by the browser/OS.")
        return
      }

      const reg = await navigator.serviceWorker.register("/sw.js")
      await navigator.serviceWorker.ready

      let sub = await reg.pushManager.getSubscription()
      const registerOnce = async (s: PushSubscription) => {
        const json = s.toJSON()
        return fetch("/api/push/subscription", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            endpoint: s.endpoint,
            keys: json.keys,
            userAgent: navigator.userAgent,
          }),
        })
      }

      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
        })
      }

      let response = await registerOnce(sub)

      // Section 32: if existing browser endpoint belonged to another user, rotate keys cleanly
      if (response.status === 409) {
        await sub.unsubscribe()
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
        })
        response = await registerOnce(sub)
      }

      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as { error?: string }
        throw new Error(errBody.error || "Failed to register push subscription.")
      }

      setSubscribed(true)
      setMessage("This device is now registered for Web Push reminders.")
      window.dispatchEvent(new Event("outflow:push-synced"))
      router.refresh()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not enable Web Push on this device.")
    } finally {
      setBusy(false)
    }
  }

  if (!vapidConfigured) {
    return (
      <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs text-[var(--muted)]">
        Set <code>NEXT_PUBLIC_VAPID_PUBLIC_KEY</code> and <code>VAPID_PRIVATE_KEY</code> in environment variables to enable browser/iPhone Home Screen Web Push delivery.
      </div>
    )
  }

  if (!supported) {
    return (
      <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs text-[var(--muted)] flex items-center gap-2">
        <Smartphone className="h-4 w-4 shrink-0" />
        <span>
          Web Push is unavailable in this tab. On iPhone (iOS 16.4+), tap <strong>Share → Add to Home Screen</strong> and open Outflow from your Home Screen first.
        </span>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">Current Browser / PWA Device</span>
          <Badge tone={subscribed ? "credit" : permission === "denied" ? "debit" : "neutral"}>
            {subscribed ? "Active" : permission === "denied" ? "Blocked" : "Not Registered"}
          </Badge>
        </div>
        <p className="text-xs text-[var(--muted)] m-0">
          {message || "Receive visible reminders for due payments, overdue commitments, and monthly recaps."}
        </p>
      </div>
      <Button type="button" size="sm" onClick={enableOnThisDevice} disabled={busy}>
        {busy ? (
          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
        ) : subscribed ? (
          <Bell className="h-3.5 w-3.5" />
        ) : (
          <BellOff className="h-3.5 w-3.5" />
        )}
        {subscribed ? "Re-sync Subscription" : "Enable on This Device"}
      </Button>
    </div>
  )
}
