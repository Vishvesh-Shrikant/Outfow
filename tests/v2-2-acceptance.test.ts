process.loadEnvFile?.(".env")

import assert from "node:assert/strict"
import crypto from "node:crypto"
import test from "node:test"
import { db } from "../lib/db"
import { createAccount } from "../lib/services/accounts.service"
import { deleteUserAccountAtomically, registerUser } from "../lib/services/auth.service"
import { getInvestmentHistoryPage, recordInvestmentWithdrawal } from "../lib/services/investment-activity.service"
import {
  createInvestment,
  getInvestmentsPortfolioWorkspace,
  upsertInvestmentValuation,
} from "../lib/services/investments.service"
import {
  getMonthlyValuationPopupData,
  handleContributionReminderAction,
} from "../lib/services/monthly-valuation.service"
import { getCurrentNetWorthSummary } from "../lib/services/net-worth.service"
import {
  confirmOccurrencePayment,
  createRecurringSchedule,
  skipPaymentOccurrence,
} from "../lib/services/recurring.service"
import {
  createManualTransaction,
  updateTransactionRecord,
  voidTransactionRecord,
} from "../lib/services/transactions.service"
import { addDaysStr, localMonthKey, localToday, monthEndStr, monthStartStr, shiftMonth } from "../lib/timezone"

const TZ = "Asia/Kolkata"

