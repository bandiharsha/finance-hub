import { describe, expect, it } from "vitest";
import { parseFinanceStatement, type PdfLine } from "./statements";

const line = (text: string, items: Array<[number, string]> = [], y = 0): PdfLine => ({ y, text, items: items.map(([x, value]) => ({ x, text: value })) });

describe("statement parser and accounting tallies", () => {
  it("tallies Paytm debits, credits, counts and separates bank/card accounts", () => {
    const result = parseFinanceStatement([[
      line("Paytm Statement for Total Money Paid Total Money Received"),
      line("1 APR'26 - 2 APR'26 - Rs.15.00 + Rs.3", [], 1),
      line("2 Payments made 1 Payments received", [], 2),
      line("Passbook Payments History"),
      line("02 Apr Paid to Shop State Bank Of India - Rs.10.50", [[23, "02 Apr"], [100, "Paid to Shop"], [414, "State Bank Of India"], [492, "- Rs.10.50"]]),
      line("02 Apr Money sent State Bank Of India - Rs.4.50", [[23, "02 Apr"], [100, "Money sent"], [414, "State Bank Of India"], [492, "- Rs.4.50"]]),
      line("01 Apr Received from Person State Bank Of India + Rs.3", [[23, "01 Apr"], [100, "Received from Person"], [414, "State Bank Of India"], [492, "+ Rs.3"]])
    ]]);

    expect(result.format).toBe("paytm-upi");
    expect(result.rows).toHaveLength(3);
    expect(result.rows[1].suggestion).toBe("transfer");
    expect(result.rows[2].date).toBe("2026-04-01");
    expect(result.checks.every(check => check.passed)).toBe(true);
    expect(result.totals.debitsPaise).toBe(1500);
    expect(result.totals.creditsPaise).toBe(300);
  });

  it("checks every ICICI running balance and derives the opening balance", () => {
    const result = parseFinanceStatement([[
      line("Statement of Transactions in Account no. 123 ICICI BANK period January 1, 2026 - January 2, 2026"),
      line("1 01.01.2026 Expense 100.25 899.75", [[30, "1"], [61, "01.01.2026"], [150, "Expense"], [418, "100.25"], [531, "899.75"]]),
      line("2 02.01.2026 Salary 50.00 949.75", [[30, "2"], [61, "02.01.2026"], [150, "Salary"], [484, "50.00"], [531, "949.75"]])
    ]]);

    expect(result.format).toBe("icici-bank");
    expect(result.totals.openingBalancePaise).toBe(100000);
    expect(result.totals.closingBalancePaise).toBe(94975);
    expect(result.rows).toHaveLength(2);
    expect(result.checks.every(check => check.passed)).toBe(true);
  });

  it("includes undated fee rows in SBI Card liability and checks statement due", () => {
    const result = parseFinanceStatement([[
      line("GSTIN of SBI Card Total Amount Due Minimum Amount Due Payment Due Date 25 Nov 2026"),
      line("for Statement Period: 01 Oct 26 to 31 Oct 26"),
      line("Previous Balance Payments Purchases Fees Total Outstanding 1,000.00 1,000.00 100.00 50.00 150.00"),
      line("Total Amount Due"), line("150.00"), line("Minimum Amount Due"), line("50.00"),
      line("24 Oct 26 PAYMENT RECEIVED 1,000.00 C", [[26, "24 Oct 26"], [71, "PAYMENT RECEIVED"], [369, "1,000.00"], [415, "C"]]),
      line("10 Oct 26 UPI-Purchase 100.00 D", [[26, "10 Oct 26"], [71, "UPI-Purchase"], [385, "100.00"], [415, "D"]]),
      line("GST 50.00 D", [[71, "GST"], [385, "50.00"], [415, "D"]])
    ]]);

    expect(result.format).toBe("sbi-card");
    expect(result.rows).toHaveLength(3);
    expect(result.rows[2].date).toBe("2026-10-10");
    expect(result.totals.debitsPaise).toBe(15000);
    expect(result.totals.creditsPaise).toBe(100000);
    expect(result.checks.every(check => check.passed)).toBe(true);
  });

  it("rejects unrecognized documents rather than silently importing partial rows", () => {
    expect(() => parseFinanceStatement([[line("This is an unrelated document")]])).toThrow(/not supported/i);
  });
});
