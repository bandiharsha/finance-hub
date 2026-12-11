import { z } from "zod";
import { db } from "../db";
import type { FinanceTransaction, FinancialAccount, LedgerPosting, PostingSide } from "../types";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, "Use a valid calendar date.");

const transactionSchema = z.object({
  id: z.string().min(1),
  date: isoDate,
  description: z.string().trim().min(1),
  kind: z.enum(["opening_balance", "income", "expense", "refund", "transfer", "card_purchase", "card_payment", "investment"]),
  amountPaise: z.number().int().positive().safe(),
  categoryId: z.string().optional(),
  sourceAccountId: z.string().optional(),
  destinationAccountId: z.string().optional(),
  notes: z.string().optional(),
  entrySource: z.enum(["manual", "statement"]),
  status: z.enum(["posted", "reversed"]),
  createdAt: z.string().datetime()
});

const postingSchema = z.object({
  accountId: z.string().min(1).optional(),
  ledgerAccount: z.string().trim().min(1),
  side: z.enum(["debit", "credit"]),
  amountPaise: z.number().int().positive().safe()
});

/**
 * Ledger convention: assets rise with debits; liabilities, equity, and income
 * rise with credits. Expenses rise with debits. Every journal entry balances
 * to the paise and its debit total equals the transaction's stated amount.
 */
export function assertBalanced(postings: Pick<LedgerPosting, "side" | "amountPaise">[]) {
  if (postings.length < 2) throw new Error("A transaction needs at least two postings.");
  let debits = 0;
  let credits = 0;
  for (const posting of postings) {
    if (!Number.isSafeInteger(posting.amountPaise) || posting.amountPaise <= 0) {
      throw new Error("Posting amounts must be positive integer paise values.");
    }
    if (posting.side === "debit") debits += posting.amountPaise;
    else credits += posting.amountPaise;
    if (!Number.isSafeInteger(debits) || !Number.isSafeInteger(credits)) {
      throw new Error("Transaction total exceeds the safe integer range.");
    }
  }
  if (debits !== credits) throw new Error(`Unbalanced transaction: debit ${debits}, credit ${credits}`);
}

function accountLedgerName(account: FinancialAccount) {
  return account.kind === "credit_card" ? "liabilities:credit_card" : `assets:${account.kind}`;
}

/** Validate and append the transaction and all journal lines atomically. */
export async function postTransaction(
  transaction: FinanceTransaction,
  postings: Omit<LedgerPosting, "id" | "transactionId">[]
) {
  const validatedTransaction = transactionSchema.parse(transaction);
  if (validatedTransaction.status !== "posted") {
    throw new Error("Only posted transactions can be added to the ledger.");
  }
  if (postings.length < 2) throw new Error("A transaction needs at least two postings.");
  const validatedPostings = z.array(postingSchema).min(2).parse(postings);
  assertBalanced(validatedPostings);

  const debitTotal = validatedPostings
    .filter(posting => posting.side === "debit")
    .reduce((total, posting) => total + posting.amountPaise, 0);
  if (debitTotal !== validatedTransaction.amountPaise) {
    throw new Error("The transaction amount must equal the total debits.");
  }

  const linkedAccountIds = [...new Set(validatedPostings.flatMap(posting => posting.accountId ? [posting.accountId] : []))];
  const linkedAccounts = await db.accounts.bulkGet(linkedAccountIds);
  const accountById = new Map<string, FinancialAccount>(
    linkedAccounts.filter((account): account is FinancialAccount => Boolean(account)).map(account => [account.id, account] as const)
  );
  if (accountById.size !== linkedAccountIds.length) throw new Error("A posting references an account that does not exist.");
  for (const posting of validatedPostings) {
    if (!posting.accountId) continue;
    const account = accountById.get(posting.accountId);
    if (!account || posting.ledgerAccount !== accountLedgerName(account)) {
      throw new Error(`Posting ledger does not match account ${posting.accountId}.`);
    }
  }

  const expectedCategoryKind = validatedTransaction.kind === "income"
    ? "income"
    : validatedTransaction.kind === "investment" ? "investment"
      : ["expense", "refund", "card_purchase"].includes(validatedTransaction.kind) ? "expense" : undefined;
  if (expectedCategoryKind) {
    const category = validatedTransaction.categoryId ? await db.categories.get(validatedTransaction.categoryId) : undefined;
    if (!category || category.kind !== expectedCategoryKind) throw new Error("Choose a category that matches the transaction type.");
  }

  const hasPosting = (side: PostingSide, ledgerPrefix: string) => validatedPostings.some(posting =>
    posting.side === side && posting.ledgerAccount.startsWith(ledgerPrefix)
  );
  const accountPosted = (accountId: string | undefined, kind: FinancialAccount["kind"], side: PostingSide) =>
    Boolean(accountId && validatedPostings.some(posting => posting.accountId === accountId && posting.side === side && accountById.get(accountId)?.kind === kind));
  switch (validatedTransaction.kind) {
    case "income":
      if (!accountPosted(validatedTransaction.sourceAccountId, "bank", "debit") || !hasPosting("credit", "income:")) throw new Error("Income must debit its bank account and credit income.");
      break;
    case "expense":
      if (!accountPosted(validatedTransaction.sourceAccountId, "bank", "credit") || !hasPosting("debit", "expenses:")) throw new Error("An expense must debit an expense and credit its bank account.");
      break;
    case "refund":
      if (!accountPosted(validatedTransaction.destinationAccountId, "bank", "debit") || !hasPosting("credit", "expenses:")) throw new Error("A refund must debit its bank account and reduce an expense category.");
      break;
    case "transfer":
      if (!accountPosted(validatedTransaction.sourceAccountId, "bank", "credit") || !accountPosted(validatedTransaction.destinationAccountId, "bank", "debit") || validatedTransaction.sourceAccountId === validatedTransaction.destinationAccountId || hasPosting("debit", "expenses:") || hasPosting("credit", "income:")) {
        throw new Error("A bank transfer must move value between bank accounts without income or expense lines.");
      }
      break;
    case "card_purchase":
      if (!accountPosted(validatedTransaction.destinationAccountId, "credit_card", "credit") || !hasPosting("debit", "expenses:")) throw new Error("A card purchase must debit an expense and increase its card liability.");
      break;
    case "card_payment":
      if (!accountPosted(validatedTransaction.destinationAccountId, "credit_card", "debit") || !accountPosted(validatedTransaction.sourceAccountId, "bank", "credit") || hasPosting("debit", "expenses:")) {
        throw new Error("A card repayment must reduce card liability and credit a bank account, without an expense line.");
      }
      break;
    case "investment":
      if (!accountPosted(validatedTransaction.sourceAccountId, "bank", "credit") || !hasPosting("debit", "assets:investment")) throw new Error("An investment contribution must debit investments and credit its bank account.");
      break;
    case "opening_balance":
      throw new Error("Opening balances are created by the database migration, not through transaction entry.");
  }

  const rows: LedgerPosting[] = validatedPostings.map((posting, index) => ({
    ...posting,
    id: `${validatedTransaction.id}-p${index + 1}`,
    transactionId: validatedTransaction.id
  }));
  await db.transaction("rw", db.transactions, db.postings, async () => {
    await db.transactions.add(validatedTransaction);
    await db.postings.bulkAdd(rows);
  });
}

