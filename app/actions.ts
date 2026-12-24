"use server"

import {
  Appearance,
  CategoryDirection,
  DashboardPeriod,
  FinancialAccountType,
  InvestmentType,
  LiabilityType,
  NotificationPrivacy,
  Prisma,
  RecurrenceFrequency,
} from "@prisma/client"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { signOut } from "@/auth"
import { IdempotencyConflictError } from "@/lib/idempotency"
import {
  createAccount,
  initializeOrUpdateOpeningBalance,
  rebuildAccountBalancesForUser,
  setAccountArchived,
  updateAccount,
} from "@/lib/services/accounts.service"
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
import {
  confirmCreditCardStatement,
  createCreditCardAccount,
  generateCreditCardStatement,
  recordCreditCardRepayment,
  updateCreditCardConfig,
} from "@/lib/services/credit-cards.service"
import {
  createInvestment,
  linkTransactionToInvestment,
  transitionInvestmentStatus,
  updateInvestmentDetails,
  upsertInvestmentValuation,
} from "@/lib/services/investments.service"
import { recordInvestmentWithdrawal } from "@/lib/services/investment-activity.service"
import {
  archiveLiability,
  createLiability,
  settleLiability,
  updateLiabilityDetails,
  upsertLiabilityValuation,
} from "@/lib/services/liabilities.service"
import {
  dismissOrPostponeMonthlyValuation,
  handleContributionReminderAction,
  submitMonthlyValuationBatch,
} from "@/lib/services/monthly-valuation.service"
import {
  recomputeAffectedNetWorthSnapshots,
  recomputeNetWorthSnapshotForMonth,
  setAccountIncludeInNetWorth,
} from "@/lib/services/net-worth.service"
import { revokeUserPushSubscription } from "@/lib/services/notifications.service"
import { markMonthlyRecapViewed } from "@/lib/services/recaps.service"
import {
  finalizeReconciliation,
  resolveExistingReconciliation,
} from "@/lib/services/reconciliation.service"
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
import {
  createTransfer,
  updateTransfer,
  voidTransfer,
} from "@/lib/services/transfers.service"

const nonEmptyId = z.string().trim().min(1).max(100)
const shortText = z.string().trim().min(1).max(100)
const amountSchema = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter a valid positive amount with up to 2 decimal places")
  .refine(v => new Prisma.Decimal(v).gt(0), "Amount must be greater than zero")
const signedAmountSchema = z
  .string()
  .trim()
  .regex(/^-?\d{1,12}(\.\d{1,2})?$/, "Enter a valid amount with up to 2 decimal places")
