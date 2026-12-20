import { CategoryDirection } from "@prisma/client"
import { db } from "../db"
import { runSerializableMutation, type TxClient } from "../idempotency"

export interface StarterCategorySpec {
  name: string
  direction: CategoryDirection
  color: string
  icon: string
  requiresFundName?: boolean
  excludeFromCashFlow?: boolean
  subcategories: string[]
}

export const STARTER_CATEGORIES: StarterCategorySpec[] = [
  {
    name: "Food",
    direction: "DEBIT",
    color: "#F97316",
    icon: "utensils",
    subcategories: ["Groceries", "Restaurants", "Food Delivery"],
  },
  {
    name: "Housing",
    direction: "DEBIT",
    color: "#6366F1",
    icon: "home",
    subcategories: ["Rent", "Maintenance", "Repairs"],
  },
  {
    name: "Investments",
    direction: "DEBIT",
    color: "#10B981",
    icon: "trending-up",
    requiresFundName: true,
    subcategories: ["Mutual Funds", "Stocks", "FD", "PPF", "NPS"],
  },
  {
    name: "Subscriptions",
    direction: "DEBIT",
    color: "#EC4899",
    icon: "repeat",
    subcategories: ["OTT", "Music", "Software"],
  },
  {
    name: "Transportation",
    direction: "DEBIT",
    color: "#0EA5E9",
    icon: "car",
    subcategories: ["Fuel", "Cab", "Public Transport"],
  },
  {
    name: "Utilities",
    direction: "DEBIT",
    color: "#EAB308",
    icon: "zap",
    subcategories: ["Electricity", "Internet", "Water"],
  },
  {
    name: "Income",
    direction: "CREDIT",
    color: "#22C55E",
    icon: "wallet",
    subcategories: ["Salary", "Bonus", "Freelancing"],
  },
  {
    name: "Returns and Refunds",
    direction: "CREDIT",
    color: "#06B6D4",
    icon: "rotate-ccw",
    subcategories: ["Merchant Refund", "Order Return", "Cashback & Reversal"],
  },
  {
    name: "Shopping",
    direction: "DEBIT",
    color: "#A855F7",
    icon: "shopping-bag",
    subcategories: ["Clothing", "Electronics"],
  },
  {
    name: "Healthcare",
    direction: "DEBIT",
    color: "#EF4444",
    icon: "heart-pulse",
    subcategories: ["Medicines", "Consultation", "Insurance"],
  },
  {
    name: "Travel",
    direction: "DEBIT",
    color: "#14B8A6",
    icon: "plane",
    subcategories: ["Flights", "Hotels", "Activities"],
  },
  {
    name: "Transfers & Settlements",
    direction: "BOTH",
    color: "#64748B",
    icon: "arrow-left-right",
    excludeFromCashFlow: true,
    subcategories: ["Internal Transfer"],
  },
  {
    name: "Miscellaneous",
    direction: "BOTH",
    color: "#94A3B8",
    icon: "folder",
    subcategories: ["Other"],
  },
]

export async function seedStarterCategoriesForUser(tx: TxClient, userId: string) {
  const existing = await tx.category.findMany({
    where: { userId },
    include: { subcategories: true },
  })
  const byLowerName = new Map(
    existing.map(c => [
      c.name.toLowerCase(),
      { id: c.id, subNames: new Set(c.subcategories.map(s => s.name.toLowerCase())) },
    ])
  )

  const missingCategorySpecs = STARTER_CATEGORIES.filter(
    spec => !byLowerName.has(spec.name.toLowerCase())
  )

  if (missingCategorySpecs.length > 0) {
    const createdCategories = await tx.category.createManyAndReturn({
      data: missingCategorySpecs.map(spec => ({
        userId,
        name: spec.name,
        direction: spec.direction,
        color: spec.color,
        icon: spec.icon,
        requiresFundName: spec.requiresFundName ?? false,
        excludeFromCashFlow: spec.excludeFromCashFlow ?? false,
      })),
      select: { id: true, name: true },
    })

    for (const c of createdCategories) {
      byLowerName.set(c.name.toLowerCase(), { id: c.id, subNames: new Set() })
    }
  }

  const allMissingSubcategories: Array<{ userId: string; categoryId: string; name: string }> = []
  for (const spec of STARTER_CATEGORIES) {
    const catInfo = byLowerName.get(spec.name.toLowerCase())
    if (!catInfo) continue
    for (const subName of spec.subcategories) {
      if (!catInfo.subNames.has(subName.toLowerCase())) {
        allMissingSubcategories.push({
          userId,
          categoryId: catInfo.id,
          name: subName,
        })
      }
    }
  }

  if (allMissingSubcategories.length > 0) {
    await tx.subcategory.createMany({ data: allMissingSubcategories })
  }
}

