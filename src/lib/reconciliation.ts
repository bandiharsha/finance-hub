import type { FinanceTransaction, FinancialAccount, StagedStatementRow } from "../types";

export type MatchState = "Matched" | "Possible match" | "New";
export type StatementMatch = { state: MatchState; transaction?: FinanceTransaction; difference?: number };

export function statementRowImpact(row: Pick<StagedStatementRow, "accountKind" | "direction" | "amountPaise">) {
  const sign = row.accountKind === "bank" ? row.direction === "credit" ? 1 : -1 : row.direction === "debit" ? 1 : -1;
  return sign * row.amountPaise;
}

export function transactionAccountImpact(transaction: FinanceTransaction, accountId: string, accountKind: FinancialAccount["kind"]) {
  if (transaction.status !== "posted") return 0;
  if (transaction.kind === "transfer") {
    if (transaction.sourceAccountId === accountId) return -transaction.amountPaise;
    if (transaction.destinationAccountId === accountId) return transaction.amountPaise;
  }
  if (accountKind === "bank") {
    if (["expense", "card_payment", "investment"].includes(transaction.kind) && transaction.sourceAccountId === accountId) return -transaction.amountPaise;
    if (transaction.kind === "income" && transaction.sourceAccountId === accountId) return transaction.amountPaise;
    if (transaction.kind === "refund" && transaction.destinationAccountId === accountId) return transaction.amountPaise;
  }
  if (accountKind === "credit_card") {
    if (transaction.kind === "card_purchase" && transaction.destinationAccountId === accountId) return transaction.amountPaise;
    if (transaction.kind === "card_payment" && transaction.destinationAccountId === accountId) return -transaction.amountPaise;
    if (transaction.kind === "refund" && transaction.destinationAccountId === accountId) return -transaction.amountPaise;
  }
  return 0;
}

/** Exact matches are safe to auto-label. Near or ambiguous matches require review. */
export function matchStatementRow(row: StagedStatementRow, account: FinancialAccount | undefined, transactions: FinanceTransaction[]): StatementMatch {
  if (!account || account.id !== row.mappedAccountId || account.kind !== row.accountKind) return { state: "New" };
  const impact = statementRowImpact(row);
  const linked = transactions.map(transaction => ({ transaction, impact: transactionAccountImpact(transaction, account.id, account.kind) }))
    .filter(candidate => candidate.impact !== 0 && candidate.impact * impact > 0);
  const exact = linked.filter(candidate => candidate.transaction.date === row.date && candidate.impact === impact);
  if (exact.length === 1) return { state: "Matched", transaction: exact[0].transaction, difference: 0 };
  if (exact.length > 1) return { state: "Possible match" };
  const near = linked.filter(candidate => Math.abs(candidate.impact - impact) <= 100 &&
    Math.abs(Date.parse(`${candidate.transaction.date}T00:00:00Z`) - Date.parse(`${row.date}T00:00:00Z`)) <= 86_400_000);
  if (near.length === 1) return { state: "Possible match", transaction: near[0].transaction, difference: Math.abs(near[0].impact - impact) };
  return { state: "New" };
}
