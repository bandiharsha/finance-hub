import { describe, expect, it } from "vitest";
import type { Category, FinancialAccount, StagedStatementRow, TransactionKind } from "../types";
import { buildStatementPostEntries } from "./statementPosting";

const accounts: FinancialAccount[] = [
  { id: "bank-a", name: "Main", institution: "Bank A", kind: "bank", openingBalancePaise: 0, openingDate: "2026-01-01", isActive: true, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "bank-b", name: "Savings", institution: "Bank B", kind: "bank", openingBalancePaise: 0, openingDate: "2026-01-01", isActive: true, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "card-a", name: "Rupay", institution: "SBI Card", kind: "credit_card", openingBalancePaise: 0, openingDate: "2026-01-01", isActive: true, createdAt: "2026-01-01T00:00:00.000Z" }
];
const categories: Category[] = [
  { id: "statement-other-expense", name: "Uncategorized statement expense", kind: "expense", color: "#888" },
  { id: "statement-other-income", name: "Uncategorized statement income", kind: "income", color: "#888" },
  { id: "statement-other-investment", name: "Uncategorized statement investment", kind: "investment", color: "#888" },
  { id: "investment", name: "Investments", kind: "investment", color: "#888" }
];
function row(id: string, accountId: string, accountKind: StagedStatementRow["accountKind"], direction: StagedStatementRow["direction"], suggestion: TransactionKind, overrides: Partial<StagedStatementRow> = {}): StagedStatementRow {
  return { id, importId: "test-import", statementRowId: id, date: "2026-10-15", description: id, amountPaise: 1000, direction,
    accountKey: accountId, accountLabel: accountId, accountKind, suggestion, mappedAccountId: accountId, status: "staged", approvedForPosting: true,
    postingKind: suggestion === "opening_balance" ? "expense" : suggestion, ...overrides };
}

describe("statement row ledger posting plan", () => {
  it("creates a balanced bank expense entry from paise and a selected category", () => {
    const entry = buildStatementPostEntries([row("expense-1", "bank-a", "bank", "debit", "expense", { postingCategoryId: "statement-other-expense" })], accounts, categories, "2026-10-31T00:00:00.000Z")[0];
    expect(entry.transaction).toMatchObject({ id: "statement:expense-1", kind: "expense", amountPaise: 1000, sourceAccountId: "bank-a", entrySource: "statement" });
    expect(entry.postings.map(posting => [posting.ledgerAccount, posting.side, posting.amountPaise])).toEqual([
      ["expenses:statement-other-expense", "debit", 1000], ["assets:bank", "credit", 1000]
    ]);
  });

  it("combines selected bank and card statement sides of one repayment into one transaction", () => {
    const bankSide = row("bank-payment", "bank-a", "bank", "debit", "card_payment");
    const cardSide = row("card-payment", "card-a", "credit_card", "credit", "card_payment");
    const entries = buildStatementPostEntries([bankSide, cardSide], accounts, categories, "2026-10-31T00:00:00.000Z");
    expect(entries).toHaveLength(1);
    expect(entries[0].rowIds).toHaveLength(2);
    expect(entries[0].transaction).toMatchObject({ kind: "card_payment", sourceAccountId: "bank-a", destinationAccountId: "card-a", amountPaise: 1000 });
    expect(entries[0].postings.map(posting => [posting.ledgerAccount, posting.side])).toEqual([["liabilities:credit_card", "debit"], ["assets:bank", "credit"]]);
  });

  it("posts income, SIPs, transfers, card purchases, and card refunds with their correct journal sides", () => {
    const income = buildStatementPostEntries([row("income", "bank-a", "bank", "credit", "income", { postingCategoryId: "statement-other-income" })], accounts, categories)[0];
    expect(income.postings.map(posting => [posting.ledgerAccount, posting.side])).toEqual([["assets:bank", "debit"], ["income:statement-other-income", "credit"]]);
    const sip = buildStatementPostEntries([row("sip", "bank-a", "bank", "debit", "investment", { postingCategoryId: "investment" })], accounts, categories)[0];
    expect(sip.postings.map(posting => [posting.ledgerAccount, posting.side])).toEqual([["assets:investment", "debit"], ["assets:bank", "credit"]]);
    const transfer = buildStatementPostEntries([row("transfer", "bank-a", "bank", "debit", "transfer", { relatedAccountId: "bank-b" })], accounts, categories)[0];
    expect(transfer.postings.map(posting => [posting.accountId, posting.side])).toEqual([["bank-b", "debit"], ["bank-a", "credit"]]);
    const purchase = buildStatementPostEntries([row("purchase", "card-a", "credit_card", "debit", "card_purchase", { postingCategoryId: "statement-other-expense" })], accounts, categories)[0];
    expect(purchase.postings.map(posting => [posting.ledgerAccount, posting.side])).toEqual([["expenses:statement-other-expense", "debit"], ["liabilities:credit_card", "credit"]]);
    const refund = buildStatementPostEntries([row("card-refund", "card-a", "credit_card", "credit", "refund", { postingCategoryId: "statement-other-expense" })], accounts, categories)[0];
    expect(refund.postings.map(posting => [posting.ledgerAccount, posting.side])).toEqual([["liabilities:credit_card", "debit"], ["expenses:statement-other-expense", "credit"]]);
  });

  it("requires a counterpart account for standalone transfers and repayments", () => {
    expect(() => buildStatementPostEntries([row("transfer", "bank-a", "bank", "debit", "transfer")], accounts, categories)).toThrow(/choose a different bank account/i);
    expect(() => buildStatementPostEntries([row("payment", "bank-a", "bank", "debit", "card_payment")], accounts, categories)).toThrow(/choose a different credit card account/i);
  });

  it("rejects unselected, already handled and incorrectly categorized rows", () => {
    expect(() => buildStatementPostEntries([row("not-selected", "bank-a", "bank", "debit", "expense", { approvedForPosting: false })], accounts, categories)).toThrow(/select at least one/i);
    expect(() => buildStatementPostEntries([row("already-posted", "bank-a", "bank", "debit", "expense", { status: "posted" })], accounts, categories)).toThrow(/select at least one/i);
    expect(() => buildStatementPostEntries([row("bad-category", "bank-a", "bank", "debit", "expense", { postingCategoryId: "investment" })], accounts, categories)).toThrow(/choose an expense category/i);
  });
});
