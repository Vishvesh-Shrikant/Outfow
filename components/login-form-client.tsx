"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useFormStatus } from "react-dom"
import { Button } from "@/components/ui/primitives"
import { CustomSelect } from "@/components/ui/custom-select"
import { cn } from "@/lib/utils"

type AuthMode = "signin" | "register"

const TIMEZONE_OPTIONS = [
  { value: "Asia/Kolkata", label: "Asia/Kolkata (IST, UTC+05:30)" },
  { value: "UTC", label: "UTC" },
  { value: "Asia/Dubai", label: "Asia/Dubai (GST)" },
  { value: "Asia/Singapore", label: "Asia/Singapore (SGT)" },
  { value: "Europe/London", label: "Europe/London" },
  { value: "America/New_York", label: "America/New_York" },
]

function SubmitButton({ label, pendingLabel }: { label: string; pendingLabel: string }) {
  const { pending } = useFormStatus()
  return (
    <Button
      type="submit"
      disabled={pending}
      className={cn("w-full", pending && "outflow-submit-pending")}
    >
      {pending ? pendingLabel : label}
    </Button>
  )
}

export function LoginFormClient({
  authenticateAction,
  initialMode = "signin",
}: {
  authenticateAction: (formData: FormData) => Promise<void>
  initialMode?: AuthMode
}) {
  const [mode, setMode] = useState<AuthMode>(initialMode)
  const [direction, setDirection] = useState<"left" | "right" | null>(null)
  const [timezone, setTimezone] = useState("Asia/Kolkata")

  const bodyWrapRef = useRef<HTMLDivElement | null>(null)
  const bodyInnerRef = useRef<HTMLDivElement | null>(null)
  const prevHeightRef = useRef<number | null>(null)
  const [animHeight, setAnimHeight] = useState<number | null>(null)
  const [isTransitioning, setIsTransitioning] = useState(false)

  function switchMode(next: AuthMode) {
    if (next === mode) return
    if (bodyInnerRef.current) {
      prevHeightRef.current = bodyInnerRef.current.getBoundingClientRect().height
    }
    setDirection(next === "register" ? "right" : "left")
    setMode(next)
  }

  // Smoothly animate container height when switching modes, then release to auto
  // so CustomSelect dropdowns are never clipped.
  useLayoutEffect(() => {
    const inner = bodyInnerRef.current
    const fromHeight = prevHeightRef.current
    if (!inner || fromHeight === null) return
    prevHeightRef.current = null

    const toHeight = inner.getBoundingClientRect().height
    if (Math.abs(toHeight - fromHeight) < 1) return

    setAnimHeight(fromHeight)
    setIsTransitioning(true)

    const raf = requestAnimationFrame(() => {
      setAnimHeight(toHeight)
    })
    return () => cancelAnimationFrame(raf)
  }, [mode])

  useEffect(() => {
    if (!isTransitioning) return
    const timer = window.setTimeout(() => {
      setIsTransitioning(false)
      setAnimHeight(null)
    }, 280)
    return () => window.clearTimeout(timer)
  }, [isTransitioning, mode])

  const maskClass =
    direction === "right"
      ? "outflow-auth-mask-right"
      : direction === "left"
        ? "outflow-auth-mask-left"
        : undefined

  return (
    <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)]">
      {/* Borderless underline sub-tabs with sliding indicator */}
      <div
        role="tablist"
        aria-label="Authentication mode"
        className="relative grid grid-cols-2 border-b border-[var(--border)]"
      >
        {(
          [
            { id: "signin", label: "Sign in" },
            { id: "register", label: "Create account" },
          ] as const
        ).map(tab => {
          const active = mode === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => switchMode(tab.id)}
              className={cn(
                "px-3 py-3 text-sm font-medium transition-colors whitespace-nowrap",
                active
                  ? "text-[var(--text)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text)]"
              )}
            >
              {tab.label}
            </button>
          )
        })}
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute bottom-0 left-0 h-[2px] w-1/2 bg-[var(--primary)] transition-transform duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
            mode === "register" ? "translate-x-full" : "translate-x-0"
          )}
        />
      </div>

      {/* Smooth height + directional clip-path mask container */}
      <div
        ref={bodyWrapRef}
        style={animHeight !== null ? { height: `${animHeight}px` } : undefined}
        className={cn(
          "transition-[height] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
          isTransitioning && "overflow-hidden"
        )}
      >
        <div ref={bodyInnerRef} key={mode} className={cn("p-5 sm:p-6", maskClass)}>
          {mode === "signin" ? (
            <form action={authenticateAction} className="space-y-4">
              <input type="hidden" name="intent" value="signin" />

              <label className="field">
                Email
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@example.com"
                />
              </label>

              <label className="field">
                Password
                <input
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  minLength={12}
                  maxLength={128}
                  required
                  placeholder="12+ characters"
                />
              </label>

              <div className="pt-1">
                <SubmitButton label="Sign in" pendingLabel="Signing in…" />
              </div>
            </form>
          ) : (
            <form action={authenticateAction} className="space-y-4">
              <input type="hidden" name="intent" value="register" />

              <label className="field">
                Name (optional)
                <input
                  name="name"
                  maxLength={100}
                  autoComplete="name"
                  placeholder="Aarav Sharma"
                />
              </label>

              <label className="field">
                Email
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@example.com"
                />
              </label>

              <label className="field">
                Password
                <input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                  placeholder="At least 12 characters"
                />
              </label>

              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium text-[var(--text-secondary)]">
                  Timezone
                </span>
                <CustomSelect
                  name="timezone"
                  value={timezone}
                  onValueChange={setTimezone}
                  options={TIMEZONE_OPTIONS}
                />
              </div>

              <div className="pt-1">
                <SubmitButton label="Create account" pendingLabel="Creating account…" />
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
