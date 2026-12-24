"use client"

import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { usePathname, useSearchParams } from "next/navigation"
import { AlertCircle, CheckCircle2, X } from "lucide-react"
import { cn } from "@/lib/utils"

const SAVED_MESSAGES: Record<string, string> = {
  debit: "Debit recorded.",
  credit: "Credit recorded.",
  "transaction-updated": "Transaction updated.",
  "transaction-voided": "Transaction voided.",
  "account-created": "Account added.",
  "account-updated": "Account updated.",
  "account-archived": "Account archived.",
  "account-restored": "Account restored.",
  "category-saved": "Category saved.",
  "category-archived": "Category archived.",
  "category-restored": "Category restored.",
  "recurring-created": "Recurring schedule created.",
  "recurring-updated": "Recurring schedule updated.",
  "recurring-paused": "Recurring schedule paused.",
  "recurring-resumed": "Recurring schedule resumed.",
  "recurring-cancelled": "Recurring schedule cancelled.",
  "occurrence-skipped": "Occurrence skipped.",
  "payment-confirmed": "Payment confirmed and recorded.",
  "settings-saved": "Preferences saved.",
  "session-revoked": "Session revoked.",
  "sessions-revoked": "All other sessions revoked.",
  "device-revoked": "Push device removed.",
  "transfer-created": "Transfer recorded.",
  "transfer-updated": "Transfer updated.",
  "transfer-voided": "Transfer voided.",
  "opening-balance-saved": "Opening balance updated.",
  "balances-rebuilt": "Account balances rebuilt.",
  reconciled: "Account balance reconciled.",
  "reconciliation-pending": "Discrepancy saved for review.",
  "reconciliation-adjusted": "Balance adjustment recorded.",
  "card-created": "Credit card added.",
  "card-updated": "Credit card updated.",
  "statement-generated": "Statement generated.",
  "statement-confirmed": "Statement confirmed.",
  "repayment-recorded": "Card repayment recorded.",
  "investment-created": "Investment added.",
  "investment-updated": "Investment updated.",
  "investment-archived": "Investment archived.",
  "investment-closed": "Investment closed.",
  "investment-restored": "Investment restored.",
  "valuation-saved": "Valuation saved.",
  "contribution-linked": "Contribution linked.",
  "investment-withdrawn": "Withdrawal recorded.",
  "liability-created": "Liability added.",
  "liability-updated": "Liability updated.",
  "liability-archived": "Liability archived.",
  "liability-restored": "Liability restored.",
  "liability-settled": "Liability marked as settled.",
  "net-worth-refreshed": "Net worth refreshed.",
}

const TOAST_EVENT = "outflow:toast"

interface ToastPayload {
  id: number
  message: string
  isError: boolean
}

export function emitToast(message: string, isError = false) {
  if (typeof window === "undefined") return
  window.dispatchEvent(
    new CustomEvent(TOAST_EVENT, {
      detail: { message, isError },
    })
  )
}

function resolveErrorMessage(error: string): string {
  if (error === "conflict") return "This record changed elsewhere. Refresh and try again."
  if (error === "duplicate") return "Already saved."
  try {
    return decodeURIComponent(error)
  } catch {
    return error
  }
}

function resolveSavedMessage(saved: string): string {
  return SAVED_MESSAGES[saved] || "Changes saved."
}

/**
 * Mounted once in AppShell. Renders into document.body via a portal so no stacking
 * context can ever clip or hide it. Captures `?saved=` / `?error=` query params on
 * every route plus imperative `emitToast()` calls.
 */
