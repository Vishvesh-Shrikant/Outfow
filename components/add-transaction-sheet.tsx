"use client"

import { useEffect, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronDown, Plus } from "lucide-react"
import {
  saveTransactionOptimisticAction,
  saveTransferOptimisticAction,
} from "@/app/actions"
import { IdempotencyInput } from "@/components/idempotency-input"
import { emitToast } from "@/components/status-banner"
import { CustomSelect, type SelectOption } from "@/components/ui/custom-select"
import {
  Button,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Sheet,
  SheetContent,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Toggle,
} from "@/components/ui/primitives"

export interface SheetAccountOption {
  id: string
  name: string
  type: string
  archivedAt: string | null
}

export interface SheetCategoryOption {
  id: string
  name: string
  direction: "DEBIT" | "CREDIT" | "BOTH"
  requiresFundName: boolean
  archivedAt: string | null
  subcategories: Array<{
    id: string
    name: string
    archivedAt: string | null
  }>
}

export interface EditingTransactionDto {
  id: string
  version: number
  type: "DEBIT" | "CREDIT"
  source: string
  amount: string
  accountId: string
  categoryId: string
  subcategoryId: string
  dateStr: string
  description: string
  fundName: string
  isRefund: boolean
}

export interface EditingTransferDto {
  id: string
  version: number
  sourceAccountId: string
  destinationAccountId: string
  amount: string
  dateStr: string
  description: string
}

type DirectionMode = "EXPENSE" | "INCOME" | "INVESTMENT"

const AMOUNT_PATTERN = /^[0-9]{1,12}(\.[0-9]{1,2})?$/

