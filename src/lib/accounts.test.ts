import "fake-indexeddb/auto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { NewAccountInput } from "./accounts";

const { db: testDb } = await import("../db");
const { createFinancialAccount, setAccountActive } = await import("./accounts");
const { calculateAccountBalance } = await import("./ledger");

beforeEach(async () => {
  await Promise.all([testDb.accounts.clear(), testDb.categories.clear(), testDb.transactions.clear(), testDb.postings.clear(), testDb.cardProfiles.clear()]);
});
afterAll(async () => { await testDb.delete(); });

const account = (overrides: Partial<NewAccountInput> = {}): NewAccountInput => ({
  id:"synthetic-account", name:"Savings", institution:"Synthetic Bank", kind:"bank", openingBalancePaise:123456,
  openingDate:"2026-01-01", ...overrides
});

describe("local account management", () => {
  it("creates a bank account with a balanced opening journal and correct balance", async () => {
    const added = await createFinancialAccount(account(), testDb);
    expect(added.isActive).toBe(true);
    expect(await calculateAccountBalance(added.id)).toBe(123456);
    expect(await testDb.transactions.get("opening-synthetic-account")).toMatchObject({ kind:"opening_balance", amountPaise:123456 });
    const lines = await testDb.postings.where("transactionId").equals("opening-synthetic-account").toArray();
    expect(lines).toHaveLength(2);
    expect(lines.reduce((sum, line) => sum + (line.side === "debit" ? line.amountPaise : -line.amountPaise), 0)).toBe(0);
  });

  it("creates a card liability and stores its cycle and repayment bank", async () => {
    await createFinancialAccount(account({id:"bank", openingBalancePaise:0}), testDb);
    await createFinancialAccount(account({id:"card", kind:"credit_card", name:"Rewards", openingBalancePaise:45000, creditLimitPaise:3000000, statementDay:12, dueDay:4, paymentAccountId:"bank"}), testDb);
    expect(await calculateAccountBalance("card")).toBe(45000);
    expect(await testDb.cardProfiles.get("card")).toMatchObject({ statementDay:12, dueDay:4, creditLimitPaise:3000000, paymentAccountId:"bank" });
    const lines = await testDb.postings.where("transactionId").equals("opening-card").toArray();
    expect(lines.find(line=>line.accountId==="card")?.side).toBe("credit");
    expect(lines.reduce((sum, line) => sum + (line.side === "debit" ? line.amountPaise : -line.amountPaise), 0)).toBe(0);
  });

  it("rejects invalid card details before writing anything", async () => {
    await expect(createFinancialAccount(account({kind:"credit_card", creditLimitPaise:100000, statementDay:32, dueDay:10}), testDb)).rejects.toThrow(/statement day/i);
    expect(await testDb.accounts.count()).toBe(0);
    expect(await testDb.transactions.count()).toBe(0);
  });

  it("archives and reactivates without deleting balances or history", async () => {
    await createFinancialAccount(account(), testDb);
    expect((await setAccountActive("synthetic-account", false, testDb)).isActive).toBe(false);
    expect(await calculateAccountBalance("synthetic-account")).toBe(123456);
    expect((await setAccountActive("synthetic-account", true, testDb)).isActive).toBe(true);
    expect(await testDb.transactions.count()).toBe(1);
  });
});
