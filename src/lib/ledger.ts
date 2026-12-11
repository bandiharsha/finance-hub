import { z } from "zod";
import { db } from "../db";
import type { FinanceTransaction, FinancialAccount, InvestmentAsset, InvestmentEvent, LedgerPosting, PostingSide, StagedStatementRow } from "../types";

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

const investmentEventSchema = z.object({
  id: z.string().min(1), transactionId: z.string().min(1), investmentId: z.string().min(1),
  kind: z.enum(["purchase", "fd_open"]), date: isoDate, amountPaise: z.number().int().positive().safe(),
  quantityMilli: z.number().int().positive().safe().optional(), unitPricePaise: z.number().int().positive().safe().optional(),
  annualRateBps: z.number().int().positive().safe().optional(), maturityDate: isoDate.optional()
}).strict();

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
type LedgerBatchEntry = { transaction: FinanceTransaction; postings: Omit<LedgerPosting, "id" | "transactionId">[] };

/** Validate and append a batch atomically. Optional statement row updates commit with the journal. */
export async function postTransactions(entries: LedgerBatchEntry[], statementRows: StagedStatementRow[] = [], investmentData?: { asset?: InvestmentAsset; event: InvestmentEvent }) {
  if (!entries.length) throw new Error("Select at least one statement row to post.");
  const prepared = await Promise.all(entries.map(async ({ transaction, postings }) => {
    const validatedTransaction = transactionSchema.parse(transaction);
    if (validatedTransaction.status !== "posted") throw new Error("Only posted transactions can be added to the ledger.");
    if (postings.length < 2) throw new Error("A transaction needs at least two postings.");
    const validatedPostings = z.array(postingSchema).min(2).parse(postings);
    assertBalanced(validatedPostings);
    const debitTotal = validatedPostings.filter(posting => posting.side === "debit").reduce((total, posting) => total + posting.amountPaise, 0);
    if (debitTotal !== validatedTransaction.amountPaise) throw new Error("The transaction amount must equal the total debits.");

    const linkedAccountIds = [...new Set(validatedPostings.flatMap(posting => posting.accountId ? [posting.accountId] : []))];
    const linkedAccounts = await db.accounts.bulkGet(linkedAccountIds);
    const accountById = new Map<string, FinancialAccount>(linkedAccounts.filter((account): account is FinancialAccount => Boolean(account)).map(account => [account.id, account] as const));
    if (accountById.size !== linkedAccountIds.length) throw new Error("A posting references an account that does not exist.");
    for (const posting of validatedPostings) {
      if (!posting.accountId) continue;
      const account = accountById.get(posting.accountId);
      if (!account || posting.ledgerAccount !== accountLedgerName(account)) throw new Error(`Posting ledger does not match account ${posting.accountId}.`);
    }

    const expectedCategoryKind = validatedTransaction.kind === "income" ? "income"
      : validatedTransaction.kind === "investment" ? "investment"
        : ["expense", "refund", "card_purchase"].includes(validatedTransaction.kind) ? "expense" : undefined;
    if (expectedCategoryKind) {
      const category = validatedTransaction.categoryId ? await db.categories.get(validatedTransaction.categoryId) : undefined;
      if (!category || category.kind !== expectedCategoryKind) throw new Error("Choose a category that matches the transaction type.");
    }

    const hasPosting = (side: PostingSide, prefix: string) => validatedPostings.some(posting => posting.side === side && posting.ledgerAccount.startsWith(prefix));
    const accountPosted = (accountId: string | undefined, kind: FinancialAccount["kind"], side: PostingSide) =>
      Boolean(accountId && validatedPostings.some(posting => posting.accountId === accountId && posting.side === side && accountById.get(accountId)?.kind === kind));
    switch (validatedTransaction.kind) {
      case "income":
        if (!accountPosted(validatedTransaction.sourceAccountId, "bank", "debit") || !hasPosting("credit", "income:")) throw new Error("Income must debit its bank account and credit income.");
        break;
      case "expense":
        if (!accountPosted(validatedTransaction.sourceAccountId, "bank", "credit") || !hasPosting("debit", "expenses:")) throw new Error("An expense must debit an expense and credit its bank account.");
        break;
      case "refund": {
        const destination = validatedTransaction.destinationAccountId ? accountById.get(validatedTransaction.destinationAccountId) : undefined;
        const returnsToBank = destination?.kind === "bank" && accountPosted(destination.id, "bank", "debit");
        const returnsToCard = destination?.kind === "credit_card" && accountPosted(destination.id, "credit_card", "debit");
        if ((!returnsToBank && !returnsToCard) || !hasPosting("credit", "expenses:")) {
          throw new Error("A refund must debit its bank account or card liability and reduce an expense category.");
        }
        break;
      }
      case "transfer":
        if (!accountPosted(validatedTransaction.sourceAccountId, "bank", "credit") || !accountPosted(validatedTransaction.destinationAccountId, "bank", "debit") || validatedTransaction.sourceAccountId === validatedTransaction.destinationAccountId || hasPosting("debit", "expenses:") || hasPosting("credit", "income:")) {
          throw new Error("A bank transfer must move value between bank accounts without income or expense lines.");
        }
        break;
      case "card_purchase":
        if (!accountPosted(validatedTransaction.destinationAccountId, "credit_card", "credit") || !hasPosting("debit", "expenses:")) throw new Error("A card purchase must debit an expense and increase its card liability.");
        break;
      case "card_payment":
        if (!accountPosted(validatedTransaction.destinationAccountId, "credit_card", "debit") || !accountPosted(validatedTransaction.sourceAccountId, "bank", "credit") || hasPosting("debit", "expenses:")) throw new Error("A card repayment must reduce card liability and credit a bank account, without an expense line.");
        break;
      case "investment":
        if (!accountPosted(validatedTransaction.sourceAccountId, "bank", "credit") || !hasPosting("debit", "assets:investment")) throw new Error("An investment contribution must debit investments and credit its bank account.");
        break;
      case "opening_balance":
        throw new Error("Opening balances are created by the database migration, not through transaction entry.");
    }
    const journalRows: LedgerPosting[] = validatedPostings.map((posting, index) => ({ ...posting, id: `${validatedTransaction.id}-p${index + 1}`, transactionId: validatedTransaction.id }));
    return { transaction: validatedTransaction, postings: journalRows };
  }));

  const transactionIds = prepared.map(entry => entry.transaction.id);
  if (new Set(transactionIds).size !== transactionIds.length) throw new Error("A batch contains duplicate statement transactions.");
  const validatedInvestmentEvent = investmentData ? investmentEventSchema.parse(investmentData.event) : undefined;
  if (validatedInvestmentEvent) {
    const entry = prepared.find(item => item.transaction.id === validatedInvestmentEvent.transactionId);
    if (!entry || entry.transaction.kind !== "investment" || entry.transaction.amountPaise !== validatedInvestmentEvent.amountPaise || entry.transaction.date !== validatedInvestmentEvent.date) {
      throw new Error("Investment details must match a posted investment transaction.");
    }
    if (validatedInvestmentEvent.id !== validatedInvestmentEvent.transactionId) throw new Error("Investment event ID must match its ledger transaction ID.");
    if (investmentData?.asset && investmentData.asset.id !== validatedInvestmentEvent.investmentId) throw new Error("New investment details do not match the selected holding.");
  }
  await db.transaction("rw", [db.transactions, db.postings, db.statementRows, db.investments, db.investmentEvents], async () => {
    const existing = await db.transactions.bulkGet(transactionIds);
    if (existing.some(Boolean)) throw new Error("One or more selected statement rows were already posted. Refresh the review and try again.");
    if (validatedInvestmentEvent) {
      const asset = await db.investments.get(validatedInvestmentEvent.investmentId);
      if (!asset && !investmentData?.asset) throw new Error("The selected investment holding does not exist.");
      if (asset && investmentData?.asset) throw new Error("The new investment holding ID already exists.");
      if (investmentData?.asset) await db.investments.add(investmentData.asset);
    }
    await db.transactions.bulkAdd(prepared.map(entry => entry.transaction));
    await db.postings.bulkAdd(prepared.flatMap(entry => entry.postings));
    if (validatedInvestmentEvent) await db.investmentEvents.add(validatedInvestmentEvent);
    if (statementRows.length) await db.statementRows.bulkPut(statementRows);
  });
}

export async function postTransaction(transaction: FinanceTransaction, postings: Omit<LedgerPosting, "id" | "transactionId">[]) {
  await postTransactions([{ transaction, postings }]);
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
