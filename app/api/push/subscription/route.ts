import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { getAuthenticatedContext } from "@/lib/services/auth.service"
import {
  PushSubscriptionOwnershipError,
  registerUserPushSubscription,
} from "@/lib/services/notifications.service"

const subscriptionBodySchema = z.object({
  endpoint: z.string().url().startsWith("https://"),
  keys: z.object({
    p256dh: z.string().min(1).max(255),
    auth: z.string().min(1).max(255),
  }),
  userAgent: z.string().max(500).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthenticatedContext()
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const parsed = subscriptionBodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid Web Push subscription payload" }, { status: 400 })
  }

  try {
    const saved = await registerUserPushSubscription({
      userId: ctx.userId,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      userAgent: parsed.data.userAgent ?? req.headers.get("user-agent"),
    })
    return NextResponse.json({ id: saved.id, status: "registered" })
  } catch (err) {
    if (err instanceof PushSubscriptionOwnershipError) {
      return NextResponse.json({ error: err.message, code: "ROTATE_KEYS" }, { status: 409 })
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Subscription registration failed" },
      { status: 500 }
    )
  }
}
