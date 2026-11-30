"use client"

import { useEffect, useState } from "react"

/**
 * Generates a unique per-render idempotency key on the client so accidental
 * double-clicks or browser retries cannot duplicate financial mutations.
 */
export function IdempotencyInput() {
  const [key, setKey] = useState("")
  useEffect(() => {
    setKey(crypto.randomUUID())
  }, [])
  return <input type="hidden" name="idempotencyKey" value={key} />
}
