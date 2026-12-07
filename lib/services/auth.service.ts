import crypto from "node:crypto"
import { cache } from "react"
import { Appearance, DashboardPeriod, NotificationPrivacy, Prisma } from "@prisma/client"
import { redirect } from "next/navigation"
import { auth } from "../../auth"
import { db } from "../db"
import { hashPassword } from "../password"
import { isValidTimezone } from "../timezone"
import { seedStarterCategoriesForUser } from "./categories.service"

const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

export interface AuthenticatedContext {
  userId: string
  email: string | null
  name: string | null
  timezone: string
  currency: string
  sessionToken: string | null
  preferences: {
    appearance: Appearance
    defaultDashboardPeriod: DashboardPeriod
    paymentReminders: boolean
    overdueReminders: boolean
    overdueReminderIntervalDays: number
    monthlyRecapNotifications: boolean
    investmentValuationReminders: boolean
    notificationPrivacy: NotificationPrivacy
  }
}

/**
 * Request-memoized via React.cache() and resolved in a SINGLE joined SQL query
 * (Session -> User -> UserPreference) to minimize cross-region round-trips.
 */
export const getAuthenticatedContext = cache(async (): Promise<AuthenticatedContext | null> => {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return null

  const sessionToken = (session as { sessionToken?: string | null }).sessionToken ?? null
  let user: {
    id: string
    email: string | null
    name: string | null
    timezone: string
    currency: string
    preferences: {
      appearance: Appearance
      defaultDashboardPeriod: DashboardPeriod
      paymentReminders: boolean
      overdueReminders: boolean
      overdueReminderIntervalDays: number
      monthlyRecapNotifications: boolean
      investmentValuationReminders: boolean
      notificationPrivacy: NotificationPrivacy
    } | null
  } | null = null

  if (sessionToken) {
    const dbSession = await db.session.findUnique({
      where: { sessionToken },
      include: { user: { include: { preferences: true } } },
    })
    if (!dbSession || dbSession.userId !== userId || dbSession.expires <= new Date()) {
      return null
    }
    user = dbSession.user
  } else {
    user = await db.user.findUnique({
      where: { id: userId },
      include: { preferences: true },
    })
  }

  if (!user) return null

  const prefs = user.preferences ?? {
    appearance: "LIGHT" as Appearance,
    defaultDashboardPeriod: "LAST_6_MONTHS" as DashboardPeriod,
    paymentReminders: true,
    overdueReminders: true,
    overdueReminderIntervalDays: 1,
    monthlyRecapNotifications: true,
    investmentValuationReminders: true,
    notificationPrivacy: "HIDE_AMOUNTS" as NotificationPrivacy,
  }

  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    timezone: user.timezone,
    currency: user.currency,
    sessionToken,
    preferences: prefs,
  }
})

export async function requireAuthenticatedContext(): Promise<AuthenticatedContext> {
  const ctx = await getAuthenticatedContext()
  if (!ctx) redirect("/login")
  return ctx
}

export async function revokeServerSessionRecord(userId: string, sessionIdOrToken: string) {
  await db.session.deleteMany({
    where: {
      userId,
      OR: [{ id: sessionIdOrToken }, { sessionToken: sessionIdOrToken }],
    },
  })
}

export async function revokeOtherSessions(userId: string, currentSessionToken: string | null) {
  await db.session.deleteMany({
    where: {
      userId,
      ...(currentSessionToken ? { sessionToken: { not: currentSessionToken } } : {}),
    },
  })
}

export async function listActiveSessions(userId: string) {
  return db.session.findMany({
    where: { userId, expires: { gt: new Date() } },
    orderBy: { expires: "desc" },
  })
}

export async function registerUser(params: {
  name?: string | null
  email: string
  password: string
  timezone?: string
}) {
  const tz = params.timezone && isValidTimezone(params.timezone) ? params.timezone : "Asia/Kolkata"
  const passwordHash = await hashPassword(params.password)
  const cleanEmail = params.email.trim().toLowerCase()

  return db.$transaction(
    async tx => {
      const user = await tx.user.create({
        data: {
          name: params.name?.trim() || null,
          email: cleanEmail,
          passwordHash,
          timezone: tz,
          currency: "INR",
          preferences: {
            create: {
              appearance: "LIGHT",
              defaultDashboardPeriod: "LAST_6_MONTHS",
              paymentReminders: true,
              overdueReminders: true,
              overdueReminderIntervalDays: 1,
              monthlyRecapNotifications: true,
              investmentValuationReminders: true,
              notificationPrivacy: "HIDE_AMOUNTS",
            },
          },
        },
      })
      await seedStarterCategoriesForUser(tx, user.id)
      return user
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 10_000,
      timeout: 25_000,
    }
  )
}