export function makePosting(accountId: string | undefined, ledgerAccount: string, side: PostingSide, amountPaise: number) {
  return { ...(accountId ? { accountId } : {}), ledgerAccount, side, amountPaise };
}

type EntryDetails = {
  id?: string;
  date: string;
  description: string;
  amountPaise: number;
  entrySource?: "manual" | "statement";
  notes?: string;
};

function makeTransaction(details: EntryDetails, kind: FinanceTransaction["kind"], fields: Pick<FinanceTransaction, "categoryId" | "sourceAccountId" | "destinationAccountId"> = {}): FinanceTransaction {
  return {
    ...fields,
    id: details.id ?? crypto.randomUUID(),
    date: details.date,
    description: details.description.trim(),
    kind,
    amountPaise: details.amountPaise,
    entrySource: details.entrySource ?? "manual",
    status: "posted",
    createdAt: new Date().toISOString(),
    ...(details.notes ? { notes: details.notes } : {})
  };
}

async function requireAccountKind(accountId: string, kind: FinancialAccount["kind"]) {
  const account = await db.accounts.get(accountId);
  if (!account || account.kind !== kind) throw new Error(`Select a valid ${kind.replace("_", " ")} account.`);
  return account;
}

/** Card purchases book consumption as an expense and increase card liability. */
export async function postCardPurchase(details: EntryDetails & { cardAccountId: string; categoryId: string }) {
  const card = await requireAccountKind(details.cardAccountId, "credit_card");
  const transaction = makeTransaction(details, "card_purchase", { categoryId: details.categoryId, destinationAccountId: card.id });
  await postTransaction(transaction, [
    makePosting(undefined, `expenses:${details.categoryId}`, "debit", details.amountPaise),
    makePosting(card.id, "liabilities:credit_card", "credit", details.amountPaise)
  ]);
}

/** A repayment reduces the bank asset and card liability; it creates no expense. */
export async function postCardRepayment(details: EntryDetails & { bankAccountId: string; cardAccountId: string }) {
  const [bank, card] = await Promise.all([
    requireAccountKind(details.bankAccountId, "bank"),
    requireAccountKind(details.cardAccountId, "credit_card")
  ]);
  const transaction = makeTransaction(details, "card_payment", { sourceAccountId: bank.id, destinationAccountId: card.id });
  await postTransaction(transaction, [
    makePosting(card.id, "liabilities:credit_card", "debit", details.amountPaise),
    makePosting(bank.id, "assets:bank", "credit", details.amountPaise)
  ]);
}

/** A refund returns cash and credits the original expense category. */
export async function postRefund(details: EntryDetails & { bankAccountId: string; categoryId: string }) {
  const bank = await requireAccountKind(details.bankAccountId, "bank");
  const transaction = makeTransaction(details, "refund", { categoryId: details.categoryId, destinationAccountId: bank.id });
  await postTransaction(transaction, [
    makePosting(bank.id, "assets:bank", "debit", details.amountPaise),
    makePosting(undefined, `expenses:${details.categoryId}`, "credit", details.amountPaise)
  ]);
}

/** Balances now come entirely from journal postings, including opening entries. */
export async function calculateAccountBalance(accountId: string): Promise<number> {
  const account = await db.accounts.get(accountId);
  if (!account) return 0;
  const postings = await db.postings.where("accountId").equals(accountId).toArray();
  return postings.reduce((balance, posting) => {
    const increases = account.kind === "credit_card" ? posting.side === "credit" : posting.side === "debit";
    return balance + (increases ? posting.amountPaise : -posting.amountPaise);
  }, 0);
}

export async function calculateAllBalances() {
  const accounts = await db.accounts.toArray();
  return Promise.all(accounts.map(async account => ({
    account,
    balancePaise: await calculateAccountBalance(account.id)
  })));
}
