import type { FinanceTransaction } from "../types";

export function transactionsForMonth(transactions: FinanceTransaction[], month: string) {
  return transactions.filter(transaction => transaction.status === "posted" && transaction.kind !== "opening_balance" && transaction.date.slice(0, 7) === month);
}

export function summarizeMonth(transactions: FinanceTransaction[]) {
  return transactions.reduce((summary, transaction) => {
    if (transaction.status !== "posted") return summary;
    if (transaction.kind === "income") summary.incomePaise += transaction.amountPaise;
    if (transaction.kind === "expense" || transaction.kind === "card_purchase") summary.expensesPaise += transaction.amountPaise;
    if (transaction.kind === "refund") summary.expensesPaise -= transaction.amountPaise;
    if (transaction.kind === "investment") summary.investmentsPaise += transaction.amountPaise;
    return summary;
  }, { incomePaise: 0, expensesPaise: 0, investmentsPaise: 0 });
}