export function GlobalToast() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [mounted, setMounted] = useState(false)
  const [toast, setToast] = useState<ToastPayload | null>(null)
  const [closing, setClosing] = useState(false)

  const timersRef = useRef<{ fade?: number; hide?: number; cleanUrl?: number }>({})
  const lastShownRef = useRef<{ key: string; at: number }>({ key: "", at: 0 })

  useEffect(() => {
    setMounted(true)
    return () => {
      if (timersRef.current.fade) window.clearTimeout(timersRef.current.fade)
      if (timersRef.current.hide) window.clearTimeout(timersRef.current.hide)
      if (timersRef.current.cleanUrl) window.clearTimeout(timersRef.current.cleanUrl)
    }
  }, [])

  function showToast(message: string, isError: boolean) {
    const dedupeKey = `${isError ? "e" : "s"}:${message}`
    const now = Date.now()
    if (lastShownRef.current.key === dedupeKey && now - lastShownRef.current.at < 800) {
      return
    }
    lastShownRef.current = { key: dedupeKey, at: now }

    if (timersRef.current.fade) window.clearTimeout(timersRef.current.fade)
    if (timersRef.current.hide) window.clearTimeout(timersRef.current.hide)

    setClosing(false)
    setToast({ id: now + Math.random(), message, isError })

    const duration = isError ? 6000 : 4000
    timersRef.current.fade = window.setTimeout(() => setClosing(true), duration)
    timersRef.current.hide = window.setTimeout(() => {
      setToast(null)
      setClosing(false)
    }, duration + 220)
  }

  function dismiss() {
    if (timersRef.current.fade) window.clearTimeout(timersRef.current.fade)
    if (timersRef.current.hide) window.clearTimeout(timersRef.current.hide)
    setClosing(true)
    timersRef.current.hide = window.setTimeout(() => {
      setToast(null)
      setClosing(false)
    }, 200)
  }

  // Listen for imperative client toasts (e.g. MonthlyValuationModal, StatusBanner)
  useEffect(() => {
    function onCustomToast(e: Event) {
      const detail = (e as CustomEvent<{ message: string; isError?: boolean }>).detail
      if (detail?.message) {
        showToast(detail.message, Boolean(detail.isError))
      }
    }
    window.addEventListener(TOAST_EVENT, onCustomToast)
    return () => window.removeEventListener(TOAST_EVENT, onCustomToast)
  }, [])

  // Capture ?saved= and ?error= query params on any route
  const savedParam = searchParams.get("saved")
  const errorParam = searchParams.get("error")

  useEffect(() => {
    if (!savedParam && !errorParam) return

    const isError = Boolean(errorParam)
    const message = errorParam
      ? resolveErrorMessage(errorParam)
      : resolveSavedMessage(savedParam!)

    showToast(message, isError)

    // Delay URL cleanup so Next.js router sync never interferes with toast mount
    if (timersRef.current.cleanUrl) window.clearTimeout(timersRef.current.cleanUrl)
    timersRef.current.cleanUrl = window.setTimeout(() => {
      try {
        const url = new URL(window.location.href)
        if (url.searchParams.has("saved") || url.searchParams.has("error")) {
          url.searchParams.delete("saved")
          url.searchParams.delete("error")
          window.history.replaceState(null, "", url.pathname + url.search + url.hash)
        }
      } catch {
        // Ignore URL cleanup errors
      }
    }, 900)
  }, [pathname, savedParam, errorParam])

  if (!mounted || !toast) return null

  return createPortal(
    <div
      key={toast.id}
      role={toast.isError ? "alert" : "status"}
      aria-live={toast.isError ? "assertive" : "polite"}
      className={cn(
        "fixed z-[9999] left-4 right-4 sm:left-auto sm:right-6 bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-6 sm:w-auto sm:max-w-sm",
        "flex items-center gap-2.5 rounded-[12px] border bg-[var(--surface-elevated)] px-4 py-3 text-sm shadow-xl",
        toast.isError
          ? "border-[var(--debit)]/50 text-[var(--text)]"
          : "border-[var(--credit)]/50 text-[var(--text)]",
        closing ? "outflow-toast-out" : "outflow-toast-in"
      )}
    >
      {toast.isError ? (
        <AlertCircle className="h-4 w-4 shrink-0 text-[var(--debit)]" />
      ) : (
        <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--credit)]" />
      )}
      <span className="flex-1 text-[13px] font-medium leading-snug">{toast.message}</span>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss notification"
        className="rounded-[6px] p-1 text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)] bg-transparent border-0 shrink-0 cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>,
    document.body
  )
}

/**
 * Also bridges server-passed `saved`/`error` props directly to `GlobalToast`
 * (deduplicated within 800ms) so toasts fire reliably even if `useSearchParams`
 * hasn't updated yet. Renders nothing inline.
 */
export function StatusBanner({ saved, error }: { saved?: string; error?: string }) {
  useEffect(() => {
    if (!saved && !error) return
    const isError = Boolean(error)
    const message = error ? resolveErrorMessage(error) : resolveSavedMessage(saved!)
    emitToast(message, isError)
  }, [saved, error])

  return null
}
