import type { Category, FinanceTransaction, FinancialAccount, LedgerPosting, StagedStatementRow, TransactionKind } from "../types";
import { makePosting } from "./ledger";

export type StatementPostingEntry = {
  transaction: FinanceTransaction;
  postings: Omit<LedgerPosting, "id" | "transactionId">[];
  rowIds: string[];
};

export function statementPostingKinds(row: StagedStatementRow): Exclude<TransactionKind, "opening_balance">[] {
  if (row.accountKind === "bank" && row.direction === "debit") return ["expense", "investment", "transfer", "card_payment"];
  if (row.accountKind === "bank" && row.direction === "credit") return ["income", "refund"];
  if (row.accountKind === "credit_card" && row.direction === "debit") return ["card_purchase"];
  return ["card_payment", "refund"];
}

export function categoryKindForStatementPosting(kind: Exclude<TransactionKind, "opening_balance">): Category["kind"] | undefined {
  if (kind === "income") return "income";
  if (kind === "investment") return "investment";
  if (["expense", "refund", "card_purchase"].includes(kind)) return "expense";
  return undefined;
}

/** Convert only explicitly approved statement rows to balanced ledger entries. */
export function buildStatementPostEntries(
  rows: StagedStatementRow[],
  accounts: FinancialAccount[],
  categories: Category[],
  now = new Date().toISOString()
): StatementPostingEntry[] {
  const selected = rows.filter(row => row.approvedForPosting && row.status === "staged");
  if (!selected.length) throw new Error("Select at least one new statement row to post.");
  const accountById = new Map(accounts.map(account => [account.id, account]));
  const categoryById = new Map(categories.map(category => [category.id, category]));

  const build = (group: StagedStatementRow[], kind: Exclude<TransactionKind, "opening_balance">, relatedAccountId?: string): StatementPostingEntry => {
    const row = group[0];
    if (!Number.isSafeInteger(row.amountPaise) || row.amountPaise <= 0) throw new Error(`Invalid amount on ${row.description}.`);
    if (group.some(other => other.amountPaise !== row.amountPaise || other.date !== row.date)) throw new Error("Paired statement rows must have the same date and paise amount.");
    const mapped = accountById.get(row.mappedAccountId);
    if (!mapped || mapped.kind !== row.accountKind) throw new Error(`Map ${row.accountLabel} to a matching account before posting.`);
    if (!statementPostingKinds(row).includes(kind)) throw new Error(`${kind.replace("_", " ")} does not match the direction of ${row.description}.`);

    const categoryKind = categoryKindForStatementPosting(kind);
    if (categoryKind) {
      const category = row.postingCategoryId ? categoryById.get(row.postingCategoryId) : undefined;
      if (!category || category.kind !== categoryKind) throw new Error(`Choose an ${categoryKind} category for ${row.description}.`);
    }
    let related: FinancialAccount | undefined;
    if (["transfer", "card_payment"].includes(kind)) {
      const relatedId = relatedAccountId ?? row.relatedAccountId;
      related = relatedId ? accountById.get(relatedId) : undefined;
      const relatedKind = kind === "transfer" ? "bank" : row.accountKind === "bank" ? "credit_card" : "bank";
      if (!related || related.kind !== relatedKind || related.id === mapped.id) throw new Error(`Choose a different ${relatedKind.replace("_", " ")} account for ${row.description}.`);
    }

    const amount = row.amountPaise;
    const idParts = group.map(item => item.id).sort();
    const id = `statement:${idParts.join("+")}`;
    const description = group.length > 1 ? "Card payment · statement matched" : row.description;
    const categoryId = categoryKind ? row.postingCategoryId : undefined;
    let transaction: FinanceTransaction;
    let postings: Omit<LedgerPosting, "id" | "transactionId">[];
    if (kind === "income") {
      transaction = { id, date: row.date, description, kind, amountPaise: amount, categoryId, sourceAccountId: mapped.id, entrySource: "statement", status: "posted", createdAt: now };
      postings = [makePosting(mapped.id, "assets:bank", "debit", amount), makePosting(undefined, `income:${categoryId}`, "credit", amount)];
    } else if (kind === "expense") {
      transaction = { id, date: row.date, description, kind, amountPaise: amount, categoryId, sourceAccountId: mapped.id, entrySource: "statement", status: "posted", createdAt: now };
      postings = [makePosting(undefined, `expenses:${categoryId}`, "debit", amount), makePosting(mapped.id, "assets:bank", "credit", amount)];
    } else if (kind === "investment") {
      transaction = { id, date: row.date, description, kind, amountPaise: amount, categoryId, sourceAccountId: mapped.id, entrySource: "statement", status: "posted", createdAt: now };
      postings = [makePosting(undefined, "assets:investment", "debit", amount), makePosting(mapped.id, "assets:bank", "credit", amount)];
    } else if (kind === "card_purchase") {
      transaction = { id, date: row.date, description, kind, amountPaise: amount, categoryId, destinationAccountId: mapped.id, entrySource: "statement", status: "posted", createdAt: now };
      postings = [makePosting(undefined, `expenses:${categoryId}`, "debit", amount), makePosting(mapped.id, "liabilities:credit_card", "credit", amount)];
    } else if (kind === "refund") {
      transaction = { id, date: row.date, description, kind, amountPaise: amount, categoryId, destinationAccountId: mapped.id, entrySource: "statement", status: "posted", createdAt: now };
      postings = [makePosting(mapped.id, mapped.kind === "credit_card" ? "liabilities:credit_card" : "assets:bank", "debit", amount), makePosting(undefined, `expenses:${categoryId}`, "credit", amount)];
    } else if (kind === "transfer") {
      const destination = related!;
      transaction = { id, date: row.date, description, kind, amountPaise: amount, sourceAccountId: mapped.id, destinationAccountId: destination.id, entrySource: "statement", status: "posted", createdAt: now };
      postings = [makePosting(destination.id, "assets:bank", "debit", amount), makePosting(mapped.id, "assets:bank", "credit", amount)];
    } else {
      const bankId = mapped.kind === "bank" ? mapped.id : related!.id;
      const cardId = mapped.kind === "credit_card" ? mapped.id : related!.id;
      transaction = { id, date: row.date, description, kind: "card_payment", amountPaise: amount, sourceAccountId: bankId, destinationAccountId: cardId, entrySource: "statement", status: "posted", createdAt: now };
      postings = [makePosting(cardId, "liabilities:credit_card", "debit", amount), makePosting(bankId, "assets:bank", "credit", amount)];
    }
    return { transaction, postings, rowIds: group.map(item => item.id) };
  };

  const remaining = new Map(selected.map(row => [row.id, row]));
  const entries: StatementPostingEntry[] = [];
  // Combine a unique same-day bank debit and card credit for one repayment into one journal transaction.
  for (const row of selected) {
    if (!remaining.has(row.id) || row.postingKind !== "card_payment") continue;
    const source = accountById.get(row.mappedAccountId);
    if (!source) continue;
    const opposite = selected.filter(candidate => candidate.id !== row.id && remaining.has(candidate.id) && candidate.postingKind === "card_payment" &&
      candidate.date === row.date && candidate.amountPaise === row.amountPaise && candidate.accountKind !== row.accountKind);
    if (opposite.length !== 1) continue;
    const partner = opposite[0];
    const paired = [row, partner];
    const bankRow = paired.find(item => item.accountKind === "bank" && item.direction === "debit");
    const cardRow = paired.find(item => item.accountKind === "credit_card" && item.direction === "credit");
    if (!bankRow || !cardRow || bankRow.mappedAccountId === cardRow.mappedAccountId) continue;
    entries.push(build([bankRow, cardRow], "card_payment", cardRow.mappedAccountId));
    remaining.delete(row.id); remaining.delete(partner.id);
  }

  for (const row of remaining.values()) {
    const kind = row.postingKind ?? (row.suggestion === "opening_balance" ? "expense" : row.suggestion);
    entries.push(build([row], kind));
  }
  return entries;
}
