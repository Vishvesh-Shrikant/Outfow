import crypto from "node:crypto"
import { NotificationAttemptOutcome, NotificationPrivacy, NotificationType } from "@prisma/client"
import * as webpush from "web-push"
import { db } from "../db"
import { fromDbDate } from "../timezone"
import { formatINR } from "../utils"
import type { MonthlyRecapSnapshot } from "./recaps.service"

export function getVapidConfig() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || ""
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() || ""
  const subject = process.env.VAPID_SUBJECT?.trim() || "mailto:notifications@outflow.local"
  return {
    configured: Boolean(publicKey && privateKey),
    publicKey,
    privateKey,
    subject,
  }
}

export function hashPushEndpoint(endpoint: string): string {
  return crypto.createHash("sha256").update(endpoint, "utf8").digest("hex")
}

export class PushSubscriptionOwnershipError extends Error {
  constructor() {
    super("Push subscription endpoint belongs to another account; rotate subscription keys.")
    this.name = "PushSubscriptionOwnershipError"
  }
}

/**
 * Registers or refreshes a Web Push subscription for `userId`.
 * Rejects silent cross-user association so the client can unsubscribe & mint
 * fresh cryptographic keys when switching accounts on a shared browser.
 */
export async function registerUserPushSubscription(params: {
  userId: string
  endpoint: string
  p256dh: string
  auth: string
  userAgent?: string | null
}) {
  const cleanEndpoint = params.endpoint.trim()
  if (!cleanEndpoint.startsWith("https://")) {
    throw new Error("Push subscription endpoint must use HTTPS.")
  }

  const endpointHash = hashPushEndpoint(cleanEndpoint)
  const existing = await db.pushSubscription.findUnique({ where: { endpointHash } })

  if (existing && existing.userId !== params.userId) {
    throw new PushSubscriptionOwnershipError()
  }

  if (existing) {
    return db.pushSubscription.update({
      where: { id: existing.id },
      data: {
        endpoint: cleanEndpoint,
        p256dh: params.p256dh,
        auth: params.auth,
        userAgent: params.userAgent?.slice(0, 500) || existing.userAgent,
        revokedAt: null,
        failureCount: 0,
      },
    })
  }

  return db.pushSubscription.create({
    data: {
      userId: params.userId,
      endpoint: cleanEndpoint,
      endpointHash,
      p256dh: params.p256dh,
      auth: params.auth,
      userAgent: params.userAgent?.slice(0, 500) || null,
    },
  })
}

export async function revokeUserPushSubscription(userId: string, subscriptionId: string) {
  await db.$transaction([
    db.pushSubscription.update({
      where: { userId_id: { userId, id: subscriptionId } },
      data: { revokedAt: new Date() },
    }),
    db.notificationJob.updateMany({
      where: {
        userId,
        pushSubscriptionId: subscriptionId,
        status: { in: ["PENDING", "RETRY_PENDING"] },
      },
      data: { status: "CANCELLED" },
    }),
  ])
}

export async function validateSubscriptionStatus(userId: string, endpoint: string) {
  const endpointHash = hashPushEndpoint(endpoint.trim())
  const sub = await db.pushSubscription.findUnique({ where: { endpointHash } })
  if (!sub || sub.userId !== userId || sub.revokedAt !== null) {
    return { valid: false, reason: !sub ? "missing" : sub.userId !== userId ? "mismatch" : "revoked" }
  }
  return { valid: true, subscriptionId: sub.id }
}

export async function listUserPushDevices(userId: string) {
  return db.pushSubscription.findMany({
    where: { userId },
    orderBy: [{ revokedAt: "asc" }, { createdAt: "desc" }],
  })
}

