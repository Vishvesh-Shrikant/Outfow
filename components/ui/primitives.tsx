"use client"

import * as React from "react"
import { useFormStatus } from "react-dom"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { Loader2, X } from "lucide-react"
import { cn } from "@/lib/utils"

// ---------------- Button (36-40px, 8px radius, no glow) ----------------
// ---------------- Button (36-40px, 8px radius, no glow) ----------------

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 rounded-[8px] text-sm font-medium transition-all duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] focus-visible:outline-offset-2",
  {
    variants: {
      variant: {
        default: "bg-[var(--primary)] text-[var(--primary-fg)] hover:bg-[var(--primary-hover)]",
        secondary: "bg-transparent text-[var(--text)] border border-[var(--border)] hover:bg-[var(--hover-bg)]",
        ghost: "bg-transparent text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)]",
        destructive: "bg-[var(--debit-bg)] text-[var(--debit)] hover:bg-[var(--debit)] hover:text-white",
        default: "bg-[var(--primary)] text-[var(--primary-fg)] hover:bg-[var(--primary-hover)]",
        secondary: "bg-transparent text-[var(--text)] border border-[var(--border)] hover:bg-[var(--hover-bg)]",
        ghost: "bg-transparent text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--hover-bg)]",
        destructive: "bg-[var(--debit-bg)] text-[var(--debit)] hover:bg-[var(--debit)] hover:text-white",
      },
      size: {
        default: "h-10 px-4 text-sm",
        sm: "h-9 px-3 text-[13px]",
        lg: "h-10 px-5 text-sm",
        default: "h-10 px-4 text-sm",
        sm: "h-9 px-3 text-[13px]",
        lg: "h-10 px-5 text-sm",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, children, disabled, type, onClick, ...props }, ref) => {
    const { pending } = useFormStatus()
    const isSubmit = !asChild && type === "submit"
    const isSubmitPending = isSubmit && pending
    const prevPendingRef = React.useRef(false)
    const [confirmed, setConfirmed] = React.useState(false)

    React.useEffect(() => {
      if (isSubmit && prevPendingRef.current && !pending) {
        setConfirmed(true)
        const timer = window.setTimeout(() => setConfirmed(false), 360)
        return () => window.clearTimeout(timer)
      }
      prevPendingRef.current = pending
    }, [isSubmit, pending])

    if (asChild) {
      return (
        <Slot className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props}>
          {children}
        </Slot>
      )
    }

    function handleClick(e: React.MouseEvent<HTMLButtonElement>) {
      if (isSubmit && !disabled && !pending) {
        setConfirmed(true)
        window.setTimeout(() => setConfirmed(false), 360)
      }
      onClick?.(e)
    }

    return (
      <button
        type={type}
        disabled={disabled || isSubmitPending}
        onClick={handleClick}
        className={cn(
          buttonVariants({ variant, size, className }),
          isSubmitPending && "outflow-submit-pending",
          confirmed && "outflow-confirm-pulse"
        )}
        ref={ref}
        {...props}
      >
        {isSubmitPending && <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />}
        {children}
      </button>
    )
  }
)
Button.displayName = "Button"

// ---------------- Icon Crossfade ----------------

export function IconCrossfade({
  showSecond,
  first,
  second,
  className,
}: {
  showSecond: boolean
  first: React.ReactNode
  second: React.ReactNode
  className?: string
}) {
  return (
    <span className={cn("relative inline-flex items-center justify-center h-4 w-4 shrink-0", className)}>
      <span
        aria-hidden={showSecond}
        className={cn(
          "absolute inset-0 inline-flex items-center justify-center transition-all duration-180",
          showSecond ? "opacity-0 scale-75" : "opacity-100 scale-100"
        )}
      >
        {first}
      </span>
      <span
        aria-hidden={!showSecond}
        className={cn(
          "absolute inset-0 inline-flex items-center justify-center transition-all duration-180",
          showSecond ? "opacity-100 scale-100" : "opacity-0 scale-75"
        )}
      >
        {second}
      </span>
    </span>
  )
}

// ---------------- Masked Reveal (post-Suspense) ----------------

export function RevealMask({
  className,
  children,
}: {
  className?: string
  children: React.ReactNode
}) {
  return <div className={cn("outflow-reveal", className)}>{children}</div>
}

// ---------------- Page & Section Layout ----------------

