import crypto from "node:crypto"
import NextAuth from "next-auth"
import Credentials from "next-auth/providers/credentials"
import { z } from "zod"
import { db } from "./lib/db"
import { verifyPassword } from "./lib/password"

export const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(12).max(128),
})

const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30 // 30 days

export const { auth, handlers, signIn, signOut } = NextAuth({
  pages: { signIn: "/login" },
  session: { strategy: "jwt", maxAge: SESSION_MAX_AGE_SECONDS },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      async authorize(input) {
        const parsed = credentials.safeParse(input)
        if (!parsed.success) return null
        const user = await db.user.findUnique({ where: { email: parsed.data.email } })
        if (!(await verifyPassword(parsed.data.password, user?.passwordHash)) || !user) {
          return null
        }

        // Persist a revocable multi-device Session record in PostgreSQL
        const sessionToken = crypto.randomBytes(32).toString("hex")
        await db.session.create({
          data: {
            sessionToken,
            userId: user.id,
            expires: new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000),
          },
        })

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          sessionToken,
        }
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id
        token.sessionToken = (user as { sessionToken?: string }).sessionToken
      }
      return token
    },
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub
      if (typeof token.sessionToken === "string") {
        ;(session as { sessionToken?: string }).sessionToken = token.sessionToken
      }
      return session
    },
  },
  events: {
    async signOut(message) {
      const token = "token" in message ? message.token : null
      const sessionToken = token && typeof token.sessionToken === "string" ? token.sessionToken : null
      if (sessionToken) {
        await db.session.deleteMany({ where: { sessionToken } }).catch(() => undefined)
      }
    },
  },
})