const nonNegativeAmountSchema = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter a valid non-negative amount with up to 2 decimal places")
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
      openingBalance: z.string().trim().optional(),
      openingBalanceDate: z.string().trim().optional(),
      idempotencyKey: z.string().trim().max(128).optional(),
    })
    const parsed = schema.parse(raw)
    const isLiquidProvided = formData.has("isLiquid")
    const isLiquid = formData.get("isLiquid") === "on"
    if (parsed.id) {
      savedKey = "account-updated"
      await updateAccount({
        userId: ctx.userId,
        id: parsed.id,
        name: parsed.name,
        type: parsed.type,
        institutionName: parsed.institutionName || null,
        lastFourDigits: parsed.lastFourDigits || null,
        ...(isLiquidProvided ? { isLiquid } : {}),
      })
    } else {
      await createAccount({
        userId: ctx.userId,
        name: parsed.name,
        type: parsed.type,
        institutionName: parsed.institutionName || null,
        lastFourDigits: parsed.lastFourDigits || null,
        ...(isLiquidProvided ? { isLiquid } : {}),
        openingBalance: parsed.openingBalance || null,
        openingBalanceDateStr: parsed.openingBalanceDate || null,
        timezone: ctx.timezone,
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
        investmentId: z.string().trim().optional(),
        actualInvestedAmount: z.string().trim().optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    const isRefund = parsed.type === "CREDIT" && formData.get("isRefund") === "on"
    const cleanInvested =
      parsed.actualInvestedAmount && parsed.actualInvestedAmount.trim() !== ""
        ? amountSchema.parse(parsed.actualInvestedAmount)
        : null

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
        investmentId: parsed.investmentId !== undefined ? parsed.investmentId || null : undefined,
        classification: isRefund ? "EXPENSE_REFUND" : null,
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
        investmentId: parsed.investmentId || null,
        actualInvestedAmount: cleanInvested,
        classification: isRefund ? "EXPENSE_REFUND" : null,
        idempotencyKey: parsed.idempotencyKey || null,
      })
    }
  } catch (err) {
    redirect(`${returnTo}?error=${mapActionError(err)}`)
  }
  revalidatePath("/transactions")
  revalidatePath("/accounts")
  revalidatePath("/credit-cards")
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
    const reopenClosedInvestment = formData.get("reopenClosedInvestment") === "on"
    await voidTransactionRecord({
      userId: ctx.userId,
      timezone: ctx.timezone,
      id: parsed.id,
      expectedVersion: parsed.version,
      reason: parsed.reason,
      reopenOccurrence,
      reopenClosedInvestment,
      idempotencyKey: parsed.idempotencyKey || null,
    })
  } catch (err) {
    redirect(`/transactions?error=${mapActionError(err)}`)
  }
  revalidatePath("/transactions")
  revalidatePath("/accounts")
  revalidatePath("/credit-cards")
  revalidatePath("/recurring")
  revalidatePath("/investments")
  revalidatePath("/net-worth")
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
        investmentId: z.string().trim().optional(),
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
        investmentId: parsed.investmentId || null,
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
        investmentId: parsed.investmentId || null,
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

      const actualInvestedAmount =
        typeof raw.actualInvestedAmount === "string" && raw.actualInvestedAmount.trim()
          ? amountSchema.parse(raw.actualInvestedAmount)
          : null

      await confirmOccurrencePayment({
        userId: ctx.userId,
        timezone: ctx.timezone,
        occurrenceId: id,
        actualAmount,
        actualInvestedAmount,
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
      investmentValuationReminders: formData.get("investmentValuationReminders") === "on",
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

// ---------------- V2: Transfers ----------------

export async function saveTransferAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  const returnTo = typeof raw.returnTo === "string" && raw.returnTo.startsWith("/") ? raw.returnTo : "/transactions"
  let savedKey = "transfer-created"
  try {
    const parsed = z
      .object({
        id: z.string().trim().optional(),
        version: z.coerce.number().int().positive().optional(),
        sourceAccountId: nonEmptyId,
        destinationAccountId: nonEmptyId,
        amount: amountSchema,
        date: isoDateSchema,
        description: z.string().trim().max(500).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    if (parsed.id) {
      savedKey = "transfer-updated"
      await updateTransfer({
        userId: ctx.userId,
        timezone: ctx.timezone,
        id: parsed.id,
        expectedVersion: parsed.version ?? 1,
        sourceAccountId: parsed.sourceAccountId,
        destinationAccountId: parsed.destinationAccountId,
        amount: parsed.amount,
        dateStr: parsed.date,
        description: parsed.description || null,
        idempotencyKey: parsed.idempotencyKey || null,
      })
    } else {
      await createTransfer({
        userId: ctx.userId,
        timezone: ctx.timezone,
        sourceAccountId: parsed.sourceAccountId,
        destinationAccountId: parsed.destinationAccountId,
        amount: parsed.amount,
        dateStr: parsed.date,
        description: parsed.description || null,
        idempotencyKey: parsed.idempotencyKey || null,
      })
    }
  } catch (err) {
    redirect(`${returnTo}?error=${mapActionError(err)}`)
  }
  revalidatePath("/transactions")
  revalidatePath("/accounts")
  revalidatePath("/credit-cards")
  revalidatePath("/")
  redirect(`${returnTo}?saved=${savedKey}`)
}

export async function voidTransferAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  const returnTo = typeof raw.returnTo === "string" && raw.returnTo.startsWith("/") ? raw.returnTo : "/transactions"
  try {
    const parsed = z
      .object({
        id: nonEmptyId,
        version: z.coerce.number().int().positive().optional(),
        reason: z.string().trim().min(1, "Enter a reason for voiding").max(300),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    await voidTransfer({
      userId: ctx.userId,
      id: parsed.id,
      expectedVersion: parsed.version,
      reason: parsed.reason,
      idempotencyKey: parsed.idempotencyKey || null,
    })
  } catch (err) {
    redirect(`${returnTo}?error=${mapActionError(err)}`)
  }
  revalidatePath("/transactions")
  revalidatePath("/accounts")
  revalidatePath("/credit-cards")
  revalidatePath("/")
  redirect(`${returnTo}?saved=transfer-voided`)
}

// ---------------- V2: Account Balances & Reconciliation ----------------

export async function updateOpeningBalanceAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  const accountId = String(raw.accountId || "")
  const returnTo = accountId ? `/accounts/${accountId}` : "/accounts"
  try {
    const parsed = z
      .object({
        accountId: nonEmptyId,
        openingBalance: signedAmountSchema,
        effectiveDate: isoDateSchema,
        reason: z.string().trim().max(300).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    await initializeOrUpdateOpeningBalance({
      userId: ctx.userId,
      timezone: ctx.timezone,
      accountId: parsed.accountId,
      openingBalance: parsed.openingBalance,
      effectiveDateStr: parsed.effectiveDate,
      reason: parsed.reason || null,
      idempotencyKey: parsed.idempotencyKey || null,
    })
  } catch (err) {
    redirect(`${returnTo}?error=${mapActionError(err)}`)
  }
  revalidatePath("/accounts")
  revalidatePath(returnTo)
  revalidatePath("/")
  redirect(`${returnTo}?saved=opening-balance-saved`)
}

export async function rebuildAccountBalancesAction() {
  const ctx = await requireAuthenticatedContext()
  try {
    await rebuildAccountBalancesForUser(ctx.userId)
  } catch (err) {
    redirect(`/accounts?error=${mapActionError(err)}`)
  }
  revalidatePath("/accounts")
  revalidatePath("/")
  redirect("/accounts?saved=balances-rebuilt")
}

export async function finalizeReconciliationAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  const accountId = String(raw.accountId || "")
  const returnTo = accountId ? `/accounts/${accountId}` : "/accounts"
  let savedKey = "reconciled"
  try {
    const parsed = z
      .object({
        accountId: nonEmptyId,
        actualBalance: signedAmountSchema,
        expectedRecordedBalance: signedAmountSchema.optional(),
        date: isoDateSchema,
        resolutionMode: z.enum(["MATCH_OR_PENDING", "CREATE_ADJUSTMENT"]),
        notes: z.string().trim().max(500).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    const res = await finalizeReconciliation({
      userId: ctx.userId,
      accountId: parsed.accountId,
      actualBalance: parsed.actualBalance,
      expectedRecordedBalance: parsed.expectedRecordedBalance ?? null,
      dateStr: parsed.date,
      timezone: ctx.timezone,
      resolutionMode: parsed.resolutionMode,
      notes: parsed.notes || null,
      idempotencyKey: parsed.idempotencyKey || null,
    })
    savedKey =
      res.response.status === "PENDING"
        ? "reconciliation-pending"
        : res.response.status === "ADJUSTED"
          ? "reconciliation-adjusted"
          : "reconciled"
  } catch (err) {
    redirect(`${returnTo}?error=${mapActionError(err)}`)
  }
  revalidatePath("/accounts")
  revalidatePath(returnTo)
  revalidatePath("/transactions")
  revalidatePath("/")
  redirect(`${returnTo}?saved=${savedKey}`)
}

export async function resolveReconciliationAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  const returnTo = typeof raw.returnTo === "string" && raw.returnTo.startsWith("/") ? raw.returnTo : "/accounts"
  try {
    const parsed = z
      .object({
        reconciliationId: nonEmptyId,
        action: z.enum(["RECALCULATE", "ADJUST", "CANCEL"]),
        notes: z.string().trim().max(500).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    await resolveExistingReconciliation({
      userId: ctx.userId,
      reconciliationId: parsed.reconciliationId,
      action: parsed.action,
      notes: parsed.notes || null,
      idempotencyKey: parsed.idempotencyKey || null,
    })
  } catch (err) {
    redirect(`${returnTo}?error=${mapActionError(err)}`)
  }
  revalidatePath("/accounts")
  revalidatePath(returnTo)
  revalidatePath("/transactions")
  redirect(`${returnTo}?saved=reconciled`)
}

// ---------------- V2: Credit Cards ----------------

export async function saveCreditCardAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  let savedKey = "card-created"
  try {
    if (raw.profileId) {
      savedKey = "card-updated"
      const parsed = z
        .object({
          profileId: nonEmptyId,
          creditLimit: nonNegativeAmountSchema,
          statementDay: z.coerce.number().int().min(1).max(31),
          dueDay: z.coerce.number().int().min(1).max(31).optional(),
          dueDaysAfterStatement: z.coerce.number().int().min(1).max(45).optional(),
          reminderLeadDays: z.coerce.number().int().min(0).max(30).optional(),
        })
        .parse(raw)

      await updateCreditCardConfig({
        userId: ctx.userId,
        profileId: parsed.profileId,
        creditLimit: parsed.creditLimit,
        statementDay: parsed.statementDay,
        dueDay: parsed.dueDay ?? null,
        dueDaysAfterStatement: parsed.dueDaysAfterStatement ?? 20,
        reminderLeadDays: parsed.reminderLeadDays ?? 3,
        remindersEnabled: formData.get("remindersEnabled") === "on",
      })
    } else {
      const parsed = z
        .object({
          name: shortText,
          institutionName: z.string().trim().max(100).optional(),
          lastFourDigits: z
            .string()
            .trim()
            .optional()
            .refine(v => !v || /^\d{4}$/.test(v), "Last 4 digits must be 4 numbers"),
          creditLimit: nonNegativeAmountSchema,
          statementDay: z.coerce.number().int().min(1).max(31),
          dueDay: z.coerce.number().int().min(1).max(31).optional(),
          dueDaysAfterStatement: z.coerce.number().int().min(1).max(45).optional(),
          reminderLeadDays: z.coerce.number().int().min(0).max(30).optional(),
          initialOutstanding: nonNegativeAmountSchema.optional(),
          idempotencyKey: z.string().trim().max(128).optional(),
        })
        .parse(raw)

      await createCreditCardAccount({
        userId: ctx.userId,
        name: parsed.name,
        institutionName: parsed.institutionName || null,
        lastFourDigits: parsed.lastFourDigits || null,
        creditLimit: parsed.creditLimit,
        statementDay: parsed.statementDay,
        dueDay: parsed.dueDay ?? null,
        dueDaysAfterStatement: parsed.dueDaysAfterStatement ?? 20,
        reminderLeadDays: parsed.reminderLeadDays ?? 3,
        remindersEnabled: formData.get("remindersEnabled") === "on",
        initialOutstanding: parsed.initialOutstanding || null,
        timezone: ctx.timezone,
        idempotencyKey: parsed.idempotencyKey || null,
      })
    }
  } catch (err) {
    redirect(`/credit-cards?error=${mapActionError(err)}`)
  }
  revalidatePath("/credit-cards")
  revalidatePath("/accounts")
  revalidatePath("/")
  redirect(`/credit-cards?saved=${savedKey}`)
}

export async function generateStatementAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  try {
    const parsed = z
      .object({
        profileId: nonEmptyId,
        month: z.string().trim().regex(/^\d{4}-\d{2}$/),
      })
      .parse(raw)
    const [year, month] = parsed.month.split("-").map(Number)
    await generateCreditCardStatement({
      userId: ctx.userId,
      profileId: parsed.profileId,
      year,
      month,
      timezone: ctx.timezone,
    })
  } catch (err) {
    redirect(`/credit-cards?error=${mapActionError(err)}`)
  }
  revalidatePath("/credit-cards")
  redirect("/credit-cards?saved=statement-generated")
}

export async function confirmStatementAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  try {
    const parsed = z
      .object({
        statementId: nonEmptyId,
        statementAmount: nonNegativeAmountSchema,
        minimumAmountDue: nonNegativeAmountSchema.optional(),
      })
      .parse(raw)
    await confirmCreditCardStatement({
      userId: ctx.userId,
      statementId: parsed.statementId,
      statementAmount: parsed.statementAmount,
      minimumAmountDue: parsed.minimumAmountDue || null,
    })
  } catch (err) {
    redirect(`/credit-cards?error=${mapActionError(err)}`)
  }
  revalidatePath("/credit-cards")
  redirect("/credit-cards?saved=statement-confirmed")
}

export async function recordCardRepaymentAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  try {
    const parsed = z
      .object({
        sourceAccountId: nonEmptyId,
        creditCardAccountId: nonEmptyId,
        amount: amountSchema,
        date: isoDateSchema,
        description: z.string().trim().max(500).optional(),
        targetStatementId: z.string().trim().optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)
    await recordCreditCardRepayment({
      userId: ctx.userId,
      timezone: ctx.timezone,
      sourceAccountId: parsed.sourceAccountId,
      creditCardAccountId: parsed.creditCardAccountId,
      amount: parsed.amount,
      dateStr: parsed.date,
      description: parsed.description || null,
      targetStatementId: parsed.targetStatementId || null,
      idempotencyKey: parsed.idempotencyKey || null,
    })
  } catch (err) {
    redirect(`/credit-cards?error=${mapActionError(err)}`)
  }
  revalidatePath("/credit-cards")
  revalidatePath("/accounts")
  revalidatePath("/transactions")
  revalidatePath("/net-worth")
  revalidatePath("/")
  redirect("/credit-cards?saved=repayment-recorded")
}

// ---------------- V2.1: Investments, Valuations, Liabilities & Net Worth ----------------

export async function saveInvestmentAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  let savedKey = "investment-created"
  try {
    if (raw.id) {
      savedKey = "investment-updated"
      const parsed = z
        .object({
          id: nonEmptyId,
          name: z.string().trim().min(1).max(150),
          investmentType: z.enum(InvestmentType),
          institution: z.string().trim().max(100).optional(),
          description: z.string().trim().max(500).optional(),
        })
        .parse(raw)
      await updateInvestmentDetails({
        userId: ctx.userId,
        id: parsed.id,
        name: parsed.name,
        investmentType: parsed.investmentType,
        institution: parsed.institution || null,
        description: parsed.description || null,
      })
    } else {
      const parsed = z
        .object({
          name: z.string().trim().min(1).max(150),
          investmentType: z.enum(InvestmentType),
          institution: z.string().trim().max(100).optional(),
          description: z.string().trim().max(500).optional(),
          costBasis: nonNegativeAmountSchema.optional(),
          marketValue: nonNegativeAmountSchema,
          valuationDate: isoDateSchema.optional(),
          idempotencyKey: z.string().trim().max(128).optional(),
        })
        .parse(raw)

      const valDate = parsed.valuationDate || new Date().toISOString().slice(0, 10)
      await createInvestment({
        userId: ctx.userId,
        timezone: ctx.timezone,
        name: parsed.name,
        investmentType: parsed.investmentType,
        institution: parsed.institution || null,
        description: parsed.description || null,
        costBasis: parsed.costBasis || null,
        marketValue: parsed.marketValue,
        valuationDateStr: parsed.valuationDate || null,
        idempotencyKey: parsed.idempotencyKey || null,
      })
      await recomputeAffectedNetWorthSnapshots(ctx.userId, ctx.timezone, valDate)
    }
  } catch (err) {
    redirect(`/investments?error=${mapActionError(err)}`)
  }
  revalidatePath("/investments")
  revalidatePath("/net-worth")
  revalidatePath("/")
  redirect(`/investments?saved=${savedKey}`)
}

export async function updateInvestmentValuationAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  const returnTo =
    typeof raw.returnTo === "string" && raw.returnTo.startsWith("/") ? raw.returnTo : "/investments"
  try {
    const parsed = z
      .object({
        investmentId: nonEmptyId,
        marketValue: nonNegativeAmountSchema,
        costBasis: nonNegativeAmountSchema.optional(),
        valuationDate: isoDateSchema,
        notes: z.string().trim().max(300).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    await upsertInvestmentValuation({
      userId: ctx.userId,
      timezone: ctx.timezone,
      investmentId: parsed.investmentId,
      marketValue: parsed.marketValue,
      costBasis: parsed.costBasis || null,
      valuationDateStr: parsed.valuationDate,
      notes: parsed.notes || null,
      allowOverwrite: formData.get("allowOverwrite") === "on",
      idempotencyKey: parsed.idempotencyKey || null,
    })
    await recomputeAffectedNetWorthSnapshots(ctx.userId, ctx.timezone, parsed.valuationDate)
  } catch (err) {
    redirect(`${returnTo}?error=${mapActionError(err)}`)
  }
  revalidatePath("/investments")
  revalidatePath("/net-worth")
  revalidatePath(returnTo)
  revalidatePath("/")
  redirect(`${returnTo}?saved=valuation-saved`)
}

export async function transitionInvestmentAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  try {
    const parsed = z
      .object({
        investmentId: nonEmptyId,
        action: z.enum(["CLOSE", "ARCHIVE", "ACTIVATE"]),
        closedAt: z.string().trim().optional(),
      })
      .parse(raw)

    await transitionInvestmentStatus({
      userId: ctx.userId,
      timezone: ctx.timezone,
      investmentId: parsed.investmentId,
      action: parsed.action,
      closedAtDateStr:
        parsed.closedAt && /^\d{4}-\d{2}-\d{2}$/.test(parsed.closedAt) ? parsed.closedAt : null,
    })
  } catch (err) {
    redirect(`/investments?error=${mapActionError(err)}`)
  }
  revalidatePath("/investments")
  revalidatePath("/net-worth")
  revalidatePath("/")
  redirect("/investments?saved=investment-updated")
}

export async function linkInvestmentContributionAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  try {
    const parsed = z
      .object({
        transactionId: nonEmptyId,
        investmentId: z.string().trim().optional(),
      })
      .parse(raw)
    await linkTransactionToInvestment({
      userId: ctx.userId,
      timezone: ctx.timezone,
      transactionId: parsed.transactionId,
      investmentId: parsed.investmentId || null,
      applyCostBasisAdjustment: formData.get("applyCostBasisAdjustment") === "on",
    })
  } catch (err) {
    redirect(`/investments?error=${mapActionError(err)}`)
  }
  revalidatePath("/investments")
  revalidatePath("/net-worth")
  redirect("/investments?saved=contribution-linked")
}

export async function recordInvestmentWithdrawalAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  const returnTo =
    typeof raw.returnTo === "string" && raw.returnTo.startsWith("/investments")
      ? raw.returnTo
      : "/investments"
  try {
    const parsed = z
      .object({
        investmentId: nonEmptyId,
        destinationAccountId: nonEmptyId,
        withdrawalAmount: amountSchema,
        actualReceivedAmount: z.string().trim().optional(),
        withdrawalDate: isoDateSchema,
        redeemedCostBasis: z.string().trim().optional(),
        description: z.string().trim().max(500).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    const isFullWithdrawal = formData.get("isFullWithdrawal") === "on"
    const confirmFullWithdrawal = formData.get("confirmFullWithdrawal") === "on"
    const useProportionalEstimate = formData.get("useProportionalEstimate") === "on"

    await recordInvestmentWithdrawal({
      userId: ctx.userId,
      timezone: ctx.timezone,
      investmentId: parsed.investmentId,
      destinationAccountId: parsed.destinationAccountId,
      withdrawalAmount: parsed.withdrawalAmount,
      actualReceivedAmount: parsed.actualReceivedAmount || null,
      withdrawalDateStr: parsed.withdrawalDate,
      isFullWithdrawal,
      confirmFullWithdrawal,
      redeemedCostBasis: parsed.redeemedCostBasis || null,
      useProportionalEstimate,
      description: parsed.description || null,
      idempotencyKey: parsed.idempotencyKey || null,
    })

    await recomputeAffectedNetWorthSnapshots(ctx.userId, ctx.timezone, parsed.withdrawalDate)
  } catch (err) {
    redirect(`${returnTo}?error=${mapActionError(err)}`)
  }
  revalidatePath("/investments")
  revalidatePath(returnTo)
  revalidatePath("/accounts")
  revalidatePath("/transactions")
  revalidatePath("/net-worth")
  revalidatePath("/")
  redirect(`${returnTo}?saved=investment-withdrawn`)
}

export async function saveLiabilityAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  let savedKey = "liability-created"
  try {
    if (raw.id) {
      savedKey = "liability-updated"
      const parsed = z
        .object({
          id: nonEmptyId,
          name: z.string().trim().min(1).max(150),
          liabilityType: z.enum(LiabilityType),
          institution: z.string().trim().max(100).optional(),
          originalPrincipal: nonNegativeAmountSchema.optional(),
          notes: z.string().trim().max(500).optional(),
        })
        .parse(raw)
      await updateLiabilityDetails({
        userId: ctx.userId,
        id: parsed.id,
        name: parsed.name,
        liabilityType: parsed.liabilityType,
        institution: parsed.institution || null,
        originalPrincipal: parsed.originalPrincipal || null,
        notes: parsed.notes || null,
      })
    } else {
      const parsed = z
        .object({
          name: z.string().trim().min(1).max(150),
          liabilityType: z.enum(LiabilityType),
          institution: z.string().trim().max(100).optional(),
          originalPrincipal: nonNegativeAmountSchema.optional(),
          outstandingAmount: nonNegativeAmountSchema,
          valuationDate: isoDateSchema.optional(),
          notes: z.string().trim().max(500).optional(),
          idempotencyKey: z.string().trim().max(128).optional(),
        })
        .parse(raw)
      const valDate = parsed.valuationDate || new Date().toISOString().slice(0, 10)
      await createLiability({
        userId: ctx.userId,
        timezone: ctx.timezone,
        name: parsed.name,
        liabilityType: parsed.liabilityType,
        institution: parsed.institution || null,
        originalPrincipal: parsed.originalPrincipal || null,
        outstandingAmount: parsed.outstandingAmount,
        valuationDateStr: parsed.valuationDate || null,
        notes: parsed.notes || null,
        idempotencyKey: parsed.idempotencyKey || null,
      })
      await recomputeAffectedNetWorthSnapshots(ctx.userId, ctx.timezone, valDate)
    }
  } catch (err) {
    redirect(`/net-worth?error=${mapActionError(err)}`)
  }
  revalidatePath("/net-worth")
  revalidatePath("/")
  redirect(`/net-worth?saved=${savedKey}`)
}

export async function updateLiabilityValuationAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  try {
    const parsed = z
      .object({
        liabilityId: nonEmptyId,
        outstandingAmount: nonNegativeAmountSchema,
        valuationDate: isoDateSchema,
        notes: z.string().trim().max(300).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)
    await upsertLiabilityValuation({
      userId: ctx.userId,
      timezone: ctx.timezone,
      liabilityId: parsed.liabilityId,
      outstandingAmount: parsed.outstandingAmount,
      valuationDateStr: parsed.valuationDate,
      notes: parsed.notes || null,
      allowOverwrite: formData.get("allowOverwrite") === "on",
      idempotencyKey: parsed.idempotencyKey || null,
    })
    await recomputeAffectedNetWorthSnapshots(ctx.userId, ctx.timezone, parsed.valuationDate)
  } catch (err) {
    redirect(`/net-worth?error=${mapActionError(err)}`)
  }
  revalidatePath("/net-worth")
  revalidatePath("/")
  redirect("/net-worth?saved=liability-updated")
}

export async function settleLiabilityAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  try {
    const parsed = z
      .object({
        liabilityId: nonEmptyId,
        settledDate: isoDateSchema.optional(),
      })
      .parse(raw)
    await settleLiability({
      userId: ctx.userId,
      timezone: ctx.timezone,
      liabilityId: parsed.liabilityId,
      settledDateStr: parsed.settledDate || null,
    })
  } catch (err) {
    redirect(`/net-worth?error=${mapActionError(err)}`)
  }
  revalidatePath("/net-worth")
  revalidatePath("/")
  redirect("/net-worth?saved=liability-settled")
}

export async function archiveLiabilityAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  try {
    const liabilityId = nonEmptyId.parse(formData.get("liabilityId"))
    const restore = formData.get("restore") === "1"
    await archiveLiability(ctx.userId, liabilityId, restore)
  } catch (err) {
    redirect(`/net-worth?error=${mapActionError(err)}`)
  }
  revalidatePath("/net-worth")
  revalidatePath("/")
  redirect("/net-worth?saved=liability-updated")
}

export async function setAccountIncludeInNetWorthAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const accountId = nonEmptyId.parse(formData.get("accountId"))
  const include = formData.get("include") === "1"
  try {
    await setAccountIncludeInNetWorth(ctx.userId, accountId, include)
  } catch (err) {
    redirect(`/accounts?error=${mapActionError(err)}`)
  }
  revalidatePath("/accounts")
  revalidatePath("/net-worth")
  revalidatePath("/")
  redirect("/accounts?saved=account-updated")
}

export async function recomputeNetWorthSnapshotAction(formData: FormData) {
  const ctx = await requireAuthenticatedContext()
  const month = String(formData.get("month") || "")
  try {
    const parsedMonth = z.string().trim().regex(/^\d{4}-\d{2}$/).parse(month)
    await recomputeNetWorthSnapshotForMonth(ctx.userId, ctx.timezone, parsedMonth)
  } catch (err) {
    redirect(`/net-worth?error=${mapActionError(err)}`)
  }
  revalidatePath("/net-worth")
  revalidatePath("/")
  redirect("/net-worth?saved=net-worth-refreshed")
}

// ---------------- Optimistic Client Actions (JSON result, no forced redirect) ----------------

export type OptimisticActionResult =
  | { ok: true; savedKey: string; message: string }
  | { ok: false; error: string }