export function PageHeader({
  title,
  subtitle,
  actions,
  className,
}: {
  title: React.ReactNode
  subtitle?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-4", className)}>
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight leading-tight text-[var(--text)] m-0">
          {title}
        </h1>
        {subtitle && (
          <p className="text-[13px] text-[var(--muted)] mt-1 mb-0">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Section({ className, ...props }: React.HTMLAttributes<HTMLElement>) {
  return <section className={cn("space-y-4", className)} {...props} />
}

export function SectionHeader({
  title,
  subtitle,
  actions,
  className,
}: {
  title: React.ReactNode
  subtitle?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn("flex flex-wrap items-baseline justify-between gap-3", className)}>
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold tracking-tight text-[var(--text)] m-0">{title}</h2>
        {subtitle && <p className="text-xs text-[var(--muted)] mt-0.5 mb-0">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function EmptyState({
  message,
  action,
  className,
}: {
  message: string
  action?: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex flex-col sm:flex-row items-center justify-between gap-3 py-8 border-t border-b border-[var(--border)] text-sm text-[var(--muted)]",
        className
      )}
    >
      <p className="m-0">{message}</p>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

// ---------------- Card (12px radius, background-differentiated, no double border) ----------------

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-[12px] bg-[var(--surface)] text-[var(--text)]",
        "rounded-[12px] bg-[var(--surface)] text-[var(--text)]",
        className
      )}
      {...props}
    />
  )
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 p-6 pb-3", className)} {...props} />
  return <div className={cn("flex flex-col gap-1 p-6 pb-3", className)} {...props} />
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn("text-[15px] font-semibold tracking-tight leading-snug m-0", className)} {...props} />
  return <h2 className={cn("text-[15px] font-semibold tracking-tight leading-snug m-0", className)} {...props} />
}

export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-xs text-[var(--muted)] m-0", className)} {...props} />
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-6 pt-2", className)} {...props} />
  return <div className={cn("p-6 pt-2", className)} {...props} />
}

// ---------------- Badge (20px high, ~12% tinted bg, NO border; abnormal states only) ----------------
// ---------------- Badge (20px high, ~12% tinted bg, NO border; abnormal states only) ----------------

export function Badge({
  className,
  tone = "neutral",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  tone?: "neutral" | "credit" | "debit" | "delta" | "primary"
}) {
  const styles = {
    neutral: "bg-[var(--surface-elevated)] text-[var(--text-secondary)]",
    credit: "bg-[var(--credit-bg)] text-[var(--credit)]",
    debit: "bg-[var(--debit-bg)] text-[var(--debit)]",
    delta: "bg-[var(--delta-bg)] text-[#EAB308]",
    primary: "bg-[var(--selected-bg)] text-[var(--primary)]",
    neutral: "bg-[var(--surface-elevated)] text-[var(--text-secondary)]",
    credit: "bg-[var(--credit-bg)] text-[var(--credit)]",
    debit: "bg-[var(--debit-bg)] text-[var(--debit)]",
    delta: "bg-[var(--delta-bg)] text-[#EAB308]",
    primary: "bg-[var(--selected-bg)] text-[var(--primary)]",
  }[tone]

  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium uppercase tracking-wide",
        "inline-flex h-5 items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium uppercase tracking-wide",
        styles,
        className
      )}
      {...props}
    />
  )
}

// ---------------- Toggle Switch (replaces native checkbox) ----------------

export function Toggle({
  checked,
  onCheckedChange,
  name,
  label,
  disabled,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  name?: string
  label: string
  disabled?: boolean
}) {
  return (
    <label className="inline-flex items-center gap-2.5 text-[13px] text-[var(--text-secondary)] cursor-pointer select-none">
      {name && <input type="hidden" name={name} value={checked ? "on" : ""} />}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors border-0 p-0.5",
          checked ? "bg-[var(--primary)]" : "bg-[var(--surface-elevated)]"
        )}
      >
        <span
          className={cn(
            "pointer-events-none block h-4 w-4 rounded-full bg-white transition-transform",
            checked ? "translate-x-4" : "translate-x-0"
          )}
        />
      </button>
      <span>{label}</span>
    </label>
  )
}

// ---------------- Dialog (Raised surface #181C22) ----------------
// ---------------- Toggle Switch (replaces native checkbox) ----------------

