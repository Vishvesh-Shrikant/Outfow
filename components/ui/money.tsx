import { OdometerMoney } from "@/components/ui/odometer-money"
import { cn, toDecimal } from "@/lib/utils"
import type { Prisma } from "@prisma/client"

export function Money({
  value,
  signed = false,
  tone = "neutral",
  showPaise = true,
  odometer = false,
  className,
}: {
  value: Prisma.Decimal | string | number | null | undefined
  signed?: boolean
  /** "credit" = green, "debit" = red, "auto" = green if > 0 / red if < 0, "neutral" = primary text. Zero is always neutral grey. */
  tone?: "neutral" | "credit" | "debit" | "auto"
  showPaise?: boolean
  odometer?: boolean
  className?: string
}) {
  const dec = toDecimal(value)
  const isZero = dec.isZero()
  const isNeg = dec.isNegative()
  const abs = dec.abs()

  const sign = isZero ? "" : isNeg ? "−" : signed ? "+" : ""
  const [whole, fraction] = abs.toFixed(2).split(".")
  const formattedWhole = new Intl.NumberFormat("en-IN").format(BigInt(whole))

  const colorClass = isZero
    ? "text-[var(--muted)]"
    : tone === "credit"
      ? "text-[var(--credit)]"
      : tone === "debit"
        ? "text-[var(--debit)]"
        : tone === "auto"
          ? isNeg
            ? "text-[var(--debit)]"
            : "text-[var(--credit)]"
          : "text-[var(--text)]"

  if (odometer) {
    return (
      <OdometerMoney
        whole={formattedWhole}
        fraction={fraction}
        sign={sign}
        showPaise={showPaise}
        colorClass={colorClass}
        className={className}
      />
    )
  }

  return (
    <span className={cn("tabular-nums whitespace-nowrap", colorClass, className)}>
      {sign}
      <span className="text-[0.82em] font-normal mr-[0.06em]">₹</span>
      <span>{formattedWhole}</span>
      {showPaise && (
        <span className="text-[0.82em] font-normal">.{fraction}</span>
      )}
    </span>
  )
}
