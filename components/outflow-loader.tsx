export function OutflowLoader({
  label = "Loading Outflow...",
  compact = false,
}: {
  label?: string
  compact?: boolean
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={
        compact
          ? "flex flex-col items-center justify-center gap-3 py-10"
          : "flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4"
      }
    >
      <div className="relative flex h-14 w-14 items-center justify-center">
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full border-2 border-[var(--border)] border-t-[var(--primary)] animate-spin"
        />
        <img
          src="/OutflowLogo-Metadata.png"
          alt=""
          className="h-8 w-8 rounded-md object-contain"
        />
      </div>
      <p className="text-xs font-medium tracking-wide text-[var(--muted)] m-0">{label}</p>
    </div>
  )
}