function readableActionError(err: unknown): string {
  const mapped = mapActionError(err)
  if (mapped === "conflict") return "This record changed elsewhere. Refresh and try again."
  if (mapped === "duplicate") return "Already saved."
  try {
    return decodeURIComponent(mapped)
  } catch {
    return mapped
  }
}

export async function saveTransactionOptimisticAction(
  formData: FormData
): Promise<OptimisticActionResult> {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  let savedKey = "debit"
  let message = "Debit recorded."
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
        investmentId: z.string().trim().optional(),
        actualInvestedAmount: z.string().trim().optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    const isRefund = parsed.type === "CREDIT" && formData.get("isRefund") === "on"
    const cleanInvested =
      parsed.actualInvestedAmount && parsed.actualInvestedAmount.trim() !== ""
        ? amountSchema.parse(parsed.actualInvestedAmount)
        : null

    if (parsed.id) {
      savedKey = "transaction-updated"
      message = "Transaction updated."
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
        investmentId: parsed.investmentId !== undefined ? parsed.investmentId || null : undefined,
        classification: isRefund ? "EXPENSE_REFUND" : null,
        idempotencyKey: parsed.idempotencyKey || null,
      })
    } else {
      savedKey = parsed.type === "CREDIT" ? "credit" : "debit"
      message = parsed.type === "CREDIT" ? "Credit recorded." : "Debit recorded."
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
        investmentId: parsed.investmentId || null,
        actualInvestedAmount: cleanInvested,
        classification: isRefund ? "EXPENSE_REFUND" : null,
        idempotencyKey: parsed.idempotencyKey || null,
      })
    }
  } catch (err) {
    return { ok: false, error: readableActionError(err) }
  }

  revalidatePath("/transactions")
  revalidatePath("/accounts")
  revalidatePath("/credit-cards")
  revalidatePath("/investments")
  revalidatePath("/analytics")
  revalidatePath("/")
  return { ok: true, savedKey, message }
}

