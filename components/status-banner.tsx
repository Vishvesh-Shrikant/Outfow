import { AlertCircle, CheckCircle2 } from "lucide-react"

const SAVED_MESSAGES: Record<string, string> = {
  debit: "Debit recorded.",
  credit: "Credit recorded.",
  "transaction-updated": "Edit saved successfully.",
  "transaction-voided": "Transaction voided.",
  "account-created": "Account added.",
  "account-updated": "Account updated.",
  "account-archived": "Account archived.",
  "account-restored": "Account restored.",
  "category-saved": "Category saved successfully.",
  "category-archived": "Category archived.",
  "category-restored": "Category restored.",
  "recurring-created": "Recurring commitment scheduled.",
  "recurring-updated": "Recurring commitment updated.",
  "recurring-paused": "Recurring schedule paused.",
  "recurring-resumed": "Recurring schedule resumed.",
  "recurring-cancelled": "Recurring schedule cancelled.",
  "occurrence-skipped": "Occurrence skipped.",
  "payment-confirmed": "Payment confirmed and recorded.",
  "settings-saved": "Preferences saved successfully.",
  "session-revoked": "Session revoked.",
  "sessions-revoked": "All other sessions revoked.",
  "device-revoked": "Push device removed.",
  "transfer-created": "Internal transfer recorded.",
  "transfer-updated": "Transfer updated.",
  "transfer-voided": "Transfer voided across both accounts.",
  "opening-balance-saved": "Opening balance updated and ledger balance recalculated.",
  "balances-rebuilt": "Derived account balances verified and rebuilt.",
  "reconciled": "Account balance reconciled.",
  "reconciliation-pending": "Discrepancy saved as pending for review.",
  "reconciliation-adjusted": "Balance adjustment recorded and account reconciled.",
  "card-created": "Credit card account added.",
  "card-updated": "Credit card configuration updated.",
  "statement-generated": "Credit card statement generated.",
  "statement-confirmed": "Statement amount confirmed.",
  "repayment-recorded": "Credit card repayment recorded and allocated.",
  "investment-created": "Investment registered with initial valuation.",
  "investment-updated": "Investment updated.",
  "valuation-saved": "Investment valuation recorded.",
  "contribution-linked": "Contribution linked to investment.",
  "investment-withdrawn": "Investment withdrawal recorded and cost basis updated.",
  "liability-created": "Liability added.",
  "liability-updated": "Liability updated.",
  "liability-settled": "Liability marked as settled.",
  "net-worth-refreshed": "Net worth snapshot refreshed.",
}

export function StatusBanner({
  saved,
  error,
}: {
  saved?: string
  error?: string
}) {
  if (!saved && !error) return null

  const errorMessage =
    error === "conflict"
      ? "This record was modified concurrently or already exists. Please review and try again."
      : error === "duplicate"
        ? "Duplicate submission prevented — your previous request is already processed."
        : error
          ? decodeURIComponent(error)
          : null

  const savedMessage = (saved && SAVED_MESSAGES[saved]) || "Changes saved successfully."

  return (
    <div
      role={error ? "alert" : "status"}
      className={
        error
          ? "mb-5 flex items-center gap-2.5 rounded-xl border border-[var(--debit)]/40 bg-[var(--debit-bg)] px-4 py-3 text-sm text-[var(--debit)]"
          : "mb-5 flex items-center gap-2.5 rounded-xl border border-[var(--credit)]/40 bg-[var(--credit-bg)] px-4 py-3 text-sm text-[var(--credit)]"
      }
    >
      {error ? <AlertCircle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
      <span>{error ? errorMessage : savedMessage}</span>
    </div>
  )
}