function buildPushPayload(params: {
  type: NotificationType
  privacy: NotificationPrivacy
  paymentName?: string | null
  expectedAmount?: string | null
  dueDateStr?: string | null
  recapMonthKey?: string | null
  recapDelta?: string | null
  cardName?: string | null
  accountName?: string | null
  accountId?: string | null
  investmentName?: string | null
}) {
  if (params.type === "MONTHLY_RECAP") {
    const monthText = params.recapMonthKey ?? "last month"
    const body =
      params.privacy === "SHOW_AMOUNTS" && params.recapDelta
        ? `Your ${monthText} recap is ready. Cash-flow delta: ${formatINR(params.recapDelta, { signed: true })}.`
        : params.privacy === "HIDE_AMOUNTS"
          ? `Your ${monthText} monthly financial recap is ready to review.`
          : "You have a new financial update in Outflow."
    return {
      title: "Monthly Recap Ready",
      body,
      url: `/?recap=${encodeURIComponent(monthText)}`,
      tag: `recap-${monthText}`,
    }
  }

  if (params.type === "CREDIT_CARD_PAYMENT_DUE" || params.type === "CREDIT_CARD_PAYMENT_OVERDUE") {
    const isOverdue = params.type === "CREDIT_CARD_PAYMENT_OVERDUE"
    const card = params.cardName ?? "Credit Card"
    const due = params.dueDateStr ?? "soon"
    const body =
      params.privacy === "GENERIC"
        ? isOverdue
          ? "You have an overdue credit card statement."
          : "You have an upcoming credit card payment due."
        : params.privacy === "HIDE_AMOUNTS"
          ? isOverdue
            ? `${card} statement (due ${due}) is overdue.`
            : `${card} statement is due on ${due}.`
          : isOverdue
            ? `${card} (${params.expectedAmount ? formatINR(params.expectedAmount) : ""}) was due on ${due}.`
            : `${card} (${params.expectedAmount ? formatINR(params.expectedAmount) : ""}) is due on ${due}.`
    return {
      title: isOverdue ? "Credit Card Payment Overdue" : "Credit Card Payment Due",
      body,
      url: "/credit-cards",
      tag: `cc-${params.type.toLowerCase()}-${due}`,
    }
  }

  if (params.type === "INVESTMENT_VALUATION_DUE") {
    return {
      title: "Update your investment portfolio",
      body:
        params.privacy === "GENERIC"
          ? "You have a monthly portfolio update reminder in Outflow."
          : "Your monthly investment valuation is due. Update your holdings to keep your net worth history accurate.",
      url: "/?valPopup=1",
      tag: "investment-valuation-due",
    }
  }

  if (params.type === "INVESTMENT_CONTRIBUTION_VALUATION_DUE") {
    return {
      title: "Investment valuation update",
      body:
        params.privacy === "GENERIC"
          ? "You have an investment valuation reminder in Outflow."
          : `Your recent SIP contribution${params.investmentName ? ` for ${params.investmentName}` : ""} has been recorded. Update your investment value once the new units have been allotted.`,
      url: "/?valPopup=1",
      tag: "investment-contribution-valuation",
    }
  }

  if (params.type === "SAVINGS_RECONCILIATION_DUE") {
    const acc = params.accountName ?? "Savings Account"
    return {
      title: `Monthly Opening Balance & Reconciliation: ${acc}`,
      body:
        params.privacy === "GENERIC"
          ? "1st-of-month reminder: Update your savings opening balance and reconcile your account."
          : `1st-of-month reminder for ${acc}: Verify your monthly opening balance and reconcile against your bank statement.`,
      url: params.accountId ? `/accounts/${params.accountId}` : "/accounts",
      tag: `savings-reconcile-${params.accountId ?? "all"}`,
    }
  }

  const isOverdue = params.type === "PAYMENT_OVERDUE"
  const title = isOverdue
    ? `Overdue Payment Action Required: ${params.paymentName ?? "Scheduled Payment"}`
    : `Upcoming Payment Reminder: ${params.paymentName ?? "Scheduled Payment"}`
  const name = params.paymentName ?? "Scheduled payment"
  const due = params.dueDateStr ?? "soon"

  let body: string
  if (params.privacy === "GENERIC") {
    body = isOverdue
      ? "You have an overdue recurring payment awaiting confirmation in Outflow."
      : "You have an upcoming scheduled payment due soon."
  } else if (params.privacy === "HIDE_AMOUNTS") {
    body = isOverdue
      ? `${name} (due ${due}) is overdue — tap to confirm payment or skip.`
      : `${name} is due on ${due} — tap to review or confirm.`
  } else {
    const amt = params.expectedAmount ? formatINR(params.expectedAmount) : ""
    body = isOverdue
      ? `${name} (${amt}) was due on ${due}. Tap to confirm payment or skip.`
      : `${name} (${amt}) is due on ${due}. Tap to confirm when paid.`
  }

  return {
    title,
    body,
    url: "/recurring",
    tag: `${params.type.toLowerCase()}-${due}-${name.slice(0, 24)}`,
  }
}

