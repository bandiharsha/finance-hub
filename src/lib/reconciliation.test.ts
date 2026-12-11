import { describe, expect, it } from "vitest";
import type { FinanceTransaction, FinancialAccount, StagedStatementRow } from "../types";
import { matchStatementRow } from "./reconciliation";

const bank: FinancialAccount = { id: "bank-a", name: "Bank A", institution: "Bank A", kind: "bank", openingBalancePaise: 0, openingDate: "2026-01-01", isActive: true, createdAt: "2026-01-01T00:00:00.000Z" };
const card: FinancialAccount = { id: "card-a", name: "Card A", institution: "Card A", kind: "credit_card", openingBalancePaise: 0, openingDate: "2026-01-01", isActive: true, createdAt: "2026-01-01T00:00:00.000Z" };
function statementRow(overrides: Partial<StagedStatementRow> = {}): StagedStatementRow {
  return { id: "row-1", statementRowId: "row-1", importId: "statement-1", date: "2026-10-24", description: "Purchase", amountPaise: 10000,
    direction: "debit", accountKey: "bank", accountLabel: "Bank A", accountKind: "bank", suggestion: "expense", mappedAccountId: bank.id, status: "staged", ...overrides };
}
function transaction(overrides: Partial<FinanceTransaction> = {}): FinanceTransaction {
  return { id: "tx-1", date: "2026-10-24", description: "Purchase", kind: "expense", amountPaise: 10000, sourceAccountId: bank.id,
    entrySource: "manual", status: "posted", createdAt: "2026-10-24T00:00:00.000Z", ...overrides };
}

describe("statement to ledger matching", () => {
  it("marks exact bank matches only when date, account and paise amount agree", () => {
    expect(matchStatementRow(statementRow(), bank, [transaction()]).state).toBe("Matched");
    expect(matchStatementRow(statementRow({ date: "2026-10-25" }), bank, [transaction()]).state).toBe("Possible match");
    expect(matchStatementRow(statementRow({ mappedAccountId: "bank-b" }), { ...bank, id: "bank-b" }, [transaction()]).state).toBe("New");
    expect(matchStatementRow(statementRow({ amountPaise: 10101 }), bank, [transaction()]).state).toBe("New");
  });

  it("matches a credit card repayment on both account sides without creating an expense", () => {
    const payment = transaction({ kind: "card_payment", sourceAccountId: bank.id, destinationAccountId: card.id, amountPaise: 1113171 });
    const bankDebit = statementRow({ amountPaise: 1113171, suggestion: "card_payment" });
    const cardCredit = statementRow({ id: "row-card", mappedAccountId: card.id, accountKind: "credit_card", direction: "credit", amountPaise: 1113171, suggestion: "card_payment" });
    expect(matchStatementRow(bankDebit, bank, [payment]).state).toBe("Matched");
    expect(matchStatementRow(cardCredit, card, [payment]).state).toBe("Matched");
  });

  it("keeps one-day and sub-rupee variances as review suggestions", () => {
    const payment = transaction({ kind: "card_payment", sourceAccountId: bank.id, destinationAccountId: card.id, amountPaise: 1113171 });
    const row = statementRow({ amountPaise: 1113200, suggestion: "card_payment" });
    const result = matchStatementRow(row, bank, [payment]);
    expect(result.state).toBe("Possible match");
    expect(result.difference).toBe(29);
    expect(matchStatementRow(statementRow({ date: "2026-10-25", amountPaise: 1113200, suggestion: "card_payment" }), bank, [payment]).state).toBe("Possible match");
    expect(matchStatementRow(statementRow({ date: "2026-10-26", amountPaise: 1113200, suggestion: "card_payment" }), bank, [payment]).state).toBe("New");
  });

  it("pairs bank debits with card-statement payments across saved reviews", () => {
    const bankPayment = statementRow({ importId: "bank-statement", suggestion: "card_payment", amountPaise: 1113200 });
    const cardPayment = statementRow({ id: "card-row", importId: "card-statement", accountKind: "credit_card", mappedAccountId: card.id,
      accountKey: "card", accountLabel: "Card A", direction: "credit", suggestion: "card_payment", amountPaise: 1113171 });
    const bankMatch = matchStatementRow(bankPayment, bank, [], [cardPayment]);
    const cardMatch = matchStatementRow(cardPayment, card, [], [bankPayment]);
    expect(bankMatch.state).toBe("Possible match");
    expect(bankMatch.difference).toBe(29);
    expect(cardMatch.state).toBe("Possible match");
    expect(matchStatementRow({ ...bankPayment, amountPaise: 1114000 }, bank, [], [cardPayment]).state).toBe("New");
  });

  it("does not auto-match duplicate ledger candidates or reversed entries", () => {
    const duplicate = transaction({ id: "tx-2" });
    expect(matchStatementRow(statementRow(), bank, [transaction(), duplicate]).state).toBe("Possible match");
    expect(matchStatementRow(statementRow(), bank, [transaction({ status: "reversed" })]).state).toBe("New");
  });

  it("matches each side of an internal bank transfer as account movement, not expense", () => {
    const transfer = transaction({ kind: "transfer", amountPaise: 50000, sourceAccountId: bank.id, destinationAccountId: "bank-b" });
    const sourceRow = statementRow({ amountPaise: 50000 });
    const destinationRow = statementRow({ amountPaise: 50000, direction: "credit", mappedAccountId: "bank-b" });
    expect(matchStatementRow(sourceRow, bank, [transfer]).state).toBe("Matched");
    expect(matchStatementRow(destinationRow, { ...bank, id: "bank-b" }, [transfer]).state).toBe("Matched");
  });
});
