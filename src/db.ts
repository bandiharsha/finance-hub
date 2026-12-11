import Dexie, { type Table } from "dexie";
import type { BalanceCheckpoint, CardProfile, Category, FinanceTransaction, FinancialAccount, LedgerPosting } from "./types";

export class FinanceDatabase extends Dexie {
  accounts!: Table<FinancialAccount, string>;
  categories!: Table<Category, string>;
  transactions!: Table<FinanceTransaction, string>;
  postings!: Table<LedgerPosting, string>;
  cardProfiles!: Table<CardProfile, string>;
  checkpoints!: Table<BalanceCheckpoint, string>;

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
  await db.transaction("rw", db.accounts, db.categories, async () => {
    await db.accounts.bulkAdd(accounts);
    await db.categories.bulkAdd(categories);
  });
}
