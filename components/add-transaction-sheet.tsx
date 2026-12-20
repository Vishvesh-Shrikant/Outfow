"use client"

import { useState } from "react"
import Link from "next/link"
import { ChevronDown, Plus } from "lucide-react"
import { saveTransaction, saveTransferAction } from "@/app/actions"
import { IdempotencyInput } from "@/components/idempotency-input"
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
  const initialTab = editingTransfer ? "transfer" : "transaction"
  const [open, setOpen] = useState(defaultOpen || Boolean(editing) || Boolean(editingTransfer))
  const [activeTab, setActiveTab] = useState<"transaction" | "transfer">(initialTab)

  const initialMode: DirectionMode = editing
    ? editing.type === "CREDIT"
      ? "INCOME"
      : editing.fundName ||
          categories.find(c => c.id === editing.categoryId)?.requiresFundName
        ? "INVESTMENT"
        : "EXPENSE"
    : "EXPENSE"

  const [mode, setMode] = useState<DirectionMode>(initialMode)
  const [accountId, setAccountId] = useState(editing?.accountId ?? "")
  const [subcategoryId, setSubcategoryId] = useState(editing?.subcategoryId ?? "")
  const [isRefund, setIsRefund] = useState(editing?.isRefund ?? false)
  const [moreOpen, setMoreOpen] = useState(Boolean(editing?.description || editing?.isRefund))

  const [transferFrom, setTransferFrom] = useState(
    editingTransfer?.sourceAccountId ?? defaultFromAccountId
  )
  const [transferTo, setTransferTo] = useState(editingTransfer?.destinationAccountId ?? "")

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

  return (
    <>
      <Button type="button" size="sm" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" />
        Add
      </Button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent>
          <DialogHeader>
            <DialogTitle>
              {editing
                ? "Edit transaction"
                : editingTransfer
                  ? "Edit transfer"
                  : "Add entry"}
            </DialogTitle>
            <DialogDescription>
              For credit card purchases, choose Expense and select the card.
            </DialogDescription>
          </DialogHeader>

          <Tabs
            value={activeTab}
            onValueChange={v => setActiveTab(v as "transaction" | "transfer")}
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
                <form action={saveTransaction} className="space-y-4">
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
                        required
                        pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                        defaultValue={editing?.amount ?? ""}
                        placeholder="0.00"
                        className="!h-12 !pl-8 !text-xl !font-semibold tabular-nums"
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
                      onValueChange={setAccountId}
                      options={accountOptions}
                      placeholder="Select account"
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
                      onValueChange={setSubcategoryId}
                      options={filteredCategoryOptions}
                      placeholder="Select category"
                      required
                    />
                  </div>

                  {/* Date */}
                  <label className="field">
                    Date
                    <input
                      name="date"
                      type="date"
                      required
                      defaultValue={editing?.dateStr ?? todayStr}
                    />
                  </label>

                  {/* Fund / Instrument Name — ONLY when Investment is chosen */}
                  {showFundField && (
                    <label className="field">
                      Fund / instrument name
                      <input
                        name="fundName"
                        maxLength={150}
                        required={Boolean(selectedCategory?.requiresFundName)}
                        defaultValue={editing?.fundName ?? ""}
                        placeholder="e.g. Parag Parikh Flexi Cap"
                      />
                    </label>
                  )}

                  {/* More details (collapsed) */}
                  <div className="pt-1 border-t border-[var(--border)]">
                    <button
                      type="button"
                      onClick={() => setMoreOpen(o => !o)}
                      className="flex w-full items-center justify-between py-2 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text)]"
                    >
                      <span>More details</span>
                      <ChevronDown
                        className={`h-4 w-4 text-[var(--muted)] transition-transform ${moreOpen ? "rotate-180" : ""}`}
                      />
                    </button>

                    {moreOpen && (
                      <div className="space-y-4 pt-2">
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
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-2">
                    <Button type="submit" className="flex-1">
                      {editing ? "Save changes" : "Add transaction"}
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
              <form action={saveTransferAction} className="space-y-4">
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
                      required
                      pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                      defaultValue={editingTransfer?.amount ?? ""}
                      placeholder="0.00"
                      className="!h-12 !pl-8 !text-xl !font-semibold tabular-nums"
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
                    onValueChange={setTransferFrom}
                    options={transferAccountOptions}
                    placeholder="Select source"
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
                    onValueChange={setTransferTo}
                    options={transferAccountOptions}
                    placeholder="Select destination"
                    required
                  />
                </div>

                <label className="field">
                  Date
                  <input
                    name="date"
                    type="date"
                    required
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
                  <Button type="submit" className="flex-1">
                    {editingTransfer ? "Save transfer" : "Record transfer"}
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