export async function voidTransactionOptimisticAction(
  formData: FormData
): Promise<OptimisticActionResult> {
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
    const reopenClosedInvestment = formData.get("reopenClosedInvestment") === "on"
    await voidTransactionRecord({
      userId: ctx.userId,
      timezone: ctx.timezone,
      id: parsed.id,
      expectedVersion: parsed.version,
      reason: parsed.reason,
      reopenOccurrence,
      reopenClosedInvestment,
      idempotencyKey: parsed.idempotencyKey || null,
    })
  } catch (err) {
    return { ok: false, error: readableActionError(err) }
  }

  revalidatePath("/transactions")
  revalidatePath("/accounts")
  revalidatePath("/credit-cards")
  revalidatePath("/recurring")
  revalidatePath("/investments")
  revalidatePath("/net-worth")
  revalidatePath("/")
  return { ok: true, savedKey: "transaction-voided", message: "Transaction voided." }
}

export async function saveTransferOptimisticAction(
  formData: FormData
): Promise<OptimisticActionResult> {
  const ctx = await requireAuthenticatedContext()
  const raw = Object.fromEntries(formData)
  let savedKey = "transfer-created"
  let message = "Transfer recorded."
  try {
    const parsed = z
      .object({
        id: z.string().trim().optional(),
        version: z.coerce.number().int().positive().optional(),
        sourceAccountId: nonEmptyId,
        destinationAccountId: nonEmptyId,
        amount: amountSchema,
        date: isoDateSchema,
        description: z.string().trim().max(500).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(raw)

    if (parsed.id) {
      savedKey = "transfer-updated"
      message = "Transfer updated."
      await updateTransfer({
        userId: ctx.userId,
        timezone: ctx.timezone,
        id: parsed.id,
        expectedVersion: parsed.version ?? 1,
        sourceAccountId: parsed.sourceAccountId,
        destinationAccountId: parsed.destinationAccountId,
        amount: parsed.amount,
        dateStr: parsed.date,
        description: parsed.description || null,
        idempotencyKey: parsed.idempotencyKey || null,
      })
    } else {
      await createTransfer({
        userId: ctx.userId,
        timezone: ctx.timezone,
        sourceAccountId: parsed.sourceAccountId,
        destinationAccountId: parsed.destinationAccountId,
        amount: parsed.amount,
        dateStr: parsed.date,
        description: parsed.description || null,
        idempotencyKey: parsed.idempotencyKey || null,
      })
    }
  } catch (err) {
    return { ok: false, error: readableActionError(err) }
  }

  revalidatePath("/transactions")
  revalidatePath("/accounts")
  revalidatePath("/credit-cards")
  revalidatePath("/")
  return { ok: true, savedKey, message }
}

export async function voidTransferOptimisticAction(
  formData: FormData
): Promise<OptimisticActionResult> {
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

    await voidTransfer({
      userId: ctx.userId,
      id: parsed.id,
      expectedVersion: parsed.version,
      reason: parsed.reason,
      idempotencyKey: parsed.idempotencyKey || null,
    })
  } catch (err) {
    return { ok: false, error: readableActionError(err) }
  }

  revalidatePath("/transactions")
  revalidatePath("/accounts")
  revalidatePath("/credit-cards")
  revalidatePath("/")
  return { ok: true, savedKey: "transfer-voided", message: "Transfer voided." }
}

export async function submitMonthlyValuationBatchAction(input: {
  reportingMonthKey: string
  investmentUpdates: Array<{
    investmentId: string
    marketValue?: string | null
    confirmUnchanged?: boolean
    valuationDateStr: string
  }>
  liabilityUpdates: Array<{
    liabilityId: string
    outstandingAmount?: string | null
    confirmUnchanged?: boolean
    valuationDateStr: string
  }>
  idempotencyKey?: string | null
}) {
  const ctx = await requireAuthenticatedContext()
  const res = await submitMonthlyValuationBatch({
    userId: ctx.userId,
    timezone: ctx.timezone,
    reportingMonthKey: input.reportingMonthKey,
    investmentUpdates: input.investmentUpdates,
    liabilityUpdates: input.liabilityUpdates,
    idempotencyKey: input.idempotencyKey || null,
  })
  revalidatePath("/investments")
  revalidatePath("/net-worth")
  revalidatePath("/")
  return res.response
}

export async function dismissMonthlyValuationAction(
  reportingMonthKey: string,
  action: "POSTPONE" | "SKIP"
) {
  const ctx = await requireAuthenticatedContext()
  await dismissOrPostponeMonthlyValuation({
    userId: ctx.userId,
    reportingMonthKey,
    action,
  })
  revalidatePath("/")
}

export async function contributionValuationReminderAction(
  reminderId: string,
  action: "ALLOTMENT_PENDING" | "POSTPONE" | "DISMISS"
) {
  const ctx = await requireAuthenticatedContext()
  await handleContributionReminderAction({
    userId: ctx.userId,
    timezone: ctx.timezone,
    reminderId,
    action,
  })
  revalidatePath("/")
  revalidatePath("/investments")
}
