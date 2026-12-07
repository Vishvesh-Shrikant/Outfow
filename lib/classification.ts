import { TransactionClassification, TransactionSource, TransactionType } from "@prisma/client"

export interface ClassificationSemantics {
  affectsAccountBalance: boolean
  isRecognisedIncome: boolean
  isRecognisedExpense: boolean
  isExpenseRefund: boolean
  isInvestmentContribution: boolean
  affectsBudgetByDefault: boolean
  affectsLiquidCashFlow: boolean
  label: string
}

export const CLASSIFICATION_SEMANTICS: Record<TransactionClassification, ClassificationSemantics> = {
  INCOME: {
    affectsAccountBalance: true,
    isRecognisedIncome: true,
    isRecognisedExpense: false,
    isExpenseRefund: false,
    isInvestmentContribution: false,
    affectsBudgetByDefault: false,
    affectsLiquidCashFlow: true,
    label: "Income",
  },
  EXPENSE: {
    affectsAccountBalance: true,
    isRecognisedIncome: false,
    isRecognisedExpense: true,
    isExpenseRefund: false,
    isInvestmentContribution: false,
    affectsBudgetByDefault: true,
    affectsLiquidCashFlow: true,
    label: "Expense",
  },
  EXPENSE_REFUND: {
    affectsAccountBalance: true,
    isRecognisedIncome: false,
    isRecognisedExpense: false,
    isExpenseRefund: true,
    isInvestmentContribution: false,
    affectsBudgetByDefault: true, // reduces budget utilisation
    affectsLiquidCashFlow: true,
    label: "Expense Refund",
  },
  INVESTMENT_CONTRIBUTION: {
    affectsAccountBalance: true,
    isRecognisedIncome: false,
    isRecognisedExpense: false,
    isExpenseRefund: false,
    isInvestmentContribution: true,
    affectsBudgetByDefault: false,
    affectsLiquidCashFlow: true,
    label: "Investment",
  },
  INVESTMENT_REDEMPTION: {
    affectsAccountBalance: true,
    isRecognisedIncome: false,
    isRecognisedExpense: false,
    isExpenseRefund: false,
    isInvestmentContribution: false,
    affectsBudgetByDefault: false,
    affectsLiquidCashFlow: true,
    label: "Investment Redemption",
  },
  INTERNAL_TRANSFER: {
    affectsAccountBalance: true,
    isRecognisedIncome: false,
    isRecognisedExpense: false,
    isExpenseRefund: false,
    isInvestmentContribution: false,
    affectsBudgetByDefault: false,
    affectsLiquidCashFlow: true, // net 0 when both accounts are liquid; non-zero when crossing boundary
    label: "Internal Transfer",
  },
  CREDIT_CARD_REPAYMENT: {
    affectsAccountBalance: true,
    isRecognisedIncome: false,
    isRecognisedExpense: false,
    isExpenseRefund: false,
    isInvestmentContribution: false,
    affectsBudgetByDefault: false,
    affectsLiquidCashFlow: true, // bank is liquid (-), credit card is non-liquid
    label: "Card Repayment",
  },
  BALANCE_ADJUSTMENT: {
    affectsAccountBalance: true,
    isRecognisedIncome: false,
    isRecognisedExpense: false,
    isExpenseRefund: false,
    isInvestmentContribution: false,
    affectsBudgetByDefault: false,
    affectsLiquidCashFlow: false,
    label: "Balance Adjustment",
  },
}

/**
 * Derives the authoritative TransactionClassification for manual/recurring
 * transactions from direction, category flags, and optional explicit override
 * (e.g. EXPENSE_REFUND for a CREDIT purchase refund).
 */
export function resolveTransactionClassification(params: {
  type: TransactionType
  source?: TransactionSource
  excludeFromCashFlow?: boolean
  requiresFundName?: boolean
  requestedClassification?: TransactionClassification | null
}): TransactionClassification {
  if (params.source === "TRANSFER") {
    return params.requestedClassification === "CREDIT_CARD_REPAYMENT"
      ? "CREDIT_CARD_REPAYMENT"
      : "INTERNAL_TRANSFER"
  }
  if (params.source === "RECONCILIATION_ADJUSTMENT") {
    return "BALANCE_ADJUSTMENT"
  }

  if (params.requestedClassification === "EXPENSE_REFUND" && params.type === "CREDIT") {
    return "EXPENSE_REFUND"
  }
  if (params.requestedClassification === "INVESTMENT_REDEMPTION" && params.type === "CREDIT") {
    return "INVESTMENT_REDEMPTION"
  }
  if (params.excludeFromCashFlow) {
    return "INTERNAL_TRANSFER"
  }
  if (params.requiresFundName && params.type === "DEBIT") {
    return "INVESTMENT_CONTRIBUTION"
  }
  return params.type === "CREDIT" ? "INCOME" : "EXPENSE"
}

export function isRecognisedIncomeClassification(c: TransactionClassification): boolean {
  return CLASSIFICATION_SEMANTICS[c].isRecognisedIncome
}

export function isRecognisedExpenseClassification(c: TransactionClassification): boolean {
  return CLASSIFICATION_SEMANTICS[c].isRecognisedExpense || CLASSIFICATION_SEMANTICS[c].isExpenseRefund
}

export function signedRecognisedExpenseDelta(c: TransactionClassification): 1 | -1 | 0 {
  if (c === "EXPENSE") return 1
  if (c === "EXPENSE_REFUND") return -1
  return 0
}
