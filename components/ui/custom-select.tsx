"use client"

import { useEffect, useRef, useState } from "react"
import { Check, ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

export interface SelectOption {
  value: string
  label: string
  group?: string
}

export function CustomSelect({
  name,
  value,
  defaultValue = "",
  onValueChange,
  options,
  placeholder = "Select…",
  required = false,
  disabled = false,
  className,
}: {
  name?: string
  value?: string
  defaultValue?: string
  onValueChange?: (val: string) => void
  options: SelectOption[]
  placeholder?: string
  required?: boolean
  disabled?: boolean
  className?: string
}) {
  const isControlled = value !== undefined
  const [internalVal, setInternalVal] = useState(defaultValue)
  const currentValue = isControlled ? value : internalVal
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    function onPointerDown(e: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  const selected = options.find(o => o.value === currentValue)

  function pick(val: string) {
    if (!isControlled) setInternalVal(val)
    onValueChange?.(val)
    setOpen(false)
  }

  // Group options preserving insertion order
  const groups: Array<{ group: string | null; items: SelectOption[] }> = []
  for (const opt of options) {
    const g = opt.group ?? null
    const existing = groups.find(x => x.group === g)
    if (existing) existing.items.push(opt)
    else groups.push({ group: g, items: [opt] })
  }

  return (
    <div ref={containerRef} className={cn("relative w-full", className)}>
      {name && (
        <input
          type="text"
          name={name}
          value={currentValue}
          required={required}
          readOnly
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
        />
      )}
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className={cn(
          "flex h-10 w-full items-center justify-between gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--input-bg)] px-3 text-sm text-left transition-colors hover:border-[var(--muted)]/40",
          selected ? "text-[var(--text)]" : "text-[var(--muted)]"
        )}
      >
        <span className="truncate">{selected ? selected.label : placeholder}</span>
        <ChevronDown
          className={cn("h-4 w-4 shrink-0 text-[var(--muted)] transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-[calc(100%+4px)] z-50 max-h-56 sm:max-h-64 overflow-y-auto overscroll-contain rounded-[8px] border border-[var(--border)] bg-[var(--surface-elevated)] p-1"
        >
          {groups.map(grp => (
            <div key={grp.group ?? "__default"}>
              {grp.group && (
                <div className="px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wide text-[var(--muted)]">
                  {grp.group}
                </div>
              )}
              {grp.items.map(opt => {
                const isSelected = opt.value === currentValue
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => pick(opt.value)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-2 text-left text-sm transition-colors",
                      isSelected
                        ? "bg-[var(--selected-bg)] text-[var(--text)] font-medium"
                        : "text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text)]"
                    )}
                  >
                    <span className="truncate">{opt.label}</span>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--primary)]" />}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
