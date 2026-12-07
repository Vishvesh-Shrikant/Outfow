import { LiabilityStatus, LiabilityType, Prisma } from "@prisma/client"
import { db } from "../db"
import { runSerializableMutation } from "../idempotency"
import { fromDbDate, localToday, toDbDate } from "../timezone"

export const LIABILITY_TYPE_LABELS: Record<LiabilityType, string> = {
  HOME_LOAN: "Home Loan",
  EDUCATION_LOAN: "Education Loan",
  VEHICLE_LOAN: "Vehicle Loan",
  PERSONAL_LOAN: "Personal Loan",
  BORROWED_MONEY: "Borrowed Money",
  OTHER: "Other",
}

function assertValidValuationDate(dateStr: string, timezone: string) {
  const todayStr = localToday(timezone)
  if (dateStr > todayStr) {
    throw new Error(`Valuation date (${dateStr}) cannot be in the future (today: ${todayStr}).`)
  }
}

export async function createLiability(params: {
  userId: string
  timezone: string
  name: string
  liabilityType: LiabilityType
  institution?: string | null
  originalPrincipal?: string | null
  outstandingAmount: string
  valuationDateStr?: string | null
  notes?: string | null
  idempotencyKey?: string | null
}) {
  const cleanName = params.name.trim()
  if (!cleanName) throw new Error("Liability name is required.")

  const outstanding = new Prisma.Decimal(params.outstandingAmount.trim())
  if (!outstanding.isFinite() || outstanding.isNegative()) {
    throw new Error("Outstanding amount must be zero or positive.")
  }

  const orig = params.originalPrincipal?.trim()
    ? new Prisma.Decimal(params.originalPrincipal.trim())
    : null
  if (orig !== null && (!orig.isFinite() || orig.isNegative())) {
    throw new Error("Original principal must be zero or positive.")
  }

  const valDateStr = params.valuationDateStr?.trim() || localToday(params.timezone)
  assertValidValuationDate(valDateStr, params.timezone)

  return runSerializableMutation({
    userId: params.userId,
    operation: "liability.create",
    idempotencyKey: params.idempotencyKey,
    requestPayload: {
      name: cleanName,
      liabilityType: params.liabilityType,
      institution: params.institution?.trim() ?? "",
      originalPrincipal: orig?.toFixed(2) ?? null,
      outstandingAmount: outstanding.toFixed(2),
      valuationDateStr: valDateStr,
    },
    work: async tx => {
      const liability = await tx.liability.create({
        data: {
          userId: params.userId,
          name: cleanName,
          liabilityType: params.liabilityType,
          institution: params.institution?.trim() || null,
          originalPrincipal: orig,
          status: outstanding.isZero() ? "SETTLED" : "ACTIVE",
          settledAt: outstanding.isZero() ? toDbDate(valDateStr) : null,
          notes: params.notes?.trim() || null,
        },
      })

      const val = await tx.liabilityValuation.create({
        data: {
          userId: params.userId,
          liabilityId: liability.id,
          outstandingAmount: outstanding,
          valuationDate: toDbDate(valDateStr),
          notes: "Initial outstanding balance",
        },
      })

      return {
        resultReference: liability.id,
        response: { id: liability.id, valuationId: val.id },
      }
    },
  })
}

export async function updateLiabilityDetails(params: {
  userId: string
  id: string
  name: string
  liabilityType: LiabilityType
  institution?: string | null
  originalPrincipal?: string | null
  notes?: string | null
}) {
  const cleanName = params.name.trim()
  if (!cleanName) throw new Error("Liability name is required.")

  const orig = params.originalPrincipal?.trim()
    ? new Prisma.Decimal(params.originalPrincipal.trim())
    : null
  if (orig !== null && (!orig.isFinite() || orig.isNegative())) {
    throw new Error("Original principal must be zero or positive.")
  }

  return db.liability.update({
    where: { userId_id: { userId: params.userId, id: params.id } },
    data: {
      name: cleanName,
      liabilityType: params.liabilityType,
      institution: params.institution?.trim() || null,
      originalPrincipal: orig,
      notes: params.notes?.trim() || null,
    },
  })
}