export function Toggle({
  checked,
  onCheckedChange,
  name,
  label,
  disabled,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  name?: string
  label: string
  disabled?: boolean
}) {
  return (
    <label className="inline-flex items-center gap-2.5 text-[13px] text-[var(--text-secondary)] cursor-pointer select-none">
      {name && <input type="hidden" name={name} value={checked ? "on" : ""} />}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors border-0 p-0.5",
          checked ? "bg-[var(--primary)]" : "bg-[var(--surface-elevated)]"
        )}
      >
        <span
          className={cn(
            "pointer-events-none block h-4 w-4 rounded-full bg-white transition-transform",
            checked ? "translate-x-4" : "translate-x-0"
          )}
        />
      </button>
      <span>{label}</span>
    </label>
  )
}

// ---------------- Dialog (Raised surface #181C22) ----------------

export const Dialog = DialogPrimitive.Root

export function DialogContent({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] outflow-overlay-in" />
      <DialogPrimitive.Content
        className={cn(
          "fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] p-5 sm:p-6 max-h-[90dvh] overflow-y-auto overscroll-contain outflow-dialog-in outflow-stage-body",
          className
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          aria-label="Close"
          className="absolute right-4 top-4 rounded-[8px] p-1.5 text-[var(--muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text)] cursor-pointer"
          className="absolute right-4 top-4 rounded-[8px] p-1.5 text-[var(--muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

export function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 mb-4 pr-6", className)} {...props} />
  return <div className={cn("flex flex-col gap-1 mb-4 pr-6", className)} {...props} />
}

export function DialogTitle({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={cn("text-base font-semibold text-[var(--text)]", className)} {...props} />
  return <DialogPrimitive.Title className={cn("text-base font-semibold text-[var(--text)]", className)} {...props} />
}

export function DialogDescription({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={cn("text-[13px] text-[var(--muted)]", className)} {...props} />
}

// ---------------- Sheet (Side panel on desktop, bottom sheet on mobile) ----------------

export const Sheet = DialogPrimitive.Root
export const SheetTrigger = DialogPrimitive.Trigger

export function SheetContent({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] outflow-overlay-in" />
      <DialogPrimitive.Content
        className={cn(
          "fixed z-50 bg-[var(--surface-elevated)] border-[var(--border)] overflow-y-auto overscroll-contain outflow-sheet-in outflow-stage-body",
          "inset-x-0 bottom-0 max-h-[90dvh] rounded-t-[16px] border-t px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]",
          "sm:inset-y-0 sm:right-0 sm:left-auto sm:bottom-auto sm:h-full sm:max-h-none sm:w-full sm:max-w-md sm:rounded-none sm:border-t-0 sm:border-l sm:p-6",
          className
        )}
        {...props}
      >
        <div
          aria-hidden="true"
          className="sm:hidden mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border)]"
        />
        {children}
        <DialogPrimitive.Close
          aria-label="Close"
          className="absolute right-4 top-4 rounded-[8px] p-1.5 text-[var(--muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

// ---------------- Tabs ----------------

export const Tabs = TabsPrimitive.Root

export function TabsList({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn(
        "inline-flex items-center gap-1 rounded-[8px] bg-[var(--surface)] p-1 border border-[var(--border)]",
        "inline-flex items-center gap-1 rounded-[8px] bg-[var(--surface)] p-1 border border-[var(--border)]",
        className
      )}
      {...props}
    />
  )
}

export function TabsTrigger({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        "rounded-[6px] px-3 py-1.5 text-[13px] font-medium text-[var(--text-secondary)] transition-colors data-[state=active]:bg-[var(--surface-elevated)] data-[state=active]:text-[var(--text)] cursor-pointer",
        "rounded-[6px] px-3 py-1.5 text-[13px] font-medium text-[var(--text-secondary)] transition-colors data-[state=active]:bg-[var(--surface-elevated)] data-[state=active]:text-[var(--text)] cursor-pointer",
        className
      )}
      {...props}
    />
  )
}

export const TabsContent = TabsPrimitive.Content

// ---------------- Skeleton ----------------

export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("animate-pulse rounded-[8px] bg-[var(--surface-elevated)]", className)}
      className={cn("animate-pulse rounded-[8px] bg-[var(--surface-elevated)]", className)}
      {...props}
    />
  )
}
