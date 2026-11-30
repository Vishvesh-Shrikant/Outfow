"use server"

import {
  Appearance,
  CategoryDirection,
  DashboardPeriod,
  FinancialAccountType,
  NotificationPrivacy,
  Prisma,
  RecurrenceFrequency,
} from "@prisma/client"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { signOut } from "@/auth"
import { IdempotencyConflictError } from "@/lib/idempotency"
import { createAccount, setAccountArchived, updateAccount } from "@/lib/services/accounts.service"
import {
  deleteUserAccountAtomically,
  requireAuthenticatedContext,
  revokeOtherSessions,
  revokeServerSessionRecord,
  updateProfileAndPreferences,
} from "@/lib/services/auth.service"
import {
  createCategory,
  createSubcategory,
  renameSubcategory,
  setCategoryArchived,
  setSubcategoryArchived,
  updateCategory,
} from "@/lib/services/categories.service"
import { revokeUserPushSubscription } from "@/lib/services/notifications.service"
import { markMonthlyRecapViewed } from "@/lib/services/recaps.service"
import {
  cancelRecurringSchedulePermanently,
  confirmOccurrencePayment,
  createRecurringSchedule,
  pauseRecurringSchedule,
  resumeRecurringSchedule,
  skipPaymentOccurrence,
  updateRecurringSchedule,
} from "@/lib/services/recurring.service"
import {
  createManualTransaction,
  updateTransactionRecord,
  voidTransactionRecord,
} from "@/lib/services/transactions.service"

const nonEmptyId = z.string().trim().min(1).max(100)
const shortText = z.string().trim().min(1).max(100)
const amountSchema = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter a valid positive amount with up to 2 decimal places")
  .refine(v => new Prisma.Decimal(v).gt(0), "Amount must be greater than zero")
const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid YYYY-MM-DD date")

function mapActionError(error: unknown): string {
  if (error instanceof IdempotencyConflictError) return "duplicate"
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (["P2002", "P2025", "P2034"].includes(error.code)) return "conflict"
  }
  if (error instanceof z.ZodError) return encodeURIComponent(error.issues[0]?.message ?? "Invalid input")
  if (error instanceof Error) return encodeURIComponent(error.message.slice(0, 140))
  return "unexpected"
}

export async function logout() {
  await signOut({ redirectTo: "/login" })
}

// ---------------- Financial Accounts ----------------

export async function saveAccount(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  let savedKey = "account-created"
  try {
    const schema = z.object({
      id: z.string().trim().optional(),
      name: shortText,
      type: z.enum(FinancialAccountType),
      institutionName: z.string().trim().max(100).optional(),
      lastFourDigits: z
        .string()
        .trim()
        .optional()
        .refine(v => !v || /^\d{4}$/.test(v), "Last 4 digits must be exactly 4 numbers"),
      idempotencyKey: z.string().trim().max(128).optional(),
    })
    const parsed = schema.parse(raw)
    if (parsed.id) {
      savedKey = "account-updated"
      await updateAccount({
        userId: ctx.userId,
        id: parsed.id,
        name: parsed.name,
        type: parsed.type,
        institutionName: parsed.institutionName || null,
        lastFourDigits: parsed.lastFourDigits || null,
      })
    } else {
      await createAccount({
        userId: ctx.userId,
        name: parsed.name,
        type: parsed.type,
        institutionName: parsed.institutionName || null,
        lastFourDigits: parsed.lastFourDigits || null,
        idempotencyKey: parsed.idempotencyKey || null,
      })
    }
  } catch (err) {
    redirect(`/accounts?error=${mapActionError(err)}`)
  }
  revalidatePath("/accounts")
  revalidatePath("/")
  redirect(`/accounts?saved=${savedKey}`)
}

export async function archiveAccount(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  let savedKey = "account-archived"
  try {
    const id = nonEmptyId.parse(formData.get("id"))
    const restore = formData.get("restore") === "1"
    savedKey = restore ? "account-restored" : "account-archived"
    await setAccountArchived(ctx.userId, id, !restore)
  } catch (err) {
    redirect(`/accounts?error=${mapActionError(err)}`)
  }
  revalidatePath("/accounts")
  redirect(`/accounts?saved=${savedKey}`)
}

// ---------------- Categories & Subcategories ----------------

