"use client"

import { AlertTriangle } from "lucide-react"
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives"

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-lg px-4 py-16">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-[var(--debit)]">
            <AlertTriangle className="h-5 w-5" />
            Unable to Complete Request
          </CardTitle>
          <CardDescription>
            Your financial records remain safe and any incomplete action was rolled back.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-[var(--muted)] m-0">
            {error.message || "A temporary connectivity or server error occurred."}
          </p>
          <Button type="button" onClick={reset}>
            Try Again
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
