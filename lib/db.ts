import { PrismaPg } from "@prisma/adapter-pg"
import { PrismaClient } from "@prisma/client"
import pg from "pg"

export function normalizePgConnectionString(rawUrl?: string): string {
  if (!rawUrl) {
    throw new Error("DATABASE_URL environment variable is not set.")
  }
  try {
    const parsed = new URL(rawUrl)
    parsed.searchParams.delete("pgbouncer")
    parsed.searchParams.delete("connection_limit")
    if ([...parsed.searchParams.keys()].length === 0) {
      parsed.search = ""
    }
    return parsed.toString()
  } catch {
    return rawUrl
  }
}

export function createPrismaClient(connectionUrl = process.env.DATABASE_URL): PrismaClient {
  const connectionString = normalizePgConnectionString(connectionUrl)
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  })
  const adapter = new PrismaPg(pool)
  return new PrismaClient({ adapter })
}

const globalDb = globalThis as typeof globalThis & { outflowDb?: PrismaClient }

function getOrInitDb(): PrismaClient {
  if (!globalDb.outflowDb) {
    globalDb.outflowDb = createPrismaClient()
  }
  return globalDb.outflowDb
}

export const db = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const instance = getOrInitDb()
    const value = Reflect.get(instance, prop, receiver)
    return typeof value === "function" ? value.bind(instance) : value
  },
})
