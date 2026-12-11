import "fake-indexeddb/auto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { calculateAccountBalance } from "./ledger";
import { calculateInvestmentHoldings, recordInvestmentPurchase, updateInvestmentPrice } from "./investments";

const { db } = await import("../db");
const { createFinancialAccount } = await import("./accounts");

beforeEach(async () => {
  await Promise.all([db.accounts.clear(), db.categories.clear(), db.transactions.clear(), db.postings.clear(), db.investments.clear(), db.investmentEvents.clear()]);
  await createFinancialAccount({id:"bank-synthetic",name:"Synthetic bank",institution:"Test",kind:"bank",openingBalancePaise:5000000,openingDate:"2026-01-01"},db);
  await db.categories.add({id:"investment-category",name:"Investments",kind:"investment",color:"#123456"});
});
afterAll(async () => { await db.delete(); });

describe("investment linked ledger events", () => {
  it("deducts a SIP contribution from the selected bank and adds it to its holding atomically", async () => {
    const before=await calculateAccountBalance("bank-synthetic");
    await recordInvestmentPurchase({transactionId:"sip-synthetic",newInvestment:{id:"fund-synthetic",name:"Synthetic Index Fund",kind:"mutual_fund"},date:"2026-02-01",bankAccountId:"bank-synthetic",amountPaise:3100000,quantityMilli:100000,unitPricePaise:31000},db);
    expect(await calculateAccountBalance("bank-synthetic")).toBe(before-3100000);
    expect(await db.transactions.get("sip-synthetic")).toMatchObject({kind:"investment",amountPaise:3100000,sourceAccountId:"bank-synthetic"});
    expect(await db.investmentEvents.get("sip-synthetic")).toMatchObject({investmentId:"fund-synthetic",amountPaise:3100000,quantityMilli:100000});
    const [holding]=await calculateInvestmentHoldings(db);
    expect(holding).toMatchObject({investedPaise:3100000,quantityMilli:100000,currentValuePaise:3100000});
    expect((await db.postings.where("transactionId").equals("sip-synthetic").toArray()).reduce((sum,p)=>sum+(p.side==="debit"?p.amountPaise:-p.amountPaise),0)).toBe(0);
  });

  it("requires stock quantity and buy price to reconcile to the bank debit", async () => {
    await expect(recordInvestmentPurchase({transactionId:"invalid-stock",newInvestment:{name:"Synthetic Corp",kind:"stock",symbol:"SYN"},date:"2026-02-01",bankAccountId:"bank-synthetic",amountPaise:100000,quantityMilli:10000,unitPricePaise:5000},db)).rejects.toThrow(/match quantity/i);
    expect(await db.transactions.count()).toBe(1); // The synthetic bank opening entry remains; failed purchase adds nothing.
    expect(await db.investments.count()).toBe(0);
  });

  it("stores fixed deposit terms with the linked principal transfer", async () => {
    await recordInvestmentPurchase({transactionId:"fd-synthetic",newInvestment:{id:"fd-synthetic",name:"Synthetic FD",kind:"fixed_deposit"},date:"2026-02-01",bankAccountId:"bank-synthetic",amountPaise:1000000,annualRateBps:750,maturityDate:"2027-02-01"},db);
    expect(await calculateAccountBalance("bank-synthetic")).toBe(4000000);
    expect(await db.investmentEvents.get("fd-synthetic")).toMatchObject({kind:"fd_open",annualRateBps:750,maturityDate:"2027-02-01",amountPaise:1000000});
  });

  it("manual market price updates valuation without changing invested cost or bank balance", async () => {
    await recordInvestmentPurchase({transactionId:"stock-buy",newInvestment:{id:"stock-synthetic",name:"Synthetic Corp",kind:"stock",symbol:"SYN"},date:"2026-02-01",bankAccountId:"bank-synthetic",amountPaise:100000,quantityMilli:10000,unitPricePaise:10000},db);
    await updateInvestmentPrice("stock-synthetic",12000,"2026-02-02",db);
    const [holding]=await calculateInvestmentHoldings(db);
    expect(holding.investedPaise).toBe(100000);
    expect(holding.currentValuePaise).toBe(120000);
    expect(await calculateAccountBalance("bank-synthetic")).toBe(4900000);
  });
});
