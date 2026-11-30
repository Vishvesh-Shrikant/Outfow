import { randomBytes, scrypt, timingSafeEqual } from "node:crypto"
import { promisify } from "node:util"

const derive = promisify(scrypt)
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex")
  return salt + ":" + ((await derive(password, salt, 64)) as Buffer).toString("hex")
}
export async function verifyPassword(password: string, hash: string | null | undefined) {
  const [salt, value] = (hash ?? "00000000000000000000000000000000:" + "00".repeat(64)).split(":")
  const actual = (await derive(password, salt, 64)) as Buffer
  const expected = Buffer.from(value, "hex")
  return Boolean(hash) && actual.length === expected.length && timingSafeEqual(actual, expected)
}
