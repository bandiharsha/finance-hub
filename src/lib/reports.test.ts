import { describe, expect, it } from "vitest";
import type { FinanceTransaction } from "../types";
import { summarizeMonth, transactionsForMonth } from "./reports";

function tx(id: string, kind: FinanceTransaction["kind"], amountPaise: number, overrides: Partial<FinanceTransaction> = {}): FinanceTransaction {
  return { id, date: "2026-10-15", description: id, kind, amountPaise, entrySource: "manual", status: "posted", createdAt: "2026-10-15T00:00:00.000Z", ...overrides };
}

describe("monthly finance summaries", () => {
  it("includes income, consumer expenses, refunds and investments using integer paise", () => {
    const rows = [tx("salary", "income", 500000), tx("debit purchase", "expense", 100000),
      tx("card purchase", "card_purchase", 25000), tx("refund", "refund", 5000), tx("SIP", "investment", 40000)];
    expect(summarizeMonth(rows)).toEqual({ incomePaise: 500000, expensesPaise: 120000, investmentsPaise: 40000 });
  });

  it("does not count transfers, card repayments, opening balances or reversed entries as monthly activity", () => {
    const rows = [tx("transfer", "transfer", 80000), tx("repayment", "card_payment", 90000),
      tx("opening", "opening_balance", 100000), tx("reversed expense", "expense", 20000, { status: "reversed" })];
    expect(summarizeMonth(rows)).toEqual({ incomePaise: 0, expensesPaise: 0, investmentsPaise: 0 });
    expect(transactionsForMonth(rows, "2026-10").map(row => row.id)).toEqual(["transfer", "repayment"]);
  });

  it("filters transactions by selected calendar month and excludes opening balances", () => {
    const rows = [tx("oct expense", "expense", 100), tx("nov expense", "expense", 200, { date: "2026-11-01" }),
      tx("oct opening", "opening_balance", 300)];
    expect(transactionsForMonth(rows, "2026-10").map(row => row.id)).toEqual(["oct expense"]);
  });
});