export async function upsertLiabilityValuation(params: {
  userId: string
  timezone: string
  liabilityId: string
  outstandingAmount: string
  valuationDateStr: string
  notes?: string | null
  allowOverwrite?: boolean
  idempotencyKey?: string | null
}) {
  const amt = new Prisma.Decimal(params.outstandingAmount.trim())
  if (!amt.isFinite() || amt.isNegative()) {
    throw new Error("Outstanding amount must be zero or positive.")
  }

  assertValidValuationDate(params.valuationDateStr, params.timezone)
  const valDateDb = toDbDate(params.valuationDateStr)

  return runSerializableMutation({
    userId: params.userId,
    operation: "liability.valuation.upsert",
    idempotencyKey: params.idempotencyKey,
    requestPayload: params,
    work: async tx => {
      const liab = await tx.liability.findUniqueOrThrow({
        where: { userId_id: { userId: params.userId, id: params.liabilityId } },
      })

      const existingOnDate = await tx.liabilityValuation.findUnique({
        where: {
          liabilityId_valuationDate: {
            liabilityId: liab.id,
            valuationDate: valDateDb,
          },
        },
      })

      if (existingOnDate && !params.allowOverwrite) {
        throw new Error(
          `An outstanding balance already exists for ${liab.name} on ${params.valuationDateStr}. Enable correction mode to update it.`
        )
      }

      const saved = existingOnDate
        ? await tx.liabilityValuation.update({
            where: { id: existingOnDate.id },
            data: {
              outstandingAmount: amt,
              notes: params.notes?.trim() || existingOnDate.notes,
            },
          })
        : await tx.liabilityValuation.create({
            data: {
              userId: params.userId,
              liabilityId: liab.id,
              outstandingAmount: amt,
              valuationDate: valDateDb,
              notes: params.notes?.trim() || null,
            },
          })

      return {
        resultReference: saved.id,
        response: { id: saved.id, valuationDate: params.valuationDateStr },
      }
    },
  })
}

export async function settleLiability(params: {
  userId: string
  timezone: string
  liabilityId: string
  settledDateStr?: string | null
  notes?: string | null
}) {
  const dateStr = params.settledDateStr?.trim() || localToday(params.timezone)
  assertValidValuationDate(dateStr, params.timezone)
  const dateDb = toDbDate(dateStr)

  return runSerializableMutation({
    userId: params.userId,
    operation: "liability.settle",
    work: async tx => {
      await tx.liability.findUniqueOrThrow({
        where: { userId_id: { userId: params.userId, id: params.liabilityId } },
      })

      await tx.liabilityValuation.upsert({
        where: {
          liabilityId_valuationDate: {
            liabilityId: params.liabilityId,
            valuationDate: dateDb,
          },
        },
        create: {
          userId: params.userId,
          liabilityId: params.liabilityId,
          outstandingAmount: new Prisma.Decimal(0),
          valuationDate: dateDb,
          notes: params.notes?.trim() || "Liability settled",
        },
        update: {
          outstandingAmount: new Prisma.Decimal(0),
          notes: params.notes?.trim() || "Liability settled",
        },
      })

      const updated = await tx.liability.update({
        where: { userId_id: { userId: params.userId, id: params.liabilityId } },
        data: { status: "SETTLED", settledAt: dateDb },
      })

      return { resultReference: updated.id, response: { id: updated.id } }
    },
  })
}

export async function archiveLiability(userId: string, liabilityId: string, restore = false) {
  return db.liability.update({
    where: { userId_id: { userId, id: liabilityId } },
    data: restore
      ? { status: "ACTIVE", archivedAt: null, settledAt: null }
      : { status: "ARCHIVED", archivedAt: new Date() },
  })
}

export interface EnrichedLiability {
  id: string
  name: string
  liabilityType: LiabilityType
  institution: string | null
  originalPrincipal: string | null
  status: LiabilityStatus
  settledAtStr: string | null
  latestOutstanding: string
  latestValuationDateStr: string | null
  notes: string | null
}

export async function listLiabilitiesWithLatest(userId: string) {
  const [liabilities, latestVals] = await Promise.all([
    db.liability.findMany({
      where: { userId },
      orderBy: [{ status: "asc" }, { name: "asc" }],
    }),
    db.$queryRaw<
      Array<{
        liabilityId: string
        outstandingAmount: Prisma.Decimal
        valuationDate: Date
      }>
    >`
      SELECT DISTINCT ON ("liabilityId")
             "liabilityId", "outstandingAmount", "valuationDate"
        FROM "LiabilityValuation"
       WHERE "userId" = ${userId}
       ORDER BY "liabilityId", "valuationDate" DESC
    `,
  ])

  const latestMap = new Map(latestVals.map(v => [v.liabilityId, v]))
  let totalActiveOutstanding = new Prisma.Decimal(0)

  const items: EnrichedLiability[] = liabilities.map(l => {
    const latest = latestMap.get(l.id)
    const amt = l.status === "SETTLED" ? new Prisma.Decimal(0) : (latest?.outstandingAmount ?? new Prisma.Decimal(0))
    if (l.status === "ACTIVE") {
      totalActiveOutstanding = totalActiveOutstanding.plus(amt)
    }
    return {
      id: l.id,
      name: l.name,
      liabilityType: l.liabilityType,
      institution: l.institution,
      originalPrincipal: l.originalPrincipal ? l.originalPrincipal.toFixed(2) : null,
      status: l.status,
      settledAtStr: l.settledAt ? fromDbDate(l.settledAt) : null,
      latestOutstanding: amt.toFixed(2),
      latestValuationDateStr: latest ? fromDbDate(latest.valuationDate) : null,
      notes: l.notes,
    }
  })

  return {
    items,
    totalActiveOutstanding: totalActiveOutstanding.toFixed(2),
  }
}

export async function getLiabilityHistory(userId: string, liabilityId: string) {
  return db.liability.findUnique({
    where: { userId_id: { userId, id: liabilityId } },
    include: {
      valuations: { orderBy: { valuationDate: "desc" }, take: 36 },
    },
  })
}
