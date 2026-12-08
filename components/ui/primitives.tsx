"use client"

import * as React from "react"
import { useFormStatus } from "react-dom"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { Loader2, X } from "lucide-react"
import { cn } from "@/lib/utils"

// ---------------- Button ----------------

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-semibold transition-all duration-200 disabled:pointer-events-none disabled:opacity-50 cursor-pointer whitespace-nowrap h-10 min-h-[2.5rem] px-3.5 py-2",
  {
    variants: {
      variant: {
        default: "bg-[var(--primary)] text-[var(--primary-fg)] hover:opacity-90",
        secondary: "bg-[var(--surface-elevated)] text-[var(--text)] border border-[var(--border)] hover:border-[var(--primary)]",
        ghost: "text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-elevated)]",
        destructive: "bg-[var(--debit-bg)] text-[var(--debit)] border border-[var(--debit)]/40 hover:bg-[var(--debit)] hover:text-white",
      },
      size: {
        default: "h-10 min-h-[2.5rem] px-3.5 py-2 text-sm",
        sm: "h-9 min-h-[2.25rem] px-3 py-1.5 text-sm",
        lg: "h-11 min-h-[2.75rem] px-5 py-2.5 text-base",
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
  ({ className, variant, size, asChild = false, children, disabled, type, ...props }, ref) => {
    const { pending } = useFormStatus()
    const isSubmitPending = !asChild && type === "submit" && pending

    if (asChild) {
      return (
        <Slot className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props}>
          {children}
        </Slot>
      )
    }

    return (
      <button
        type={type}
        disabled={disabled || isSubmitPending}
        className={cn(buttonVariants({ variant, size, className }))}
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

// ---------------- Card ----------------

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-xs",
        className
      )}
      {...props}
    />
  )
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 p-5 pb-3", className)} {...props} />
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn("text-base font-semibold tracking-tight leading-snug", className)} {...props} />
}

export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-xs text-[var(--muted)] m-0", className)} {...props} />
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5 pt-2", className)} {...props} />
}

// ---------------- Badge ----------------

export function Badge({
  className,
  tone = "neutral",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  tone?: "neutral" | "credit" | "debit" | "delta" | "primary"
}) {
  const styles = {
    neutral: "bg-[var(--surface-elevated)] text-[var(--muted)] border-[var(--border)]",
    credit: "bg-[var(--credit-bg)] text-[var(--credit)] border-[var(--credit)]/30",
    debit: "bg-[var(--debit-bg)] text-[var(--debit)] border-[var(--debit)]/30",
    delta: "bg-[var(--delta-bg)] text-[var(--delta)] border-[var(--delta)]/30",
    primary: "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)]/30",
  }[tone]

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide",
        styles,
        className
      )}
      {...props}
    />
  )
}

// ---------------- Dialog (shadcn/ui Radix Dialog) ----------------

export const Dialog = DialogPrimitive.Root

export function DialogContent({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs" />
      <DialogPrimitive.Content
        className={cn(
          "fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl max-h-[90vh] overflow-y-auto",
          className
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          aria-label="Close"
          className="absolute right-4 top-4 rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

export function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1.5 mb-4 pr-6", className)} {...props} />
}

export function DialogTitle({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={cn("text-lg font-semibold", className)} {...props} />
}

export function DialogDescription({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={cn("text-sm text-[var(--muted)]", className)} {...props} />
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
        "inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-1",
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
        "rounded-md px-3 py-1.5 text-xs font-semibold text-[var(--muted)] transition-colors data-[state=active]:bg-[var(--surface)] data-[state=active]:text-[var(--text)] cursor-pointer",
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
      className={cn("animate-pulse rounded-lg bg-[var(--surface-elevated)]", className)}
      {...props}
    />
  )
}
