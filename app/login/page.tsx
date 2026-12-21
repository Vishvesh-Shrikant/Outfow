import { AuthError } from "next-auth"
import { redirect } from "next/navigation"
import { Prisma } from "@prisma/client"
import { credentials, signIn } from "@/auth"
import { LoginFormClient } from "@/components/login-form-client"
import { getAuthenticatedContext, registerUser } from "@/lib/services/auth.service"

async function authenticateAction(formData: FormData) {
  "use server"
  const intent = String(formData.get("intent") || "signin")
  const parsed = credentials.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  })
  if (!parsed.success) {
    redirect(intent === "register" ? "/login?error=invalid&mode=register" : "/login?error=invalid")
  }

  if (intent === "register") {
    const name = String(formData.get("name") || "").trim()
    const timezone = String(formData.get("timezone") || "Asia/Kolkata").trim()
    try {
      await registerUser({
        name: name || null,
        email: parsed.data.email,
        password: parsed.data.password,
        timezone,
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        redirect("/login?error=exists")
      }
      throw error
    }
  }

  try {
    await signIn("credentials", { ...parsed.data, redirectTo: "/" })
  } catch (error) {
    if (error instanceof AuthError) redirect("/login?error=credentials")
    throw error
  }
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; deleted?: string; mode?: string }>
}) {
  if (await getAuthenticatedContext()) redirect("/")
  const { error, deleted, mode } = await searchParams
  const initialMode = mode === "register" ? "register" : "signin"

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[var(--bg)] text-[var(--text)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      {/* Minimal top bar matching AppShell */}
      <header className="border-b border-[var(--border)] bg-[var(--bg)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <img
              src="/OutflowLogo-Metadata.png"
              alt=""
              className="h-6 w-6 rounded-[6px] object-contain"
            />
            <span className="text-[15px] font-semibold tracking-tight text-[var(--text)]">
              Outflow
            </span>
          </div>
        </div>
      </header>

      {/* Centered auth content */}
      <main className="flex-1 flex items-center justify-center px-4 py-10 sm:py-16">
        <div className="w-full max-w-[400px] space-y-6 outflow-reveal">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--text)]">
              Welcome to Outflow
            </h1>
            <p className="text-sm text-[var(--muted)] m-0">
              Sign in or create an account to continue.
            </p>
          </div>

          {deleted && (
            <div
              role="status"
              className="rounded-[8px] bg-[var(--credit-bg)] px-3.5 py-2.5 text-xs text-[var(--credit)]"
            >
              Your account and all records were permanently deleted.
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-[8px] bg-[var(--debit-bg)] px-3.5 py-2.5 text-xs text-[var(--debit)]"
            >
              {error === "invalid"
                ? "Enter a valid email and a password of at least 12 characters."
                : error === "exists"
                  ? "An account with this email already exists. Sign in instead."
                  : "Incorrect email or password."}
            </div>
          )}

          <LoginFormClient
            authenticateAction={authenticateAction}
            initialMode={initialMode}
          />

          <p className="text-center text-xs text-[var(--muted)] m-0">
            Manual tracking only. No bank logins or card details stored.
          </p>
        </div>
      </main>
    </div>
  )
}
