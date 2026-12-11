import type { FinanceDatabase } from "../db";
import { db } from "../db";
import type { FinancialAccount } from "../types";

export type NewAccountInput = {
  id?: string;
  name: string;
  institution: string;
  kind: "bank" | "credit_card";
  openingBalancePaise: number;
  openingDate: string;
  creditLimitPaise?: number;
  statementDay?: number;
  dueDay?: number;
  paymentAccountId?: string;
};

function validDate(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error("Choose a valid opening balance date.");
  }
}

/** Create a bank or card and its opening journal rows as one atomic operation. */
export async function createFinancialAccount(input: NewAccountInput, database: FinanceDatabase = db) {
  const name = input.name.trim();
  const institution = input.institution.trim();
  if (!name || !institution) throw new Error("Enter both an institution and display name.");
  if (!Number.isSafeInteger(input.openingBalancePaise) || input.openingBalancePaise < 0) throw new Error("Opening balance must be a non-negative amount in paise.");
  validDate(input.openingDate);
  if (input.kind === "credit_card") {
    if (!Number.isSafeInteger(input.creditLimitPaise) || (input.creditLimitPaise ?? -1) < 0) throw new Error("Enter a valid credit limit.");
    for (const [label, value] of [["statement", input.statementDay], ["due", input.dueDay]] as const) {
      if (!Number.isInteger(value) || (value ?? 0) < 1 || (value ?? 32) > 31) throw new Error(`Card ${label} day must be between 1 and 31.`);
    }
  }
  const id = input.id ?? crypto.randomUUID();
  const account: FinancialAccount = {
    id, name, institution, kind: input.kind, openingBalancePaise: input.openingBalancePaise,
    openingDate: input.openingDate, isActive: true, createdAt: new Date().toISOString(),
    ...(input.kind === "credit_card" ? { creditLimitPaise: input.creditLimitPaise } : {})
  };
  await database.transaction("rw", [database.accounts, database.transactions, database.postings, database.cardProfiles], async () => {
    if (input.paymentAccountId) {
      const payingAccount = await database.accounts.get(input.paymentAccountId);
      if (input.kind !== "credit_card" || payingAccount?.kind !== "bank" || !payingAccount.isActive) {
        throw new Error("Choose an active bank account for card repayments.");
      }
    }
    await database.accounts.add(account);
    if (input.kind === "credit_card") {
      await database.cardProfiles.add({ accountId: id, statementDay: input.statementDay!, dueDay: input.dueDay!, creditLimitPaise: input.creditLimitPaise!, paymentAccountId: input.paymentAccountId });
    }
    if (input.openingBalancePaise > 0) {
      const transactionId = `opening-${id}`;
      const side = input.kind === "credit_card" ? "credit" : "debit";
      await database.transactions.add({
        id: transactionId, date: input.openingDate, description: "Opening balance", kind: "opening_balance",
        amountPaise: input.openingBalancePaise, sourceAccountId: id, entrySource: "manual", status: "posted", createdAt: account.createdAt
      });
      await database.postings.bulkAdd([
        { id: `${transactionId}-p1`, transactionId, accountId: id, ledgerAccount: input.kind === "credit_card" ? "liabilities:credit_card" : "assets:bank", side, amountPaise: input.openingBalancePaise },
        { id: `${transactionId}-p2`, transactionId, ledgerAccount: "equity:opening_balances", side: side === "debit" ? "credit" : "debit", amountPaise: input.openingBalancePaise }
      ]);
    }
  });
  return account;
}

/** Archive retains balances and history while removing the account from active entry choices. */
export async function setAccountActive(accountId: string, isActive: boolean, database: FinanceDatabase = db) {
  return database.transaction("rw", database.accounts, async () => {
    const account = await database.accounts.get(accountId);
    if (!account) throw new Error("Account not found.");
    const updated = { ...account, isActive };
    await database.accounts.put(updated);
    return updated;
  });
}
