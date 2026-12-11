import { db } from "../db";
import type { FinanceTransaction, LedgerPosting } from "../types";

/**
 * Ledger sign convention:
 * - Bank/cash/asset balances increase with debits and decrease with credits.
 * - Credit-card liability increases with credits and decreases with debits.
 * All posted transactions must balance to the paise.
 */
export function assertBalanced(postings: Pick<LedgerPosting, "side" | "amountPaise">[]) {
  const debits = postings.filter(p => p.side === "debit").reduce((s,p) => s + p.amountPaise, 0);
  const credits = postings.filter(p => p.side === "credit").reduce((s,p) => s + p.amountPaise, 0);
  if (debits !== credits) throw new Error(`Unbalanced transaction: debit ${debits}, credit ${credits}`);
}

export async function postTransaction(
  transaction: FinanceTransaction,
  postings: Omit<LedgerPosting, "id" | "transactionId">[]
) {
  assertBalanced(postings);
  if (postings.length < 2 || postings.some(p => p.amountPaise <= 0)) {
    throw new Error("A transaction needs at least two positive postings.");
  }
  const rows: LedgerPosting[] = postings.map((p, i) => ({
    ...p, id: `${transaction.id}-p${i + 1}`, transactionId: transaction.id
  }));
  await db.transaction("rw", db.transactions, db.postings, async () => {
    await db.transactions.add(transaction);
    await db.postings.bulkAdd(rows);
  });
}

export function makePosting(accountId: string, ledgerAccount: string, side: "debit" | "credit", amountPaise: number) {
  return { accountId, ledgerAccount, side, amountPaise };
}

export async function calculateAccountBalance(accountId: string): Promise<number> {
  const account = await db.accounts.get(accountId);
  if (!account) return 0;
  const postings = await db.postings.where("accountId").equals(accountId).toArray();
  const net = postings.reduce((sum, p) => {
    const increase = account.kind === "credit_card" ? p.side === "credit" : p.side === "debit";
    return sum + (increase ? p.amountPaise : -p.amountPaise);
  }, 0);
  return account.openingBalancePaise + net;
}

export async function calculateAllBalances() {
  const accounts = await db.accounts.toArray();
  return Promise.all(accounts.map(async account => ({
    account, balancePaise: await calculateAccountBalance(account.id)
  })));
}