export async function updateProfileAndPreferences(
  userId: string,
  input: {
    name?: string | null
    timezone: string
    appearance: Appearance
    defaultDashboardPeriod: DashboardPeriod
    paymentReminders: boolean
    overdueReminders: boolean
    overdueReminderIntervalDays: number
    monthlyRecapNotifications: boolean
    investmentValuationReminders?: boolean
    notificationPrivacy: NotificationPrivacy
  }
) {
  if (!isValidTimezone(input.timezone)) {
    throw new Error("Invalid IANA timezone")
  }

  await db.$transaction(async tx => {
    await tx.user.update({
      where: { id: userId },
      data: {
        name: input.name?.trim() || null,
        timezone: input.timezone,
      },
    })
    await tx.userPreference.upsert({
      where: { userId },
      create: {
        userId,
        appearance: input.appearance,
        defaultDashboardPeriod: input.defaultDashboardPeriod,
        paymentReminders: input.paymentReminders,
        overdueReminders: input.overdueReminders,
        overdueReminderIntervalDays: input.overdueReminderIntervalDays,
        monthlyRecapNotifications: input.monthlyRecapNotifications,
        investmentValuationReminders: input.investmentValuationReminders ?? true,
        notificationPrivacy: input.notificationPrivacy,
      },
      update: {
        appearance: input.appearance,
        defaultDashboardPeriod: input.defaultDashboardPeriod,
        paymentReminders: input.paymentReminders,
        overdueReminders: input.overdueReminders,
        overdueReminderIntervalDays: input.overdueReminderIntervalDays,
        monthlyRecapNotifications: input.monthlyRecapNotifications,
        ...(input.investmentValuationReminders !== undefined
          ? { investmentValuationReminders: input.investmentValuationReminders }
          : {}),
        notificationPrivacy: input.notificationPrivacy,
      },
    })
  }, { maxWait: 10_000, timeout: 20_000 })
}

/**
 * Deliberate atomic account purge using the controlled `outflow.purge_user`
 * PostgreSQL session flag so append-only Transaction and TransactionAudit
 * triggers permit deletion strictly for this authenticated user.
 */
export async function deleteUserAccountAtomically(userId: string, confirmEmail: string) {
  await db.$transaction(
    async tx => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } })
      if (!user.email || user.email.toLowerCase() !== confirmEmail.trim().toLowerCase()) {
        throw new Error("Confirmation email does not match your account email.")
      }

      await tx.$executeRaw`SELECT set_config('outflow.purge_user', ${userId}, true)`

      await tx.notificationJob.deleteMany({ where: { userId } })
      await tx.pushSubscription.deleteMany({ where: { userId } })
      await tx.investmentValuationReminder.deleteMany({ where: { userId } })
      await tx.monthlyValuationState.deleteMany({ where: { userId } })
      await tx.netWorthSnapshot.deleteMany({ where: { userId } })
      await tx.liabilityValuation.deleteMany({ where: { userId } })
      await tx.liability.deleteMany({ where: { userId } })
      await tx.investmentValuation.deleteMany({ where: { userId } })
      await tx.budgetNotification.deleteMany({ where: { userId } })
      await tx.budgetPeriod.deleteMany({ where: { userId } })
      await tx.budget.deleteMany({ where: { userId } })
      await tx.goalContribution.deleteMany({ where: { userId } })
      await tx.financialGoal.deleteMany({ where: { userId } })
      await tx.creditCardStatementPayment.deleteMany({ where: { userId } })
      await tx.creditCardStatement.deleteMany({ where: { userId } })
      await tx.creditCardProfile.deleteMany({ where: { userId } })
      await tx.accountReconciliation.deleteMany({ where: { userId } })
      await tx.accountBalanceAudit.deleteMany({ where: { userId } })
      await tx.transfer.deleteMany({ where: { userId } })
      await tx.transactionAudit.deleteMany({ where: { userId } })
      await tx.monthlyFinancialSummary.deleteMany({ where: { userId } })
      await tx.monthlyRecap.deleteMany({ where: { userId } })
      await tx.investmentTransactionDetail.deleteMany({ where: { userId } })
      await tx.transaction.deleteMany({ where: { userId } })
      await tx.paymentOccurrence.deleteMany({ where: { userId } })
      await tx.recurringPayment.deleteMany({ where: { userId } })
      await tx.investment.deleteMany({ where: { userId } })
      await tx.subcategory.deleteMany({ where: { userId } })
      await tx.category.deleteMany({ where: { userId } })
      await tx.financialAccount.deleteMany({ where: { userId } })
      await tx.idempotencyRecord.deleteMany({ where: { userId } })
      await tx.session.deleteMany({ where: { userId } })
      await tx.account.deleteMany({ where: { userId } })
      await tx.userPreference.deleteMany({ where: { userId } })
      await tx.user.delete({ where: { id: userId } })
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 10_000,
      timeout: 30_000,
    }
  )
}
