import { defineConfig } from "prisma/config"

if (!process.env.DATABASE_URL && !process.env.DIRECT_URL) {
  try {
    process.loadEnvFile?.(".env")
  } catch {
    // .env is optional when environment variables are injected directly
  }
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Prisma CLI / Migrate uses DIRECT_URL (session mode, port 5432 on Supabase)
    // and falls back to DATABASE_URL in local/test environments.
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL,
  },
})
