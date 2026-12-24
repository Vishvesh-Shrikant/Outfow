"use client"

import { useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"

interface HoldToConfirmButtonProps {
  children: React.ReactNode
  holdingLabel?: string
  confirmedLabel?: string
  durationMs?: number
  variant?: "destructive" | "ghost" | "secondary"
  size?: "default" | "sm" | "icon"
  className?: string
  ariaLabel?: string
  title?: string
  disabled?: boolean
  /** When true (default), submits the closest ancestor <form> on hold completion. */
  submitForm?: boolean
  onConfirm?: () => void
}

/**
 * Requires pressing and holding (mouse, touch, or Enter/Space) for `durationMs`
 * before firing. Plays a completion animation and disables the button once confirmed.
 */
export function HoldToConfirmButton({
  children,
  holdingLabel,
  confirmedLabel = "Done",
  durationMs = 850,
  variant = "ghost",
  size = "sm",
  className,
  ariaLabel,
  title,
  disabled = false,
  submitForm = true,
  onConfirm,
}: HoldToConfirmButtonProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const startRef = useRef<number | null>(null)
  const completedRef = useRef(false)
  const hintTimerRef = useRef<number | null>(null)

  const [holding, setHolding] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [progress, setProgress] = useState(0)
  const [showHint, setShowHint] = useState(false)

  const isDisabled = disabled || confirmed

  function stopHold(wasShortTap: boolean) {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    const hadStarted = startRef.current !== null
    startRef.current = null
    setHolding(false)

    if (!completedRef.current) {
      setProgress(0)
      if (wasShortTap && hadStarted) {
        setShowHint(true)
        if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current)
        hintTimerRef.current = window.setTimeout(() => setShowHint(false), 1400)
      }
    }
  }

  function triggerConfirm() {
    if (completedRef.current) return
    completedRef.current = true
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    startRef.current = null
    setHolding(false)
    setProgress(1)
    setConfirmed(true)
    setShowHint(false)

    if (onConfirm) {
      onConfirm()
    }
    if (submitForm && buttonRef.current?.form) {
      buttonRef.current.form.requestSubmit()
    }
  }

  function startHold() {
    if (isDisabled || startRef.current !== null) return
    completedRef.current = false
    setShowHint(false)
    setHolding(true)
    startRef.current = performance.now()

    const tick = (now: number) => {
      if (startRef.current === null) return
      const elapsed = now - startRef.current
      const pct = Math.min(1, elapsed / durationMs)
      setProgress(pct)
      if (pct >= 1) {
        triggerConfirm()
        return
      }
      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
  }

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current)
    }
  }, [])

  const variantClasses = confirmed
    ? "bg-[var(--debit-bg)] text-[var(--debit)] border border-[var(--debit)]/40"
    : variant === "destructive"
      ? "bg-[var(--debit)] text-white hover:brightness-110"
      : variant === "secondary"
        ? "bg-transparent text-[var(--debit)] border border-[var(--debit)]/40 hover:bg-[var(--debit-bg)]"
        : "bg-transparent text-[var(--muted)] hover:text-[var(--debit)] hover:bg-[var(--debit-bg)]"

  const fillClasses =
    variant === "destructive" ? "bg-black/25" : "bg-[var(--debit)]/25"

  const sizeClasses =
    size === "icon"
      ? "h-8 w-8 p-0"
      : size === "sm"
        ? "h-8 px-3 text-xs"
        : "h-10 px-4 text-sm"

  return (
    <span className="relative inline-flex items-center">
      <button
        ref={buttonRef}
        type="button"
        disabled={isDisabled}
        aria-label={ariaLabel}
        aria-busy={confirmed || undefined}
        title={confirmed ? "Confirmed" : (title ?? "Press and hold to confirm")}
        onPointerDown={e => {
          if (isDisabled) return
          if (e.button !== 0 && e.pointerType === "mouse") return
          e.currentTarget.setPointerCapture?.(e.pointerId)
          startHold()
        }}
        onPointerUp={() => stopHold(true)}
        onPointerCancel={() => stopHold(false)}
        onPointerLeave={e => {
          if (e.pointerType === "mouse") stopHold(false)
        }}
        onKeyDown={e => {
          if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
            e.preventDefault()
            startHold()
          }
        }}
        onKeyUp={e => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            stopHold(true)
          }
        }}
        onContextMenu={e => e.preventDefault()}
        className={cn(
          "relative overflow-hidden inline-flex items-center justify-center gap-1.5 rounded-[8px] font-medium whitespace-nowrap select-none touch-none transition-all disabled:pointer-events-none cursor-pointer",
          confirmed ? "outflow-delete-confirmed opacity-80" : "disabled:opacity-50",
          variantClasses,
          sizeClasses,
          className
        )}
      >
        {!confirmed && (
          <span
            aria-hidden="true"
            className={cn("pointer-events-none absolute inset-y-0 left-0", fillClasses)}
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        )}
        <span className="relative z-10 inline-flex items-center justify-center gap-1.5">
          {confirmed ? (
            size === "icon" ? (
              children
            ) : (
              <span>{confirmedLabel}</span>
            )
          ) : holding && holdingLabel ? (
            holdingLabel
          ) : (
            children
          )}
        </span>
      </button>

      {showHint && !confirmed && (
        <span
          role="status"
          className="pointer-events-none absolute bottom-[calc(100%+6px)] right-0 z-50 whitespace-nowrap rounded-[6px] border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--text)]"
        >
          Hold to confirm
        </span>
      )}
    </span>
  )
}
