import "fake-indexeddb/auto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Category, FinanceTransaction, FinancialAccount, StagedStatementRow } from "../types";
import { buildStatementPostEntries } from "./statementPosting";

const { db } = await import("../db");
const { calculateAllBalances, postTransactions } = await import("./ledger");

const accounts: FinancialAccount[] = [
  { id: "bank-a", name: "Bank", institution: "Bank A", kind: "bank", openingBalancePaise: 0, openingDate: "2026-01-01", isActive: true, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "card-a", name: "Card", institution: "Card A", kind: "credit_card", openingBalancePaise: 0, openingDate: "2026-01-01", isActive: true, createdAt: "2026-01-01T00:00:00.000Z" }
];
const categories: Category[] = [
  { id: "statement-expense", name: "Statement expense", kind: "expense", color: "#888" },
  { id: "investment", name: "Investments", kind: "investment", color: "#888" }
];
function row(id: string, accountId: string, accountKind: StagedStatementRow["accountKind"], direction: StagedStatementRow["direction"], suggestion: StagedStatementRow["suggestion"]): StagedStatementRow {
  return { id, importId: "integration-import", statementRowId: id, date: "2026-10-15", description: id, amountPaise: 1000, direction,
    accountKey: accountId, accountLabel: accountId, accountKind, suggestion, postingKind: suggestion === "opening_balance" ? "expense" : suggestion, mappedAccountId: accountId,
    status: "staged", approvedForPosting: true, ...(suggestion === "expense" || suggestion === "card_purchase" ? { postingCategoryId: "statement-expense" } : {}) };
}

beforeAll(async () => { await db.open(); });
beforeEach(async () => {
  await Promise.all([db.accounts.clear(), db.categories.clear(), db.transactions.clear(), db.postings.clear(), db.statementImports.clear(), db.statementRows.clear()]);
  await db.accounts.bulkAdd(accounts);
  await db.categories.bulkAdd(categories);
});
afterAll(async () => { await db.delete(); });

describe("atomic statement posting to IndexedDB", () => {
  it("updates dashboard account balances and does not book card repayment as a second expense", async () => {
    const rows = [
      row("bank-expense", "bank-a", "bank", "debit", "expense"),
      row("card-purchase", "card-a", "credit_card", "debit", "card_purchase"),
      row("bank-payment", "bank-a", "bank", "debit", "card_payment"),
      row("card-payment", "card-a", "credit_card", "credit", "card_payment")
    ];
    const entries = buildStatementPostEntries(rows, accounts, categories, "2026-10-31T00:00:00.000Z");
    expect(entries).toHaveLength(3);
    const updates = rows.map(statementRow => ({ ...statementRow, status: "posted" as const, approvedForPosting: false,
      matchedTransactionId: entries.find(entry => entry.rowIds.includes(statementRow.id))!.transaction.id }));

    await postTransactions(entries.map(({ transaction, postings }) => ({ transaction, postings })), updates);
    const balances = await calculateAllBalances();
    expect(balances.find(item => item.account.id === "bank-a")?.balancePaise).toBe(-2000);
    expect(balances.find(item => item.account.id === "card-a")?.balancePaise).toBe(0);
    expect(await db.transactions.count()).toBe(3);
    expect((await db.postings.where("ledgerAccount").startsWith("expenses:").toArray()).reduce((sum, posting) => sum + (posting.side === "debit" ? posting.amountPaise : -posting.amountPaise), 0)).toBe(2000);
    expect((await db.statementRows.toArray()).every(statementRow => statementRow.status === "posted")).toBe(true);

    await expect(postTransactions(entries.map(({ transaction, postings }) => ({ transaction, postings })), updates)).rejects.toThrow(/already posted/i);
    expect(await db.transactions.count()).toBe(3);
    expect((await calculateAllBalances()).find(item => item.account.id === "bank-a")?.balancePaise).toBe(-2000);
  });

  it("rolls back a whole batch when any entry fails ledger validation", async () => {
    const validRow = row("valid", "bank-a", "bank", "debit", "expense");
    const validEntry = buildStatementPostEntries([validRow], accounts, categories)[0];
    const invalid: FinanceTransaction = { ...validEntry.transaction, id: "statement:invalid", categoryId: "missing-category" };
    await expect(postTransactions([
      { transaction: validEntry.transaction, postings: validEntry.postings },
      { transaction: invalid, postings: validEntry.postings }
    ])).rejects.toThrow(/category/i);
    expect(await db.transactions.count()).toBe(0);
    expect(await db.postings.count()).toBe(0);
  });

  it("reduces card liability and expense when a statement refund is posted", async () => {
    const purchase = row("card-purchase", "card-a", "credit_card", "debit", "card_purchase");
    purchase.amountPaise = 3000;
    const refund = row("card-refund", "card-a", "credit_card", "credit", "refund");
    refund.amountPaise = 500;
    refund.postingCategoryId = "statement-expense";
    const entries = buildStatementPostEntries([purchase, refund], accounts, categories);
    await postTransactions(entries.map(({ transaction, postings }) => ({ transaction, postings })));
    expect((await calculateAllBalances()).find(item => item.account.id === "card-a")?.balancePaise).toBe(2500);
    const expenses = await db.postings.where("ledgerAccount").equals("expenses:statement-expense").toArray();
    expect(expenses.reduce((sum, posting) => sum + (posting.side === "debit" ? posting.amountPaise : -posting.amountPaise), 0)).toBe(2500);
  });
});
