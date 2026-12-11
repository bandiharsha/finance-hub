import "fake-indexeddb/auto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db as testDb } from "../db";
import { clearAllFinanceActivity } from "./clearData";

const createdAt = "2026-01-01T00:00:00.000Z";

beforeEach(async () => {
  await Promise.all([testDb.accounts.clear(), testDb.categories.clear(), testDb.transactions.clear(), testDb.postings.clear()]);
  await testDb.accounts.add({ id:"bank-test", name:"Synthetic bank", institution:"Test", kind:"bank", openingBalancePaise:1234500, openingDate:"2026-01-01", isActive:true, createdAt });
  await testDb.categories.add({ id:"food-test", name:"Food", kind:"expense", color:"#123456" });
  await testDb.transactions.add({ id:"tx-test", date:"2026-01-02", description:"Synthetic expense", kind:"expense", amountPaise:10000, sourceAccountId:"bank-test", categoryId:"food-test", entrySource:"manual", status:"posted", createdAt });
  await testDb.postings.bulkAdd([{id:"p1",transactionId:"tx-test",accountId:"bank-test",ledgerAccount:"assets:bank",side:"credit",amountPaise:10000},{id:"p2",transactionId:"tx-test",ledgerAccount:"expenses:food-test",side:"debit",amountPaise:10000}]);
});
afterAll(async () => { await Promise.all([testDb.accounts.clear(), testDb.categories.clear(), testDb.transactions.clear(), testDb.postings.clear()]); });

describe("clearAllFinanceActivity", () => {
  it("clears ledger activity and resets opening balances while preserving account and category setup", async () => {
    await testDb.investments.put({ id:"investment-test", name:"Synthetic fund", kind:"mutual_fund" });
    await testDb.investmentEvents.put({ id:"investment-event-test", transactionId:"tx-test", investmentId:"investment-test", kind:"purchase", date:"2026-01-02", amountPaise:10000 });
    await clearAllFinanceActivity(testDb, "2026-12-11");
    expect(await testDb.transactions.count()).toBe(0);
    expect(await testDb.postings.count()).toBe(0);
    expect(await testDb.accounts.get("bank-test")).toMatchObject({ openingBalancePaise:0, openingDate:"2026-12-11", name:"Synthetic bank" });
    expect(await testDb.categories.count()).toBe(1);
    expect(await testDb.investments.count()).toBe(0);
    expect(await testDb.investmentEvents.count()).toBe(0);
  });
});