test("V2.2 End-to-End Investment History, SIP Cost Basis, Withdrawals & Reminders", async () => {
  const email = `v22-test-${crypto.randomUUID()}@example.com`
  const user = await registerUser({
    name: "V2.2 Acceptance Tester",
    email,
    password: "TestPassword123!",
    timezone: TZ,
  })

  try {
    const todayStr = localToday(TZ)
    const yesterdayStr = addDaysStr(todayStr, -1)
    const twoDaysAgoStr = addDaysStr(todayStr, -2)
    const curMonth = localMonthKey(TZ)
    const prevMonth = shiftMonth(curMonth, -1)
    const prevMonthEnd = monthEndStr(prevMonth)

    // 1. Setup Bank Account: ₹50,000
    const bankAcc = await createAccount({
      userId: user.id,
      name: "Primary Savings",
      type: "SAVINGS",
      openingBalance: "50000.00",
      openingBalanceDateStr: monthStartStr(prevMonth),
      timezone: TZ,
    })

    // 2. Setup Investment: Parag Parikh Flexi Cap Fund (Cost: ₹1,00,000, Market: ₹1,20,000)
    const inv = await createInvestment({
      userId: user.id,
      timezone: TZ,
      name: "Parag Parikh Flexi Cap Fund",
      investmentType: "MUTUAL_FUND",
      institution: "Groww",
      costBasis: "100000.00",
      marketValue: "120000.00",
      valuationDateStr: prevMonthEnd,
    })

    const nw0 = await getCurrentNetWorthSummary(user.id, TZ)
    assert.equal(nw0.accountAssets, "50000.00")
    assert.equal(nw0.investmentAssets, "120000.00")
    assert.equal(nw0.netWorth, "170000.00")

    // Get investment category & subcategory
    const investCat = await db.category.findFirstOrThrow({
      where: { userId: user.id, requiresFundName: true },
      include: { subcategories: true },
    })

    // 3. Create Recurring SIP schedule (₹10,000) linked to investment
    const sip = await createRecurringSchedule({
      userId: user.id,
      timezone: TZ,
      name: "Parag Parikh Monthly SIP",
      amount: "10000.00",
      frequency: "MONTHLY",
      startDateStr: twoDaysAgoStr,
      accountId: bankAcc.response.id,
      subcategoryId: investCat.subcategories[0].id,
      fundName: "Parag Parikh Flexi Cap Fund",
      investmentId: inv.response.id,
    })

    // Unconfirmed SIP must NOT change cost basis
    const portBeforeConfirm = await getInvestmentsPortfolioWorkspace(user.id, TZ)
    assert.equal(portBeforeConfirm.items[0].currentCostBasis, "100000.00")

    const occ1 = await db.paymentOccurrence.findFirstOrThrow({
      where: { userId: user.id, recurringPaymentId: sip.response.id, status: "PENDING" },
      orderBy: { dueDate: "asc" },
    })

    // Step 1: Confirm ₹10,000 SIP on yesterdayStr -> reminder due todayStr
    await confirmOccurrencePayment({
      userId: user.id,
      timezone: TZ,
      occurrenceId: occ1.id,
      actualAmount: "10000.00",
      actualDateStr: yesterdayStr,
    })

    const port1 = await getInvestmentsPortfolioWorkspace(user.id, TZ)
    assert.equal(port1.items[0].currentCostBasis, "110000.00")
    assert.equal(port1.items[0].latestMarketValue, "120000.00")
    assert.equal(port1.items[0].estimatedMarketValue, "130000.00")
    assert.equal(port1.items[0].valuationStatus, "UPDATE_REQUIRED")

    const nw1 = await getCurrentNetWorthSummary(user.id, TZ)
    assert.equal(nw1.accountAssets, "40000.00")
    assert.equal(nw1.investmentAssets, "130000.00")
    assert.equal(nw1.netWorth, "170000.00")
    assert.equal(nw1.completenessStatus, "ESTIMATED")

    const popup1 = await getMonthlyValuationPopupData(user.id, TZ)
    assert.ok(popup1, "Contribution valuation popup should be due today")
    const popupInv1 = popup1.investments.find(i => i.id === inv.response.id)
    assert.ok(popupInv1?.reminderReasons.includes("INVESTMENT_CONTRIBUTION"))
    assert.equal(popupInv1?.updatedCostBasis, "110000.00")
    assert.equal(popupInv1?.recentContributionsAmount, "10000.00")

    // Test Allotment Pending postponement
    assert.ok(popupInv1?.contributionReminderId)
    await handleContributionReminderAction({
      userId: user.id,
      timezone: TZ,
      reminderId: popupInv1!.contributionReminderId!,
      action: "ALLOTMENT_PENDING",
    })
    const postponedRem = await db.investmentValuationReminder.findUniqueOrThrow({
      where: { id: popupInv1!.contributionReminderId! },
    })
    assert.equal(postponedRem.status, "ALLOTMENT_PENDING")

    // Step 2: Update market value to ₹1,32,000 on todayStr
    const txCountBeforeVal = await db.transaction.count({ where: { userId: user.id } })
    await upsertInvestmentValuation({
      userId: user.id,
      timezone: TZ,
      investmentId: inv.response.id,
      marketValue: "132000.00",
      valuationDateStr: todayStr,
      notes: "Post-allotment valuation",
    })
    const txCountAfterVal = await db.transaction.count({ where: { userId: user.id } })
    assert.equal(txCountAfterVal, txCountBeforeVal, "Valuation must not create transactions")

    const port2 = await getInvestmentsPortfolioWorkspace(user.id, TZ)
    assert.equal(port2.items[0].currentCostBasis, "110000.00")
    assert.equal(port2.items[0].latestMarketValue, "132000.00")
    assert.equal(port2.items[0].unrealisedGainLoss, "22000.00")
    assert.equal(port2.items[0].absoluteReturnPct, "20.00")

    const nw2 = await getCurrentNetWorthSummary(user.id, TZ)
    assert.equal(nw2.accountAssets, "40000.00")
    assert.equal(nw2.investmentAssets, "132000.00")
    assert.equal(nw2.netWorth, "172000.00")

    // Step 3: Partial withdrawal of ₹22,000 (redeemed cost basis ₹18,000)
    await recordInvestmentWithdrawal({
      userId: user.id,
      timezone: TZ,
      investmentId: inv.response.id,
      destinationAccountId: bankAcc.response.id,
      withdrawalAmount: "22000.00",
      withdrawalDateStr: todayStr,
      isFullWithdrawal: false,
      redeemedCostBasis: "18000.00",
      description: "Partial redemption test",
    })

    const port3 = await getInvestmentsPortfolioWorkspace(user.id, TZ)
    assert.equal(port3.items[0].currentCostBasis, "92000.00")
    assert.equal(port3.items[0].estimatedMarketValue, "110000.00")
    assert.equal(port3.items[0].valuationStatus, "UPDATE_REQUIRED")

    const nw3 = await getCurrentNetWorthSummary(user.id, TZ)
    assert.equal(nw3.accountAssets, "62000.00")
    assert.equal(nw3.investmentAssets, "110000.00")
    assert.equal(nw3.netWorth, "172000.00")

    // Ensure withdrawal is NOT classified as INCOME
    const withdrawalTx = await db.transaction.findFirstOrThrow({
      where: { userId: user.id, investmentId: inv.response.id, type: "CREDIT" },
    })
    assert.equal(withdrawalTx.classification, "INVESTMENT_REDEMPTION")

    // Step 4: Confirm remaining market value ₹1,10,000
    await upsertInvestmentValuation({
      userId: user.id,
      timezone: TZ,
      investmentId: inv.response.id,
      marketValue: "110000.00",
      valuationDateStr: todayStr,
      allowOverwrite: true,
      notes: "Post-withdrawal confirmation",
    })
    const nw4 = await getCurrentNetWorthSummary(user.id, TZ)
    assert.equal(nw4.netWorth, "172000.00")

    // Verify skipped SIP does NOT change cost basis
    const nextPending = await db.paymentOccurrence.findFirst({
      where: { userId: user.id, recurringPaymentId: sip.response.id, status: "PENDING" },
    })
    if (nextPending) {
      await skipPaymentOccurrence({
        userId: user.id,
        timezone: TZ,
        occurrenceId: nextPending.id,
      })
      const afterSkip = await db.investment.findUniqueOrThrow({ where: { id: inv.response.id } })
      assert.equal(afterSkip.currentCostBasis?.toFixed(2), "92000.00")
    }

    // Verify lump-sum contribution, edit, and void reversal
    const lumpSum = await createManualTransaction({
      userId: user.id,
      timezone: TZ,
      type: "DEBIT",
      amount: "10000.00",
      accountId: bankAcc.response.id,
      subcategoryId: investCat.subcategories[0].id,
      dateStr: todayStr,
      fundName: "Parag Parikh Flexi Cap Fund",
      investmentId: inv.response.id,
    })
    let afterLump = await db.investment.findUniqueOrThrow({ where: { id: inv.response.id } })
    assert.equal(afterLump.currentCostBasis?.toFixed(2), "102000.00")

    await updateTransactionRecord({
      userId: user.id,
      timezone: TZ,
      id: lumpSum.response.id,
      expectedVersion: lumpSum.response.version,
      type: "DEBIT",
      amount: "12000.00",
      accountId: bankAcc.response.id,
      subcategoryId: investCat.subcategories[0].id,
      dateStr: todayStr,
      fundName: "Parag Parikh Flexi Cap Fund",
    })
    afterLump = await db.investment.findUniqueOrThrow({ where: { id: inv.response.id } })
    assert.equal(afterLump.currentCostBasis?.toFixed(2), "104000.00")

    await voidTransactionRecord({
      userId: user.id,
      timezone: TZ,
      id: lumpSum.response.id,
      reason: "Test reversal",
    })
    afterLump = await db.investment.findUniqueOrThrow({ where: { id: inv.response.id } })
    assert.equal(afterLump.currentCostBasis?.toFixed(2), "92000.00")

    // Verify history includes contributions, withdrawals, valuations, and voided entry
    const histAll = await getInvestmentHistoryPage({
      userId: user.id,
      timezone: TZ,
      investmentId: inv.response.id,
      filter: "ALL",
      page: 1,
      limit: 20,
    })
    assert.ok(histAll.items.some(i => i.eventType === "SIP Contribution"))
    assert.ok(histAll.items.some(i => i.eventType === "Partial Withdrawal"))
    assert.ok(histAll.items.some(i => i.status === "VOIDED"))

    // Verify full withdrawal closes investment and zeroes cost basis & market value
    await recordInvestmentWithdrawal({
      userId: user.id,
      timezone: TZ,
      investmentId: inv.response.id,
      destinationAccountId: bankAcc.response.id,
      withdrawalAmount: "110000.00",
      withdrawalDateStr: todayStr,
      isFullWithdrawal: true,
      confirmFullWithdrawal: true,
      description: "Full redemption test",
    })
    const closedInv = await db.investment.findUniqueOrThrow({ where: { id: inv.response.id } })
    assert.equal(closedInv.status, "CLOSED")
    assert.equal(closedInv.currentCostBasis?.toFixed(2), "0.00")
  } finally {
    await deleteUserAccountAtomically(user.id, email)
    await db.$disconnect()
  }
})
