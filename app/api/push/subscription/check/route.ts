import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { getAuthenticatedContext } from "@/lib/services/auth.service"
import { validateSubscriptionStatus } from "@/lib/services/notifications.service"

const checkSchema = z.object({
  endpoint: z.string().url().startsWith("https://"),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthenticatedContext()
  if (!ctx) {
    return NextResponse.json({ valid: false, reason: "unauthenticated" }, { status: 401 })
  }

  const body = await req.json().catch(() => null)
  const parsed = checkSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ valid: false, reason: "invalid_payload" }, { status: 400 })
  }

  const result = await validateSubscriptionStatus(ctx.userId, parsed.data.endpoint)
  return NextResponse.json(result)
}
