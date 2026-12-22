"use client"

import { createContext, useContext, useState } from "react"
import { Edit3, X } from "lucide-react"
import { cn } from "@/lib/utils"

interface InlineEditContextValue {
  open: boolean
  toggle: () => void
  close: () => void
}

const InlineEditContext = createContext<InlineEditContextValue | null>(null)

export function InlineEditScope({
  defaultOpen = false,
  children,
}: {
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <InlineEditContext.Provider
      value={{
        open,
        toggle: () => setOpen(o => !o),
        close: () => setOpen(false),
      }}
    >
      {children}
    </InlineEditContext.Provider>
  )
}

export function InlineEditTrigger({
  ariaLabel = "Edit",
  label,
  hideIcon = false,
  className,
}: {
  ariaLabel?: string
  label?: string
  hideIcon?: boolean
  className?: string
}) {
  const ctx = useContext(InlineEditContext)
  if (!ctx) return null
  return (
    <button
      type="button"
      aria-expanded={ctx.open}
      aria-label={ariaLabel}
      onClick={ctx.toggle}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-[8px] transition-colors cursor-pointer bg-transparent border-0",
        label ? "h-8 px-2.5 text-xs font-medium" : "p-1.5",
        ctx.open
          ? "bg-[var(--selected-bg)] text-[var(--primary)]"
          : "text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-elevated)]",
        className
      )}
    >
      {!hideIcon && (ctx.open ? <X className="h-3.5 w-3.5" /> : <Edit3 className="h-3.5 w-3.5" />)}
      {label && <span>{ctx.open ? "Close" : label}</span>}
    </button>
  )
}

export function InlineEditContent({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  const ctx = useContext(InlineEditContext)
  if (!ctx) return null
  return (
    <div
      aria-hidden={!ctx.open}
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] -mx-1",
        ctx.open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 pointer-events-none"
      )}
    >
      <div className="overflow-hidden px-1">
        <div
          className={cn(
            "pt-3 pb-1.5 transition-transform duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
            ctx.open ? "translate-y-0" : "-translate-y-2",
            className
          )}
        >
          {children}
        </div>
      </div>
    </div>
  )
}

export function InlineEditCancelButton({
  label = "Cancel",
  className,
}: {
  label?: string
  className?: string
}) {
  const ctx = useContext(InlineEditContext)
  if (!ctx) return null
  return (
    <button
      type="button"
      onClick={ctx.close}
      className={cn(
        "inline-flex h-9 items-center justify-center rounded-[8px] border border-[var(--border)] bg-transparent px-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text)] transition-colors cursor-pointer",
        className
      )}
    >
      {label}
    </button>
  )
}
