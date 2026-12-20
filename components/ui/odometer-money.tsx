"use client"

import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]

function RollingDigit({
  digit,
  index,
  rolled,
}: {
  digit: number
  index: number
  rolled: boolean
}) {
  const target = rolled ? digit : 0
  return (
    <span
      aria-hidden="true"
      className="inline-block h-[1.15em] overflow-hidden align-baseline leading-[1.15em]"
    >
      <span
        className="flex flex-col will-change-transform"
        style={{
          transform: `translate3d(0, -${target * 10}%, 0)`,
          transition: `transform 380ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.min(index * 28, 180)}ms`,
        }}
      >
        {DIGITS.map(d => (
          <span key={d} className="block h-[1.15em] leading-[1.15em]">
            {d}
          </span>
        ))}
      </span>
    </span>
  )
}

export function OdometerMoney({
  whole,
  fraction,
  sign,
  showPaise,
  colorClass,
  className,
}: {
  whole: string
  fraction: string
  sign: string
  showPaise: boolean
  colorClass: string
  className?: string
}) {
  const [rolled, setRolled] = useState(false)

  useEffect(() => {
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (reduced) {
      setRolled(true)
      return
    }
    const raf = requestAnimationFrame(() => {
      setRolled(true)
    })
    return () => cancelAnimationFrame(raf)
  }, [whole, fraction])

  const accessibleText = `${sign}₹${whole}${showPaise ? `.${fraction}` : ""}`
  let digitIdx = 0

  return (
    <span
      aria-label={accessibleText}
      className={cn("tabular-nums whitespace-nowrap inline-flex items-baseline", colorClass, className)}
    >
      {sign && <span aria-hidden="true">{sign}</span>}
      <span aria-hidden="true" className="text-[0.82em] font-normal mr-[0.06em]">
        ₹
      </span>
      <span aria-hidden="true" className="inline-flex items-baseline">
        {whole.split("").map((ch, i) => {
          if (ch >= "0" && ch <= "9") {
            const idx = digitIdx++
            return (
              <RollingDigit
                key={`w-${i}`}
                digit={Number(ch)}
                index={idx}
                rolled={rolled}
              />
            )
          }
          return <span key={`w-${i}`}>{ch}</span>
        })}
      </span>
      {showPaise && (
        <span aria-hidden="true" className="text-[0.82em] font-normal inline-flex items-baseline">
          <span>.</span>
          {fraction.split("").map((ch, i) => {
            const idx = digitIdx++
            return (
              <RollingDigit
                key={`f-${i}`}
                digit={Number(ch)}
                index={idx}
                rolled={rolled}
              />
            )
          })}
        </span>
      )}
    </span>
  )
}