const ensuredReturnsCategoryUsers = new Set<string>()

export async function ensureReturnsAndRefundsCategory(userId: string) {
  if (ensuredReturnsCategoryUsers.has(userId)) return
  const existing = await db.category.findFirst({
    where: {
      userId,
      name: { equals: "Returns and Refunds", mode: "insensitive" },
    },
    select: { id: true },
  })
  if (!existing) {
    await db.category.create({
      data: {
        userId,
        name: "Returns and Refunds",
        direction: "CREDIT",
        color: "#06B6D4",
        icon: "rotate-ccw",
        requiresFundName: false,
        excludeFromCashFlow: false,
        subcategories: {
          create: [
            { name: "Merchant Refund" },
            { name: "Order Return" },
            { name: "Cashback & Reversal" },
          ],
        },
      },
    })
  }
  ensuredReturnsCategoryUsers.add(userId)
}

export async function listCategories(userId: string) {
  await ensureReturnsAndRefundsCategory(userId)
  return db.category.findMany({
    where: { userId },
    orderBy: [{ archivedAt: "asc" }, { name: "asc" }],
    include: {
      subcategories: { orderBy: [{ archivedAt: "asc" }, { name: "asc" }] },
      _count: { select: { transactions: { where: { voidedAt: null } } } },
    },
  })
}

export async function createCategory(params: {
  userId: string
  name: string
  direction: CategoryDirection
  color?: string | null
  icon?: string | null
  requiresFundName?: boolean
  excludeFromCashFlow?: boolean
  initialSubcategory?: string | null
  idempotencyKey?: string | null
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "category.create",
    idempotencyKey: params.idempotencyKey,
    requestPayload: params,
    work: async tx => {
      const cat = await tx.category.create({
        data: {
          userId: params.userId,
          name: params.name.trim(),
          direction: params.direction,
          color: params.color || "#6366F1",
          icon: params.icon || "tag",
          requiresFundName: params.requiresFundName ?? false,
          excludeFromCashFlow: params.excludeFromCashFlow ?? false,
        },
      })
      if (params.initialSubcategory?.trim()) {
        await tx.subcategory.create({
          data: {
            userId: params.userId,
            categoryId: cat.id,
            name: params.initialSubcategory.trim(),
          },
        })
      }
      return { resultReference: cat.id, response: { id: cat.id } }
    },
  })
}

export async function updateCategory(params: {
  userId: string
  id: string
  name: string
  direction: CategoryDirection
  color?: string | null
  icon?: string | null
  requiresFundName?: boolean
  excludeFromCashFlow?: boolean
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "category.update",
    work: async tx => {
      const cat = await tx.category.update({
        where: { userId_id: { userId: params.userId, id: params.id } },
        data: {
          name: params.name.trim(),
          direction: params.direction,
          color: params.color || null,
          icon: params.icon || null,
          requiresFundName: params.requiresFundName ?? false,
          excludeFromCashFlow: params.excludeFromCashFlow ?? false,
        },
      })
      return { resultReference: cat.id, response: { id: cat.id } }
    },
  })
}

export async function setCategoryArchived(userId: string, id: string, archived: boolean) {
  return db.category.update({
    where: { userId_id: { userId, id } },
    data: { archivedAt: archived ? new Date() : null },
  })
}

export async function createSubcategory(params: {
  userId: string
  categoryId: string
  name: string
}) {
  return runSerializableMutation({
    userId: params.userId,
    operation: "subcategory.create",
    work: async tx => {
      await tx.category.findFirstOrThrow({
        where: { userId: params.userId, id: params.categoryId, archivedAt: null },
      })
      const sub = await tx.subcategory.create({
        data: {
          userId: params.userId,
          categoryId: params.categoryId,
          name: params.name.trim(),
        },
      })
      return { resultReference: sub.id, response: { id: sub.id } }
    },
  })
}

export async function renameSubcategory(params: {
  userId: string
  categoryId: string
  id: string
  name: string
}) {
  return db.subcategory.update({
    where: {
      userId_categoryId_id: {
        userId: params.userId,
        categoryId: params.categoryId,
        id: params.id,
      },
    },
    data: { name: params.name.trim() },
  })
}

export async function setSubcategoryArchived(params: {
  userId: string
  categoryId: string
  id: string
  archived: boolean
}) {
  return db.subcategory.update({
    where: {
      userId_categoryId_id: {
        userId: params.userId,
        categoryId: params.categoryId,
        id: params.id,
      },
    },
    data: { archivedAt: params.archived ? new Date() : null },
  })
}