export function AddTransactionSheet({
  accounts,
  categories,
  todayStr,
  defaultOpen = false,
  defaultFromAccountId = "",
  editing,
  editingTransfer,
}: {
  accounts: SheetAccountOption[]
  categories: SheetCategoryOption[]
  todayStr: string
  defaultOpen?: boolean
  defaultFromAccountId?: string
  editing?: EditingTransactionDto | null
  editingTransfer?: EditingTransferDto | null
}) {
  const router = useRouter()
  const initialTab = editingTransfer ? "transfer" : "transaction"
  const [open, setOpen] = useState(defaultOpen || Boolean(editing) || Boolean(editingTransfer))
  const [activeTab, setActiveTab] = useState<"transaction" | "transfer">(initialTab)
  const [isPending, startTransition] = useTransition()
  const [formError, setFormError] = useState<string | null>(null)
  const [missingField, setMissingField] = useState<string | null>(null)

  const deriveMode = (tx?: EditingTransactionDto | null): DirectionMode =>
    tx
      ? tx.type === "CREDIT"
        ? "INCOME"
        : tx.fundName ||
            categories.find(c => c.id === tx.categoryId)?.requiresFundName
          ? "INVESTMENT"
          : "EXPENSE"
      : "EXPENSE"

  const [mode, setMode] = useState<DirectionMode>(() => deriveMode(editing))
  const [accountId, setAccountId] = useState(editing?.accountId ?? "")
  const [subcategoryId, setSubcategoryId] = useState(editing?.subcategoryId ?? "")
  const [isRefund, setIsRefund] = useState(editing?.isRefund ?? false)
  const [moreOpen, setMoreOpen] = useState(Boolean(editing?.description || editing?.isRefund))

  const [transferFrom, setTransferFrom] = useState(
    editingTransfer?.sourceAccountId ?? defaultFromAccountId
  )
  const [transferTo, setTransferTo] = useState(editingTransfer?.destinationAccountId ?? "")

  // Sync drawer open state & controlled fields whenever URL-driven editing props change
  useEffect(() => {
    if (editing) {
      setActiveTab("transaction")
      setMode(deriveMode(editing))
      setAccountId(editing.accountId)
      setSubcategoryId(editing.subcategoryId)
      setIsRefund(editing.isRefund)
      setMoreOpen(Boolean(editing.description || editing.isRefund))
      setFormError(null)
      setMissingField(null)
      setOpen(true)
    } else if (editingTransfer) {
      setActiveTab("transfer")
      setTransferFrom(editingTransfer.sourceAccountId)
      setTransferTo(editingTransfer.destinationAccountId)
      setFormError(null)
      setMissingField(null)
      setOpen(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.id, editing?.version, editingTransfer?.id, editingTransfer?.version])

  const activeAccounts = accounts.filter(a => !a.archivedAt)
  const canCreate =
    activeAccounts.length > 0 &&
    categories.some(c => !c.archivedAt && c.subcategories.some(s => !s.archivedAt))

  const accountOptions: SelectOption[] = accounts
    .filter(a => !a.archivedAt || a.id === editing?.accountId)
    .map(a => ({
      value: a.id,
      label: `${a.name} (${a.type.toLowerCase().replace("_", " ")})`,
    }))

  const transferAccountOptions: SelectOption[] = accounts
    .filter(
      a =>
        !a.archivedAt ||
        a.id === editingTransfer?.sourceAccountId ||
        a.id === editingTransfer?.destinationAccountId
    )
    .map(a => ({
      value: a.id,
      label: `${a.name} (${a.type.toLowerCase().replace("_", " ")})`,
    }))

  const filteredCategoryOptions: SelectOption[] = categories
    .filter(c => {
      if (c.archivedAt && c.id !== editing?.categoryId) return false
      if (mode === "INCOME") return c.direction === "CREDIT" || c.direction === "BOTH"
      if (mode === "INVESTMENT") return c.requiresFundName || c.direction === "DEBIT" || c.direction === "BOTH"
      return c.direction === "DEBIT" || c.direction === "BOTH"
    })
    .sort((a, b) => {
      if (mode === "INVESTMENT") {
        return Number(b.requiresFundName) - Number(a.requiresFundName)
      }
      return a.name.localeCompare(b.name)
    })
    .flatMap(cat =>
      cat.subcategories
        .filter(s => !s.archivedAt || s.id === editing?.subcategoryId)
        .map(sub => ({
          value: sub.id,
          label: sub.name,
          group: cat.name,
        }))
    )

  const selectedCategory = categories.find(c =>
    c.subcategories.some(s => s.id === subcategoryId)
  )
  const showFundField = mode === "INVESTMENT" || Boolean(selectedCategory?.requiresFundName)
  const wireType = mode === "INCOME" ? "CREDIT" : "DEBIT"

  function handleTransactionSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFormError(null)
    setMissingField(null)

    const fd = new FormData(e.currentTarget)
    const rawAmount = String(fd.get("amount") || "").replace(/[,₹\s]/g, "").trim()
    if (!AMOUNT_PATTERN.test(rawAmount) || Number(rawAmount) <= 0) {
      setMissingField("amount")
      setFormError("Enter a valid positive amount (up to 2 decimal places).")
      return
    }
    fd.set("amount", rawAmount)

    if (!accountId) {
      setMissingField("accountId")
      setFormError("Select an account.")
      return
    }
    fd.set("accountId", accountId)

    if (!subcategoryId) {
      setMissingField("subcategoryId")
      setFormError("Select a category.")
      return
    }
    fd.set("subcategoryId", subcategoryId)

    const dateVal = String(fd.get("date") || "").trim()
    if (!dateVal) {
      setMissingField("date")
      setFormError("Choose a date.")
      return
    }

    const fundNameVal = String(fd.get("fundName") || "").trim()
    if (selectedCategory?.requiresFundName && !fundNameVal) {
      setMissingField("fundName")
      setFormError("Enter the fund or instrument name.")
      return
    }

    // Build optimistic ledger row so the list updates instantly
    const acctObj = accounts.find(a => a.id === accountId)
    const subObj = selectedCategory?.subcategories.find(s => s.id === subcategoryId)
    const optimisticId = editing?.id ?? `optimistic-${Date.now()}`
    const optimisticRow = {
      id: optimisticId,
      version: editing ? editing.version + 1 : 1,
      type: wireType as "DEBIT" | "CREDIT",
      source: (editing?.source ?? "MANUAL") as "MANUAL" | "RECURRING_PAYMENT" | "TRANSFER" | "RECONCILIATION_ADJUSTMENT",
      classification: isRefund ? "EXPENSE_REFUND" : wireType === "CREDIT" ? "INCOME" : "EXPENSE",
      amount: Number(rawAmount).toFixed(2),
      description: String(fd.get("description") || "").trim() || null,
      fundName: fundNameVal || null,
      formattedDate: dateVal,
      voidedAt: null,
      account: { id: accountId, name: acctObj?.name ?? "Account" },
      category: {
        id: selectedCategory?.id ?? "",
        name: selectedCategory?.name ?? "Category",
        color: null,
        excludeFromCashFlow: false,
      },
      subcategory: { id: subcategoryId, name: subObj?.name ?? "General" },
      transferId: null,
      transferPeerAccountName: null,
      _optimistic: true,
    }

    // 1. Move the drawer completely aside first
    setOpen(false)
    if (editing || editingTransfer) {
      router.replace("/transactions", { scroll: false })
    }

    // 2. Apply optimistic update immediately
    window.dispatchEvent(
      new CustomEvent("outflow:ledger-optimistic-upsert", {
        detail: { row: optimisticRow, isEdit: Boolean(editing) },
      })
    )

    // 3. Persist in background; wait at least 260ms so the drawer finishes sliding away before showing toast
    startTransition(async () => {
      const waitDrawer = new Promise<void>(resolve => window.setTimeout(resolve, 260))
      try {
        const [res] = await Promise.all([saveTransactionOptimisticAction(fd), waitDrawer])
        if (res.ok) {
          window.dispatchEvent(new CustomEvent("outflow:ledger-invalidate"))
          router.refresh()
          emitToast(res.message, false)
        } else {
          window.dispatchEvent(
            new CustomEvent("outflow:ledger-optimistic-revert", {
              detail: { id: optimisticId },
            })
          )
          emitToast(res.error, true)
        }
      } catch (err) {
        await waitDrawer
        window.dispatchEvent(
          new CustomEvent("outflow:ledger-optimistic-revert", {
            detail: { id: optimisticId },
          })
        )
        emitToast(err instanceof Error ? err.message : "Could not save transaction.", true)
      }
    })
  }

  function handleTransferSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFormError(null)
    setMissingField(null)

    const fd = new FormData(e.currentTarget)
    const rawAmount = String(fd.get("amount") || "").replace(/[,₹\s]/g, "").trim()
    if (!AMOUNT_PATTERN.test(rawAmount) || Number(rawAmount) <= 0) {
      setMissingField("amount")
      setFormError("Enter a valid positive amount (up to 2 decimal places).")
      return
    }
    fd.set("amount", rawAmount)

    if (!transferFrom) {
      setMissingField("sourceAccountId")
      setFormError("Select a source account.")
      return
    }
    if (!transferTo) {
      setMissingField("destinationAccountId")
      setFormError("Select a destination account.")
      return
    }
    if (transferFrom === transferTo) {
      setMissingField("destinationAccountId")
      setFormError("Source and destination accounts must be different.")
      return
    }
    fd.set("sourceAccountId", transferFrom)
    fd.set("destinationAccountId", transferTo)

    const srcAcct = accounts.find(a => a.id === transferFrom)
    const dstAcct = accounts.find(a => a.id === transferTo)
    const dateVal = String(fd.get("date") || todayStr).trim()
    const optimisticId = `optimistic-tr-${Date.now()}`
    const optimisticRow = {
      id: optimisticId,
      version: 1,
      type: "DEBIT" as const,
      source: "TRANSFER" as const,
      classification: "INTERNAL_TRANSFER",
      amount: Number(rawAmount).toFixed(2),
      description: String(fd.get("description") || "").trim() || "Transfer",
      fundName: null,
      formattedDate: dateVal,
      voidedAt: null,
      account: { id: transferFrom, name: srcAcct?.name ?? "Account" },
      category: { id: "", name: "Transfer", color: null, excludeFromCashFlow: true },
      subcategory: { id: "", name: "Internal transfer" },
      transferId: editingTransfer?.id ?? optimisticId,
      transferPeerAccountName: dstAcct?.name ?? null,
      _optimistic: true,
    }

    // 1. Move the drawer completely aside first
    setOpen(false)
    if (editing || editingTransfer) {
      router.replace("/transactions", { scroll: false })
    }

    // 2. Apply optimistic update
    window.dispatchEvent(
      new CustomEvent("outflow:ledger-optimistic-upsert", {
        detail: { row: optimisticRow, isEdit: false },
      })
    )

    // 3. Persist and show toast once drawer has slid out
    startTransition(async () => {
      const waitDrawer = new Promise<void>(resolve => window.setTimeout(resolve, 260))
      try {
        const [res] = await Promise.all([saveTransferOptimisticAction(fd), waitDrawer])
        if (res.ok) {
          window.dispatchEvent(new CustomEvent("outflow:ledger-invalidate"))
          router.refresh()
          emitToast(res.message, false)
        } else {
          window.dispatchEvent(
            new CustomEvent("outflow:ledger-optimistic-revert", {
              detail: { id: optimisticId },
            })
          )
          emitToast(res.error, true)
        }
      } catch (err) {
        await waitDrawer
        window.dispatchEvent(
          new CustomEvent("outflow:ledger-optimistic-revert", {
            detail: { id: optimisticId },
          })
        )
        emitToast(err instanceof Error ? err.message : "Could not save transfer.", true)
      }
    })
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => {
          if (editing || editingTransfer) {
            router.replace("/transactions", { scroll: false })
          }
          setActiveTab("transaction")
          setMode("EXPENSE")
          setAccountId("")
          setSubcategoryId("")
          setIsRefund(false)
          setMoreOpen(false)
          setTransferFrom(defaultFromAccountId)
          setTransferTo("")
          setFormError(null)
          setMissingField(null)
          setOpen(true)
        }}
      >
        <Plus className="h-4 w-4" />
        Add transaction
      </Button>

      <Sheet
        open={open}
        onOpenChange={next => {
          setOpen(next)
          if (!next) {
            setFormError(null)
            setMissingField(null)
            if (editing || editingTransfer) {
              router.replace("/transactions", { scroll: false })
            }
          }
        }}
      >
        <SheetContent>
          <DialogHeader>
            <DialogTitle>
              {editing
                ? "Edit transaction"
                : editingTransfer
                  ? "Edit transfer"
                  : "Add transaction"}
            </DialogTitle>
            <DialogDescription>
              For credit card purchases, choose Expense and select the card.
            </DialogDescription>
          </DialogHeader>

          {formError && (
            <div
              role="alert"
              className="mb-4 rounded-[8px] bg-[var(--debit-bg)] px-3 py-2 text-xs text-[var(--debit)]"
            >
              {formError}
            </div>
          )}

          <Tabs
            value={activeTab}
            onValueChange={v => {
              setActiveTab(v as "transaction" | "transfer")
              setFormError(null)
              setMissingField(null)
            }}
            className="space-y-5"
          >
            <TabsList className="w-full grid grid-cols-2">
              <TabsTrigger value="transaction">Transaction</TabsTrigger>
              <TabsTrigger value="transfer" disabled={activeAccounts.length < 2 && !editingTransfer}>
                Transfer
              </TabsTrigger>
            </TabsList>

            <TabsContent value="transaction" className="mt-0">
              {!canCreate && !editing ? (
                <p className="text-sm text-[var(--muted)]">
                  Add an active{" "}
                  <Link href="/accounts" className="text-[var(--primary)] underline">
                    account
                  </Link>{" "}
                  and{" "}
                  <Link href="/categories" className="text-[var(--primary)] underline">
                    category
                  </Link>{" "}
                  first.
                </p>
              ) : (
                <form
                  key={editing ? `edit-tx-${editing.id}-${editing.version}` : "new-tx"}
                  onSubmit={handleTransactionSubmit}
                  noValidate
                  className="space-y-4"
                >
                  <IdempotencyInput />
                  <input type="hidden" name="type" value={wireType} />
                  {editing && <input type="hidden" name="id" value={editing.id} />}
                  {editing && <input type="hidden" name="version" value={editing.version} />}

                  {/* Direction: Expense, Income, Investment */}
                  <div className="grid grid-cols-3 gap-1 rounded-[8px] bg-[var(--surface)] p-1 border border-[var(--border)]">
                    {(
                      [
                        ["EXPENSE", "Expense"],
                        ["INCOME", "Income"],
                        ["INVESTMENT", "Investment"],
                      ] as const
                    ).map(([val, label]) => {
                      const disabled =
                        val === "INCOME" && editing?.source === "RECURRING_PAYMENT"
                      const active = mode === val
                      return (
                        <button
                          key={val}
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            setMode(val)
                            if (val !== "INCOME") setIsRefund(false)
                          }}
                          className={`h-8 rounded-[6px] text-[13px] font-medium transition-colors ${
                            active
                              ? "bg-[var(--surface-elevated)] text-[var(--text)]"
                              : "text-[var(--text-secondary)] hover:text-[var(--text)]"
                          }`}
                        >
                          {label}
                        </button>
                      )
                    })}
                  </div>

                  {/* Amount (largest field, ₹ prefix inside) */}
                  <label className="field">
                    Amount
                    <div className="relative">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-lg text-[var(--muted)]"
                      >
                        ₹
                      </span>
                      <input
                        name="amount"
                        inputMode="decimal"
                        defaultValue={editing?.amount ?? ""}
                        placeholder="0.00"
                        className={`!h-12 !pl-8 !text-xl !font-semibold tabular-nums ${
                          missingField === "amount" ? "!border-[var(--debit)]" : ""
                        }`}
                      />
                    </div>
                  </label>

                  {/* Account */}
                  <div className="field">
                    <span className="text-[13px] font-medium text-[var(--text-secondary)]">
                      Account
                    </span>
                    <CustomSelect
                      name="accountId"
                      value={accountId}
                      onValueChange={val => {
                        setAccountId(val)
                        if (missingField === "accountId") setMissingField(null)
                      }}
                      options={accountOptions}
                      placeholder="Select account"
                      error={missingField === "accountId"}
                      required
                    />
                  </div>

                  {/* Category & Subcategory */}
                  <div className="field">
                    <span className="text-[13px] font-medium text-[var(--text-secondary)]">
                      Category
                    </span>
                    <CustomSelect
                      name="subcategoryId"
                      value={subcategoryId}
                      onValueChange={val => {
                        setSubcategoryId(val)
                        if (missingField === "subcategoryId") setMissingField(null)
                      }}
                      options={filteredCategoryOptions}
                      placeholder="Select category"
                      error={missingField === "subcategoryId"}
                      required
                    />
                  </div>

                  {/* Date */}
                  <label className="field">
                    Date
                    <input
                      name="date"
                      type="date"
                      defaultValue={editing?.dateStr ?? todayStr}
                      className={missingField === "date" ? "!border-[var(--debit)]" : ""}
                    />
                  </label>

                  {/* Fund / Instrument Name — ONLY when Investment is chosen */}
                  {showFundField && (
                    <label className="field">
                      Fund / instrument name
                      <input
                        name="fundName"
                        maxLength={150}
                        defaultValue={editing?.fundName ?? ""}
                        placeholder="e.g. Parag Parikh Flexi Cap"
                        className={missingField === "fundName" ? "!border-[var(--debit)]" : ""}
                      />
                    </label>
                  )}

                  {/* More details (smooth accordion) */}
                  <div className="pt-1 border-t border-[var(--border)]">
                    <button
                      type="button"
                      aria-expanded={moreOpen}
                      onClick={() => setMoreOpen(o => !o)}
                      className="flex w-full items-center justify-between py-2 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text)]"
                    >
                      <span>More details</span>
                      <ChevronDown
                        className={`h-4 w-4 text-[var(--muted)] transition-transform duration-200 ${moreOpen ? "rotate-180" : ""}`}
                      />
                    </button>

                    <div
                      aria-hidden={!moreOpen}
                      className={`grid transition-[grid-template-rows,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] -mx-1 ${
                        moreOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                      }`}
                    >
                      <div className="overflow-hidden px-1">
                        <div className="space-y-4 pt-2 pb-1.5">
                          <label className="field">
                            Description (optional)
                            <input
                              name="description"
                              maxLength={500}
                              defaultValue={editing?.description ?? ""}
                              placeholder="Merchant, note, or reference"
                            />
                          </label>

                          {mode === "INCOME" && (
                            <Toggle
                              name="isRefund"
                              checked={isRefund}
                              onCheckedChange={setIsRefund}
                              label="Count as expense refund"
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2">
                    <Button
                      type="submit"
                      disabled={isPending}
                      className={`flex-1 ${isPending ? "outflow-submit-pending" : ""}`}
                    >
                      {isPending
                        ? "Saving…"
                        : editing
                          ? "Save changes"
                          : "Add transaction"}
                    </Button>
                    {editing && (
                      <Button asChild variant="secondary">
                        <Link href="/transactions">Cancel</Link>
                      </Button>
                    )}
                  </div>
                </form>
              )}
            </TabsContent>

            <TabsContent value="transfer" className="mt-0">
              <form
                key={editingTransfer ? `edit-tr-${editingTransfer.id}-${editingTransfer.version}` : "new-tr"}
                onSubmit={handleTransferSubmit}
                noValidate
                className="space-y-4"
              >
                <IdempotencyInput />
                <input type="hidden" name="returnTo" value="/transactions" />
                {editingTransfer && <input type="hidden" name="id" value={editingTransfer.id} />}
                {editingTransfer && (
                  <input type="hidden" name="version" value={editingTransfer.version} />
                )}

                <label className="field">
                  Amount
                  <div className="relative">
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-lg text-[var(--muted)]"
                    >
                      ₹
                    </span>
                    <input
                      name="amount"
                      inputMode="decimal"
                      defaultValue={editingTransfer?.amount ?? ""}
                      placeholder="0.00"
                      className={`!h-12 !pl-8 !text-xl !font-semibold tabular-nums ${
                        missingField === "amount" ? "!border-[var(--debit)]" : ""
                      }`}
                    />
                  </div>
                </label>

                <div className="field">
                  <span className="text-[13px] font-medium text-[var(--text-secondary)]">
                    From account
                  </span>
                  <CustomSelect
                    name="sourceAccountId"
                    value={transferFrom}
                    onValueChange={val => {
                      setTransferFrom(val)
                      if (missingField === "sourceAccountId") setMissingField(null)
                    }}
                    options={transferAccountOptions}
                    placeholder="Select source"
                    error={missingField === "sourceAccountId"}
                    required
                  />
                </div>

                <div className="field">
                  <span className="text-[13px] font-medium text-[var(--text-secondary)]">
                    To account
                  </span>
                  <CustomSelect
                    name="destinationAccountId"
                    value={transferTo}
                    onValueChange={val => {
                      setTransferTo(val)
                      if (missingField === "destinationAccountId") setMissingField(null)
                    }}
                    options={transferAccountOptions}
                    placeholder="Select destination"
                    error={missingField === "destinationAccountId"}
                    required
                  />
                </div>

                <label className="field">
                  Date
                  <input
                    name="date"
                    type="date"
                    defaultValue={editingTransfer?.dateStr ?? todayStr}
                  />
                </label>

                <label className="field">
                  Description (optional)
                  <input
                    name="description"
                    maxLength={500}
                    defaultValue={editingTransfer?.description ?? ""}
                    placeholder="Card repayment or transfer note"
                  />
                </label>

                <div className="flex items-center gap-2 pt-2">
                  <Button
                    type="submit"
                    disabled={isPending}
                    className={`flex-1 ${isPending ? "outflow-submit-pending" : ""}`}
                  >
                    {isPending
                      ? "Saving…"
                      : editingTransfer
                        ? "Save transfer"
                        : "Record transfer"}
                  </Button>
                  {editingTransfer && (
                    <Button asChild variant="secondary">
                      <Link href="/transactions">Cancel</Link>
                    </Button>
                  )}
                </div>
              </form>
            </TabsContent>
          </Tabs>
        </SheetContent>
      </Sheet>
    </>
  )
}
