import Dexie, { type Table } from "dexie";
import type { BalanceCheckpoint, CardProfile, Category, FinanceTransaction, FinancialAccount, InvestmentAsset, InvestmentEvent, LedgerPosting, StatementImportRecord, StagedStatementRow } from "./types";

export class FinanceDatabase extends Dexie {
  accounts!: Table<FinancialAccount, string>;
  categories!: Table<Category, string>;
  transactions!: Table<FinanceTransaction, string>;
  postings!: Table<LedgerPosting, string>;
  cardProfiles!: Table<CardProfile, string>;
  checkpoints!: Table<BalanceCheckpoint, string>;
  statementImports!: Table<StatementImportRecord, string>;
  statementRows!: Table<StagedStatementRow, string>;
  investments!: Table<InvestmentAsset, string>;
  investmentEvents!: Table<InvestmentEvent, string>;

  constructor() {
    super("finance-hub-v1");
    this.version(1).stores({
      accounts: "id, kind, isActive",
      categories: "id, kind, name",
      transactions: "id, date, kind, sourceAccountId, destinationAccountId, status",
      postings: "id, transactionId, accountId, ledgerAccount",
      cardProfiles: "accountId",
      checkpoints: "id, accountId, recordedDate"
    });
    this.version(2).stores({
      accounts: "id, kind, isActive",
      categories: "id, kind, name",
      transactions: "id, date, kind, sourceAccountId, destinationAccountId, status",
      postings: "id, transactionId, accountId, ledgerAccount",
      cardProfiles: "accountId",
      checkpoints: "id, accountId, recordedDate"
    }).upgrade(async tx => {
      const accounts = await tx.table("accounts").toArray() as FinancialAccount[];
      const transactions = tx.table("transactions");
      const postings = tx.table("postings");

      // Move legacy opening balances into the journal so every balance has a
      // matching equity line. The deterministic ID makes this migration safe
      // to retry if an earlier upgrade was interrupted.
      for (const account of accounts) {
        const amountPaise = Math.abs(account.openingBalancePaise);
        const transactionId = `opening-${account.id}`;
        if (!amountPaise || await transactions.get(transactionId)) continue;

        const increasesOn = account.kind === "credit_card" ? "credit" : "debit";
        const balanceSide = account.openingBalancePaise > 0
          ? increasesOn
          : increasesOn === "debit" ? "credit" : "debit";
        const equitySide = balanceSide === "debit" ? "credit" : "debit";
        const ledgerAccount = account.kind === "credit_card" ? "liabilities:credit_card" : `assets:${account.kind}`;

        await transactions.add({
          id: transactionId,
          date: account.openingDate,
          description: "Opening balance",
          kind: "opening_balance",
          amountPaise,
          sourceAccountId: account.id,
          entrySource: "manual",
          status: "posted",
          createdAt: account.createdAt
        });
        await postings.bulkAdd([
          { id: `${transactionId}-p1`, transactionId, accountId: account.id, ledgerAccount, side: balanceSide, amountPaise },
          { id: `${transactionId}-p2`, transactionId, ledgerAccount: "equity:opening_balances", side: equitySide, amountPaise }
        ]);
      }
    });
    this.version(3).stores({
      accounts: "id, kind, isActive",
      categories: "id, kind, name",
      transactions: "id, date, kind, sourceAccountId, destinationAccountId, status",
      postings: "id, transactionId, accountId, ledgerAccount",
      cardProfiles: "accountId",
      checkpoints: "id, accountId, recordedDate",
      statementImports: "id, &fileHash, importedAt, format",
      statementRows: "id, importId, date, accountKey, mappedAccountId, status, statementRowId"
    });
    this.version(4).stores({
      accounts: "id, kind, isActive",
      categories: "id, kind, name",
      transactions: "id, date, kind, sourceAccountId, destinationAccountId, status",
      postings: "id, transactionId, accountId, ledgerAccount",
      cardProfiles: "accountId",
      checkpoints: "id, accountId, recordedDate",
      statementImports: "id, &fileHash, importedAt, format",
      statementRows: "id, importId, date, accountKey, mappedAccountId, status, statementRowId",
      investments: "id, kind, name, symbol",
      investmentEvents: "id, &transactionId, investmentId, kind, date"
    });
  }
}

export const db = new FinanceDatabase();

export async function seedDemoData() {
  if (await db.accounts.count()) return;
  const now = new Date().toISOString();
  const accounts: FinancialAccount[] = [
    { id: "bank-a", name: "Primary account", institution: "Bank A", kind: "bank", openingBalancePaise: 32500000, openingDate: new Date().toISOString().slice(0,10), isActive: true, createdAt: now },
    { id: "bank-b", name: "Bills account", institution: "Bank B", kind: "bank", openingBalancePaise: 14800000, openingDate: new Date().toISOString().slice(0,10), isActive: true, createdAt: now },
    { id: "card-a", name: "Everyday card", institution: "Card A", kind: "credit_card", openingBalancePaise: 0, openingDate: new Date().toISOString().slice(0,10), creditLimitPaise: 20000000, isActive: true, createdAt: now },
    { id: "card-b", name: "Backup card", institution: "Card B", kind: "credit_card", openingBalancePaise: 0, openingDate: new Date().toISOString().slice(0,10), creditLimitPaise: 15000000, isActive: true, createdAt: now }
  ];
  const categories: Category[] = [
    { id: "salary", name: "Salary", kind: "income", color: "#16a36a" },
    { id: "food", name: "Food & dining", kind: "expense", color: "#e6a23c" },
    { id: "transport", name: "Transport", kind: "expense", color: "#5794d6" },
    { id: "shopping", name: "Shopping", kind: "expense", color: "#9b83d6" },
    { id: "bills", name: "Bills & utilities", kind: "expense", color: "#d87979" },
    { id: "investment", name: "Investments", kind: "investment", color: "#299c91" }
  ];
  const openingTransactions: FinanceTransaction[] = accounts
    .filter(account => account.openingBalancePaise !== 0)
    .map(account => ({
      id: `opening-${account.id}`,
      date: account.openingDate,
      description: "Opening balance",
      kind: "opening_balance",
      amountPaise: Math.abs(account.openingBalancePaise),
      sourceAccountId: account.id,
      entrySource: "manual",
      status: "posted",
      createdAt: account.createdAt
    }));
  const openingPostings: LedgerPosting[] = accounts.flatMap(account => {
    const amountPaise = Math.abs(account.openingBalancePaise);
    if (!amountPaise) return [];
    const transactionId = `opening-${account.id}`;
    const increasesOn = account.kind === "credit_card" ? "credit" : "debit";
    const balanceSide = account.openingBalancePaise > 0
      ? increasesOn
      : increasesOn === "debit" ? "credit" : "debit";
    return [
      { id: `${transactionId}-p1`, transactionId, accountId: account.id, ledgerAccount: account.kind === "credit_card" ? "liabilities:credit_card" : `assets:${account.kind}`, side: balanceSide, amountPaise },
      { id: `${transactionId}-p2`, transactionId, ledgerAccount: "equity:opening_balances", side: balanceSide === "debit" ? "credit" : "debit", amountPaise }
    ];
  });
  await db.transaction("rw", db.accounts, db.categories, db.transactions, db.postings, async () => {
    await db.accounts.bulkAdd(accounts);
    await db.categories.bulkAdd(categories);
    if (openingTransactions.length) await db.transactions.bulkAdd(openingTransactions);
    if (openingPostings.length) await db.postings.bulkAdd(openingPostings);
  });
}
