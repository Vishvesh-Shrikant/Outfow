import crypto from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "./db"

export class IdempotencyConflictError extends Error {
  constructor(message = "Idempotency key was already used with a different request payload or is currently in progress.") {
    super(message)
    this.name = "IdempotencyConflictError"
  }
}

export function computeRequestHash(payload: unknown): string {
  const canonical = JSON.stringify(payload, (_, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.keys(v)
        .sort()
        .reduce<Record<string, unknown>>((acc, k) => {
          acc[k] = (v as Record<string, unknown>)[k]
          return acc
        }, {})
    }
    return v
  })
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex")
}

export type TxClient = Omit<typeof db, "$on" | "$connect" | "$disconnect" | "$transaction" | "$use" | "$extends">

function isRetryableSerializationError(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2034") return true
    if (err.code === "P2010" && (err.meta as { code?: string } | undefined)?.code === "40001") return true
  }
  if (err instanceof Error && /serialization_failure|could not serialize access|deadlock detected/i.test(err.message)) {
    return true
  }
  return false
}

/**
 * Executes an atomic database transaction with bounded retries on retryable
 * PostgreSQL serialization/deadlock conflicts (SQLSTATE 40001 / 40P01).
 *
 * When `idempotencyKey` is supplied, coordinates an IdempotencyRecord inside
 * the same atomic transaction:
 *   - Same key + same requestHash + COMPLETED -> returns stored response without re-running mutation.
 *   - Same key + different requestHash -> throws IdempotencyConflictError.
 *   - New key (or expired record) -> executes mutation and stores COMPLETED result atomically.
 */
export async function runSerializableMutation<T extends Record<string, unknown>>(params: {
  userId: string
  operation: string
  idempotencyKey?: string | null
  requestPayload?: unknown
  ttlHours?: number
  maxRetries?: number
  work: (tx: TxClient) => Promise<{ resultReference?: string; response: T }>
}): Promise<{ replayed: boolean; response: T }> {
  const {
    userId,
    operation,
    idempotencyKey,
    requestPayload = {},
    ttlHours = 48,
    maxRetries = 3,
    work,
  } = params

  const trimmedKey = idempotencyKey?.trim() || null
  const requestHash = trimmedKey ? computeRequestHash(requestPayload) : null

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await db.$transaction(
        async tx => {
          if (trimmedKey && requestHash) {
            const now = new Date()
            const existing = await tx.idempotencyRecord.findUnique({
              where: {
                userId_operation_idempotencyKey: {
                  userId,
                  operation,
                  idempotencyKey: trimmedKey,
                },
              },
            })

            if (existing && existing.expiresAt > now) {
              if (existing.requestHash !== requestHash) {
                throw new IdempotencyConflictError()
              }
              if (existing.status === "COMPLETED" && existing.response !== null) {
                return { replayed: true, response: existing.response as T }
              }
              throw new IdempotencyConflictError("A request with this idempotency key is currently processing.")
            }

            if (existing && existing.expiresAt <= now) {
              await tx.idempotencyRecord.delete({ where: { id: existing.id } })
            }

            const created = await tx.idempotencyRecord.create({
              data: {
                userId,
                operation,
                idempotencyKey: trimmedKey,
                requestHash,
                status: "PROCESSING",
                expiresAt: new Date(now.getTime() + ttlHours * 3600_000),
              },
            })

            const { resultReference, response } = await work(tx)

            await tx.idempotencyRecord.update({
              where: { id: created.id },
              data: {
                status: "COMPLETED",
                completedAt: new Date(),
                resultReference: resultReference ?? null,
                response: response as Prisma.InputJsonValue,
              },
            })

            return { replayed: false, response }
          }

          const { response } = await work(tx)
          return { replayed: false, response }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 20_000 }
      )
    } catch (err) {
      if (attempt < maxRetries && isRetryableSerializationError(err)) {
        const jitterMs = 25 * attempt + Math.floor(Math.random() * 40)
        await new Promise(resolve => setTimeout(resolve, jitterMs))
        continue
      }
      throw err
    }
  }

  throw new Error("Transaction retry budget exhausted")
}