export async function saveCategory(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  const intent = String(raw.intent || "category")
  try {
    if (intent === "category") {
      const parsed = z
        .object({
          id: z.string().trim().optional(),
          name: shortText,
          direction: z.enum(CategoryDirection),
          color: z
            .string()
            .trim()
            .regex(/^#[0-9A-Fa-f]{6}$/)
            .optional(),
          icon: z.string().trim().max(50).optional(),
          initialSubcategory: z.string().trim().max(100).optional(),
        })
        .parse(raw)

      const requiresFundName = formData.get("requiresFundName") === "on"
      const excludeFromCashFlow = formData.get("excludeFromCashFlow") === "on"

      if (parsed.id) {
        await updateCategory({
          userId: ctx.userId,
          id: parsed.id,
          name: parsed.name,
          direction: parsed.direction,
          color: parsed.color,
          icon: parsed.icon,
          requiresFundName,
          excludeFromCashFlow,
        })
      } else {
        await createCategory({
          userId: ctx.userId,
          name: parsed.name,
          direction: parsed.direction,
          color: parsed.color,
          icon: parsed.icon,
          requiresFundName,
          excludeFromCashFlow,
          initialSubcategory: parsed.initialSubcategory || "General",
        })
      }
    } else if (intent === "subcategory") {
      const parsed = z
        .object({
          id: z.string().trim().optional(),
          categoryId: nonEmptyId,
          name: shortText,
        })
        .parse(raw)

      if (parsed.id) {
        await renameSubcategory({
          userId: ctx.userId,
          categoryId: parsed.categoryId,
          id: parsed.id,
          name: parsed.name,
        })
      } else {
        await createSubcategory({
          userId: ctx.userId,
          categoryId: parsed.categoryId,
          name: parsed.name,
        })
      }
    } else if (intent === "toggle-subcategory-archive") {
      const parsed = z
        .object({
          id: nonEmptyId,
          categoryId: nonEmptyId,
        })
        .parse(raw)
      const restore = formData.get("restore") === "1"
      await setSubcategoryArchived({
        userId: ctx.userId,
        categoryId: parsed.categoryId,
        id: parsed.id,
        archived: !restore,
      })
    }
  } catch (err) {
    redirect(`/categories?error=${mapActionError(err)}`)
  }
  revalidatePath("/categories")
  redirect("/categories?saved=category-saved")
}

export async function archiveCategory(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  let savedKey = "category-archived"
  try {
    const id = nonEmptyId.parse(formData.get("id"))
    const restore = formData.get("restore") === "1"
    savedKey = restore ? "category-restored" : "category-archived"
    await setCategoryArchived(ctx.userId, id, !restore)
  } catch (err) {
    redirect(`/categories?error=${mapActionError(err)}`)
  }
  revalidatePath("/categories")
  redirect(`/categories?saved=${savedKey}`)
}

// ---------------- Transactions ----------------

export async function saveTransaction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  const returnTo = raw.returnTo === "/investments" ? "/investments" : "/transactions"
  let savedKey = "debit"
  try {
    const parsed = z
      .object({
        id: z.string().trim().optional(),
        version: z.coerce.number().int().positive().optional(),
        type: z.enum(["DEBIT", "CREDIT"]),
        amount: amountSchema,
        accountId: nonEmptyId,
        subcategoryId: nonEmptyId,
        date: isoDateSchema,
        description: z.string().trim().max(500).optional(),
        fundName: z.string().trim().max(150).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    if (parsed.id) {
      savedKey = "transaction-updated"
      await updateTransactionRecord({
        userId: ctx.userId,
        timezone: ctx.timezone,
        id: parsed.id,
        expectedVersion: parsed.version ?? 1,
        type: parsed.type,
        amount: parsed.amount,
        accountId: parsed.accountId,
        subcategoryId: parsed.subcategoryId,
        dateStr: parsed.date,
        description: parsed.description || null,
        fundName: parsed.fundName || null,
        idempotencyKey: parsed.idempotencyKey || null,
      })
    } else {
      savedKey = parsed.type === "CREDIT" ? "credit" : "debit"
      await createManualTransaction({
        userId: ctx.userId,
        timezone: ctx.timezone,
        type: parsed.type,
        amount: parsed.amount,
        accountId: parsed.accountId,
        subcategoryId: parsed.subcategoryId,
        dateStr: parsed.date,
        description: parsed.description || null,
        fundName: parsed.fundName || null,
        idempotencyKey: parsed.idempotencyKey || null,
      })
    }
  } catch (err) {
    redirect(`${returnTo}?error=${mapActionError(err)}`)
  }
  revalidatePath("/transactions")
  revalidatePath("/investments")
  revalidatePath("/analytics")
  revalidatePath("/")
  redirect(`${returnTo}?saved=${savedKey}`)
}

export async function voidTransaction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  try {
    const parsed = z
      .object({
        id: nonEmptyId,
        version: z.coerce.number().int().positive().optional(),
        reason: z.string().trim().min(1, "Enter a reason for voiding").max(300),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    const reopenOccurrence = formData.get("reopenOccurrence") !== "0"
    await voidTransactionRecord({
      userId: ctx.userId,
      id: parsed.id,
      expectedVersion: parsed.version,
      reason: parsed.reason,
      reopenOccurrence,
      idempotencyKey: parsed.idempotencyKey || null,
    })
  } catch (err) {
    redirect(`/transactions?error=${mapActionError(err)}`)
  }
  revalidatePath("/transactions")
  revalidatePath("/recurring")
  revalidatePath("/")
  redirect("/transactions?saved=transaction-voided")
}

// ---------------- Recurring Commitments ----------------

export async function saveRecurring(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  let savedKey = "recurring-created"
  try {
    const parsed = z
      .object({
        id: z.string().trim().optional(),
        name: shortText,
        amount: amountSchema,
        frequency: z.enum(RecurrenceFrequency),
        accountId: nonEmptyId,
        subcategoryId: nonEmptyId,
        date: isoDateSchema.optional(),
        endDate: z.string().trim().optional(),
        fundName: z.string().trim().max(150).optional(),
        reminderTime: z
          .string()
          .trim()
          .regex(/^([01]\d|2[0-3]):([0-5]\d)$/)
          .optional(),
        reminderLeadDays: z.coerce.number().int().min(0).max(30).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    const cleanEnd = parsed.endDate && /^\d{4}-\d{2}-\d{2}$/.test(parsed.endDate) ? parsed.endDate : null

    if (parsed.id) {
      savedKey = "recurring-updated"
      await updateRecurringSchedule({
        userId: ctx.userId,
        id: parsed.id,
        name: parsed.name,
        amount: parsed.amount,
        frequency: parsed.frequency,
        accountId: parsed.accountId,
        subcategoryId: parsed.subcategoryId,
        endDateStr: cleanEnd,
        newAnchorDateStr: parsed.date || null,
        fundName: parsed.fundName || null,
        reminderTimeStr: parsed.reminderTime || "09:00",
        reminderLeadDays: parsed.reminderLeadDays ?? 1,
      })
    } else {
      await createRecurringSchedule({
        userId: ctx.userId,
        timezone: ctx.timezone,
        name: parsed.name,
        amount: parsed.amount,
        frequency: parsed.frequency,
        accountId: parsed.accountId,
        subcategoryId: parsed.subcategoryId,
        startDateStr: isoDateSchema.parse(raw.date),
        endDateStr: cleanEnd,
        fundName: parsed.fundName || null,
        reminderTimeStr: parsed.reminderTime || "09:00",
        reminderLeadDays: parsed.reminderLeadDays ?? 1,
        idempotencyKey: parsed.idempotencyKey || null,
      })
    }
  } catch (err) {
    redirect(`/recurring?error=${mapActionError(err)}`)
  }
  revalidatePath("/recurring")
  revalidatePath("/investments")
  revalidatePath("/")
  redirect(`/recurring?saved=${savedKey}`)
}

export async function manageRecurring(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  const intent = String(raw.intent || "")
  try {
    const id = nonEmptyId.parse(raw.id)

    if (intent === "pause") {
      await pauseRecurringSchedule(ctx.userId, id)
    } else if (intent === "resume") {
      const newNextDate = typeof raw.newNextDate === "string" && raw.newNextDate.trim()
        ? isoDateSchema.parse(raw.newNextDate)
        : null
      await resumeRecurringSchedule({
        userId: ctx.userId,
        timezone: ctx.timezone,
        scheduleId: id,
        newNextDateStr: newNextDate,
      })
    } else if (intent === "cancel") {
      await cancelRecurringSchedulePermanently(ctx.userId, id)
    } else if (intent === "skip") {
      await skipPaymentOccurrence({
        userId: ctx.userId,
        timezone: ctx.timezone,
        occurrenceId: id,
        idempotencyKey: typeof raw.idempotencyKey === "string" ? raw.idempotencyKey : null,
      })
    } else if (intent === "confirm") {
      const actualAmount =
        typeof raw.actualAmount === "string" && raw.actualAmount.trim()
          ? amountSchema.parse(raw.actualAmount)
          : null
      const actualDate =
        typeof raw.actualDate === "string" && raw.actualDate.trim()
          ? isoDateSchema.parse(raw.actualDate)
          : null

      await confirmOccurrencePayment({
        userId: ctx.userId,
        timezone: ctx.timezone,
        occurrenceId: id,
        actualAmount,
        actualDateStr: actualDate,
        accountIdOverride: typeof raw.accountId === "string" && raw.accountId ? raw.accountId : null,
        description: typeof raw.description === "string" ? raw.description : null,
        idempotencyKey: typeof raw.idempotencyKey === "string" ? raw.idempotencyKey : null,
      })
    } else {
      throw new Error("Unsupported recurring action")
    }
  } catch (err) {
    redirect(`/recurring?error=${mapActionError(err)}`)
  }
  revalidatePath("/recurring")
  revalidatePath("/transactions")
  revalidatePath("/investments")
  revalidatePath("/")
  const recurringSavedMap: Record<string, string> = {
    pause: "recurring-paused",
    resume: "recurring-resumed",
    cancel: "recurring-cancelled",
    skip: "occurrence-skipped",
    confirm: "payment-confirmed",
  }
  redirect(`/recurring?saved=${recurringSavedMap[intent] ?? "1"}`)
}

// ---------------- Monthly Recaps ----------------

export async function acknowledgeRecapAction(recapId: string) {
  const ctx = await requireAuthenticatedContext()
  await markMonthlyRecapViewed(ctx.userId, nonEmptyId.parse(recapId))
  revalidatePath("/")
  revalidatePath("/recaps")
}

// ---------------- Settings, Sessions, Devices & Account Deletion ----------------

export async function saveUserSettings(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  try {
    const parsed = z
      .object({
        name: z.string().trim().max(100).optional(),
        timezone: z.string().trim().min(1).max(64),
        appearance: z.enum(Appearance),
        defaultDashboardPeriod: z.enum(DashboardPeriod),
        overdueReminderIntervalDays: z.coerce.number().int().min(0).max(30),
        notificationPrivacy: z.enum(NotificationPrivacy),
      })
      .parse(raw)

    await updateProfileAndPreferences(ctx.userId, {
      name: parsed.name || null,
      timezone: parsed.timezone,
      appearance: parsed.appearance,
      defaultDashboardPeriod: parsed.defaultDashboardPeriod,
      paymentReminders: formData.get("paymentReminders") === "on",
      overdueReminders: formData.get("overdueReminders") === "on",
      overdueReminderIntervalDays: parsed.overdueReminderIntervalDays,
      monthlyRecapNotifications: formData.get("monthlyRecapNotifications") === "on",
      notificationPrivacy: parsed.notificationPrivacy,
    })
  } catch (err) {
    redirect(`/settings?error=${mapActionError(err)}`)
  }
  revalidatePath("/settings")
  revalidatePath("/")
  redirect("/settings?saved=settings-saved")
}

export async function manageSessionAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const intent = String(formData.get("intent") || "")
  try {
    if (intent === "revoke-one") {
      const id = nonEmptyId.parse(formData.get("sessionId"))
      await revokeServerSessionRecord(ctx.userId, id)
    } else if (intent === "revoke-others") {
      await revokeOtherSessions(ctx.userId, ctx.sessionToken)
    }
  } catch (err) {
    redirect(`/settings?error=${mapActionError(err)}`)
  }
  revalidatePath("/settings")
  redirect(`/settings?saved=${intent === "revoke-others" ? "sessions-revoked" : "session-revoked"}`)
}

export async function revokePushDeviceAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  try {
    const id = nonEmptyId.parse(formData.get("subscriptionId"))
    await revokeUserPushSubscription(ctx.userId, id)
  } catch (err) {
    redirect(`/settings?error=${mapActionError(err)}`)
  }
  revalidatePath("/settings")
  redirect("/settings?saved=device-revoked")
}

export async function deleteAccountAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const confirmEmail = String(formData.get("confirmEmail") || "")
  try {
    await deleteUserAccountAtomically(ctx.userId, confirmEmail)
  } catch (err) {
    redirect(`/settings?error=${mapActionError(err)}`)
  }
  await signOut({ redirectTo: "/login?deleted=1" })
}