/**
 * Recovers expired worker leases and dispatches a bounded batch of ready
 * NotificationJob rows outside of financial database transactions.
 */
export async function processReadyNotificationBatch(batchSize = 25) {
  const vapid = getVapidConfig()
  const now = new Date()

  // 1. Recover abandoned PROCESSING leases
  await db.$executeRaw`
    UPDATE "NotificationJob"
       SET "status" = CASE WHEN "attemptCount" >= "maxAttempts" THEN 'FAILED'::"NotificationJobStatus" ELSE 'RETRY_PENDING'::"NotificationJobStatus" END,
           "claimedAt" = NULL,
           "leaseExpiresAt" = NULL,
           "nextAttemptAt" = now(),
           "lastErrorCode" = 'LEASE_EXPIRED',
           "updatedAt" = now()
     WHERE "status" = 'PROCESSING'
       AND "leaseExpiresAt" <= now()
  `

  if (!vapid.configured) {
    return { vapidConfigured: false, claimed: 0, accepted: 0, retried: 0, failed: 0, revoked: 0 }
  }

  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey)

  // 2. Claim bounded batch using FOR UPDATE SKIP LOCKED
  const leaseUntil = new Date(now.getTime() + 60_000)
  const claimedIds = await db.$transaction(async tx => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
        FROM "NotificationJob"
       WHERE "status" IN ('PENDING', 'RETRY_PENDING')
         AND "nextAttemptAt" <= now()
       ORDER BY "nextAttemptAt" ASC, "id" ASC
       LIMIT ${batchSize}
       FOR UPDATE SKIP LOCKED
    `
    if (rows.length === 0) return []
    const ids = rows.map(r => r.id)
    await tx.notificationJob.updateMany({
      where: { id: { in: ids } },
      data: {
        status: "PROCESSING",
        claimedAt: now,
        leaseExpiresAt: leaseUntil,
      },
    })
    return ids
  })

  if (claimedIds.length === 0) {
    return { vapidConfigured: true, claimed: 0, accepted: 0, retried: 0, failed: 0, revoked: 0 }
  }

  const jobs = await db.notificationJob.findMany({
    where: { id: { in: claimedIds } },
    include: {
      pushSubscription: true,
      user: { include: { preferences: true } },
      paymentOccurrence: { include: { recurringPayment: { select: { status: true } } } },
      monthlyRecap: true,
      creditCardStatement: {
        include: { creditCardProfile: { include: { account: { select: { name: true } } } } },
      },
      financialAccount: { select: { id: true, name: true } },
      investmentValuationReminder: {
        include: { investment: { select: { name: true, status: true } } },
      },
    },
  })

  let accepted = 0
  let retried = 0
  let failed = 0
  let revoked = 0

  for (const job of jobs) {
    // Cancel stale jobs if subscription was revoked or occurrence/schedule is no longer eligible
    if (
      job.pushSubscription.revokedAt !== null ||
      (job.paymentOccurrence &&
        (job.paymentOccurrence.status !== "PENDING" ||
          job.paymentOccurrence.recurringPayment.status !== "ACTIVE")) ||
      (job.investmentValuationReminder &&
        (job.investmentValuationReminder.status === "COMPLETED" ||
          job.investmentValuationReminder.status === "DISMISSED" ||
          job.investmentValuationReminder.investment.status !== "ACTIVE"))
    ) {
      await db.notificationJob.update({
        where: { id: job.id },
        data: { status: "CANCELLED", claimedAt: null, leaseExpiresAt: null },
      })
      continue
    }

    const privacy = job.user.preferences?.notificationPrivacy ?? "HIDE_AMOUNTS"
    const recapSnap = job.monthlyRecap?.snapshot as unknown as MonthlyRecapSnapshot | undefined
    const payload = buildPushPayload({
      type: job.type,
      privacy,
      paymentName: job.paymentOccurrence?.paymentName,
      expectedAmount:
        job.paymentOccurrence?.expectedAmount.toFixed(2) ??
        (job.creditCardStatement
          ? job.creditCardStatement.statementAmount
              .minus(job.creditCardStatement.paidAmount)
              .toFixed(2)
          : null),
      dueDateStr: job.paymentOccurrence
        ? fromDbDate(job.paymentOccurrence.dueDate)
        : job.creditCardStatement
          ? fromDbDate(job.creditCardStatement.dueDate)
          : null,
      recapMonthKey: recapSnap?.monthKey,
      recapDelta: recapSnap?.cashFlowDelta,
      cardName: job.creditCardStatement?.creditCardProfile.account.name,
      accountName: job.financialAccount?.name,
      accountId: job.financialAccount?.id,
      investmentName: job.investmentValuationReminder?.investment.name,
    })

    const nextAttemptNumber = job.attemptCount + 1
    let outcome: NotificationAttemptOutcome = "ACCEPTED"
    let statusCode: number | null = null
    let errorCode: string | null = null
    let errorMessage: string | null = null

    try {
      const res = await webpush.sendNotification(
        {
          endpoint: job.pushSubscription.endpoint,
          keys: { p256dh: job.pushSubscription.p256dh, auth: job.pushSubscription.auth },
        },
        JSON.stringify(payload),
        { TTL: 86_400 }
      )
      statusCode = res.statusCode
      outcome = "ACCEPTED"
    } catch (err: unknown) {
      const wpErr = err as { statusCode?: number; body?: string; message?: string; code?: string }
      statusCode = typeof wpErr?.statusCode === "number" ? wpErr.statusCode : null
      errorCode = wpErr?.code ?? (statusCode ? `HTTP_${statusCode}` : "SEND_ERROR")
      errorMessage = (wpErr?.body || wpErr?.message || "Push delivery failed").slice(0, 500)

      if (statusCode === 404 || statusCode === 410) {
        outcome = "SUBSCRIPTION_GONE"
      } else if (statusCode && [400, 401, 403, 413].includes(statusCode)) {
        outcome = "PERMANENT_FAILURE"
      } else {
        outcome = "TRANSIENT_FAILURE"
      }
    }

    await db.$transaction(async tx => {
      await tx.notificationAttempt.create({
        data: {
          notificationJobId: job.id,
          attemptNumber: nextAttemptNumber,
          outcome,
          providerStatusCode: statusCode,
          errorCode,
          errorMessage,
        },
      })

      if (outcome === "ACCEPTED") {
        accepted++
        await tx.notificationJob.update({
          where: { id: job.id },
          data: {
            status: "ACCEPTED",
            attemptCount: nextAttemptNumber,
            acceptedAt: new Date(),
            claimedAt: null,
            leaseExpiresAt: null,
            lastErrorCode: null,
          },
        })
        await tx.pushSubscription.update({
          where: { id: job.pushSubscriptionId },
          data: { lastUsedAt: new Date(), failureCount: 0 },
        })
      } else if (outcome === "SUBSCRIPTION_GONE") {
        revoked++
        failed++
        await tx.pushSubscription.update({
          where: { id: job.pushSubscriptionId },
          data: { revokedAt: new Date(), failureCount: { increment: 1 } },
        })
        await tx.notificationJob.update({
          where: { id: job.id },
          data: {
            status: "FAILED",
            attemptCount: nextAttemptNumber,
            claimedAt: null,
            leaseExpiresAt: null,
            lastErrorCode: errorCode,
          },
        })
      } else if (outcome === "TRANSIENT_FAILURE" && nextAttemptNumber < job.maxAttempts) {
        retried++
        const backoffMinutes = Math.min(Math.pow(2, nextAttemptNumber) * 5, 360)
        await tx.notificationJob.update({
          where: { id: job.id },
          data: {
            status: "RETRY_PENDING",
            attemptCount: nextAttemptNumber,
            nextAttemptAt: new Date(Date.now() + backoffMinutes * 60_000),
            claimedAt: null,
            leaseExpiresAt: null,
            lastErrorCode: errorCode,
          },
        })
        await tx.pushSubscription.update({
          where: { id: job.pushSubscriptionId },
          data: { failureCount: { increment: 1 } },
        })
      } else {
        failed++
        await tx.notificationJob.update({
          where: { id: job.id },
          data: {
            status: "FAILED",
            attemptCount: nextAttemptNumber,
            claimedAt: null,
            leaseExpiresAt: null,
            lastErrorCode: errorCode,
          },
        })
      }
    })
  }

  return { vapidConfigured: true, claimed: jobs.length, accepted, retried, failed, revoked }
}
