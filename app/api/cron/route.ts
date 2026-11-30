import crypto from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { runScheduledBatchProcessing } from "@/lib/services/scheduler.service"

function verifyCronSecret(authHeader: string | null): boolean {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret || !authHeader) return false
  const expected = Buffer.from(`Bearer ${secret}`, "utf8")
  const provided = Buffer.from(authHeader, "utf8")
  if (expected.length !== provided.length) return false
  return crypto.timingSafeEqual(expected, provided)
}

export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized scheduler invocation" }, { status: 401 })
  }

  try {
    const summary = await runScheduledBatchProcessing({ batchLimit: 50 })
    return NextResponse.json({ ok: true, ...summary })
  } catch (err) {
    console.error("[outflow:cron] Scheduler execution failed:", err)
    return NextResponse.json(
      { ok: false, error: "Scheduled batch processing failed" },
      { status: 500 }
    )
  }
}
