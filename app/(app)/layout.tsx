import { logout } from "@/app/actions"
import { AppShell } from "@/components/app-shell"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"

export default async function AuthenticatedAppLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const ctx = await requireAuthenticatedContext()
  const displayName = ctx.name?.trim() || ctx.email?.split("@")[0] || "Account"

  return (
    <AppShell
      userName={displayName}
      timezone={ctx.timezone}
      initialTheme={ctx.preferences.appearance}
      syncedAtIso={new Date().toISOString()}
      logoutAction={logout}
    >
      {children}
    </AppShell>
  )
}
