import { AuthError } from "next-auth"
import { redirect } from "next/navigation"
import { Prisma } from "@prisma/client"
import { ArrowDownRight, ShieldCheck } from "lucide-react"
import { credentials, signIn } from "@/auth"
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/primitives"
import { getAuthenticatedContext, registerUser } from "@/lib/services/auth.service"

async function authenticateAction(formData: FormData) {
  "use server"
  const intent = String(formData.get("intent") || "signin")
  const parsed = credentials.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  })
  if (!parsed.success) redirect("/login?error=invalid")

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
  searchParams: Promise<{ error?: string; deleted?: string }>
}) {
  if (await getAuthenticatedContext()) redirect("/")
  const { error, deleted } = await searchParams

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--bg)] px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center gap-2">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] shadow-md">
            <ArrowDownRight className="h-6 w-6 stroke-[2.5]" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">outflow</h1>
          <p className="text-sm text-[var(--muted)] m-0">
            Precision personal finance, cash-flow analytics &amp; recurring commitment tracking.
          </p>
        </div>

        {deleted && (
          <div role="status" className="rounded-xl border border-[var(--primary)]/40 bg-[var(--primary)]/10 px-4 py-3 text-xs text-[var(--primary)]">
            Your account and all associated financial records were permanently deleted.
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-xl border border-[var(--debit)]/40 bg-[var(--debit-bg)] px-4 py-3 text-xs text-[var(--debit)]">
            {error === "invalid"
              ? "Enter a valid email address and a password between 12 and 128 characters."
              : error === "exists"
                ? "An account with this email already exists. Sign in instead."
                : "Incorrect email or password."}
          </div>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Welcome</CardTitle>
            <CardDescription>
              Sign in to an existing account or create a new workspace with default Indian categories.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="signin" className="space-y-4">
              <TabsList className="w-full grid grid-cols-2">
                <TabsTrigger value="signin">Sign in</TabsTrigger>
                <TabsTrigger value="register">Create account</TabsTrigger>
              </TabsList>

              <TabsContent value="signin">
                <form action={authenticateAction} className="space-y-4">
                  <input type="hidden" name="intent" value="signin" />
                  <label className="field">
                    Email address
                    <input name="email" type="email" autoComplete="email" required placeholder="you@example.com" />
                  </label>
                  <label className="field">
                    Password
                    <input
                      name="password"
                      type="password"
                      autoComplete="current-password"
                      minLength={12}
                      maxLength={128}
                      required
                      placeholder="12+ characters"
                    />
                  </label>
                  <Button type="submit" className="w-full">
                    Sign in
                  </Button>
                </form>
              </TabsContent>

              <TabsContent value="register">
                <form action={authenticateAction} className="space-y-4">
                  <input type="hidden" name="intent" value="register" />
                  <label className="field">
                    Full name (optional)
                    <input name="name" maxLength={100} placeholder="Aarav Sharma" />
                  </label>
                  <label className="field">
                    Email address
                    <input name="email" type="email" autoComplete="email" required placeholder="you@example.com" />
                  </label>
                  <label className="field">
                    Password (minimum 12 characters)
                    <input
                      name="password"
                      type="password"
                      autoComplete="new-password"
                      minLength={12}
                      maxLength={128}
                      required
                      placeholder="Choose a strong passphrase"
                    />
                  </label>
                  <label className="field">
                    Timezone
                    <select name="timezone" defaultValue="Asia/Kolkata">
                      <option value="Asia/Kolkata">Asia/Kolkata (IST, UTC+05:30)</option>
                      <option value="UTC">UTC</option>
                      <option value="Asia/Dubai">Asia/Dubai (GST)</option>
                      <option value="Asia/Singapore">Asia/Singapore (SGT)</option>
                      <option value="Europe/London">Europe/London</option>
                      <option value="America/New_York">America/New_York</option>
                    </select>
                  </label>
                  <Button type="submit" className="w-full">
                    Create account &amp; seed categories
                  </Button>
                </form>
              </TabsContent>
            </Tabs>

            <div className="mt-5 flex items-center gap-2 border-t border-[var(--border)] pt-4 text-[11px] text-[var(--muted)]">
              <ShieldCheck className="h-4 w-4 text-[var(--primary)] shrink-0" />
              <span>Outflow never connects to live bank credentials or stores full card numbers, PINs, or CVVs.</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
